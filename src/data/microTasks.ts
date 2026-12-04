/**
 * microTasks —— 行动页「每日一练」小习惯任务
 * ★ 2026-11-30（用户）：每天给用户推荐一个小任务（学习一个小习惯），
 *   未完成 = 空圈，完成 = 打勾。风格参考「Get your physical card」式勾选卡。
 * 口径：任务要小到随手能完成、平实不鸡汤、不制造打卡压力（Mira 品牌铁律）。
 */
import * as prefs from '../utils/prefs';

export interface MicroTask {
  id: string;
  title: string;
  sub: string;
}

const POOL: MicroTask[] = [
  { id: 'walk5',   title: '饭后走 5 分钟',            sub: '不计数不比配速，楼下转一圈就算。' },
  { id: 'sun5',    title: '早上晒 5 分钟太阳',        sub: '自然光帮身体校准节律，窗帘边站着就行。' },
  { id: 'water1',  title: '醒来先喝一杯水',           sub: '放在床头，睁眼就够得着的位置。' },
  { id: 'breath6', title: '做 6 次 4-2-6 呼吸',       sub: '吸 4 秒、停 2 秒、呼 6 秒，等电梯也能做。' },
  { id: 'phone',   title: '睡前把手机放远一点',       sub: '够不着的位置就好，充电器一起挪过去。' },
  { id: 'praise',  title: '具体地夸一次人',           sub: '夸一件今天真实发生的小事，一句就够。' },
  { id: 'note1',   title: '记一句今天的状态',         sub: '一句话就行：此刻身体和情绪怎么样。' },
  { id: 'eyes5',   title: '午间闭眼歇 5 分钟',        sub: '不用睡着，闭上眼把肩沉下来。' },
  { id: 'nosound', title: '散步十分钟不戴耳机',       sub: '听一听环境本来的声音。' },
  { id: 'good1',   title: '睡前记一件顺利的小事',     sub: '再小也算：今天有一件事是顺的。' },
  { id: 'stretch', title: '起身伸一次懒腰',           sub: '坐满一小时就站起来，手臂举过头顶。' },
  { id: 'eatmind', title: '有一餐专心吃',             sub: '这一餐不看屏幕，尝尝食物本来的味道。' },
];

const DONE_KEY = 'microtask_done'; // 值 = 'yyyy-mm-dd'，当天已完成
const WALK_DONE_KEY = 'walktask_done'; // 值 = 'yyyy-mm-dd'，当天真实走路已达标

/**
 * ★ 2026-12-02（用户）：「饭后走 5 分钟」这类走路任务，没真走不能标已完成。
 * 走路任务不接受点卡面手动打卡，完成只由运动盲盒的真实定位轨迹驱动。
 */
export const WALK_TASK_IDS = new Set(['walk5', 'nosound']);
/** 「饭后走 5 分钟」达标口径：累计距离 ≥ 400m 且用时 ≥ 5 分钟，两个条件同时满足。
 *  静止抖动已被 BlindBox 的 >5m 步进过滤；单靠距离或单靠时间都不算（坐车 5 分钟 ≠ 走了）。 */
export const WALK_DONE_MIN_M = 400;
export const WALK_DONE_MIN_SEC = 300;
export function walkSessionQualifies(meters: number, seconds: number): boolean {
  return meters >= WALK_DONE_MIN_M && seconds >= WALK_DONE_MIN_SEC;
}

/** 当天日期字符串（本地时区） */
export function todayKey(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** ★ 2026-12-04（用户：晚上看到「醒来先喝一杯水」，时间点不对）：
 *  任务按时段分池——早上推晨间任务、晚上推睡前任务，不再全天挂一句「醒来」。
 *  时段内按日期轮换（同一时段恒定，跨天自然换），不打卡、不制造压力。 */
const TIME_BUCKETS: { from: number; to: number; ids: string[] }[] = [
  { from: 5, to: 11, ids: ['water1', 'sun5', 'breath6', 'stretch', 'praise'] },        // 早（醒来后）
  { from: 11, to: 17, ids: ['walk5', 'eyes5', 'eatmind', 'nosound', 'stretch', 'note1'] }, // 午后
  { from: 17, to: 24, ids: ['phone', 'good1', 'note1', 'nosound', 'breath6', 'praise'] },  // 晚（睡前节奏）
  { from: 0, to: 5, ids: ['phone', 'good1', 'note1'] },                                 // 深夜按晚算
];

/** 今日任务：按时段在对应池中按日期轮换 */
export function todayTask(d = new Date()): MicroTask {
  const h = d.getHours();
  const bucket = TIME_BUCKETS.find((b) => h >= b.from && h < b.to) ?? TIME_BUCKETS[2];
  const start = new Date(d.getFullYear(), 0, 0);
  const dayOfYear = Math.floor((d.getTime() - start.getTime()) / 86400000);
  const pool = bucket.ids.map((id) => POOL.find((p) => p.id === id)!);
  return pool[dayOfYear % pool.length];
}

export async function isTodayDone(): Promise<boolean> {
  const v = await prefs.getItem(DONE_KEY);
  return v === todayKey();
}

/** 切换今日完成状态，返回切换后的状态（仅供非走路任务手动打卡使用） */
export async function toggleTodayDone(): Promise<boolean> {
  const done = await isTodayDone();
  await prefs.setItem(DONE_KEY, done ? '' : todayKey());
  return !done;
}

/** 今日是否真实走过（由运动盲盒在累计距离达标后写入） */
export async function isWalkDone(): Promise<boolean> {
  const v = await prefs.getItem(WALK_DONE_KEY);
  return v === todayKey();
}

/** 运动盲盒真实走够距离后写入当天日期（幂等；跨天自然失效） */
export async function markWalkDone(): Promise<void> {
  await prefs.setItem(WALK_DONE_KEY, todayKey());
}
