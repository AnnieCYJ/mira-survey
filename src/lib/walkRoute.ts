/**
 * 运动盲盒步行路网路线（2026-12-02，用户：箭头按直线方位角指，马路/栏杆/高架根本拐不过去）。
 *
 * 2026-12-03：改为走自有 Worker BFF（/v1/public/walk-route）。
 * key 只存 Worker secret，手机端不再拿 key、不直连腾讯；后端代理+缓存+按设备限流。
 *
 * 坐标系：定位/GPS 是 WGS84，腾讯 WS 出入都是 GCJ-02。
 * 请求前 wgs84→gcj02（复用 geoCoordinate），路线回来后 gcj→wgs84 迭代近似反解，
 * 让箭头/里程计算全程留在 WGS84（与 GPS 同系，不引入几百米火星偏移）。
 *
 * polyline 解码（腾讯官方口径）：返回一维数组，前两个值是绝对度数，
 * 其后每项是相对前一同轴项的 1e6 增量，需累加还原。
 */

import { wgs84ToGcj02, type LatLon } from './geoCoordinate';
import { bffWalkRoute } from './walkBff';

export type RoutePoint = { lat: number; lon: number };
export type WalkRoute = { pts: RoutePoint[]; distM: number };

/** gcj02→wgs84 迭代近似（w ← p − (gcj(w) − p)，4 轮收敛到米级以内） */
function gcj02ToWgs84Approx(p: LatLon): LatLon {
  let w: LatLon = p;
  for (let i = 0; i < 4; i++) {
    const g = wgs84ToGcj02(w);
    w = { lat: p.lat - (g.lat - p.lat), lon: p.lon - (g.lon - p.lon) };
  }
  return w;
}

/** 请求步行路线；任何失败（无 key / 网络 / status≠0 / 数据缺失）返回 null，由调用方回退直线 */
export async function fetchWalkingRoute(
  fromWgs: RoutePoint,
  toWgs: RoutePoint,
  _legacyKey?: string, // 兼容旧调用；key 已挪到 Worker secret，此参数忽略
  _timeoutMs = 8000,
): Promise<WalkRoute | null> {
  // BFF 返回腾讯原始 polyline（GCJ-02 差分数组），后端已注入 key 并做缓存/限流
  const r = await bffWalkRoute(fromWgs, toWgs);
  if (!r || !Array.isArray(r.polyline) || r.polyline.length < 4) return null;
  if (!Number.isFinite(r.distM) || r.distM <= 0) return null;

  // 差分压缩还原：前两个是绝对度数，其后每项累加到同轴前一项
  const dec = r.polyline.slice();
  for (let i = 2; i < dec.length; i++) dec[i] = Number(dec[i - 2]) + Number(dec[i]) / 1e6;
  const ptsGcj: RoutePoint[] = [];
  for (let i = 0; i + 1 < dec.length; i += 2) ptsGcj.push({ lat: dec[i], lon: dec[i + 1] });
  if (ptsGcj.length < 2) return null;

  // 回 WGS84，与 GPS 定位同系
  const pts = ptsGcj.map(gcj02ToWgs84Approx);
  return { pts, distM: r.distM };
}
