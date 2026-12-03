/**
 * walkPoi —— 运动盲盒真实目的地搜索（2026-12-02，2026-12-03 配额优化）。
 *
 * 旧逻辑：随机方位 × 档位距离 = 裸坐标落点，走到才 Nominatim 逆地理取名，
 *         失败就显示「坐标 xx, xx 附近」——用户感知很奇怪。
 * 新逻辑：落盒前先在候选落点周边搜真实 POI（腾讯位置服务 place/search），
 *         从公园/便利店/咖啡/超市/书店/花店等友好品类里挑一个，
 *         目的地直接钉在它门口，揭晓显示「店名/地名 + 地址」。
 *
 * 2026-12-03 配额优化：place/search 个人免费 200 次/日，原实现每盒最多 4 轮 × 3 关键词
 * = 12 次搜索，十几盒就打满（status 121）。现改为：
 *   1) 出发点网格 × 关键词本地缓存（7 天 TTL），命中零 API；
 *   2) 每次最多 2 次在线搜索（1 次失败再换 1 个关键词），不再连试 3 个；
 *   3) status≠0 的失败响应不写缓存，下次仍可重试。
 *
 * key 走 mapKeyRemote 的 Worker secret 通道（与步行路线规划同一把 key）。
 * 搜索失败不影响开走：回退旧随机落点 + 逆地理取名链路。
 */

import { readPoiCache, writePoiCache } from './walkPoiCache';
import { bffWalkPoi } from './walkBff';

export type WalkPoi = {
  lat: number;
  lon: number;
  /** 店名/地名，如「朝阳公园」「711便利店」 */
  name: string;
  /** 地址或类别补充，如「朝阳区xx路」；可能为空 */
  address?: string;
};

/** WGS84 球近似 haversine（与 WalkBoxScreen 内同式，散步精度足够） */
function haversine(a: { lat: number; lon: number }, b: { lat: number; lon: number }) {
  const R = 6371000;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLon = ((b.lon - a.lon) * Math.PI) / 180;
  const la1 = (a.lat * Math.PI) / 180;
  const la2 = (b.lat * Math.PI) / 180;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(la1) * Math.cos(la2) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/** 友好目的地品类：散步到这些地方「有地方可待」，而不是荒地/工厂/派出所 */
const POI_KEYWORDS = ['公园', '便利店', '咖啡', '超市', '书店', '花店', '奶茶', '水果店', '景点', '面包店'];

/** 标题里出现这些词的 POI 不适合当散步目的地 */
const BAD_TITLE_HINTS = ['停车场', '厕所', '垃圾', '充电', '加油站', '入口', '出口', '售票', '施工'];

/** 每次开盒最多在线搜索次数（缓存命中不计入）。1 次失败再换 1 个关键词。 */
const MAX_ONLINE_TRIES = 2;

/**
 * ★ 2026-12-03 配额熔断：BFF 不可用（含腾讯 key 121 配额打满）后 10 分钟内
 * 不再在线尝试——每盒 2 次搜索白烧设备限流额度，用户连续开盒会把配额烧穿。
 * 模块级标记，App 进程内生效；腾讯配额每日 0 点重置，10 分钟后自动恢复尝试。
 */
let poiOfflineUntil = 0;
function isPoiOffline() {
  return Date.now() < poiOfflineUntil;
}
function markPoiOffline() {
  poiOfflineUntil = Date.now() + 10 * 60 * 1000;
}

function cleanTitle(t: string): string {
  // 「xx（xx店）」「xx-xx店」保留原样即可，去掉引号/多余空白
  return t.replace(/["“”\s]+/g, '').trim();
}

/** 从一组 POI 里挑距出发点最接近目标档位、且落在距离带内的一个 */
function pickBest(
  data: any[],
  origin: { lat: number; lon: number },
  targetM: number,
  minM: number,
  maxM: number,
): WalkPoi | null {
  let best: WalkPoi | null = null;
  let bestScore = Infinity;
  for (const p of data) {
    // 兼容两种来源：BFF 返回扁平 {lat,lon}（已转 WGS84）；旧本地缓存是腾讯原始 {location:{lat,lng}}（GCJ-02）
    const lat = p?.lat ?? p?.location?.lat;
    const lon = p?.lon ?? p?.location?.lng ?? p?.location?.lon;
    const title: string = p?.title ? cleanTitle(String(p.title)) : '';
    if (!lat || !lon || !title) continue;
    if (BAD_TITLE_HINTS.some((b) => title.includes(b))) continue;
    const d = haversine(origin, { lat, lon });
    if (d < minM || d > maxM) continue;
    // 越接近目标档位越好；同级时先到先得
    const score = Math.abs(d - targetM);
    if (score < bestScore) {
      bestScore = score;
      const addr: string = p?.address ? String(p.address) : '';
      best = { lat, lon, name: title, address: addr || undefined };
    }
  }
  return best;
}

/**
 * 在候选落点附近搜真实 POI，返回距起点直线距离最接近目标档位的一个。
 * @param origin  出发点（用于距离校验、缓存网格，防止挑到离谱远/近的点）
 * @param cand    候选落点（随机方向 × 目标距离），搜索以它为圆心
 * @param targetM 目标档位（米）
 * @param key     腾讯位置服务 key
 */
export async function fetchNearbyPoi(
  origin: { lat: number; lon: number },
  cand: { lat: number; lon: number },
  targetM: number,
  _legacyKey?: string, // 兼容旧调用；key 已挪到 Worker secret，此参数忽略
): Promise<WalkPoi | null> {
  // 距离带宽：太近失去散步意义，太远偏离档位预期
  const minM = Math.max(200, targetM * 0.45);
  const maxM = targetM * 2.2;
  const offset = Math.floor(Math.random() * POI_KEYWORDS.length);
  const keywords = [0, 1, 2].map((i) => POI_KEYWORDS[(offset + i) % POI_KEYWORDS.length]);

  // ① 本地二级缓存：命中就直接挑，零网络
  const pools: any[][] = [];
  const missing: string[] = [];
  for (const kw of keywords) {
    const cached = await readPoiCache(origin.lat, origin.lon, kw);
    if (cached && cached.length) {
      pools.push(cached);
      console.log(`[WalkPoi] local cache HIT kw="${kw}" n=${cached.length}`);
    } else {
      missing.push(kw);
    }
  }

  // ② 未命中的关键词一次性交给 BFF（后端有服务端缓存 + 每日限流，不暴露 key）
  if (missing.length && !isPoiOffline()) {
    const results = await bffWalkPoi(origin, cand, missing);
    if (results && results.length) {
      for (const r of results) {
        if (!Array.isArray(r.data) || !r.data.length) continue;
        pools.push(r.data);
        void writePoiCache(origin.lat, origin.lon, r.keyword, r.data);
      }
    } else {
      // BFF 失败/空结果（多为 key 配额 121 或网络问题）→ 熔断 10 分钟，别白烧限流额度
      markPoiOffline();
      console.log('[WalkPoi] BFF unavailable/empty → poi offline 10min');
    }
  }

  // ③ 从所有池子里挑最贴近目标档位的一个
  for (const pool of pools) {
    const best = pickBest(pool, origin, targetM, minM, maxM);
    if (best) return best;
  }
  return null;
}
