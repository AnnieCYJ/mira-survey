/**
 * dayAdvice —— 饮食页「今日建议」按当天已摄入动态改写
 * ─────────────────────────────────────────────────────────────
 * ★ 2026-12-03（用户：「今天适合稳住能量那句、推荐多吃少碰是不是死的？」）：
 *   原来结论文案硬编码、推荐项只随周期阶段变，不随今天已吃的东西变化。
 *   现在按 dayKcal / dayMacros 与阶段目标的差距动态改写三块：
 *     ① 结论文案（标题+副句）  ② 推荐多吃  ③ 先少碰
 *
 * 口径（品牌铁律）：只陈述「已摄入了多少 / 还可补什么」，不评价好坏、
 *   不打分、不用疗愈/诊断/激励措辞。数据不足时如实说，不编造。
 */

import type { PhaseNutritionTarget } from './cycleNutrition';
import type { Macros } from './foodAi';

export interface DayAdvice {
  title: string;
  subtitle: string;
  focus: string[];
  avoid: string[];
}

/** 已摄入是否算「有记录」 */
function hasIntake(kcal: number, m: Macros): boolean {
  return kcal > 0 || m.protein > 0 || m.carbs > 0 || m.fat > 0;
}

/** 某阶段 focus 是否已在讲某个宏量（用于已达标时跳过，避免重复推荐） */
function focusMentionsMacro(text: string, macro: 'protein' | 'carbs' | 'fat'): boolean {
  if (macro === 'protein') return /蛋白|蛋奶|豆制品/.test(text);
  if (macro === 'carbs') return /碳水|谷薯|主食|糙米|燕麦|红薯/.test(text);
  return /脂肪|坚果|油脂|鱼油/.test(text);
}

/**
 * 按当天已摄入生成今日建议。
 * @param target 阶段化目标（已含个性化基准）
 * @param dayKcal 今日累计热量
 * @param macros 今日累计宏量
 */
export function buildDayAdvice(target: PhaseNutritionTarget, dayKcal: number, macros: Macros): DayAdvice {
  if (!hasIntake(dayKcal, macros)) {
    return {
      title: '今天适合稳住能量',
      subtitle: '均衡吃、少刺激，给下午和晚上的状态留出余地。',
      focus: target.focus.slice(0, 3),
      avoid: target.avoid.length > 0 ? target.avoid.slice(0, 3) : ['减少高糖和过度刺激'],
    };
  }

  const ratio = target.kcal > 0 ? dayKcal / target.kcal : 0;
  let title: string;
  let subtitle: string;
  if (ratio < 0.6) {
    title = '今天还有余地';
    subtitle = `已记 ${Math.round(dayKcal)} kcal，离 ${target.kcal} kcal 的目标还有空间。`;
  } else if (ratio <= 1.05) {
    title = '今天接近目标';
    subtitle = `已记 ${Math.round(dayKcal)} kcal，目标 ${target.kcal} kcal，按需要安排下一餐。`;
  } else {
    title = '今天已超过目标';
    subtitle = `已记 ${Math.round(dayKcal)} kcal，超过 ${target.kcal} kcal 的目标，后面按需调整。`;
  }

  // 宏量缺口：按比例排序，只保留缺口 > 25% 的项；已吃够的不再推荐
  const macroDefs: Array<{ key: 'protein' | 'carbs' | 'fat'; label: string; got: number; need: number; hint: string }> = [
    { key: 'protein', label: '蛋白质', got: macros.protein, need: target.proteinG, hint: '优质蛋白（蛋 · 鱼 · 豆 · 奶）' },
    { key: 'carbs', label: '碳水', got: macros.carbs, need: target.carbsG, hint: '复合碳水（燕麦 · 红薯 · 糙米）' },
    { key: 'fat', label: '脂肪', got: macros.fat, need: target.fatG, hint: '适量坚果 · 鱼油 · 橄榄油' },
  ];
  const gaps = macroDefs
    .filter((x) => x.need > 0 && (x.got / x.need) < 0.75)
    .sort((a, b) => a.got / a.need - b.got / b.need);

  const focus: string[] = [];
  for (const g of gaps) {
    focus.push(`${g.label}还差约 ${Math.max(0, Math.round(g.need - g.got))} g：${g.hint}`);
    if (focus.length >= 2) break;
  }
  // 阶段 focus 补充：跳过已在讲「已达标宏量」的话术（避免「蛋白够了还推荐补蛋白」）
  for (const f of target.focus) {
    if (focus.length >= 3) break;
    const alreadyCovered = macroDefs.some(
      (m) => m.need > 0 && m.got / m.need >= 0.75 && focusMentionsMacro(f, m.key),
    );
    if (alreadyCovered) continue;
    if (!focus.some((x) => x.includes(f))) focus.push(f);
  }
  if (focus.length === 0) focus.push('三大营养素已接近目标，按需要安排下一餐。');

  // 少碰项：阶段 avoid 保留；若碳水/脂肪已明显超出，补一条平实提示
  const avoid: string[] = target.avoid.slice(0, 2);
  if (target.avoid.length === 0) avoid.push('减少高糖和过度刺激');
  if (macros.carbs > target.carbsG * 1.2 && !avoid.some((x) => x.includes('碳水'))) {
    avoid.push('碳水已偏高，下一餐可少一些精制主食');
  }
  if (macros.fat > target.fatG * 1.2 && !avoid.some((x) => x.includes('脂肪'))) {
    avoid.push('脂肪已偏高，下一餐可少一些油炸和肥肉');
  }

  return { title, subtitle, focus: focus.slice(0, 3), avoid: avoid.slice(0, 3) };
}
