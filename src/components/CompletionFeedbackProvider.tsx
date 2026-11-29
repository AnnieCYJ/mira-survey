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
import { View, Text, StyleSheet } from 'react-native';
import Confetti from './Confetti';
import { RingBle } from '../ble/RingBleManager';
import { theme } from '../theme/theme';
import { mm } from '../theme/mindmate';

type RingLike = {
  curveStatus: { level?: string | null; value?: number | null } | null;
  metrics: { hr: number | null; spo2: number | null; hrv: number | null; rr: number | null; temp: number | null; eda: number | null };
  daily: Record<string, number | null>;
};

type Snapshot = {
  at: number;
  curveLevel: string | null;
  metrics: RingLike['metrics'];
  daily: Record<string, number | null>;
};

type ShowArgs = { title: string; subtitle?: string; autoCloseMs?: number };

interface Ctx {
  begin: () => void;
  show: (args: ShowArgs) => void;
}
const CompletionCtx = createContext<Ctx>({ begin: () => {}, show: () => {} });

export function useCompletionFeedback(): Ctx {
  return useContext(CompletionCtx);
}

type Diff = { label: string; before: string; after: string; direction: 'up' | 'down' };

const METRIC_DEFS: Array<{ key: keyof RingLike['metrics']; label: string; unit: string }> = [
  { key: 'hr', label: '心率', unit: 'bpm' },
  { key: 'hrv', label: 'HRV', unit: 'ms' },
  { key: 'spo2', label: '血氧', unit: '%' },
  { key: 'rr', label: '呼吸率', unit: '次/分' },
  { key: 'eda', label: '皮肤电', unit: '' },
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
  const bL = snap.curveLevel;
  const aL = now.curveStatus?.level ?? null;
  let curve = '';
  if (bL && aL && bL !== aL) curve = `状态从「${bL}」到了「${aL}」。`;
  else if (aL) curve = `当下还是「${aL}」，慢慢来。`;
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

  const begin = useCallback(() => {
    let r: RingLike | null = null;
    try { r = RingBle.getState() as unknown as RingLike; } catch { r = null; }
    if (!r) { snapRef.current = null; return; }
    snapRef.current = {
      at: Date.now(),
      curveLevel: r.curveStatus?.level ?? null,
      metrics: { ...r.metrics },
      daily: { ...(r.daily ?? {}) },
    };
  }, []);

  const show = useCallback((args: ShowArgs) => {
    let r: RingLike | null = null;
    try { r = RingBle.getState() as unknown as RingLike; } catch { r = null; }
    const result = compute(snapRef.current, r);
    setTitle(args.title);
    setSubtitle(args.subtitle ?? '');
    setDiffs(result.diffs);
    setCurve(result.curve);
    setLine(GENTLE_LINES[Math.floor(Math.random() * GENTLE_LINES.length)]);
    setVisible(true);
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => setVisible(false), args.autoCloseMs ?? 3200);
  }, []);

  return (
    <CompletionCtx.Provider value={{ begin, show }}>
      {children}
      {visible && (
        <View style={StyleSheet.absoluteFill} pointerEvents="none">
          <Confetti visible duration={2800} count={90} />
          <View style={styles.center}>
            <View style={styles.card}>
              <View style={styles.badge}><Text style={styles.check}>✓</Text></View>
              <Text style={styles.title}>完成 · {title}</Text>
              {subtitle ? <Text style={styles.sub}>{subtitle}</Text> : null}
              {curve ? <Text style={styles.curve}>{curve}</Text> : null}
              {diffs.length > 0 ? (
                <View style={styles.metricBox}>
                  {diffs.map((d) => (
                    <View key={d.label} style={styles.metricRow}>
                      <Text style={styles.metricLabel}>{d.label}</Text>
                      <Text style={styles.metricArrow}>{d.before} → </Text>
                      <Text style={[styles.metricAfter, d.direction === 'down' && styles.metricDown]}>{d.after}</Text>
                    </View>
                  ))}
                </View>
              ) : null}
              <Text style={styles.line}>{line}</Text>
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
  metricRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 5 },
  metricLabel: { color: 'rgba(255,255,255,0.7)', fontSize: 14, width: 62 },
  metricArrow: { color: 'rgba(255,255,255,0.55)', fontSize: 14, flex: 1 },
  metricAfter: { color: '#C9E88A', fontSize: 15, fontWeight: '600' as any },
  metricDown: { color: '#F2B8D0' },
  line: { color: 'rgba(255,255,255,0.75)', fontSize: 14, marginTop: 16, textAlign: 'center', lineHeight: 21 },
});
