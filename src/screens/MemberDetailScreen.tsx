/**
 * MemberDetailScreen —— 家人健康详情页（A+C 内容 · App 标准详情页骨架）
 *
 * ★ 2026-12-07 第二轮（用户：「排列太紧、设计不清晰、字体大小整个设计跟 App 不一样」）
 *   → 弃用自造样式，完全对齐 App 标准详情页设计语言（与 SleepRegularity /
 *     StressRecovery 详情页同一套骨架）：
 *     bgGradStops 根渐变 → ScreenContainer → BackButton + h2 标题 → 标准卡片流。
 *   · 卡片 = theme.shadow.card + cardBg + theme.radius.card + cardPad(20)，
 *     卡间距 space.md —— 告别上一版 11~13px 的拥挤小卡；
 *   · 字号全部走 theme.fontSize（card 18 / body 15 / sm 13.5 / micro 11 / tiny 10），
 *     不再出现自造的 10/11/11.5/13.5 裸值；
 *   · 「2×2 结论瓦片」改为全站通行的 **StatRow 行式排版**（标签左 / 数值右 +
 *     hairline 分隔），与其他详情页「数据概览」完全同款；
 *   · 顶部统一 BackButton（圆形白底 + 左箭头），不再自造小圆钮。
 *
 * 内容结构（A+C 合并稿保留）：身份 → 今天结论 → 今日结论行 → 近 7 天结论色块 →
 *   状态补充（心情/经期）→ 一周解读 → 关心动作 → 隐私脚注。
 *
 * 数据边界（品牌铁律，不变）：字段可选，没有的整块不渲染，不占位不造数。
 */
import React from 'react';
import { View, Text, TouchableOpacity, StyleSheet, Vibration } from 'react-native';
import { LinearGradient as BgGradient } from 'expo-linear-gradient';
import { useNavigation, useRoute } from '@react-navigation/native';
import type { StackNavigationProp } from '@react-navigation/stack';
import type { RouteProp } from '@react-navigation/native';
import type { RootStackParamList } from '../navigation/RootStackNavigator';
import { theme } from '../theme/theme';
import { mm } from '../theme/mindmate';
import ScreenContainer from '../components/ScreenContainer';
import BackButton from '../components/BackButton';
import {
  familyStore, REL_LABEL, REL_EMOJI, FAMILY_NO_DATA_LABEL,
  type FamilyMember, type FamilyWeekDay, type FamilyCellTone,
} from '../data/familyStore';

/** 结论色（与 FAMILY_TONE_COLOR 同源口径：good=绿，fair/low=粉） */
const CELL_GOOD = 'rgba(155,211,126,0.55)';
const CELL_ATT = 'rgba(242,163,198,0.70)';
const CELL_NONE = 'rgba(255,255,255,0.08)';
const ATT_TXT = '#F2A3C6';
const GOOD_TXT = '#9BD37E';

function cellColor(t?: FamilyCellTone): string {
  if (t === 'good') return CELL_GOOD;
  if (t === 'fair' || t === 'low') return CELL_ATT;
  return CELL_NONE;
}

/** 「已绑定 N 天 / N 个月」 */
function boundDuration(boundAt?: number): string | null {
  if (!boundAt) return null;
  const days = Math.max(0, Math.floor((Date.now() - boundAt) / 86400000));
  if (days < 1) return '今天绑定';
  if (days < 30) return `已绑定 ${days} 天`;
  const months = Math.floor(days / 30);
  return `已绑定 ${months} 个月`;
}

/** 近 7 天星期标签（…昨天 今天），index 0 = 6 天前 */
function weekDayLabels(): { label: string; today: boolean }[] {
  const names = ['日', '一', '二', '三', '四', '五', '六'];
  const out: { label: string; today: boolean }[] = [];
  for (let i = 6; i >= 0; i -= 1) {
    const d = new Date(Date.now() - i * 86400000);
    out.push({ label: i === 0 ? '今' : names[d.getDay()], today: i === 0 });
  }
  return out;
}

/** 一行指标（标签左 / 数值右 + 可选小注），与详情页其他卡片同款排版。 */
function StatRow({ label, value, note, last, valueColor }: {
  label: string; value: string; note?: string; last?: boolean; valueColor?: string;
}) {
  return (
    <View style={[styles.statRow, last && styles.statRowLast]}>
      <View style={{ flex: 1 }}>
        <Text style={styles.statLabel}>{label}</Text>
        {note ? <Text style={styles.statNote}>{note}</Text> : null}
      </View>
      <Text style={[styles.statValue, valueColor ? { color: valueColor } : null]}>{value}</Text>
    </View>
  );
}

export default function MemberDetailScreen() {
  const navigation = useNavigation<StackNavigationProp<RootStackParamList, 'MemberDetail'>>();
  const route = useRoute<RouteProp<RootStackParamList, 'MemberDetail'>>();
  const id = route.params?.memberId;
  const m: FamilyMember | undefined = id ? familyStore.getMember(id) : undefined;

  if (!m) {
    return (
      <View style={{ flex: 1 }}>
        <BgGradient
          colors={[...theme.colors.bgGradStops] as unknown as string[]}
          locations={[...theme.colors.bgGradLocs] as unknown as number[]}
          style={StyleSheet.absoluteFill}
        />
        <ScreenContainer topFadeColor={theme.colors.bgTop}>
          <View style={styles.header}>
            <BackButton onPress={() => navigation.goBack()} />
            <Text style={styles.title}>家人健康</Text>
          </View>
          <View style={styles.card}>
            <Text style={styles.emptyText}>未找到该成员</Text>
          </View>
        </ScreenContainer>
      </View>
    );
  }

  const toneColor = m.statusTone === 'good' ? GOOD_TXT : m.statusTone ? ATT_TXT : mm.colors.ink;
  const dur = boundDuration(m.boundAt);
  const days = weekDayLabels();
  const week = m.week;
  const hasHeat = Array.isArray(week) && week.length === 7;
  const careOn = m.statusTone === 'fair' || m.statusTone === 'low';

  // 今日结论行（只放有数据的，没有的整行不渲染，不造假）
  const hasRecovery = m.recoveryScore != null;
  const hasSleep = m.sleepHours != null;
  const hasStress = !!m.stressLabel;
  const hasSteps = m.steps != null;
  const hasAnyStat = hasRecovery || hasSleep || hasStress || hasSteps;
  const hasMoodRow = !!m.mood || !!m.menstrualPhase;
  const lastStatIs = !hasSteps ? (!hasStress ? (!hasSleep ? (hasRecovery ? 'recovery' : null) : 'sleep') : 'stress') : 'steps';

  return (
    <View style={{ flex: 1 }}>
      <BgGradient
        colors={[...theme.colors.bgGradStops] as unknown as string[]}
        locations={[...theme.colors.bgGradLocs] as unknown as number[]}
        style={StyleSheet.absoluteFill}
      />
      <ScreenContainer topFadeColor={theme.colors.bgTop}>
        {/* 顶部返回 + 标题：与其他详情页同款 h2 */}
        <View style={styles.header}>
          <BackButton onPress={() => navigation.goBack()} />
          <Text style={styles.title}>家人健康</Text>
        </View>

        {/* ① 身份卡 */}
        <View style={styles.card}>
          <View style={styles.whoRow}>
            <View style={[styles.avatar, { backgroundColor: m.avatarColor }]}>
              <Text style={styles.avatarL}>{m.avatarLetter}</Text>
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.name}>{m.name}</Text>
              <Text style={styles.whoSub}>
                {REL_EMOJI[m.relationship]} {REL_LABEL[m.relationship]}{dur ? ` · ${dur}` : ''}
                {m.lastSyncLabel ? ` · 最近同步 ${m.lastSyncLabel}` : ''}
              </Text>
            </View>
          </View>
        </View>

        {/* ② 今天（hero：结论 + 一句解释） */}
        <View style={styles.card}>
          <Text style={styles.cardTitle}>今天</Text>
          {m.statusLabel ? (
            <>
              <Text style={[styles.heroVal, { color: toneColor }]}>{m.statusLabel} {m.statusEmoji ?? ''}</Text>
              <Text style={styles.heroAnalysis}>{m.todayNote ?? '结论来自 TA 分享的数据。'}</Text>
            </>
          ) : (
            <Text style={styles.emptyText}>{FAMILY_NO_DATA_LABEL} · 结论会随 TA 的分享出现在这里</Text>
          )}
        </View>

        {/* ③ 今日结论（StatRow 行式，与全站「数据概览」同款） */}
        {hasAnyStat ? (
          <View style={styles.card}>
            <Text style={styles.cardTitle}>今日结论</Text>
            <View style={{ marginTop: theme.sp(1) }}>
              {hasRecovery ? (
                <StatRow
                  label="恢复指数"
                  value={`${m.recoveryScore}`}
                  note={m.recoveryDelta != null ? (m.recoveryDelta < 0 ? `比昨天低 ${-m.recoveryDelta} 分` : `比昨天高 ${m.recoveryDelta} 分`) : undefined}
                  valueColor={m.recoveryDelta != null && m.recoveryDelta < 0 ? ATT_TXT : undefined}
                  last={lastStatIs === 'recovery'}
                />
              ) : null}
              {hasSleep ? (
                <StatRow label="睡眠" value={`${m.sleepHours} 小时`} note={m.sleepNote} last={lastStatIs === 'sleep'} />
              ) : null}
              {hasStress ? (
                <StatRow label="身心压力" value={m.stressLabel!} note={m.stressNote} valueColor={ATT_TXT} last={lastStatIs === 'stress'} />
              ) : null}
              {hasSteps ? (
                <StatRow label="活动" value={`${Math.round(m.steps! / 100) / 10}k 步`} note={m.stepsNote} last={lastStatIs === 'steps'} />
              ) : null}
            </View>
          </View>
        ) : null}

        {/* ④ 近 7 天 · 结论色块（只有 week 数据才渲染） */}
        {hasHeat ? (
          <View style={styles.card}>
            <Text style={styles.cardTitle}>近 7 天</Text>
            <Text style={styles.chartHint}>绿=平稳 粉=偏慢 · 今天高亮</Text>
            <View style={{ marginTop: theme.sp(2) }}>
              {(['recovery', 'sleep', 'stress', 'mood'] as const).map((key) => (
                <View key={key} style={styles.heatRow}>
                  <Text style={styles.heatRowLabel}>
                    {key === 'recovery' ? '恢复' : key === 'sleep' ? '睡眠' : key === 'stress' ? '压力' : '心情'}
                  </Text>
                  {days.map((d, i) => (
                    <View
                      key={i}
                      style={[styles.cell, { backgroundColor: cellColor(week![i]?.[key] ?? 'none') }, d.today && styles.cellNow]}
                    />
                  ))}
                </View>
              ))}
              <View style={styles.heatRow}>
                <View style={{ width: 34 }} />
                {days.map((d, i) => (
                  <Text key={i} style={[styles.wd, d.today && styles.wdToday]}>{d.label}</Text>
                ))}
              </View>
            </View>
          </View>
        ) : null}

        {/* ⑤ 状态补充（心情 / 经期，行式） */}
        {hasMoodRow ? (
          <View style={styles.card}>
            <Text style={styles.cardTitle}>状态补充</Text>
            <View style={{ marginTop: theme.sp(1) }}>
              {m.mood ? <StatRow label="心情（TA 自报）" value={moodLabel(m.mood)} /> : null}
              {m.menstrualPhase ? <StatRow label="经期阶段" value={m.menstrualPhase} last={!m.mood} /> : null}
            </View>
          </View>
        ) : null}

        {/* ⑥ 一周解读 */}
        {m.weekInsight ? (
          <View style={styles.card}>
            <Text style={styles.cardTitle}>这周读出来的一件事</Text>
            <Text style={styles.heroAnalysis}>{m.weekInsight}</Text>
          </View>
        ) : null}

        {/* ⑦ 关心动作（只在状态偏低时出现） */}
        {careOn ? (
          <View style={styles.card}>
            <Text style={styles.careTxt}>{m.name}的状态这两天偏低，有空关心一下{m.relationship === 'mother' ? '她' : 'TA'}吧</Text>
            <TouchableOpacity
              style={styles.careBtnWrap}
              activeOpacity={0.8}
              onPress={() => Vibration.vibrate(15)}
              accessibilityLabel={`问候一下${m.name}`}
            >
              <Text style={styles.careBtnTxt}>问候一下{m.relationship === 'mother' ? '她' : 'TA'}</Text>
            </TouchableOpacity>
          </View>
        ) : null}

        <Text style={styles.foot}>
          仅显示{m.name}愿意分享的状态结论，原始健康数据留在 TA 自己的设备上。
          色块只表达「结论」（平稳/偏慢），不做跨设备逐点同步，也不下诊断。
        </Text>
      </ScreenContainer>
    </View>
  );
}

function moodLabel(m: string): string {
  const map: Record<string, string> = { excited: '兴奋', happy: '开心', calm: '平静', stressed: '压力', sad: '难过' };
  return map[m] ?? m;
}

const styles = StyleSheet.create({
  /* 头部：与 SleepRegularity 等详情页同款 */
  header: { flexDirection: 'row', alignItems: 'center', marginBottom: theme.space.md },
  title: { fontSize: theme.fontSize.h2, fontWeight: theme.weight.medium, color: mm.colors.ink },

  /* 标准卡片（与全站详情页同款） */
  card: {
    ...theme.shadow.card,
    backgroundColor: theme.colors.cardBg,
    borderRadius: theme.radius.card,
    borderWidth: 1,
    borderColor: theme.colors.cardBorder,
    padding: theme.space.cardPad,
    marginBottom: theme.space.md,
    alignSelf: 'stretch',
    width: '100%',
  },
  cardTitle: { fontSize: theme.fontSize.card, fontWeight: theme.weight.semibold, color: mm.colors.ink },

  /* ① 身份行 */
  whoRow: { flexDirection: 'row', alignItems: 'center', gap: theme.sp(3) },
  avatar: { width: 52, height: 52, borderRadius: 26, alignItems: 'center', justifyContent: 'center' },
  avatarL: { color: theme.colors.textWhite, fontSize: theme.fontSize.lg, fontWeight: '700' },
  name: { fontSize: theme.fontSize.card, fontWeight: theme.weight.semibold, color: mm.colors.ink },
  whoSub: { fontSize: theme.fontSize.micro, color: theme.colors.textSub, marginTop: theme.sp(0.75) },

  /* ② 今天 hero */
  heroVal: {
    fontSize: theme.fontSize.stat,
    fontWeight: theme.weight.semibold,
    marginTop: theme.sp(1.5),
    lineHeight: theme.fontSize.stat * 1.2,
  },
  heroAnalysis: {
    fontSize: theme.fontSize.sm,
    color: theme.colors.textBody,
    lineHeight: theme.fontSize.sm * 1.55,
    marginTop: theme.sp(1.5),
  },
  emptyText: { fontSize: theme.fontSize.sm, color: theme.colors.textSub, marginTop: theme.sp(1.5), lineHeight: theme.fontSize.sm * 1.5 },

  /* ③④ StatRow / 色块 */
  statRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: theme.sp(1.75),
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: theme.colors.ui.borderSoft,
  },
  statRowLast: { borderBottomWidth: 0, paddingBottom: 0 },
  statLabel: { fontSize: theme.fontSize.sm, color: theme.colors.textInk },
  statNote: { fontSize: theme.fontSize.micro, color: theme.colors.textSub, marginTop: theme.sp(0.5) },
  statValue: { fontSize: theme.fontSize.sm, fontWeight: theme.weight.semibold, color: mm.colors.ink, textAlign: 'right' },

  chartHint: { fontSize: theme.fontSize.micro, color: theme.colors.textSub, marginTop: theme.sp(1), lineHeight: 17 },
  heatRow: { flexDirection: 'row', alignItems: 'center', gap: theme.sp(1.25), marginBottom: theme.sp(1.25) },
  heatRowLabel: { width: 34, fontSize: theme.fontSize.sm, color: theme.colors.textInk },
  cell: { flex: 1, height: 22, borderRadius: 6 },
  cellNow: { borderWidth: 1.5, borderColor: 'rgba(255,255,255,0.8)' },
  wd: { flex: 1, fontSize: theme.fontSize.axis, color: theme.colors.textSub, textAlign: 'center' },
  wdToday: { color: mm.colors.ink, fontWeight: theme.weight.semibold },

  /* ⑦ 关心 */
  careTxt: {
    fontSize: theme.fontSize.sm,
    color: theme.colors.textBody,
    lineHeight: theme.fontSize.sm * 1.55,
  },
  careBtnWrap: {
    alignSelf: 'flex-start',
    marginTop: theme.sp(2),
    paddingHorizontal: theme.sp(3.5),
    paddingVertical: theme.sp(1.75),
    borderRadius: theme.radius.pill,
    backgroundColor: theme.colors.accentSolid,
  },
  careBtnTxt: { fontSize: theme.fontSize.sm, fontWeight: theme.weight.medium, color: theme.colors.textWhite },

  foot: {
    fontSize: theme.fontSize.tiny,
    color: theme.colors.textSub,
    textAlign: 'center',
    lineHeight: theme.fontSize.tiny * 1.6,
    marginTop: theme.space.md,
    marginBottom: theme.space.md,
    alignSelf: 'stretch',
  },
});
