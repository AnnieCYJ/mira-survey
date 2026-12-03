/**
 * InlineCompletionCard —— 情绪练习写完后的「内联回应卡」
 *
 * ★ 2026-11-30 用户拍板：回应不做弹窗（弹窗 3.2s 自动收起，用户没看完就没了），
 *   改为写完就留在练习页里、写在内容的下方，用户自己决定是否收起。
 *
 * 行为：
 *   · 模板回应秒出（completionResponse.fallback），端侧 AI 到货无声替换（不闪不跳）；
 *   · 无自动消失定时器 —— 卡片一直在，直到用户点「收起」；
 *   · 口径与全局完成卡一致：只陈述真实指标变化，不评分/不诊断/不下结论；
 *   · 组件卸载（用户收起）后 AI 回包不再 setState，避免内存泄漏告警。
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, StyleSheet, TouchableOpacity } from 'react-native';
import { RingBle } from '../ble/RingBleManager';
import { completionResponse, type CompletionResponse } from '../lib/completionResponse';
import { computeRingDiff, takeRingSnapshot, type Snapshot, type RingLike } from './CompletionFeedbackProvider';
import { theme } from '../theme/theme';
import { mm } from '../theme/mindmate';

type Props = {
  kind: string;
  title: string;
  content?: string;
  /** 练习开始时抓的指标快照；不传则现场抓（无对比则不显示指标区） */
  snapshot?: Snapshot | null;
  onClose: () => void;
};

export default function InlineCompletionCard({ kind, title, content, snapshot, onClose }: Props) {
  const respRef = useRef<CompletionResponse | null>(null);
  if (!respRef.current) respRef.current = completionResponse(kind, content);
  const [line, setLine] = useState(respRef.current.fallback);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    const resp = respRef.current;
    if (resp) resp.ai.then((t) => { if (mounted.current && t) setLine(t); });
    return () => { mounted.current = false; };
  }, []);

  // 真实指标对比：只在前后都有值且确实变化时才显示（与全局完成卡同一口径）
  const diffInfo = useMemo(() => {
    const snap = snapshot ?? takeRingSnapshot();
    let now: RingLike | null = null;
    try { now = RingBle.getState() as unknown as RingLike; } catch { now = null; }
    return computeRingDiff(snap, now);
  }, [snapshot]);

  return (
    <View style={ic.wrap}>
      <View style={ic.badge}><Text style={ic.check}>✓</Text></View>
      <Text style={ic.title}>{title}</Text>

      {/* 基于所写内容的温和回应：视觉主角，留白放大，不自动消失 */}
      <View style={ic.responseBox}>
        <Text style={ic.response}>{line}</Text>
      </View>

      {diffInfo.curve ? <Text style={ic.curve}>{diffInfo.curve}</Text> : null}
      {diffInfo.diffs.length > 0 ? (
        <View style={ic.metricBox}>
          {/* ★ 2026-12-03：补「练习前后」说明；去掉方向好坏色，只陈述前后读数 */}
          <Text style={ic.metricHint}>练习开始 → 完成时，戒指读数的变化</Text>
          {diffInfo.diffs.map((d) => (
            <View key={d.label} style={ic.metricRow}>
              <Text style={ic.metricLabel}>{d.label}</Text>
              <Text style={ic.metricArrow}>{d.before} → </Text>
              <Text style={ic.metricAfter}>{d.after}</Text>
            </View>
          ))}
        </View>
      ) : null}

      <TouchableOpacity
        activeOpacity={0.7}
        style={ic.closeBtn}
        onPress={onClose}
        accessibilityRole="button"
        accessibilityLabel="收起"
      >
        <Text style={ic.closeText}>收起</Text>
      </TouchableOpacity>
    </View>
  );
}

const ic = StyleSheet.create({
  wrap: {
    backgroundColor: 'rgba(157,138,240,0.10)',
    borderWidth: 1, borderColor: 'rgba(199,185,242,0.5)',
    borderRadius: theme.radius.card, padding: theme.space.cardPadCompact,
    marginTop: theme.sp(3), marginBottom: theme.sp(2), alignItems: 'center',
  },
  badge: {
    width: theme.sp(8), height: theme.sp(8), borderRadius: theme.radius.pill,
    backgroundColor: mm.colors.limeMid, alignItems: 'center', justifyContent: 'center',
  },
  check: { color: '#1B2440', fontSize: theme.fs(22), fontWeight: '700' as never },
  kicker: { fontSize: theme.fontSize.micro, color: mm.colors.purpleDeep, marginTop: theme.sp(1.5) },
  title: { fontSize: theme.fontSize.sm, fontWeight: theme.weight.semibold as never, color: mm.colors.ink, marginTop: theme.sp(0.5), textAlign: 'center' },
  responseBox: { width: '100%', marginTop: theme.sp(2.5), paddingHorizontal: theme.sp(2) },
  response: { fontSize: theme.fontSize.card, lineHeight: theme.fs(24), color: mm.colors.ink, textAlign: 'center' },
  curve: { fontSize: theme.fontSize.xs, lineHeight: theme.fs(19), color: mm.colors.inkSoft, textAlign: 'center', marginTop: theme.sp(2) },
  metricBox: {
    marginTop: theme.sp(2), width: '100%', paddingVertical: theme.sp(1.5), paddingHorizontal: theme.sp(2.5),
    backgroundColor: 'rgba(255,255,255,0.06)', borderRadius: theme.radius.md,
  },
  metricHint: { fontSize: theme.fontSize.micro, color: mm.colors.inkFaint, marginBottom: theme.sp(0.8) },
  metricRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: theme.sp(0.8) },
  metricLabel: { color: mm.colors.inkSoft, fontSize: theme.fontSize.xs, width: 62 },
  metricArrow: { color: mm.colors.inkFaint, fontSize: theme.fontSize.xs, flex: 1 },
  metricAfter: { color: mm.colors.ink, fontSize: theme.fontSize.sm, fontWeight: theme.weight.semibold as never },
  hint: { fontSize: theme.fontSize.micro, lineHeight: theme.fs(16), color: mm.colors.inkFaint, textAlign: 'center', marginTop: theme.sp(2.5), paddingHorizontal: theme.sp(2) },
  closeBtn: {
    marginTop: theme.sp(2.5), borderRadius: theme.radius.pill,
    paddingHorizontal: theme.sp(7), paddingVertical: theme.sp(1.8),
    backgroundColor: theme.colors.cardBg, borderWidth: 1, borderColor: theme.colors.cardBorder,
  },
  closeText: { fontSize: theme.fontSize.sm, fontWeight: theme.weight.medium as never, color: mm.colors.inkSoft },
});
