/**
 * coachSummary —— 端侧把戒指数据压成「教练可问」的最小摘要
 *
 * 数据边界（2026-12-10 拍板）：
 *   · 只发用户主动输入的文本 + 这里算出的摘要；
 *   · 不发原始时序、不发照片、不发戒指原始生理数据；
 *   · 差值由服务端从摘要重算并附出处，端侧不把原始读数交给模型。
 *
 * 口径：睡眠用 dailyHistory.sleepTotal 的最近一条（昨夜），基线用之前最多 30 天的均值；
 *      周期阶段只来自用户自报的 curveStatus，只用于候选排序，不用于判断。
 */
import type { RingState } from '../ble/RingBleManager';

export interface CoachSummary {
  sleep_min?: number;
  sleep_baseline_min?: number;
  cycle_phase?: string;
  cycle_day?: number;
  plan_original?: string;
}

/**
 * 从 RingState 构造摘要。缺哪项就不发哪项，服务端会如实说「看不出来」。
 * @param plan 当前活动计划（端侧传入，用户可见的原计划文字）
 */
export function buildCoachSummary(rs: RingState | null, plan?: string): CoachSummary {
  const out: CoachSummary = {};
  const series = (rs?.dailyHistory?.sleepTotal || [])
    .filter((p) => Number.isFinite(p?.v) && p.v > 0)
    .slice(-31);

  if (series.length > 0) {
    out.sleep_min = Math.round(series[series.length - 1].v);
    const history = series.slice(0, -1).slice(-30);
    if (history.length >= 3) {
      const sum = history.reduce((a, p) => a + p.v, 0);
      out.sleep_baseline_min = Math.round(sum / history.length);
    }
  }

  const c = rs?.curveStatus;
  if (c?.hasLog && c.phaseLabel && c.phaseLabel !== '未记录') {
    out.cycle_phase = c.phaseLabel;
  }
  if (typeof c?.dayInCycle === 'number' && c.dayInCycle > 0) {
    out.cycle_day = c.dayInCycle;
  }
  if (typeof plan === 'string' && plan.trim()) {
    out.plan_original = plan.trim().slice(0, 80);
  }
  return out;
}

/** 摘要里实际发了几项，给 UI 显示「本次依据」用 */
export function summaryLabels(s: CoachSummary): string[] {
  const out: string[] = [];
  if (s.sleep_min != null && s.sleep_baseline_min != null) out.push('昨夜睡眠 vs 30 天均值');
  else if (s.sleep_min != null) out.push('昨夜睡眠');
  if (s.cycle_phase) out.push('周期阶段 · 自报');
  if (s.plan_original) out.push('今天的原计划');
  return out;
}
