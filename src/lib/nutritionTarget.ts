/**
 * nutritionTarget —— 每日热量目标的个性化基准
 * ─────────────────────────────────────────────────────────────
 * ★ 2026-12-01（用户：「一天 1800 大卡怎么算的？这个应该可以改」）：
 *   原来 cycleNutrition.ts 里 BASE=1800 是写死的通用参考值。
 *   现在：
 *   ① 优先读用户手动设定的目标（KV 覆盖）；
 *   ② 未设定时，若注册档案有身高/体重/年龄 → Mifflin-St Jeor 公式算 BMR，
 *      按 onboarding 采集的运动习惯乘活动系数得 TDEE，作为个性化起点；
 *   ③ 档案不全 → 回退 1800 通用参考（诚实口径不变）。
 *
 * 公式（Mifflin-St Jeor，1990，营养学通用的 BMR 估算式）：
 *   男 BMR = 10×体重kg + 6.25×身高cm − 5×年龄 + 5
 *   女 BMR = 10×体重kg + 6.25×身高cm − 5×年龄 − 161
 *   TDEE = BMR × 活动系数（久坐少动 1.375 / 每周 1–2 次 1.55 / 每周 3+ 次 1.725）
 */

import { getItem, setItem } from '../utils/prefs';
import type { UserProfile } from '../data/userStore';

export const FALLBACK_BASE_KCAL = 1800;

const OVERRIDE_KEY = 'mira_kcal_base_override_v1';

/** 活动系数：来自 onboarding 的 exerciseHabit（rare / weekly12 / weekly3plus） */
const ACTIVITY_FACTOR: Record<NonNullable<UserProfile['exerciseHabit']> | 'default', number> = {
  rare: 1.375,
  weekly12: 1.55,
  weekly3plus: 1.725,
  default: 1.45,
};

export interface KcalBaseResult {
  /** 建议的每日热量基准（kcal，取整到 10） */
  kcal: number;
  /** 中间量，供 UI 说明口径 */
  bmr: number;
  activityFactor: number;
  sex: 'female' | 'male';
  age: number;
}

/** Mifflin-St Jeor BMR → TDEE。档案缺身高/体重时返回 null。 */
export function computeKcalBase(profile?: UserProfile | null): KcalBaseResult | null {
  if (!profile) return null;
  const { height, weight, age } = profile;
  if (typeof height !== 'number' || typeof weight !== 'number' || height <= 0 || weight <= 0) return null;
  const sex: 'female' | 'male' = profile.gender === 'male' ? 'male' : 'female';
  const a = typeof age === 'number' && age > 0 ? Math.round(age) : 30;
  const bmr = 10 * weight + 6.25 * height - 5 * a + (sex === 'male' ? 5 : -161);
  const factor = ACTIVITY_FACTOR[profile.exerciseHabit ?? 'default'];
  const tdee = bmr * factor;
  if (!Number.isFinite(tdee) || tdee < 900) return null;
  return {
    kcal: Math.max(1200, Math.round(tdee / 10) * 10),
    bmr: Math.round(bmr),
    activityFactor: factor,
    sex,
    age: a,
  };
}

/** 读取手动覆盖的基准（未设置返回 null）。KV 异步，页面 mount 时加载。 */
export async function getKcalOverride(): Promise<number | null> {
  try {
    const raw = await getItem(OVERRIDE_KEY);
    const n = Number(raw);
    return Number.isFinite(n) && n >= 800 && n <= 6000 ? Math.round(n) : null;
  } catch {
    return null;
  }
}

/** 写入手动覆盖基准；传 null 清除（回到自动计算）。 */
export async function setKcalOverride(kcal: number | null): Promise<void> {
  try {
    await setItem(OVERRIDE_KEY, kcal == null ? '' : String(Math.round(kcal)));
  } catch { /* 存储失败静默：下次仍是自动值 */ }
}
