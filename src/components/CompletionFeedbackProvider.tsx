/**
 * CompletionFeedbackProvider —— 全局工具完成反馈（撒花 + 完成卡 + 真实指标前后对比）
 *
 * 挂在 App 根（NavigationContainer 内），任何工具页/子组件都能通过 hook 调用：
 *   const fb = useCompletionFeedback();
 *   fb.begin();                       // 开始/进入工具时抓一份真实指标快照
 *   fb.show({ title, subtitle });     // 完成后弹出反馈（撒花+卡片），3.2s 自动收起
 *
 * ★ 品牌口径（2026-11-29 用户拍板）：
 *   1. 只显示戒指真实测到、前后都有值且确实变化的指标；不推测、不编造。
 *   2. 只陈述「从 X 到 Y」的事实 + 温和一句，不打分/评级/排名，不做认知反馈。
 *   3. 无可用对比时只撒花 + 朴素完成语，绝不为凑数显示假数值。
 */
import React, { createContext, useCallback, useContext, useRef, useState } from 'react';
import { View, Text, StyleSheet, TouchableOpacity } from 'react-native';
import Confetti from './Confetti';
import { RingBle } from '../ble/RingBleManager';
import { theme } from '../theme/theme';
import { mm } from '../theme/mindmate';

export type RingLike = {
  curveStatus: { level?: string | null; value?: number | null } | null;
  metrics: { hr: number | null; spo2: number | null; hrv: number | null; rr: number | null; temp: number | null; eda: number | null };
  daily: Record<string, number | null>;
};

export type Snapshot = {
  at: number;
  curveLevel: string | null;
  /** 今日状态分值（0–100）——只展示数值，不贴「偏低/偏高」档位标签 */
  curveValue: number | null;
  metrics: RingLike['metrics'];
  daily: Record<string, number | null>;
};

type ShowArgs = {
  title: string;
  subtitle?: string;
  autoCloseMs?: number;
  /** ★ 2026-11-30：基于用户所写内容的温和回应（模板秒出 + AI 到货无声替换） */
  response?: import('../lib/completionResponse').CompletionResponse;
};

interface Ctx {
  begin: () => void;
  show: (args: ShowArgs) => void;
}
const CompletionCtx = createContext<Ctx>({ begin: () => {}, show: () => {} });

export function useCompletionFeedback(): Ctx {
  return useContext(CompletionCtx);
}

export type Diff = { label: string; before: string; after: string; direction: 'up' | 'down' };

/** 供内联完成卡复用：抓一份戒指当前指标快照 */
export function takeRingSnapshot(): Snapshot | null {
  let r: RingLike | null = null;
  try { r = RingBle.getState() as unknown as RingLike; } catch { r = null; }
  if (!r) return null;
  return {
    at: Date.now(),
    curveLevel: r.curveStatus?.level ?? null,
    curveValue: r.curveStatus?.value ?? null,
    metrics: { ...r.metrics },
    daily: { ...(r.daily ?? {}) },
  };
}

/** 供内联完成卡复用：计算前后真实指标变化（只陈述事实，不评分） */
export function computeRingDiff(snap: Snapshot | null, now: RingLike | null): { diffs: Diff[]; curve: string } {
  return compute(snap, now);
}

const METRIC_DEFS: Array<{ key: keyof RingLike['metrics']; label: string; unit: string }> = [
  { key: 'hr', label: '心率', unit: 'bpm' },
  { key: 'hrv', label: 'HRV', unit: 'ms' },
  { key: 'spo2', label: '血氧', unit: '%' },
  { key: 'rr', label: '呼吸率', unit: '次/分' },
  // ★ 2026-12-03：Veepoo 协议无 EDA 皮肤电导，此值实为皮肤含水量相对读数(1–99)，旧名「皮肤电」不准确，改名如实反映。
  { key: 'eda', label: '皮肤含水量', unit: '' },
];
const GENTLE_LINES = [
  '慢慢来，已经记下了。',
  '此刻的你，值得这点时间。',
  '做完了，就让身体自己慢慢回。',
  '每一笔，都是你在照顾自己。',
];

function compute(snap: Snapshot | null, now: RingLike | null): { diffs: Diff[]; curve: string } {
  if (!snap || !now) return { diffs: [], curve: '' };
  const diffs: Diff[] = [];
  for (const d of METRIC_DEFS) {
    const b = snap.metrics?.[d.key] ?? null;
    const a = now.metrics?.[d.key] ?? null;
    if (b == null || a == null || !Number.isFinite(b) || !Number.isFinite(a)) continue;
    if (Math.abs(a - b) < 1) continue; // 无变化不显示
    diffs.push({
      label: d.label,
      before: String(Math.round(b)), after: String(Math.round(a)),
      direction: a > b ? 'up' : 'down',
    });
  }
  // 压力（daily.stress）
  const bs = snap.daily?.stress ?? null;
  const as = now.daily?.stress ?? null;
  if (bs != null && as != null && Number.isFinite(bs) && Number.isFinite(as) && Math.abs(as - bs) >= 1) {
    diffs.push({ label: '压力', before: String(Math.round(bs)), after: String(Math.round(as)), direction: as > bs ? 'up' : 'down' });
  }
  // ★ 2026-11-30：数值 + 四档等级词（充沛/平稳/偏低/不足）——光给分数看不出好坏，带上等级
  //   等级直接取 curveStatus.level（与首页同一套判定：≥76 充沛 / ≥51 平稳 / ≥26 偏低 / <26 不足）
  const bV = snap.curveValue;
  const aV = now.curveStatus?.value ?? null;
  const bL = snap.curveLevel;
  const aL = now.curveStatus?.level ?? null;
  let curve = '';
  const fmt = (v: number) => String(Math.round(v));
  if (bV != null && aV != null && Number.isFinite(bV) && Number.isFinite(aV) && Math.abs(aV - bV) >= 1) {
    const levels = bL && aL && bL !== aL ? `（${bL} → ${aL}）` : (aL ? `（${aL}）` : '');
    curve = `今日状态 ${fmt(bV)} → ${fmt(aV)}${levels}`;
  } else if (aV != null && Number.isFinite(aV)) {
    curve = `今日状态 ${fmt(aV)}${aL ? ` · ${aL}` : ''}`;
  }
  return { diffs, curve };
}

export default function CompletionFeedbackProvider({ children }: { children: React.ReactNode }) {
  // ★ 关键性能：不订阅 useRingState（每秒2帧会重渲染整个 App 子树）。
  //   改为命令式 RingBle.getState() 在 begin/show 时读快照，Provider 平时零重渲染。
  const snapRef = useRef<Snapshot | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [visible, setVisible] = useState(false);
  const [title, setTitle] = useState('');
  const [subtitle, setSubtitle] = useState('');
  const [diffs, setDiffs] = useState<Diff[]>([]);
  const [curve, setCurve] = useState('');
  const [line, setLine] = useState(GENTLE_LINES[0]);
  const [showClose, setShowClose] = useState(false);
  // 每次 show 递增，AI 回包时比对，防止旧回应覆盖新一轮弹卡
  const showSeq = useRef(0);

  const begin = useCallback(() => {
    let r: RingLike | null = null;
    try { r = RingBle.getState() as unknown as RingLike; } catch { r = null; }
    if (!r) { snapRef.current = null; return; }
    snapRef.current = {
      at: Date.now(),
      curveLevel: r.curveStatus?.level ?? null,
      curveValue: r.curveStatus?.value ?? null,
      metrics: { ...r.metrics },
      daily: { ...(r.daily ?? {}) },
    };
  }, []);

  const show = useCallback((args: ShowArgs) => {
    let r: RingLike | null = null;
    try { r = RingBle.getState() as unknown as RingLike; } catch { r = null; }
    const result = compute(snapRef.current, r);
    const seq = ++showSeq.current;
    setTitle(args.title);
    setSubtitle(args.subtitle ?? '');
    setDiffs(result.diffs);
    setCurve(result.curve);
    if (timerRef.current) clearTimeout(timerRef.current);

    if (args.response) {
      // 模板秒出；内容回应期间卡片不自动消失（AI 15s 内到货无声替换），用户可随时点 ✕ 关闭
      setLine(args.response.fallback);
      setShowClose(true);
      setVisible(true);
      args.response.ai.then((text) => {
        if (showSeq.current !== seq) return; // 已被新一轮 show 覆盖
        if (text) setLine(text);
        // AI 回包后（或超时兜底）给 3.2s 阅读时间再自动收起
        if (timerRef.current) clearTimeout(timerRef.current);
        timerRef.current = setTimeout(() => setVisible(false), 3200);
      });
    } else {
      setLine(GENTLE_LINES[Math.floor(Math.random() * GENTLE_LINES.length)]);
      setShowClose(false);
      setVisible(true);
      timerRef.current = setTimeout(() => setVisible(false), args.autoCloseMs ?? 3200);
    }
  }, []);

  return (
    <CompletionCtx.Provider value={{ begin, show }}>
      {children}
      {visible && (
        <View style={StyleSheet.absoluteFill} pointerEvents="none">
          <Confetti visible duration={2800} count={90} />
          <View style={styles.center}>
            <View style={styles.card} pointerEvents={showClose ? 'box-none' : 'none'}>
              {showClose ? (
                <TouchableOpacity
                  style={styles.closeBtn}
                  onPress={() => { showSeq.current++; if (timerRef.current) clearTimeout(timerRef.current); setVisible(false); }}
                  accessibilityLabel="收起完成卡"
                  hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                >
                  <Text style={styles.closeX}>×</Text>
                </TouchableOpacity>
              ) : null}
              <View style={styles.badge}><Text style={styles.check}>✓</Text></View>
              <Text style={styles.title}>完成 · {title}</Text>
              {subtitle ? <Text style={styles.sub}>{subtitle}</Text> : null}
              {curve ? <Text style={styles.curve}>{curve}</Text> : null}
              {diffs.length > 0 ? (
                <View style={styles.metricBox}>
                  {/* ★ 2026-12-03：补「练习前后」说明；去掉方向好坏色（下降可能正是放松），只陈述前后读数 */}
                  <Text style={styles.metricHint}>练习开始 → 完成时，戒指读数的变化</Text>
                  {diffs.map((d) => (
                    <View key={d.label} style={styles.metricRow}>
                      <Text style={styles.metricLabel}>{d.label}</Text>
                      <Text style={styles.metricArrow}>{d.before} → </Text>
                      <Text style={styles.metricAfter}>{d.after}</Text>
                    </View>
                  ))}
                </View>
              ) : null}
              <Text style={showClose ? styles.responseLine : styles.line}>{line}</Text>
            </View>
          </View>
        </View>
      )}
    </CompletionCtx.Provider>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 32 },
  card: {
    backgroundColor: 'rgba(24,34,58,0.95)', borderRadius: 22,
    paddingVertical: 26, paddingHorizontal: 24, width: '100%', alignItems: 'center',
    borderWidth: 1, borderColor: 'rgba(255,255,255,0.10)',
  },
  badge: {
    width: 52, height: 52, borderRadius: 26, alignItems: 'center', justifyContent: 'center',
    backgroundColor: mm.colors.limeMid, marginBottom: 14,
  },
  check: { color: '#1B2440', fontSize: 28, fontWeight: '700' },
  title: { color: '#FFFFFF', fontSize: theme.fontSize.lg, fontWeight: '600' as any, textAlign: 'center' },
  sub: { color: 'rgba(255,255,255,0.62)', fontSize: 13, marginTop: 6, textAlign: 'center' },
  curve: { color: 'rgba(255,255,255,0.9)', fontSize: 14, marginTop: 12, textAlign: 'center', lineHeight: 21 },
  metricBox: {
    marginTop: 16, width: '100%', paddingVertical: 10, paddingHorizontal: 14,
    backgroundColor: 'rgba(255,255,255,0.06)', borderRadius: 14,
  },
  metricHint: { color: 'rgba(255,255,255,0.5)', fontSize: 11, marginBottom: 4 },
  metricRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 5 },
  metricLabel: { color: 'rgba(255,255,255,0.7)', fontSize: 14, width: 62 },
  metricArrow: { color: 'rgba(255,255,255,0.55)', fontSize: 14, flex: 1 },
  metricAfter: { color: 'rgba(255,255,255,0.9)', fontSize: 15, fontWeight: '600' as any },
  line: { color: 'rgba(255,255,255,0.75)', fontSize: 14, marginTop: 16, textAlign: 'center', lineHeight: 21 },
  // ★ 基于所写内容的回应：视觉上是主角，稍微放大提亮
  responseLine: {
    color: '#F0F7DF', fontSize: 15, marginTop: 18, textAlign: 'center', lineHeight: 24,
    paddingHorizontal: 4, fontWeight: '400' as any,
  },
  closeBtn: { position: 'absolute', top: 8, right: 8, width: 30, height: 30, alignItems: 'center', justifyContent: 'center' },
  closeX: { color: 'rgba(255,255,255,0.55)', fontSize: 22, lineHeight: 24 },
});
