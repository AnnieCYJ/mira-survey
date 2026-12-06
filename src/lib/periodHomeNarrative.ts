/**
 * periodHomeNarrative —— 周期阶段 / 经期自报 → 首页「今日状态」分析与建议（2026-12-06）
 *
 * 用户口径（两次纠正后定稿）：
 *   ① 「只有男性不展示周期内容」——女性**全周期**（经期/卵泡期/排卵期/黄体期经前）都能关联；
 *   ② 「经期期间的注意事项、运动了要提醒经期怎么样、饮食也应该有跟经期相关的提醒」；
 *   ③ 「状态要跟经期有所联系」——状态起伏时可挂到阶段；
 *   ④ 「不是首页每句话都跟经期相关」——只有真实信号出现时才关联，不硬塞。
 *
 * 触发规则（女性）：
 *   · 今日有经期自报 → 分析回放「你记了什么」，建议给阶段适配的一条；
 *   · 状态下滑 → 分析里挂一句阶段联系（可能和…有关），不宣称因果；
 *   · 运动事件 → 建议给阶段运动注意事项；
 *   · 吃饭时段 → 建议给阶段饮食提醒；
 *   · 以上都没有 → 返回 null，首页维持平时文案（不每句都提周期）。
 *
 * 品牌铁律：只用用户自报 + 日历推算阶段，不评分、不做认知反馈、不诊断、不编激素数值、
 * 不做医疗处方；措辞平实，关联一律软化（「可以 / 也许 / 按自己的节奏」）。
 * 纯函数：零 RN / 零 IO，可离线单测。
 */
import {
  FLOW_LABEL, PAIN_LABEL, SYMPTOM_TAGS, MOOD_OPTIONS,
  type PeriodDayLog, type FlowLevel, type PainLevel,
} from '../data/cycleLog';
import type { DayPhase } from './timePhase';
import type { Direction, HomeTopic } from './homeNarrative';

export interface PeriodHomeInput {
  phaseLabel: string | null;
  dayInCycle: number | null;
  todayLog: PeriodDayLog | null;
  male: boolean;
  /** 首页叙事的时段/主题/方向——决定本轮是否触发周期关联（不是每句都提） */
  dayPhase: DayPhase;
  topic: HomeTopic;
  direction: Direction;
  /** 近 3 小时是否有真实运动事件 */
  hasSportEvent: boolean;
}

export interface PeriodHomeLine {
  phase: 'period' | 'follicular' | 'ovulation' | 'luteal' | 'premenstrual';
  dayInCycle: number | null;
  /** 自报事实短语，如「量少、轻微、腰酸」；无记录为 null */
  selfNote: string | null;
  /** 触发原因（用于 QA 核对与签名） */
  reason: 'selfReport' | 'down' | 'sport' | 'meal' | 'phase';
  /** 首页分析文字（≤45 字） */
  analysis: string;
  /** 首页建议胶囊（≤18 字） */
  suggestion: string;
}

const PREMENSTRUAL_FROM_DAY = 24; // 黄体期第 24 天起算「经期快到了」

type Bucket = PeriodHomeLine['phase'];

function bucketOf(label: string | null, dayInCycle: number | null): Bucket | null {
  switch (label) {
    case '经期': return 'period';
    case '卵泡期': return 'follicular';
    case '排卵期': return 'ovulation';
    case '黄体期':
      return dayInCycle != null && dayInCycle >= PREMENSTRUAL_FROM_DAY ? 'premenstrual' : 'luteal';
    default: return null;
  }
}

const PHASE_NAME: Record<Bucket, string> = {
  period: '经期', follicular: '卵泡期', ovulation: '排卵期',
  luteal: '黄体期', premenstrual: '经期前',
};

/** 阶段 → 状态下滑时的平实联系短语（塞进「可能和…有关」，故不带句号、不宣称因果、不诊断） */
const DOWN_HINT: Record<Bucket, string> = {
  period: '经期这几天的起伏',
  follicular: '卵泡期还在慢慢回升',
  ovulation: '排卵期前后的小波动',
  luteal: '黄体期精力收了收',
  premenstrual: '经期快到了的节奏变化',
};
/** 阶段 → 自报回放后接的一句平实背景（完整句，可直接拼接） */
const SELF_TAIL: Record<Bucket, string> = {
  period: '经期这几天，状态起伏是常见的。',
  follicular: '卵泡期状态通常慢慢回升。',
  ovulation: '排卵期前后状态常有小波动。',
  luteal: '黄体期精力常会收一收。',
  premenstrual: '经期快到了，身体节奏会变一变。',
};
/** 阶段 → 运动注意事项（相对强度/类型，不给医疗处方） */
const SPORT_HINT: Record<Bucket, string> = {
  period: '经期挑散步、拉伸这类轻的就好',
  follicular: '卵泡期想加量可以，循序渐进',
  ovulation: '排卵期状态在线，热身要做足',
  luteal: '黄体期中等强度就够，别硬扛',
  premenstrual: '经期前挑轻一些，别硬撑',
};
/** 阶段 → 饮食提醒（平实、非诊断、不编激素值） */
const MEAL_HINT: Record<Bucket, string> = {
  period: '经期这顿按时吃，别空腹太久',
  follicular: '卵泡期照常吃，别饿着',
  ovulation: '排卵期按时吃就好',
  luteal: '黄体期按时吃，别挑太刺激',
  premenstrual: '经期前按时吃，别饿太久',
};
/** 阶段 → 无信号时的中性建议（仅在有自报回放时兜底用） */
const CALM_HINT: Record<Bucket, string> = {
  period: '今天按自己的节奏来就好',
  follicular: '照自己的节奏来就好',
  ovulation: '按平常的节奏来就好',
  luteal: '今天慢一点也没关系',
  premenstrual: '今天给自己留点余量',
};

function selfNoteOf(log: PeriodDayLog | null): string | null {
  if (!log) return null;
  const parts: string[] = [];
  const flow: FlowLevel = log.flow ?? '';
  const pain: PainLevel = log.pain ?? '';
  if (flow) parts.push(FLOW_LABEL[flow]);
  if (pain) parts.push(PAIN_LABEL[pain]);
  for (const key of (log.tags ?? []).slice(0, 2)) {
    const label = SYMPTOM_TAGS.find((t) => t.key === key)?.label;
    if (label) parts.push(label);
  }
  if (log.mood) {
    const label = MOOD_OPTIONS.find((m) => m.key === log.mood)?.label;
    if (label) parts.push(label);
  }
  return parts.filter((p) => p && p !== '未记录').slice(0, 3).join('、') || null;
}

function fit(s: string, max: number): string {
  // 文案均为常量表，超长属于开发期错误；这里只做防御性截断（按完整短句，不切出半词）
  return s.length <= max ? s : s.slice(0, max);
}

export function buildPeriodHomeLine(input: PeriodHomeInput): PeriodHomeLine | null {
  if (input.male) return null; // 男性完全不出现周期内容
  const bucket = bucketOf(input.phaseLabel, input.dayInCycle);
  if (!bucket) return null; // 无经期记录 / 相位未知 → 不硬塞

  const selfNote = selfNoteOf(input.todayLog);
  const name = PHASE_NAME[bucket];
  const dayTxt = input.dayInCycle != null ? `第 ${input.dayInCycle} 天` : '';

  // 触发优先级：自报 > 下滑 > 运动 > 吃饭 > 不触发（不是每句都提周期）
  let reason: PeriodHomeLine['reason'];
  let analysis: string;
  let suggestion: string;

  if (input.todayLog) {
    reason = 'selfReport';
    const lead = dayTxt ? `${name}${dayTxt}，你记了${selfNote ?? '这次的感受'}` : `${name}里，你记了${selfNote ?? '这次的感受'}`;
    // 有自报时，建议按当前场景给阶段适配的一条（运动/饮食优先），否则中性
    if (input.hasSportEvent || input.topic === 'activity') {
      suggestion = SPORT_HINT[bucket];
    } else if (input.topic === 'meal') {
      suggestion = MEAL_HINT[bucket];
    } else {
      suggestion = CALM_HINT[bucket];
    }
    analysis = `${lead}。${SELF_TAIL[bucket]}`;
  } else if (input.direction === 'down') {
    reason = 'down';
    analysis = `这会儿状态往下走，可能和${DOWN_HINT[bucket]}有关。`;
    suggestion = CALM_HINT[bucket];
  } else if (input.hasSportEvent || input.topic === 'activity') {
    reason = 'sport';
    analysis = `刚动了一阵，${SPORT_HINT[bucket]}。`;
    suggestion = SPORT_HINT[bucket];
  } else if (input.topic === 'meal') {
    reason = 'meal';
    analysis = `${MEAL_HINT[bucket]}。`;
    suggestion = MEAL_HINT[bucket];
  } else {
    return null; // 没信号 → 首页维持平时文案
  }

  return {
    phase: bucket,
    dayInCycle: input.dayInCycle,
    selfNote,
    reason,
    analysis: fit(analysis, 45),
    suggestion: fit(suggestion, 18),
  };
}

export default buildPeriodHomeLine;
