/**
 * walkBff —— 运动盲盒地图服务 BFF 客户端（2026-12-04 契约统一版）。
 *
 * key 只在 Worker secret，手机端拿不到、也不再直连地图厂商 API。
 * 本模块只调自有后端 data.lunamiraring.com，后端负责：
 *   · 代理免 key 源：路线 Valhalla/OSRM foot、POI Overpass/Nominatim、逆地理 Nominatim
 *   · 付费厂商（腾讯/高德）已从主链路移除，需显式开关 WALK_PAID_PROVIDERS=1 才启用
 *   · D1 缓存（网格 + 7 天 / 静态图二进制 + 7 天）与按设备每日限流
 *   · 坐标统一：对外一律 WGS84 点数组（腾讯差分、高德明文 polyline 都在服务端解完）
 *
 * ★ 2026-12-04 契约变更（客户端不再自己解码坐标）：
 *   旧：/walk-route 返回腾讯原始差分数组 → 客户端解码 + 反解 GCJ→WGS84
 *   新：/walk-route 返回 { pts: [{lat,lon}], distM }，已是 WGS84，与 GPS 同系。
 *
 * 任何失败（网络/限流/后端异常）返回 null，由调用方回退直线落点，不影响开盒。
 */
import { BACKEND_BASE_URL } from '../config';
import { getLocalDeviceId } from '../data/ringIdentity';

export type BffLatLon = { lat: number; lon: number };
export type BffPoi = { keyword: string; data: Array<{ title: string; address: string; lat: number; lon: number }> };

/**
 * 转向步骤（2026-12-04）：后端已把各厂商的转向语义统一成这一套结构。
 *   type      depart | turn | arrive | roundabout
 *   modifier  left | right | slight-left | slight-right | sharp-left | sharp-right | uturn | straight | roundabout | ''
 *   bearing   转向后的行进方向（0=正北，顺时针；null=未知）
 *   name      路名（中文）
 *   instruction 完整中文指令（如「右转进入福中路。」）
 */
export type BffRouteStep = {
  lat: number;
  lon: number;
  bearing: number | null;
  type: string;
  modifier: string;
  name: string;
  instruction: string;
  distM: number;
};

export type BffRoute = {
  pts: BffLatLon[];
  distM: number;
  steps?: BffRouteStep[];
  provider?: string | null;
  cached?: boolean;
};

let deviceIdPromise: Promise<string> | null = null;
function deviceId(): Promise<string> {
  if (!deviceIdPromise) {
    deviceIdPromise = getLocalDeviceId().catch(() => 'anon-' + Math.random().toString(36).slice(2, 8));
  }
  return deviceIdPromise;
}

async function post<T>(path: string, body: unknown, timeoutMs: number): Promise<T | null> {
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch(`${BACKEND_BASE_URL.replace(/\/$/, '')}${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: ctrl.signal,
      });
      if (!res.ok) return null;
      return (await res.json()) as T;
    } finally {
      clearTimeout(timer);
    }
  } catch {
    return null;
  }
}

/** 搜真实 POI（一次请求可带多个关键词，后端逐个搜并缓存；失败的关键词不返回） */
export async function bffWalkPoi(
  origin: BffLatLon,
  cand: BffLatLon,
  keywords: string[],
): Promise<BffPoi[] | null> {
  const did = await deviceId();
  const r = await post<{ results?: BffPoi[] }>(
    '/v1/public/walk-poi',
    { origin, cand, keywords, deviceId: did },
    12000,
  );
  return Array.isArray(r?.results) ? r.results : null;
}

/** 步行路网路线：pts 已是 WGS84 点数组（后端统一解差分、反解坐标），调用方直接用 */
export async function bffWalkRoute(
  from: BffLatLon,
  to: BffLatLon,
): Promise<BffRoute | null> {
  const did = await deviceId();
  const r = await post<BffRoute>(
    '/v1/public/walk-route',
    { from, to, deviceId: did },
    12000,
  );
  if (!r || !Array.isArray(r.pts) || r.pts.length < 2 || !Number.isFinite(r.distM)) return null;
  return r;
}

export type BffReverse = { name: string; address: string; cached?: boolean };

/**
 * 逆地理取名（2026-12-03）：旧链路用 Nominatim（境外源国内基本超时）→ 裸坐标展示。
 * 改走自有 BFF（腾讯/高德 geocoder + D1 500m 网格缓存 7 天，同一格只花 1 次配额）。
 * 失败返回 null，调用方降级方位描述，绝不显示裸坐标。
 */
export async function bffWalkReverse(
  lat: number,
  lon: number,
): Promise<BffReverse | null> {
  const did = await deviceId();
  const r = await post<BffReverse>(
    '/v1/public/walk-reverse',
    { lat, lon, deviceId: did },
    10000,
  );
  if (!r || !r.name) return null;
  return r;
}

/**
 * 瓦片代理前缀（2026-12-04 新增）：竞品同构架构的「底图在客户端渲染」层。
 *
 * 瓦片源免 key、不消耗任何 LBS 厂商配额 → 不会被锁、恒为 0 元。
 * 客户端把 {z}/{x}/{y}.png 拼到该前缀后即为可直接放进 <img src> 的 URL。
 * D1 做二级缓存 + 上游熔断兜底，Worker 边缘 28–56ms。
 */
export const WALK_TILE_BASE = `${BACKEND_BASE_URL.replace(/\/$/, '')}/v1/public/tile`;

/**
 * 静态图（2026-12-04）：真实底图 + 起点/终点标记 + 实际轨迹，一张 PNG。
 * 后端取图后存 D1，返回可直接放进 <img src> 的绝对 URL；
 * 同一张图再打开直接命中缓存，不再耗地图厂商配额。
 *
 * @param aspect 可见地图区的宽高比（width / height），后端按它出图，客户端铺满时零裁切。
 */
export async function bffWalkStaticMap(
  start: BffLatLon,
  dest: BffLatLon,
  path: BffLatLon[],
  aspect: number,
): Promise<string | null> {
  const did = await deviceId();
  const W = 750;
  const safeAspect = Number.isFinite(aspect) && aspect > 0.2 ? aspect : 0.75;
  const H = Math.max(420, Math.min(1020, Math.round(W / safeAspect)));
  const r = await post<{ url?: string }>(
    '/v1/public/walk-staticmap',
    { start, dest, path, width: W, height: H, deviceId: did },
    20000,
  );
  return typeof r?.url === 'string' && r.url.startsWith('http') ? r.url : null;
}
