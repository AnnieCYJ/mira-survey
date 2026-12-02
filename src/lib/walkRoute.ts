/**
 * 运动盲盒步行路网路线（2026-12-02，用户：箭头按直线方位角指，马路/栏杆/高架根本拐不过去）。
 *
 * 接入腾讯位置服务 WebService「步行路径规划」：
 *   GET https://apis.map.qq.com/ws/direction/v1/walking/?from=lat,lng&to=lat,lng&key=KEY
 * key 走 mapKeyRemote 的 Worker secret 通道（与盲盒揭晓地图同一把 key）。
 *
 * 坐标系：定位/GPS 是 WGS84，腾讯 WS 出入都是 GCJ-02。
 * 请求前 wgs84→gcj02（复用 geoCoordinate），路线回来后 gcj→wgs84 迭代近似反解，
 * 让箭头/里程计算全程留在 WGS84（与 GPS 同系，不引入几百米火星偏移）。
 *
 * polyline 解码（腾讯官方口径）：返回一维数组，前两个值是绝对度数，
 * 其后每项是相对前一同轴项的 1e6 增量，需累加还原。
 */

import { wgs84ToGcj02, type LatLon } from './geoCoordinate';

export type RoutePoint = { lat: number; lon: number };
export type WalkRoute = { pts: RoutePoint[]; distM: number };

const WS_URL = 'https://apis.qq.com/ws/direction/v1/walking/';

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
  key: string,
  timeoutMs = 8000,
): Promise<WalkRoute | null> {
  if (!key || key.includes('Please apply')) return null;
  const from = wgs84ToGcj02(fromWgs);
  const to = wgs84ToGcj02(toWgs);
  const url = `${WS_URL}?from=${from.lat},${from.lon}&to=${to.lat},${to.lon}&key=${encodeURIComponent(key)}`;
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    let j: any;
    try {
      const res = await fetch(url, { signal: ctrl.signal });
      if (!res.ok) return null;
      j = await res.json();
    } finally {
      clearTimeout(timer);
    }
    if (j?.status !== 0) return null;
    const route = j?.result?.routes?.[0];
    const poly: number[] | undefined = route?.polyline;
    const distM = Number(route?.distance);
    if (!Array.isArray(poly) || poly.length < 4 || !Number.isFinite(distM) || distM <= 0) return null;

    // 差分压缩还原：前两个是绝对度数，其后每项累加到同轴前一项
    const dec = poly.slice();
    for (let i = 2; i < dec.length; i++) dec[i] = Number(dec[i - 2]) + Number(dec[i]) / 1e6;
    const ptsGcj: RoutePoint[] = [];
    for (let i = 0; i + 1 < dec.length; i += 2) ptsGcj.push({ lat: dec[i], lon: dec[i + 1] });
    if (ptsGcj.length < 2) return null;

    // 回 WGS84，与 GPS 定位同系
    const pts = ptsGcj.map(gcj02ToWgs84Approx);
    return { pts, distM };
  } catch {
    return null;
  }
}
