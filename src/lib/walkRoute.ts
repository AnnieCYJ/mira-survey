/**
 * 运动盲盒步行路网路线（2026-12-04，契约统一到 WGS84 点数组）。
 *
 * 沿革：
 *  - 2026-12-02：直连腾讯，箭头按直线方位角指，马路/栏杆/高架根本拐不过去。
 *  - 2026-12-03：改走自有 Worker BFF（/v1/public/walk-route），key 只存 Worker secret。
 *  - 2026-12-04：★ 客户端不再解码坐标。后端把腾讯差分 polyline / 高德明文 polyline
 *    统一解成点数组，并反解成 WGS84；这里只做形状校验与兜底。
 *
 * 坐标系：定位/GPS 是 WGS84；后端对外一律 WGS84，与 GPS 同系，
 * 不引入几百米火星偏移（早期客户端自己反解 GCJ-02 误差可达百米级）。
 */

import { bffWalkRoute } from './walkBff';

export type RoutePoint = { lat: number; lon: number };

/**
 * 转向步骤：后端统一后的结构。
 *   type      depart | turn | arrive | roundabout
 *   modifier  left | right | slight-left | slight-right | sharp-left | sharp-right | uturn | straight | roundabout | ''
 *   bearing   转向后的行进方向（0=正北，顺时针）；null = 后端未给出
 */
export type RouteStep = {
  lat: number;
  lon: number;
  bearing: number | null;
  type: string;
  modifier: string;
  name: string;
  instruction: string;
  distM: number;
};

export type WalkRoute = { pts: RoutePoint[]; distM: number; steps: RouteStep[] };

/** 请求步行路线；任何失败（无 key / 网络 / 配额 / 数据缺失）返回 null，由调用方回退直线 */
export async function fetchWalkingRoute(
  fromWgs: RoutePoint,
  toWgs: RoutePoint,
  _legacyKey?: string, // 兼容旧调用；key 已挪到 Worker secret，此参数忽略
  _timeoutMs = 8000,
): Promise<WalkRoute | null> {
  const r = await bffWalkRoute(fromWgs, toWgs);
  if (!r || !Array.isArray(r.pts) || r.pts.length < 2) return null;
  if (!Number.isFinite(r.distM) || r.distM <= 0) return null;

  const pts: RoutePoint[] = [];
  for (const p of r.pts) {
    if (!p || !Number.isFinite(p.lat) || !Number.isFinite(p.lon)) continue;
    pts.push({ lat: p.lat, lon: p.lon });
  }
  if (pts.length < 2) return null;

  // 转向步骤：逐条校验，坏数据直接丢，不让一条脏 step 毁掉整条路线
  const steps: RouteStep[] = [];
  for (const s of r.steps || []) {
    if (!s || !Number.isFinite(s.lat) || !Number.isFinite(s.lon)) continue;
    steps.push({
      lat: s.lat,
      lon: s.lon,
      bearing: Number.isFinite(s.bearing as number) ? (s.bearing as number) : null,
      type: String(s.type || 'turn'),
      modifier: String(s.modifier || ''),
      name: String(s.name || ''),
      instruction: String(s.instruction || ''),
      distM: Number.isFinite(s.distM) ? s.distM : 0,
    });
  }
  return { pts, distM: r.distM, steps };
}
