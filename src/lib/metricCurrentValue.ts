/**
 * metricCurrentValue.ts —— 「当前值」单一真相源
 *
 * ★ 2026-12-07（用户实锤「HRV 外卡 59ms、点进详情 Hero 169ms，为什么不一样」）：
 *   此前洞察页基础指标卡读 ring.metrics → ring.daily → 本地缓存（过生理闸门），
 *   而详情页 Hero 读 buildHistorySeries 的 series.latest（healthStore 全天序列最后一个
 *   采样点，经 Kalman 滤波）。同一指标两条链 → 同屏可见 59 / 169 / 趋势图峰值≈90 三个数字。
 *   本模块把洞察卡那套「权威取值」抽成唯一真相源，两处共用：
 *
 *     resolveMetricCurrentValue()  →  实时 ring.metrics → 当日 ring.daily → 本地缓存末点
 *                                      每一级都过 saneMetricValue() 生理闸门
 *
 *   详情页只在同一台设备 isBaseLayout + 日视图 + 实时类指标下用它覆盖 heroVal；
 *   PRO_UI（HK18 全量版）仍走原 series.latest，一个像素都不动。
 *
 * ⚠ 闸门必须与 InsightScreen 原内联 sane() 逐条一致：
 *   hr 30–220 / spo2 50–100 / temp（saneBodyTemp + BASE_UI ≤38.5）
 *   / hrv (0,300] / eda 0–99 / bpSys 50–280 / bpDia 30–180。
 */
import { saneBodyTemp } from '../data/ringDataIsolation';

/** 与洞察卡 sane() 完全一致的输入闸门。未登记指标一律放行。 */
export function saneMetricValue(
  key: string,
  v: number | null | undefined,
  deviceModelId?: string,
): boolean {
  if (typeof v !== 'number' || !Number.isFinite(v)) return false;
  if (key === 'hr') return v >= 30 && v <= 220;
  if (key === 'spo2') return v >= 50 && v <= 100;
  if (key === 'temp') {
    const t = saneBodyTemp(v);
    return t != null && (deviceModelId !== 'BASE_UI' || t <= 38.5);
  }
  if (key === 'hrv') return v > 0 && v <= 300;
  if (key === 'eda') return v >= 0 && v <= 99;
  if (key === 'bpSys') return v >= 50 && v <= 280;
  if (key === 'bpDia') return v >= 30 && v <= 180;
  return true;
}

/**
 * 允许传入 RingMetrics（具名字段、无 string 索引签名）或普通字典。
 * 内部统一转成 Record 再取值，避免调用方到处写 as unknown as。
 */
type NumericBag = Record<string, number | null | undefined>;
const asBag = (v: unknown): NumericBag | null =>
  v != null && typeof v === 'object' ? (v as NumericBag) : null;

export interface CurrentValueInput {
  key: string;
  /** ring.metrics（原生实时流） */
  metrics: unknown;
  /** ring.daily（当前戒指云端按天回读） */
  daily: unknown;
  /** ring.lastUpdated（实时值时间戳） */
  lastUpdated?: Record<string, number | null> | null;
  /** 是否实时类指标（BASIC_METRICS 的 key 均为实时类） */
  isRealtime: boolean;
  /** 蓝牙数据是否陈旧（curveStatus.dataStale） */
  dataStale?: boolean;
  /** 机型 id；BASE_UI 的体温额外要求 ≤38.5℃ */
  deviceModelId?: string;
  /** 本地缓存末点 { v, t }，洞察卡由 getCachedHist 提供 */
  cacheLast?: { v: number; t: number } | null;
  /** 缓存末点时间（getCachedLastT），用于非实时类的更新时间 */
  cacheLastT?: number | null;
}

export interface CurrentValueResult {
  /** 权威当前值；null = 没有任何可信读数（不编数字） */
  value: number | null;
  /** 更新时间戳（已钳到当前时刻，不显示未来时间） */
  updatedAt: number | null;
  /** 是否来自「按天日均值」，用于卡片标注来源 */
  fromDaily: boolean;
}

/**
 * 洞察卡 / 详情页 Hero 共用的「当前值」解析器。
 * 取值顺序与洞察卡 renderBasicsCard 完全一致：
 *   实时类：metrics（未 stale）→ daily → 本地缓存
 *   非实时类：daily → 本地缓存
 * 每一级都过 saneMetricValue；时间戳一律 min(raw, Date.now())，不显示未来时间。
 */
export function resolveMetricCurrentValue(input: CurrentValueInput): CurrentValueResult {
  const {
    key, lastUpdated, isRealtime, dataStale,
    deviceModelId, cacheLast, cacheLastT,
  } = input;
  const metrics = asBag(input.metrics);
  const daily = asBag(input.daily);
  const sane = (v: number | null | undefined) => saneMetricValue(key, v, deviceModelId);

  let value: number | null = null;
  let rawUpdatedAt: number | null = null;
  let fromDaily = false;

  if (isRealtime) {
    const rt = metrics?.[key] ?? null;
    if (!dataStale && sane(rt)) {
      value = rt as number;
      rawUpdatedAt = lastUpdated?.[key] ?? null;
    } else {
      const dv = daily?.[key] ?? null;
      if (sane(dv)) {
        value = dv as number;
        rawUpdatedAt = cacheLast?.t ?? cacheLastT ?? null;
        fromDaily = rawUpdatedAt == null;
      } else if (cacheLast && sane(cacheLast.v)) {
        value = cacheLast.v;
        rawUpdatedAt = cacheLast.t;
      } else {
        rawUpdatedAt = lastUpdated?.[key] ?? null;
      }
    }
  } else {
    const dv = daily?.[key] ?? null;
    if (sane(dv)) {
      value = dv as number;
      rawUpdatedAt = cacheLastT ?? null;
      fromDaily = rawUpdatedAt == null;
    } else if (cacheLast && sane(cacheLast.v)) {
      value = cacheLast.v;
      rawUpdatedAt = cacheLast.t;
    } else {
      rawUpdatedAt = cacheLastT ?? null;
    }
  }

  const updatedAt = rawUpdatedAt != null ? Math.min(rawUpdatedAt, Date.now()) : null;
  return { value, updatedAt, fromDaily };
}
