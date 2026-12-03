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
    const lat = p?.location?.lat;
    const lon = p?.location?.lng ?? p?.location?.lon;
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
  key: string,
): Promise<WalkPoi | null> {
  if (!key) return null;
  // 距离带宽：太近失去散步意义，太远偏离档位预期
  const minM = Math.max(200, targetM * 0.45);
  const maxM = targetM * 2.2;
  // 每次换一个品类；最多在线搜 2 次（缓存命中不消耗配额）
  const offset = Math.floor(Math.random() * POI_KEYWORDS.length);
  let onlineTries = 0;

  for (let i = 0; i < 3; i++) {
    const kw = POI_KEYWORDS[(offset + i) % POI_KEYWORDS.length];

    // ① 缓存优先：同一出发点网格 + 同一关键词，7 天内直接复用
    let data: any[] | null = await readPoiCache(origin.lat, origin.lon, kw);
    if (data) {
      console.log(`[WalkPoi] cache HIT kw="${kw}" origin=${origin.lat.toFixed(3)},${origin.lon.toFixed(3)} n=${data.length}`);
    } else {
      // 在线次数用尽后，仍继续检查后续关键词是否已有缓存
      if (onlineTries >= MAX_ONLINE_TRIES) continue;
      onlineTries++;
      try {
        const ctrl = new AbortController();
        const t = setTimeout(() => ctrl.abort(), 6000);
        const url =
          `https://apis.map.qq.com/ws/place/v1/search?keyword=${encodeURIComponent(kw)}` +
          `&boundary=near(${cand.lat},${cand.lon},800,1)&page_size=10&orderby=_distance&key=${key}`;
        const res = await fetch(url, { signal: ctrl.signal });
        clearTimeout(t);
        const j: any = await res.json();
        if (j?.status !== 0 || !Array.isArray(j?.data)) {
          // status=121 每日配额用尽 / 110 请求来源未授权 / 200 无有效数据
          // 关键：失败响应绝不写缓存，避免把限额/错误状态固化 7 天
          console.log(`[WalkPoi] search "${kw}" status=${j?.status} msg=${j?.message ?? ''} (try ${onlineTries}/${MAX_ONLINE_TRIES})`);
          continue;
        }
        console.log(`[WalkPoi] api OK kw="${kw}" n=${j.data.length} (try ${onlineTries}/${MAX_ONLINE_TRIES})`);
        data = j.data;
        // 成功才落缓存（异步写，不阻塞主流程）
        void writePoiCache(origin.lat, origin.lon, kw, j.data);
      } catch {
        console.log(`[WalkPoi] search "${kw}" network fail (try ${onlineTries}/${MAX_ONLINE_TRIES})`);
        continue;
      }
    }

    if (!data || !Array.isArray(data)) continue;
    const best = pickBest(data, origin, targetM, minM, maxM);
    if (best) return best;
  }
  return null;
}
