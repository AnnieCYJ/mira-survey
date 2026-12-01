/**
 * 摇一摇决策（纯函数，无 RN / 音频依赖，Node 可直接单测）。
 *
 * ★ 2026-12-01 用户拍板：
 *   「把摇一摇打开冥想这部分先关掉，先让它实现摇一摇关闭。」
 *   → 摇一摇不再启动任何冥想；只有正在播放时才响应，动作 = 停止。
 *
 * 顺序刻意保持与原引擎一致：先去抖 → 再看开关 → 最后看是否在播。
 */
const SHAKE_DEBOUNCE_MS = 6000;

/**
 * @param {{playing: boolean, enabled: boolean, now: number, lastShakeAt: number, debounceMs?: number}} p
 * @returns {'debounced' | 'disabled' | 'stop' | 'idle'}
 */
function decideShakeAction(p) {
  const debounceMs = p.debounceMs == null ? SHAKE_DEBOUNCE_MS : p.debounceMs;
  if (p.lastShakeAt > 0 && p.now - p.lastShakeAt < debounceMs) return 'debounced';
  if (!p.enabled) return 'disabled';
  if (p.playing) return 'stop';
  return 'idle'; // 空闲摇一摇：明确什么都不做，绝不启动播放
}

module.exports = { SHAKE_DEBOUNCE_MS, decideShakeAction };
