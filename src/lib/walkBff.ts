/**
 * walkBff —— 运动盲盒地图服务 BFF 客户端（2026-12-03）。
 *
 * key 只在 Worker secret，手机端拿不到、也不再直连腾讯 API。
 * 本模块只调自有后端 data.lunamiraring.com，后端负责：
 *   · 代理腾讯 place/search 与 walking direction（服务端注入 key）
 *   · D1 缓存（网格 + 7 天）与按设备每日限流
 *   · 坐标 GCJ-02 → WGS84 反解（POI）
 *
 * 任何失败（网络/限流/后端异常）返回 null，由调用方回退直线落点，不影响开盒。
 */
import { BACKEND_BASE_URL } from '../config';
import { getLocalDeviceId } from '../data/ringIdentity';

export type BffPoi = { keyword: string; data: Array<{ title: string; address: string; lat: number; lon: number }> };
export type BffRoute = { polyline: number[]; distM: number; cached?: boolean };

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
  origin: { lat: number; lon: number },
  cand: { lat: number; lon: number },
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

/** 步行路网路线（polyline 为腾讯原始差分数组，调用方自行解码；坐标仍是 GCJ-02） */
export async function bffWalkRoute(
  from: { lat: number; lon: number },
  to: { lat: number; lon: number },
): Promise<BffRoute | null> {
  const did = await deviceId();
  const r = await post<BffRoute>(
    '/v1/public/walk-route',
    { from, to, deviceId: did },
    12000,
  );
  if (!r || !Array.isArray(r.polyline) || !Number.isFinite(r.distM)) return null;
  return r;
}

export type BffReverse = { name: string; address: string; cached?: boolean };

/**
 * 逆地理取名（2026-12-03）：旧链路用 Nominatim（境外源国内基本超时）→ 裸坐标展示。
 * 改走自有 BFF（腾讯 geocoder + D1 500m 网格缓存 7 天，同一格只花 1 次配额）。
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
