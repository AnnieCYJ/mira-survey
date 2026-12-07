import React, { useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet, TouchableOpacity } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { theme } from '../theme/theme';
import { mm, pastelFamilyFor } from '../theme/mindmate';
import Card from './Card';
import Icon from './Icon';
import AiAnalysis, { AiResultRow } from './AiAnalysis';
import InfoDot from './InfoDot';
import SleepInfoSheet from './SleepInfoSheet';
import VerdictPill from './VerdictPill';
import { infoKeyFor, verdictFor } from '../lib/metricVerdict';
import { formatClockTime } from '../utils/format';
import type { BasicMetricDef } from '../data/metrics';

/**
 * 纯手动测量类信号卡片（血糖 / 血脂 / 血压 / 梅脱 / ECG / PPG / 压力）。
 * 与 BasicMetricCard 视觉同源、共用 design token，但做减法：
 *  - 去掉趋势图（此类信号无自动数据流，趋势恒为空）
 *  - 数值在左、测量时间在右（带「测量时间」标签）——一眼确认测量是否成功
 *  - 测量按钮全宽置底
 */
interface Props {
  metric: BasicMetricDef;
  /** 是否已收到真实测量值（决定状态标签与按钮文案） */
  live: boolean;
  /** 当前数值（真实值或占位「—」） */
  value: string;
  /** 最近一次测量的时间戳（epoch ms）；用于显示在数值右侧，确认测量成功 */
  measureTime: number | null;
  /** 手动测量回调 */
  onMeasure: () => void;
  /** 点击卡片进入「指标历史详情」全屏页 */
  onPress?: () => void;
  /** ★ 本轮（用户）：AI 分析句 —— 渲染为卡片内底部区块，整张卡为「一张卡」 */
  analysis?: string;
  /** 原始数值，用于按临床标准标正常/异常 */
  numericValue?: number | null;
}

export default function ManualMetricCard({ metric, live, value, measureTime, onMeasure, onPress, analysis, numericValue }: Props) {
  const [measuring, setMeasuring] = useState(false);
  const [infoVisible, setInfoVisible] = useState(false);
  const infoPressed = useRef(false);
  const infoKey = infoKeyFor(metric.key);
  const parsed = parseFloat(value);
  const vd = verdictFor(metric.key, numericValue ?? (Number.isFinite(parsed) ? parsed : null));
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  // 一旦真实测量值回传（live 翻 true），立即结束「测量中」过渡，按钮切回「重新测量」。
  useEffect(() => {
    if (live && measuring) setMeasuring(false);
  }, [live, measuring]);

  // 注意：本地测量处理函数命名为 onPressMeasure，避免遮蔽同名导航 prop onPress。
  const onPressMeasure = () => {
    if (measuring) return;
    setMeasuring(true);
    onMeasure();
    // 当前为「安全重读设备历史」，通常数秒内完成；给一个 6s 安全窗防连点，
    // 真实成功会被上面的 live 监听提前结束。
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setMeasuring(false), 6000);
  };

  const showHint = !live && !measuring && metric.manualHint;
  // v16：数据卡一律白底——pastel 家族只用于图标方块/标签色（soft 底 + deep 图标）
  const fam = pastelFamilyFor(metric.key);

  return (
    <TouchableOpacity
      activeOpacity={onPress ? theme.press.opacity : 1}
      onPress={() => { if (!infoPressed.current) onPress?.(); }}
      disabled={!onPress}
    >
      <Card>
      {/* 顶部：名称 + 状态标签（无按钮，按钮统一置底） */}
      <View style={styles.top}>
        <View style={{ flexDirection: 'row', alignItems: 'center', flexShrink: 1 }}>
          {metric.icon && (
            <View style={[styles.iconSq, { backgroundColor: fam.chipBg }]}>
              <Icon name={metric.icon} size={14} color={fam.fg} />
            </View>
          )}
          <Text style={[styles.name, { color: mm.colors.ink }]}>{metric.name}</Text>
          {infoKey ? (
            <InfoDot onPress={() => { infoPressed.current = true; setInfoVisible(true); setTimeout(() => { infoPressed.current = false; }, 80); }} />
          ) : null}
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: theme.sp(1) }}>
          <View style={[styles.tag, live ? styles.tagLive : styles.tagOff]}>
            <Text style={[styles.tagText, live ? styles.tagTextLive : styles.tagTextOff]}>
              {live ? '已测量' : '待测量'}
            </Text>
          </View>
          <Icon name="chevronRight" size={16} color={mm.colors.inkFaint} />
        </View>
      </View>

      {/* 主区：数值 + 单位（左）｜测量时间（右，带标签）
          ★ 2026-12-07 崩溃修复：valueBox 原 baseline 里混 VerdictPill（View），verdict 出现即触发
          Yoga calculateBaseline fatal。拆两层：valueBox 改 center，数字+单位进内层 baseline 行。 */}
      <View style={styles.mainRow}>
        <View style={styles.valueBox}>
          <View style={styles.valueVals}>
            <Text style={[styles.val, { color: mm.colors.ink }]}>{value}</Text>
            <Text style={styles.unit}>{metric.unit}</Text>
          </View>
          {vd ? <View style={{ marginLeft: theme.sp(1) }}><VerdictPill verdict={vd} /></View> : null}
        </View>
        <View style={styles.timeBox}>
          <Text style={styles.timeLabel}>测量时间</Text>
          <Text style={[styles.timeValue, { color: fam.fg }, !live && styles.timeValueIdle]}>
            {formatClockTime(measureTime)}
          </Text>
        </View>
      </View>

      <Text style={[styles.range, { color: fam.fg }]}>{metric.range}</Text>

      <Text style={styles.note}>{metric.note}</Text>

      {showHint ? (
        <View style={styles.hintBox}>
          <Text style={styles.hintText}>{metric.manualHint}</Text>
        </View>
      ) : null}

      {/* 测量按钮：全宽置底 · v10 统一 lime→粉 渐变 */}
      <TouchableOpacity
        activeOpacity={0.7}
        onPress={onPressMeasure}
        style={[styles.btn, measuring && styles.btnBusy]}
        disabled={measuring}
      >
        <LinearGradient
          colors={[mm.colors.btnGradFrom, mm.colors.btnGradTo]}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={styles.btnGrad}
        >
          <Text style={styles.btnLabel}>
            {measuring ? '测量中…' : live ? '重新测量' : '手动测量'}
          </Text>
        </LinearGradient>
      </TouchableOpacity>
      {analysis ? (
        <View style={styles.analysisInner}>
          <AiAnalysis compact>
            <AiResultRow compact tone="neutral" bodyColor={theme.colors.textBody}>
              {analysis}
            </AiResultRow>
          </AiAnalysis>
        </View>
      ) : null}
      {infoKey ? (
        <SleepInfoSheet
          visible={infoVisible}
          onClose={() => setInfoVisible(false)}
          metric={infoKey}
          valueText={value !== '—' ? `${metric.name} ${value} ${metric.unit}`.trim() : null}
        />
      ) : null}
      </Card>
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  // v10：26px pastel 图标方块（SPEC §5）
  iconSq: {
    width: 26,
    height: 26,
    borderRadius: mm.radius.iconSq,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: theme.sp(1),
  },
  top: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: theme.sp(3),
  },
  name: {
    fontSize: theme.fontSize.card,
    fontWeight: theme.weight.medium,
    color: theme.colors.textTitle,
  },
  tag: {
    paddingHorizontal: theme.sp(2),
    paddingVertical: theme.sp(0.5),
    borderRadius: theme.radius.pill,
  },
  tagLive: { backgroundColor: theme.colors.successSoft },
  tagOff: { backgroundColor: theme.colors.ui.offTrack },
  tagText: {
    fontSize: theme.fontSize.micro,
    fontWeight: theme.weight.semibold,
  },
  tagTextLive: { color: theme.colors.success },
  tagTextOff: { color: theme.colors.textSub },
  mainRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: theme.space.sm,
  },
  // ★ 2026-12-07 崩溃修复：外层 center（VerdictPill View 不能参与 baseline），数字+单位进内层 valueVals baseline
  valueBox: { flexDirection: 'row', alignItems: 'center' },
  valueVals: { flexDirection: 'row', alignItems: 'baseline' },
  val: {
    fontSize: theme.fontSize.h2,
    fontWeight: theme.weight.medium,
    color: theme.colors.textTitle,
  },
  unit: { fontSize: theme.fontSize.xs, color: theme.colors.textSub, marginLeft: theme.sp(2) },
  timeBox: { alignItems: 'flex-end' },
  timeLabel: {
    fontSize: theme.fontSize.micro,
    color: theme.colors.textSub,
    marginBottom: theme.sp(0.5),
  },
  timeValue: {
    fontSize: theme.fontSize.sm,
    fontWeight: theme.weight.semibold,
  },
  timeValueIdle: { color: theme.colors.textSub },
  range: {
    fontSize: theme.fontSize.micro,
    fontWeight: theme.weight.semibold,
    color: theme.colors.accentText,
    marginBottom: theme.space.sm,
  },
  note: {
    fontSize: theme.fontSize.micro,
    lineHeight: theme.fontSize.micro * 1.7,
    color: theme.colors.textSub,
    marginBottom: theme.space.md,
  },
  hintBox: {
    backgroundColor: theme.colors.ui.offTrack,
    borderRadius: theme.radius.md,
    paddingHorizontal: theme.space.sm,
    paddingVertical: theme.space.sm,
    marginBottom: theme.space.md,
  },
  hintText: {
    fontSize: theme.fontSize.micro,
    lineHeight: theme.fontSize.micro * 1.6,
    color: theme.colors.textSub,
  },
  btn: {
    marginTop: theme.space.sm,
    borderRadius: theme.radius.pill,
    overflow: 'hidden',
  },
  btnBusy: { opacity: 0.5 },
  btnGrad: {
    paddingVertical: theme.space.sm,
    alignItems: 'center',
  },
  btnLabel: {
    fontSize: theme.fontSize.sm,
    fontWeight: theme.weight.semibold,
    color: mm.colors.btnTextOnGrad,
  },
  // ★ 本轮（用户）：指标卡 AI 分析 —— 卡片内底部区块（与节律卡同源）
  analysisInner: {
    marginTop: theme.sp(2.5),
    paddingTop: theme.sp(2.5),
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: mm.colors.cardBorder,
  },
});
