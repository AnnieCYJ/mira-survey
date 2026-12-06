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
/** ★ FB-06：开阔好走的品类（学校/大学/广场）每盒固定搜一个，保证「大路」候选稳定出现 */
const OPEN_KEYWORDS = ['学校', '大学', '广场', '公园'];

/** 标题里出现这些词的 POI 不适合当散步目的地 */
const BAD_TITLE_HINTS = ['停车场', '厕所', '垃圾', '充电', '加油站', '入口', '出口', '售票', '施工'];

/**
 * ★ 2026-12-06 FB-06（用户：「尽量入选最好是那种学校，那种大路，不要搞那种小路」）：
 *   目的地打分加权 —— 学校/大学/公园/广场这类**开阔、好走**的地方优先，
 *   巷/弄/村/小径/步行街支线这类**窄路**降权。
 *   只影响「同等距离下挑哪个」，不改变距离带过滤（档位仍是硬约束）。
 */
const GOOD_TITLE_HINTS = ['学校', '大学', '中学', '小学', '学院', '公园', '广场', '操场', '体育场', '图书馆', '博物馆', '中心'];
const NARROW_TITLE_HINTS = ['巷', '弄', '村', '小径', '后街', '支路', '步行街'];

/** 每次开盒最多在线搜索次数（缓存命中不计入）。1 次失败再换 1 个关键词。 */
const MAX_ONLINE_TRIES = 2;

/**
 * ★ 熔断（2026-12-03 起为配额设计，2026-12-04 调整为适配免 key 源）。
 *
 * 背景变化：搜索源已换成 **Overpass + Nominatim（免 key，零配额）**，
 *   不再存在「配额烧穿」问题 → 原先 10 分钟的熔断会让用户在源短暂抖动后
 *   连续 10 个盒子都拿不到目的地（体验倒退）。
 *
 * 现在策略：
 *   · 仅在 **BFF 完全不可达**（网络错 / 5xx）时熔断，且只熔断 60 秒；
 *   · **返回空结果不算失败**（这个地点周边本来就没有这类店，是正常业务结果），
 *     继续尝试下一个关键词/下一个盒子；
 *   · 客户端本地缓存（7 天）与 Worker 服务端缓存照旧生效，仍然零请求。
 */
const POI_OFFLINE_COOLDOWN_MS = 60 * 1000;
let poiOfflineUntil = 0;
function isPoiOffline() {
  return Date.now() < poiOfflineUntil;
}
function markPoiOffline() {
  poiOfflineUntil = Date.now() + POI_OFFLINE_COOLDOWN_MS;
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
    // 越接近目标档位越好；★ FB-06：同距离下「学校/公园/大路」优先、窄路降权
    //   权重换算成米：好地方 +150m 容忍（等价于距离更贴近目标），窄路 -250m（等价于更偏离）
    const goodBonus = GOOD_TITLE_HINTS.some((h) => title.includes(h)) ? 150 : 0;
    const narrowPenalty = NARROW_TITLE_HINTS.some((h) => title.includes(h)) ? 250 : 0;
    const addrText: string = p?.address ? String(p.address) : '';
    const goodInAddr = GOOD_TITLE_HINTS.some((h) => addrText.includes(h)) ? 60 : 0;
    const score = Math.abs(d - targetM) - goodBonus - goodInAddr + narrowPenalty;
    if (score < bestScore) {
      bestScore = score;
      best = { lat, lon, name: title, address: addrText || undefined };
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
  // ★ FB-06：第 1 个关键词固定取开阔品类（学校/大学/广场/公园），其余 2 个随机轮转
  const openKw = OPEN_KEYWORDS[Math.floor(Math.random() * OPEN_KEYWORDS.length)];
  const keywords = [openKw, POI_KEYWORDS[offset % POI_KEYWORDS.length], POI_KEYWORDS[(offset + 1) % POI_KEYWORDS.length]]
    .filter((k, i, arr) => arr.indexOf(k) === i); // 去重（openKw 可能撞上「公园」）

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
      // ★ 只有「BFF 完全不可达」才熔断（60 秒）；返回空数组是正常业务结果，不熔断。
      //   免 key 源没有配额问题，空结果说明这个地点周边确实没有该品类 POI。
      markPoiOffline();
      console.log('[WalkPoi] BFF unavailable → poi offline 60s');
    }
  }

  // ③ 从所有池子里挑最贴近目标档位的一个
  for (const pool of pools) {
    const best = pickBest(pool, origin, targetM, minM, maxM);
    if (best) return best;
  }
  return null;
}
