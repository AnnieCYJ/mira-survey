/**
 * shakeStop —— 摇一摇「停止/暂停在播声音」注册表（2026-12-03 扩展）。
 *
 * 背景：摇一摇停止此前只覆盖 AI 冥想（AIMeditateEngine）。
 *   2026-12-03 用户拍板「要扩」：白噪声/自然声冥想包、呼吸引导（含睡前助眠音）
 *   播放中也要能摇一摇停下。海浪白噪音是孤儿代码（waveSound 开关无 UI 入口、
 *   恒为关）不纳入范围。
 *
 * 机制：戒指 shake 事件 → RingBleManager 分发给本注册表 + AI 引擎（各自独立，
 *   AI 引擎保持原 6s 去抖/开关/停止逻辑不变）。
 *   · 播放器挂载时 register、卸载时 unregister（返回的 cleanup 函数直接用）；
 *   · shake 时遍历注册表，把 isPlaying() 为真的播放器 pause（可续播，不丢页面状态）；
 *   · 与 AI 引擎同一个设置开关（shake_meditation_enabled，设置页「摇一摇控制冥想」），
 *     开关关闭时注册表不动作。
 */

import * as prefs from '../utils/prefs';

export type ShakeStoppable = {
  id: string;
  /** 日志用名称，如「白噪声冥想包」「呼吸引导音频」 */
  label: string;
  /** 当前是否在播（轮询式读取播放器状态） */
  isPlaying: () => boolean;
  /** 暂停动作（不销毁会话，用户可点播放键续） */
  pause: () => Promise<void> | void;
};

const registry = new Map<string, ShakeStoppable>();
let lastShakeAt = 0;
const DEBOUNCE_MS = 6000; // 与 AI 引擎 shakePolicy 同款去抖

/** 注册播放器；返回注销函数（放进 useEffect cleanup 即可）。同 id 后注册覆盖先注册。 */
export function registerShakeStoppable(p: ShakeStoppable): () => void {
  registry.set(p.id, p);
  return () => registry.delete(p.id);
}

/**
 * 摇一摇分发入口（RingBleManager 调）。返回动作串便于日志断言：
 * 'debounced' | 'disabled' | 'paused:label1,label2' | 'none'
 */
export async function shakeStopPlaying(): Promise<string> {
  const now = Date.now();
  if (now - lastShakeAt < DEBOUNCE_MS) return 'debounced';
  lastShakeAt = now;
  let enabled = false;
  try { enabled = (await prefs.getItem('shake_meditation_enabled')) === '1'; } catch {}
  if (!enabled) return 'disabled';
  // QA 诊断：列出注册表与各播放器播放态
  const dbg = [...registry.values()].map((p) => `${p.id}:${p.isPlaying()}`).join(',');
  console.log(`[ShakeStop] registry(${registry.size})=[${dbg}]`);
  const hit: string[] = [];
  for (const p of registry.values()) {
    try {
      if (p.isPlaying()) {
        await p.pause();
        hit.push(p.label);
      }
    } catch (e) {
      console.warn(`[ShakeStop] pause ${p.label} fail`, e);
    }
  }
  console.log(`[ShakeStop] shake → paused=${hit.join(',') || 'none'}`);
  return hit.length ? `paused:${hit.join(',')}` : 'none';
}
