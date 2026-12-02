/**
 * 步行会话活跃状态（2026-12-02，用户：出去运动了首页毫无感知，应该在状态文案里回应「正在运动中」）。
 *
 * 进程内单例（同屏走同一 JS runtime，不需要落盘）：
 *  - WalkBoxScreen walking 期间 start/heartbeat，stopAll（到达/放弃/退出/卸载）时 stop；
 *  - TodayScreen 等订阅 + 轮询 isWalkSessionLive()，把圆环下叙事临时换成运动回应文案。
 * App 被杀即复位——首页不会因为残留标记误报。
 */

type Listener = () => void;

let active = false;
let heartbeatAt = 0;
const listeners = new Set<Listener>();

function notify() {
  for (const fn of listeners) {
    try { fn(); } catch { /* listener 异常不影响状态 */ }
  }
}

/** 步行会话开始（WalkBox 落盲盒进入 walking 时调用） */
export function walkSessionStart() {
  active = true;
  heartbeatAt = Date.now();
  notify();
}

/** 步行会话结束（到达 / 放弃 / 返回 / 组件卸载） */
export function walkSessionStop() {
  if (!active) return;
  active = false;
  notify();
}

/** 心跳（walking 期间每秒调用；超过 maxSilenceMs 没心跳视为已停） */
export function walkSessionHeartbeat() {
  if (active) heartbeatAt = Date.now();
}

/** 是否处于活跃步行会话（默认 15s 静默容错） */
export function isWalkSessionLive(maxSilenceMs = 15_000): boolean {
  return active && Date.now() - heartbeatAt <= maxSilenceMs;
}

export function subscribeWalkSession(fn: Listener): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
