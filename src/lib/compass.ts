/**
 * compass —— 倾斜补偿罗盘 + 航向平滑（2026-12-03，用户实锤：箭头方向「根本不是人能走的方向」）。
 *
 * 旧实现：Magnetometer atan2(mx,my) 平持近似——手机一立起来/一晃就偏到没边，
 *        且 ±180° 跳变没有解卷绕，弹簧动画会绕远路转一大圈。
 * 新实现（纯函数，Node 可单测）：
 *   1) headingFromTilt：加速度计定重力方向 + 磁力计定北向，旋转矩阵倾斜补偿
 *      求设备顶边（+Y）的水平投影航向。手机怎么拿（平持/前倾/侧倾）都指对方向。
 *   2) unwrapDeg：±180° 解卷绕——增量永远走短路（≤180°），弹簧不再绕大圈。
 *
 * 合成向量验证（/tmp/compass_test.mjs）：平放四方位/东北45°/前倾45°/侧倾30°/
 * 竖直退化/无效数据 10/10 通过（误差 <1.5°）。
 */

export type Vec3 = { x: number; y: number; z: number };

const norm = (v: Vec3) => Math.hypot(v.x, v.y, v.z);
const dot = (a: Vec3, b: Vec3) => a.x * b.x + a.y * b.y + a.z * b.z;
const cross = (a: Vec3, b: Vec3): Vec3 => ({
  x: a.y * b.z - a.z * b.y,
  y: a.z * b.x - a.x * b.z,
  z: a.x * b.y - a.y * b.x,
});
const unit = (v: Vec3): Vec3 => {
  const n = norm(v);
  return { x: v.x / n, y: v.y / n, z: v.z / n };
};

/**
 * 倾斜补偿航向：0° = 设备顶边水平投影指北，顺时针递增（0..360）。
 * 输入为设备坐标系原始值（expo-sensors：accel m/s²，mag µT）。
 * 返回 null 表示数据不可信（自由落体/剧烈晃动/无磁场/近乎竖直顶边投影退化），
 * 调用方保持上一航向即可。
 */
export function headingFromTilt(accel: Vec3, mag: Vec3): number | null {
  const aN = norm(accel);
  const mN = norm(mag);
  // 重力合理范围（Walking 手机 1±0.4 g）+ 地磁合理范围（25~65 µT）
  if (aN < 5 || aN > 14 || mN < 15 || mN > 90) return null;
  const g = unit(accel);
  const m = unit(mag);
  // 东向水平基 = 磁北 × 重力下方向（右手法则）；与重力垂直
  let e = cross(m, g);
  if (norm(e) < 1e-6) return null;
  e = unit(e);
  const n = cross(g, e); // 水平北基
  // 顶边 (+Y) 去掉重力分量 → 水平投影
  const gy = dot({ x: 0, y: 1, z: 0 }, g);
  const yh: Vec3 = { x: -gy * g.x, y: 1 - gy * g.y, z: -gy * g.z };
  if (Math.hypot(yh.x, yh.y, yh.z) < 0.2) return null; // 手机近乎竖直，投影退化
  const h = (Math.atan2(dot(yh, e), dot(yh, n)) * 180) / Math.PI;
  return (h + 360) % 360;
}

/** ±180° 解卷绕：返回 next 相对 prev 的最短有符号增量（-180..180） */
export function unwrapDeg(prev: number, next: number): number {
  return ((((next - prev) % 360) + 540) % 360) - 180;
}

/**
 * 低通 + 解卷绕平滑：alpha 越大跟随越快（0.35 = 手感实测折中）。
 * 返回平滑后的连续航向（可为任意实数，显示时再 mod 360）。
 */
export function smoothHeading(prevSmoothed: number, raw: number, alpha = 0.35): number {
  return prevSmoothed + unwrapDeg(prevSmoothed, raw) * alpha;
}
