/**
 * walkStats —— 运动盲盒「结果页」指标计算与格式化（2026-12-04）。
 *
 * 为什么要单独抽一个模块：
 *   结果页要塞进 8 个指标（距离/用时/配速/速度/心率/步数/热量/状态），
 *   其中一半是算出来的（配速=距离÷用时、速度=距离÷用时）、一半是戒指给的。
 *   写成纯函数 → 可以直接跑单测，不依赖 React、不依赖 BLE、不依赖真机。
 *
 * ★ 数据诚实原则（Mira 铁律）：拿不到的值一律返回 null → UI 显示「—」，
 *   绝不用估算值/默认值填坑。竞品有的「累计爬升/下降/海拔」我们硬件拿不到
 *   （戒指无气压计），因此这三项**整行不渲染**，不占位也不造数。
 */

export type WalkResultPhase = 'arrived' | 'quit';

/** 原始输入：距离/用时来自手机 GPS，心率/步数/热量来自戒指。 */
export interface WalkRaw {
  /** 累计步行距离（米），GPS 实测 */
  distanceM: number;
  /** 用时（秒） */
  elapsedSec: number;
  /** 步行期间戒指心率采样点的均值（bpm）；无采样 → null */
  avgHr: number | null;
  /** 本次行程的戒指步数增量；取不到基线 → null */
  steps: number | null;
  /** 本次行程的戒指活动消耗增量（kcal）；取不到基线 → null */
  kcal: number | null;
  /** 盲盒目标距离（米），用于「走到百分之几」 */
  targetM: number;
  phase: WalkResultPhase;
}

export interface WalkDerived {
  /** 距离（km），保留 2 位 */
  distanceKm: number | null;
  distanceTxt: string;
  distanceUnit: string;
  elapsedTxt: string;
  /** 配速：秒/公里 */
  paceSecPerKm: number | null;
  paceTxt: string | null;
  /** 速度：km/h */
  speedKmh: number | null;
  speedTxt: string | null;
  hrTxt: string | null;
  stepsTxt: string | null;
  kcalTxt: string | null;
  /** 状态：只陈述事实，不做评分 */
  statusTxt: string;
}

/** 秒 → mm:ss（用于用时） */
export function fmtElapsed(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  const mm = String(m).padStart(2, '0');
  const ss = String(r).padStart(2, '0');
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

/**
 * 配速：秒/公里 → "8'42\""（竞品同款英里制格式的公制版）。
 * 超过 1 小时/km 视为无效（几乎没在走），返回 null。
 */
export function fmtPace(secPerKm: number | null): string | null {
  if (secPerKm == null || !Number.isFinite(secPerKm) || secPerKm <= 0) return null;
  const s = Math.round(secPerKm);
  if (s >= 3600) return null;
  return `${Math.floor(s / 60)}'${String(s % 60).padStart(2, '0')}"`;
}

/** 速度：km/h，2 位小数；异常 → null */
export function fmtSpeed(kmh: number | null): string | null {
  if (kmh == null || !Number.isFinite(kmh) || kmh <= 0) return null;
  return kmh.toFixed(2);
}

/**
 * 状态文案：只陈述事实，不给「好/差」评价（不做认知反馈、不做评分）。
 *  - 走到了 → 「走到了」
 *  - 没走到 → 「走到 62%」（有目标距离时）
 */
export function walkStatusText(phase: WalkResultPhase, walkedM: number, targetM: number): string {
  if (phase === 'arrived') return '走到了';
  if (targetM > 0 && walkedM > 0) {
    const pct = Math.min(100, Math.round((walkedM / targetM) * 100));
    if (pct > 0) return `走到 ${pct}%`;
  }
  return '没走到';
}

/** 整数格式化；null → null（UI 显示「—」） */
function fmtInt(v: number | null): string | null {
  if (v == null || !Number.isFinite(v)) return null;
  return String(Math.round(v));
}

/**
 * 主计算：把原始输入变成结果页要显示的 8 个指标。
 *
 * 配速与速度都用**同一段**距离与时间，两者的关系恒为 pace = 3600 / speed，
 * 互为校验（UI 里二者同屏，数值对不上立刻能看出来）。
 */
export function deriveWalkMetrics(raw: WalkRaw): WalkDerived {
  const distanceM = Number.isFinite(raw.distanceM) ? Math.max(0, raw.distanceM) : 0;
  const elapsedSec = Number.isFinite(raw.elapsedSec) ? Math.max(0, raw.elapsedSec) : 0;
  const distanceKm = distanceM >= 1000 ? distanceM / 1000 : null;

  // 距离不足 10m 或用时不足 30s 时，配速/速度没有意义 → 不给数
  const meaningful = distanceM >= 10 && elapsedSec >= 30;
  const paceSecPerKm = meaningful ? (elapsedSec / distanceM) * 1000 : null;
  const speedKmh = meaningful ? distanceM / 1000 / (elapsedSec / 3600) : null;

  const hrOk = raw.avgHr != null && Number.isFinite(raw.avgHr) && raw.avgHr >= 30 && raw.avgHr <= 210;
  const stepsOk = raw.steps != null && Number.isFinite(raw.steps) && raw.steps > 0;
  const kcalOk = raw.kcal != null && Number.isFinite(raw.kcal) && raw.kcal > 0;

  return {
    distanceKm,
    distanceTxt: distanceM >= 1000 ? distanceKm!.toFixed(2) : String(Math.round(distanceM)),
    distanceUnit: distanceM >= 1000 ? 'km 已走' : 'm 已走',
    elapsedTxt: fmtElapsed(elapsedSec),
    paceSecPerKm,
    paceTxt: fmtPace(paceSecPerKm),
    speedKmh,
    speedTxt: fmtSpeed(speedKmh),
    hrTxt: hrOk ? String(Math.round(raw.avgHr!)) : null,
    stepsTxt: stepsOk ? fmtInt(raw.steps) : null,
    kcalTxt: kcalOk ? fmtInt(raw.kcal) : null,
    statusTxt: walkStatusText(raw.phase, distanceM, raw.targetM),
  };
}

/**
 * 戒指活动量快照：取「当日累计步数 / 活动消耗 / 距离」。
 * 优先用 stepDaily（原生 backfill 归档，当日完整），退回 ring.daily（最新扩展指标值）。
 * 两个都拿不到 → null（不猜）。
 */
export function ringActivitySnapshot(
  ring: {
    stepDaily?: Record<string, { steps: number; distance: number; calorie: number }>;
    daily?: Record<string, number | null>;
  } | null,
  dayKey: string,
): { steps: number | null; kcal: number | null; distanceKm: number | null } {
  if (!ring) return { steps: null, kcal: null, distanceKm: null };
  const sd = ring.stepDaily?.[dayKey];
  const daily = ring.daily ?? {};
  const pick = (a: number | null | undefined, b: number | null | undefined): number | null => {
    if (a != null && Number.isFinite(a)) return a;
    if (b != null && Number.isFinite(b)) return b;
    return null;
  };
  return {
    steps: pick(sd?.steps, daily.steps ?? null),
    kcal: pick(sd?.calorie, daily.calorie ?? null),
    distanceKm: pick(sd?.distance, daily.distance ?? null),
  };
}

/**
 * 差值结算：本次行程的步数 / 热量增量。
 * 基线缺失或差值为负（跨天/设备重置）→ null，不展示假 0。
 */
export function diffActivity(
  base: { steps: number | null; kcal: number | null } | null,
  now: { steps: number | null; kcal: number | null },
): { steps: number | null; kcal: number | null } {
  if (!base) return { steps: null, kcal: null };
  const d = (a: number | null, b: number | null): number | null => {
    if (a == null || b == null) return null;
    const v = b - a;
    return v > 0 ? Math.round(v) : null;
  };
  return { steps: d(base.steps, now.steps), kcal: d(base.kcal, now.kcal) };
}

/** 心率采样均值：至少 2 个采样点才给值（1 个点当噪声处理） */
export function avgHrOf(samples: number[]): number | null {
  const valid = samples.filter((s) => Number.isFinite(s) && s >= 30 && s <= 210);
  if (valid.length < 2) return null;
  return Math.round(valid.reduce((a, b) => a + b, 0) / valid.length);
}

/** 本地日期 key（YYYY-MM-DD，补零），与 RingBleManager.dayKeyOf 同口径 */
export function walkDayKey(ts: number): string {
  const d = new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
