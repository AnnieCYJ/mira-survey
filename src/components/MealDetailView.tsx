import React, { useState } from 'react';
import { View, Text, StyleSheet, ScrollView, TouchableOpacity, Image, Alert } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import Svg, { Circle } from 'react-native-svg';
import { theme } from '../theme/theme';
import { mm } from '../theme/mindmate';
import Icon from './Icon';
import { sumMacros, macroCals, type FoodLog, type MealItem } from '../lib/foodAi';
import { mealNameOfTs, stripLeadingEmoji } from '../lib/foodLibrary';

/**
 * MealDetailView — 餐次详情（2026-12-04 饮食改版新增，参考「卡路里追踪 App」餐次详情形态）：
 * 大图头（拍照记录用真实照片 / 手动记录用 emoji 玻璃格）→ 餐次类型 → 菜名 → 合计 kcal
 * → 三大营养素环（占当日目标的百分比）→ 成分逐项拆解 → 底部「删除这一餐」（带确认）。
 * 只读页：已入库的记录不做就地改写，改数走「餐食分析卡」的既有路径。
 */

/** 详情页目标（克数/kcal，来自 FoodScanScreen 的 PhaseNutritionTarget 摘平） */
export interface MealDetailTarget {
  kcal: number;
  proteinG: number;
  carbsG: number;
  fatG: number;
}

const RING = 34;      // 环直径
const RING_STROKE = 4;
const RING_R = (RING - RING_STROKE) / 2;
const RING_C = 2 * Math.PI * RING_R;

function MacroRing({ pct, color }: { pct: number; color: string }) {
  const p = Math.max(0, Math.min(100, pct));
  return (
    <Svg width={RING} height={RING}>
      <Circle cx={RING / 2} cy={RING / 2} r={RING_R} stroke="rgba(255,255,255,0.14)" strokeWidth={RING_STROKE} fill="none" />
      {p > 0 ? (
        <Circle
          cx={RING / 2} cy={RING / 2} r={RING_R}
          stroke={color} strokeWidth={RING_STROKE} fill="none" strokeLinecap="round"
          strokeDasharray={`${(RING_C * p) / 100} ${RING_C}`} strokeDashoffset={RING_C / 4}
        />
      ) : null}
    </Svg>
  );
}

export default function MealDetailView({ log, target, onBack, onDelete }: {
  log: FoodLog;
  target: MealDetailTarget;
  onBack: () => void;
  onDelete: (id: string) => void;
}) {
  const [photoFailed, setPhotoFailed] = useState(false);
  const macros = sumMacros(log.items);
  const mealName = mealNameOfTs(log.ts);
  const first = log.items[0] ? stripLeadingEmoji(log.items[0].name) : '记录';
  const title = log.items.length === 1 ? first : `${first} 等 ${log.items.length} 项`;
  const emoji = log.items[0]?.name.match(/^([^\u4e00-\u9fa5A-Za-z0-9·]+)/)?.[1] ?? '🍽';
  const hhmm = new Date(log.ts).toTimeString().slice(0, 5);

  const rings: Array<{ label: string; got: number; goal: number; color: string }> = [
    { label: '碳水', got: macros.carbs, goal: target.carbsG, color: mm.colors.honeyCore },
    { label: '蛋白质', got: macros.protein, goal: target.proteinG, color: mm.colors.skyCore },
    { label: '脂肪', got: macros.fat, goal: target.fatG, color: mm.colors.limeMid },
  ];

  const confirmDelete = () => {
    Alert.alert('删除这一餐？', `${mealName} · ${title} · ${log.totalKcal} kcal`, [
      { text: '取消', style: 'cancel' },
      { text: '删除', style: 'destructive', onPress: () => onDelete(log.id) },
    ]);
  };

  return (
    <View style={md.page}>
      <ScrollView style={md.scroll} contentContainerStyle={md.scrollContent} showsVerticalScrollIndicator={false} bounces>
        {/* 大图头 */}
        <View style={md.hero}>
          {log.photoUri && !photoFailed ? (
            <Image source={{ uri: log.photoUri }} style={md.heroPhoto} resizeMode="cover" onError={() => setPhotoFailed(true)} />
          ) : (
            <View style={[md.heroPhoto, md.heroTile]}>
              <Text style={md.heroEmoji}>{emoji}</Text>
            </View>
          )}
          <LinearGradient
            colors={['rgba(10,41,79,0.72)', 'rgba(10,41,79,0.05)', 'rgba(10,41,79,0.90)']}
            locations={[0, 0.4, 1]}
            style={StyleSheet.absoluteFill}
          />
          <View style={md.heroBar}>
            <TouchableOpacity style={md.heroBtn} onPress={onBack} accessibilityRole="button" accessibilityLabel="返回" hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
              <View style={md.heroBtnCircle}>
                <Icon name="back" size={theme.fontSize.body} color="#FFFFFF" strokeWidth={2.2} />
              </View>
            </TouchableOpacity>
          </View>
          <View style={md.heroType} pointerEvents="none">
            <Text style={md.heroTypeL}>餐次</Text>
            <Text style={md.heroTypeR}>{mealName}</Text>
          </View>
        </View>

        {/* 菜名 + 合计 + 三环 */}
        <View style={md.card}>
          <Text style={md.dishName} numberOfLines={2}>{title}</Text>
          <Text style={md.dishSub}>{mealName} · {hhmm} 记录 · {log.source === 'ai' ? '拍照识别' : '手动选择'}</Text>
          <View style={md.serving}>
            <Text style={md.servingL}>{log.items.length} 项</Text>
            <Text style={md.servingR}>{log.totalKcal} kcal</Text>
          </View>
          <View style={md.rings}>
            {rings.map((r) => {
              const pct = r.goal > 0 ? Math.round((r.got / r.goal) * 100) : 0;
              return (
                <View key={r.label} style={md.ringCell}>
                  <MacroRing pct={pct} color={r.color} />
                  <Text style={md.ringVal}>{Math.round(r.got)}<Text style={md.ringUnit}>g</Text></Text>
                  <Text style={md.ringLabel}>{r.label} / {Math.round(r.goal)}g</Text>
                </View>
              );
            })}
          </View>
          <Text style={md.ringHint}>环 = 这一餐占当日目标的比例</Text>
        </View>

        {/* 成分逐项 */}
        <View style={md.card}>
          <View style={md.ingHead}>
            <Text style={md.ingHeadTitle}>成分</Text>
            <Text style={md.ingHeadSub}>{log.items.length} 项 · 合计 {log.totalKcal} kcal</Text>
          </View>
          {log.items.map((it: MealItem, i: number) => {
            const hasMacro = (it.protein ?? 0) > 0 || (it.carbs ?? 0) > 0 || (it.fat ?? 0) > 0;
            return (
              <View key={`${it.name}-${i}`} style={[md.ing, i > 0 && md.ingSep]}>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={md.ingName} numberOfLines={1}>{stripLeadingEmoji(it.name)}</Text>
                  <Text style={md.ingPortion}>{it.portion || '1 份'}</Text>
                </View>
                <Text style={md.ingKcal}>{it.kcal} kcal</Text>
                {hasMacro ? (
                  <View style={md.ingMini}>
                    <Text style={md.ingMiniChip}>碳水 {Math.round(it.carbs ?? 0)}g</Text>
                    <Text style={md.ingMiniChip}>蛋白 {Math.round(it.protein ?? 0)}g</Text>
                    <Text style={md.ingMiniChip}>脂肪 {Math.round(it.fat ?? 0)}g</Text>
                  </View>
                ) : null}
              </View>
            );
          })}
        </View>

        {/* 删除（带确认，与列表行删除同语义） */}
        <TouchableOpacity activeOpacity={0.7} style={md.deleteBtn} onPress={confirmDelete} accessibilityRole="button" accessibilityLabel="删除这一餐">
          <Text style={md.deleteText}>删除这一餐</Text>
        </TouchableOpacity>
      </ScrollView>
    </View>
  );
}

const md = StyleSheet.create({
  page: { flex: 1, width: '100%' },
  scroll: { flex: 1, width: '100%' },
  scrollContent: { paddingBottom: theme.sp(6) },
  hero: { height: theme.sp(70), marginHorizontal: -theme.space.screen, marginBottom: theme.space.md },
  heroPhoto: { width: '100%', height: '100%' },
  heroTile: { alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(255,255,255,0.10)' },
  heroEmoji: { fontSize: theme.fs(64) },
  heroBar: { position: 'absolute', top: theme.sp(2.5), left: theme.space.screen + theme.sp(3), right: theme.space.screen + theme.sp(3) },
  heroBtn: { flexDirection: 'row', alignItems: 'center' },
  heroBtnCircle: {
    width: theme.sp(9), height: theme.sp(9), borderRadius: theme.radius.pill,
    alignItems: 'center', justifyContent: 'center',
    backgroundColor: 'rgba(255,255,255,0.14)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.22)',
  },
  /* hero 是负 margin 全出血 → 内层文字留出与页面同宽的边距（D-02：贴屏边被裁） */
  heroType: { position: 'absolute', left: theme.space.screen + theme.sp(4.5), right: theme.space.screen + theme.sp(4.5), bottom: theme.sp(4), flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between' },
  heroTypeL: { fontSize: theme.fontSize.sm, color: 'rgba(255,255,255,0.92)' },
  heroTypeR: { fontSize: theme.fontSize.body, fontWeight: theme.weight.semibold as never, color: '#FFFFFF' },
  card: {
    backgroundColor: theme.colors.cardBg, borderWidth: 1, borderColor: theme.colors.cardBorder,
    borderRadius: mm.radius.card, padding: theme.space.cardPadCompact, marginBottom: theme.space.md,
  },
  dishName: { fontSize: theme.fontSize.lg, fontWeight: theme.weight.semibold as never, color: mm.colors.ink, letterSpacing: -0.2 },
  dishSub: { fontSize: theme.fontSize.xs, color: mm.colors.inkFaint, marginTop: theme.sp(1) },
  serving: {
    flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between',
    marginTop: theme.sp(3), paddingTop: theme.sp(3), borderTopWidth: 1, borderTopColor: theme.colors.ui.borderSoft,
  },
  servingL: { fontSize: theme.fontSize.sm, color: mm.colors.inkSoft },
  servingR: { fontSize: theme.fontSize.body, fontWeight: theme.weight.semibold as never, color: mm.colors.honeyCore },
  rings: { flexDirection: 'row', gap: theme.sp(2), marginTop: theme.sp(3.5) },
  ringCell: {
    flex: 1, minWidth: 0, borderRadius: theme.sp(3.5), alignItems: 'center', paddingVertical: theme.sp(2.5),
    backgroundColor: mm.colors.emptyFill, borderWidth: 1, borderColor: theme.colors.ui.borderSoft,
  },
  ringVal: { fontSize: theme.fontSize.card, fontWeight: theme.weight.semibold as never, color: mm.colors.ink, marginTop: theme.sp(1) },
  ringUnit: { fontSize: theme.fontSize.micro, color: mm.colors.inkSoft },
  ringLabel: { fontSize: theme.fontSize.tiny, color: mm.colors.inkFaint, marginTop: 2 },
  ringHint: { fontSize: theme.fontSize.tiny, color: mm.colors.inkFaint, marginTop: theme.sp(2.5) },
  ingHead: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', marginBottom: theme.sp(1.5) },
  ingHeadTitle: { fontSize: theme.fontSize.body, fontWeight: theme.weight.semibold as never, color: mm.colors.ink },
  ingHeadSub: { fontSize: theme.fontSize.tiny, color: mm.colors.inkFaint },
  ing: { flexDirection: 'row', alignItems: 'center', gap: theme.sp(2), paddingVertical: theme.sp(2.5), flexWrap: 'wrap' },
  ingSep: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.colors.ui.borderSoft },
  ingName: { fontSize: theme.fontSize.sm, fontWeight: theme.weight.medium as never, color: mm.colors.ink },
  ingPortion: { fontSize: theme.fontSize.tiny, color: mm.colors.inkFaint, marginTop: 1 },
  ingKcal: { fontSize: theme.fontSize.sm, fontWeight: theme.weight.bold as never, color: mm.colors.honeyCore },
  ingMini: { flexDirection: 'row', gap: theme.sp(1), flexWrap: 'wrap' },
  ingMiniChip: {
    fontSize: theme.fontSize.tiny, color: mm.colors.inkSoft,
    backgroundColor: mm.colors.emptyFill, borderRadius: theme.radius.pill,
    paddingHorizontal: theme.sp(1.5), paddingVertical: 2,
  },
  deleteBtn: {
    height: theme.sp(12), borderRadius: theme.radius.pill, alignItems: 'center', justifyContent: 'center',
    backgroundColor: mm.colors.emptyFill, borderWidth: 1, borderColor: 'rgba(229,72,77,0.45)',
    marginTop: theme.sp(1),
  },
  deleteText: { fontSize: theme.fontSize.xs, fontWeight: theme.weight.semibold as never, color: '#E5484D' },
});
