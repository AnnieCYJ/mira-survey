/**
 * MemberDetailScreen —— 家人健康详情页（A+C 合并稿 · 隐私优先）
 *
 * ★ 2026-12-07（用户拍板「详情页用 A+C 合并稿」）：按 member-detail-combined.html 落 RN。
 *   结构 = 顶栏 → 身份行（头像/关系/已绑定时长/最近同步）→ 今日结论带 →
 *   2×2 结论瓦片（带变化方向副文）→ 4 维×7 天结论热力 → 心情/经期行 →
 *   一周解读 → 关心动作 → 隐私脚注。
 *
 * 数据边界（品牌铁律）：
 *   · FamilyMember 的详情字段全部可选——**哪个字段没有，对应那块整块不渲染**，
 *     不占位也不造数；今日结论缺失显示安静的「等待数据」。
 *   · 热力矩阵/一周解读只在 week / weekInsight 有数据时渲染（QA 深链可注入演示）。
 *   · 只显示结论（平稳/偏慢），绝不渲染原始逐点数据；不下诊断。
 */
import React from 'react';
import { View, Text, TouchableOpacity, ScrollView, StyleSheet, StatusBar, Vibration } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { useNavigation, useRoute } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RouteProp } from '@react-navigation/native';
import type { RootStackParamList } from '../navigation/RootStackNavigator';
import { theme } from '../theme/theme';
import {
  familyStore, REL_LABEL, REL_EMOJI, FAMILY_NO_DATA_LABEL,
  type FamilyMember, type FamilyWeekDay, type FamilyCellTone,
} from '../data/familyStore';

/** 结论色（与 FAMILY_TONE_COLOR 同源口径：good=绿，fair/low=粉） */
const CELL_GOOD = 'rgba(155,211,126,0.55)';
const CELL_ATT = 'rgba(242,163,198,0.70)';
const CELL_NONE = 'rgba(255,255,255,0.06)';
const ATT_TXT = '#F2A3C6';
const GOOD_TXT = '#8FD3A0';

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

export default function MemberDetailScreen() {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList, 'MemberDetail'>>();
  const route = useRoute<RouteProp<RootStackParamList, 'MemberDetail'>>();
  const id = route.params?.memberId;
  const m: FamilyMember | undefined = id ? familyStore.getMember(id) : undefined;

  if (!m) {
    return (
      <View style={s.root}>
        <StatusBar barStyle="light-content" />
        <View style={s.head}>
          <TouchableOpacity style={s.back} onPress={() => navigation.goBack()} activeOpacity={0.7}>
            <Text style={s.backIco}>‹</Text>
          </TouchableOpacity>
          <Text style={s.headTitle}>家人健康</Text>
          <View style={{ width: theme.sp(8) }} />
        </View>
        <View style={s.empty}><Text style={s.emptyTxt}>未找到该成员</Text></View>
      </View>
    );
  }

  const toneColor = m.statusTone === 'good' ? GOOD_TXT : m.statusTone ? ATT_TXT : theme.colors.ui.white70;
  const dur = boundDuration(m.boundAt);
  const days = weekDayLabels();
  const week = m.week;
  const hasHeat = Array.isArray(week) && week.length === 7;

  // 2×2 结论瓦片：只放有数据的（没有的整块不渲染，不造假）
  const tiles: { k: string; ico: string; v: string; sub?: string; d?: string; dTone?: 'ok' | 'att' }[] = [];
  if (m.recoveryScore != null) tiles.push({
    k: '恢复指数', ico: '💤', v: `${m.recoveryScore}`, sub: '/100',
    d: m.recoveryDelta != null ? (m.recoveryDelta < 0 ? `比昨天低 ${-m.recoveryDelta} 分` : `比昨天高 ${m.recoveryDelta} 分`) : undefined,
    dTone: m.recoveryDelta != null && m.recoveryDelta < 0 ? 'att' : 'ok',
  });
  if (m.sleepHours != null) tiles.push({ k: '睡眠', ico: '🛏', v: `${m.sleepHours}`, sub: '小时', d: m.sleepNote });
  if (m.stressLabel) tiles.push({ k: '身心压力', ico: '⚡', v: m.stressLabel, d: m.stressNote, dTone: 'att' });
  if (m.steps != null) tiles.push({ k: '活动', ico: '🚶', v: `${Math.round(m.steps / 100) / 10}`, sub: 'k 步', d: m.stepsNote, dTone: 'ok' });

  const heatRows: { label: string; key: keyof FamilyWeekDay }[] = [
    { label: '恢复', key: 'recovery' },
    { label: '睡眠', key: 'sleep' },
    { label: '压力', key: 'stress' },
    { label: '心情', key: 'mood' },
  ];

  const careOn = m.statusTone === 'fair' || m.statusTone === 'low';

  return (
    <View style={s.root}>
      <StatusBar barStyle="light-content" />
      <LinearGradient style={StyleSheet.absoluteFill} colors={['#0C2A45', '#0E3356', '#0A2740']} locations={[0, 0.52, 1]} />

      {/* 顶栏 */}
      <View style={s.head}>
        <TouchableOpacity style={s.back} onPress={() => navigation.goBack()} activeOpacity={0.7}>
          <Text style={s.backIco}>‹</Text>
        </TouchableOpacity>
        <Text style={s.headTitle}>家人健康</Text>
        <View style={{ width: theme.sp(8) }} />
      </View>

      <ScrollView contentContainerStyle={s.body} showsVerticalScrollIndicator={false}>
        {/* 身份行 */}
        <View style={s.who}>
          <View style={[s.avatar, { backgroundColor: m.avatarColor, shadowColor: m.avatarColor }]}>
            <Text style={s.avatarL}>{m.avatarLetter}</Text>
          </View>
          <View style={{ flex: 1 }}>
            <Text style={s.name}>{m.name}</Text>
            <View style={s.relChip}>
              <Text style={s.relChipTxt}>{REL_EMOJI[m.relationship]} {REL_LABEL[m.relationship]}{dur ? ` · ${dur}` : ''}</Text>
            </View>
          </View>
          {m.lastSyncLabel ? (
            <View style={{ alignItems: 'flex-end' }}>
              <Text style={s.syncK}>最近同步</Text>
              <Text style={s.syncV}>{m.lastSyncLabel}</Text>
            </View>
          ) : null}
        </View>

        {/* 今日结论带 */}
        {m.statusLabel ? (
          <View style={[s.today, { borderColor: 'rgba(242,163,198,0.30)' }]}>
            <Text style={s.todayEmoji}>{m.statusEmoji ?? '🌙'}</Text>
            <View style={{ flex: 1 }}>
              <Text style={[s.todayTitle, { color: toneColor }]}>今天{m.statusLabel}</Text>
              <Text style={s.todayNote}>{m.todayNote ?? '结论来自 TA 分享的数据。'}</Text>
            </View>
          </View>
        ) : (
          <View style={s.todayEmpty}>
            <Text style={s.todayEmptyTxt}>{FAMILY_NO_DATA_LABEL} · 结论会随 TA 的分享出现在这里</Text>
          </View>
        )}

        {/* 2×2 结论瓦片 */}
        {tiles.length > 0 ? (
          <View style={s.tiles}>
            {tiles.map((t) => (
              <View key={t.k} style={s.tile}>
                <Text style={s.tileK}>{t.k} <Text style={{ fontSize: 11 }}>{t.ico}</Text></Text>
                <View style={s.tileValRow}>
                  <Text style={s.tileV}>{t.v}</Text>
                  {t.sub ? <Text style={s.tileSub}>{t.sub}</Text> : null}
                </View>
                {t.d ? <Text style={[s.tileD, { color: t.dTone === 'att' ? ATT_TXT : GOOD_TXT }]}>{t.d}</Text> : <View style={{ height: 12 }} />}
              </View>
            ))}
          </View>
        ) : null}

        {/* 4 维×7 天结论热力（只有 week 数据才渲染） */}
        {hasHeat ? (
          <View style={s.heat}>
            <View style={s.heatHead}>
              <Text style={s.heatHeadB}>近 7 天 · 结论色块</Text>
              <Text style={s.heatHeadL}>绿=平稳 粉=偏慢</Text>
            </View>
            {heatRows.map((r) => (
              <View key={r.key} style={s.heatRow}>
                <Text style={s.heatRowLabel}>{r.label}</Text>
                {days.map((d, i) => (
                  <View
                    key={i}
                    style={[s.cell, { backgroundColor: cellColor(week![i]?.[r.key] ?? 'none') }, d.today && s.cellNow]}
                  />
                ))}
              </View>
            ))}
            <View style={s.heatRow}>
              <View style={{ width: 30 }} />
              {days.map((d, i) => (
                <Text key={i} style={[s.wd, d.today && s.wdToday]}>{d.label}</Text>
              ))}
            </View>
          </View>
        ) : null}

        {/* 心情 / 经期行 */}
        {m.mood || m.menstrualPhase ? (
          <View style={s.moodRow}>
            {m.mood ? (
              <View style={s.moodCell}><Text style={s.moodIco}>😌</Text><Text style={s.moodTxt}>自报 · {moodLabel(m.mood)}</Text></View>
            ) : null}
            {m.menstrualPhase ? (
              <View style={s.moodCell}><Text style={s.moodIco}>🌸</Text><Text style={s.moodTxt}>经期阶段 · {m.menstrualPhase}</Text></View>
            ) : null}
          </View>
        ) : null}

        {/* 一周解读 */}
        {m.weekInsight ? (
          <View style={s.insight}>
            <Text style={s.insightTxt}><Text style={[s.insightB, { color: toneColor }]}>这周读出来的一件事</Text>：{m.weekInsight}</Text>
          </View>
        ) : null}

        {/* 关心动作（只在状态偏低时出现） */}
        {careOn ? (
          <View style={s.care}>
            <Text style={s.careTxt}>{m.name}的状态这两天偏低，有空关心一下{m.relationship === 'mother' ? '她' : 'TA'}吧</Text>
            <TouchableOpacity
              style={s.careBtn}
              activeOpacity={0.8}
              onPress={() => Vibration.vibrate(15)}
              accessibilityLabel={`问候一下${m.name}`}
            >
              <Text style={s.careBtnTxt}>问候一下{m.relationship === 'mother' ? '她' : 'TA'}</Text>
            </TouchableOpacity>
          </View>
        ) : null}

        {/* 隐私脚注 */}
        <Text style={s.privacy}>
          仅显示{m.name}愿意分享的状态结论，原始健康数据留在 TA 自己的设备上。色块只表达「结论」（平稳/偏慢），
          Mira 不做跨设备逐点同步，也不下诊断。
        </Text>
      </ScrollView>
    </View>
  );
}

function moodLabel(m: string): string {
  const map: Record<string, string> = { excited: '兴奋', happy: '开心', calm: '平静', stressed: '压力', sad: '难过' };
  return map[m] ?? m;
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: theme.colors.bgBottom },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: theme.space.screen, paddingTop: theme.space.xl, paddingBottom: theme.sp(1.5) },
  back: { width: theme.sp(8), height: theme.sp(8), borderRadius: theme.sp(4), backgroundColor: theme.colors.ui.white10, borderWidth: 1, borderColor: theme.colors.ui.white14, alignItems: 'center', justifyContent: 'center' },
  backIco: { color: theme.colors.ui.white78, fontSize: 20, lineHeight: 24, marginTop: -2 },
  headTitle: { fontSize: 14, fontWeight: '600', color: theme.colors.textWhite },
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  emptyTxt: { color: theme.colors.textSub, fontSize: theme.fontSize.body },

  body: { padding: theme.space.screen, paddingTop: theme.sp(1), paddingBottom: theme.space.xl },
  /* 身份行 */
  who: { flexDirection: 'row', alignItems: 'center', gap: theme.sp(2.5), marginBottom: theme.sp(3) },
  avatar: { width: 42, height: 42, borderRadius: 21, alignItems: 'center', justifyContent: 'center', shadowOpacity: 0.35, shadowRadius: 8 },
  avatarL: { color: theme.colors.textWhite, fontSize: 17, fontWeight: '700' },
  name: { fontSize: 17, fontWeight: '650' as any, color: theme.colors.textWhite, letterSpacing: -0.2 },
  relChip: { alignSelf: 'flex-start', marginTop: 3, paddingHorizontal: 9, paddingVertical: 2.5, borderRadius: 100, backgroundColor: theme.colors.ui.white12, borderWidth: 1, borderColor: theme.colors.ui.white22 },
  relChipTxt: { fontSize: 10.5, color: theme.colors.ui.white78 },
  syncK: { fontSize: 10, color: theme.colors.ui.white50 },
  syncV: { fontSize: 11, color: theme.colors.ui.white78, marginTop: 1 },

  /* 今日结论带 */
  today: { flexDirection: 'row', alignItems: 'center', gap: theme.sp(2.5), padding: 12, paddingLeft: 14, borderRadius: 16, backgroundColor: 'rgba(242,163,198,0.12)', borderWidth: 1 },
  todayEmoji: { fontSize: 20 },
  todayTitle: { fontSize: 13.5, fontWeight: '650' as any },
  todayNote: { fontSize: 11, color: theme.colors.ui.white72, marginTop: 3, lineHeight: 16 },
  todayEmpty: { padding: 12, borderRadius: 16, backgroundColor: theme.colors.ui.white10, borderWidth: 1, borderColor: theme.colors.ui.white14, alignItems: 'center' },
  todayEmptyTxt: { fontSize: 11.5, color: theme.colors.ui.white50 },

  /* 2×2 结论瓦片 */
  tiles: { flexDirection: 'row', flexWrap: 'wrap', gap: theme.sp(2), marginTop: theme.sp(2.5) },
  tile: { width: '47.5%', flexGrow: 1, padding: 11, paddingLeft: 13, borderRadius: 14, backgroundColor: theme.colors.ui.white10, borderWidth: 1, borderColor: theme.colors.ui.white14 },
  tileK: { fontSize: 10, color: theme.colors.ui.white50 },
  tileValRow: { flexDirection: 'row', alignItems: 'baseline', marginTop: 5 },
  tileV: { fontSize: 17, fontWeight: '650' as any, color: theme.colors.textWhite, letterSpacing: -0.2 },
  tileSub: { fontSize: 10, color: theme.colors.ui.white50, marginLeft: 2 },
  tileD: { fontSize: 10, marginTop: 3 },

  /* 热力矩阵 */
  heat: { marginTop: theme.sp(2.5), padding: 12, paddingLeft: 14, borderRadius: 14, backgroundColor: theme.colors.ui.white10, borderWidth: 1, borderColor: theme.colors.ui.white14 },
  heatHead: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: theme.sp(2) },
  heatHeadB: { fontSize: 10, color: theme.colors.ui.white78, fontWeight: '600' },
  heatHeadL: { fontSize: 10, color: theme.colors.ui.white50 },
  heatRow: { flexDirection: 'row', alignItems: 'center', gap: 4, marginBottom: 4 },
  heatRowLabel: { width: 30, fontSize: 10, color: theme.colors.ui.white72 },
  cell: { flex: 1, height: 17, borderRadius: 5 },
  cellNow: { borderWidth: 1.5, borderColor: 'rgba(255,255,255,0.8)' },
  wd: { flex: 1, fontSize: 9.5, color: theme.colors.ui.white50, textAlign: 'center' },
  wdToday: { color: theme.colors.textWhite, fontWeight: '700' as any },

  /* 心情 / 经期行 */
  moodRow: { flexDirection: 'row', gap: theme.sp(2), marginTop: theme.sp(2.5) },
  moodCell: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: theme.sp(1.5), padding: 10, paddingLeft: 12, borderRadius: 14, backgroundColor: theme.colors.ui.white10, borderWidth: 1, borderColor: theme.colors.ui.white14 },
  moodIco: { fontSize: 15 },
  moodTxt: { fontSize: 11.5, color: theme.colors.ui.white72 },

  /* 一周解读 */
  insight: { marginTop: theme.sp(2.5), padding: 11, paddingLeft: 13, borderRadius: 14, backgroundColor: theme.colors.ui.white10, borderWidth: 1, borderColor: theme.colors.ui.white14 },
  insightTxt: { fontSize: 11.5, lineHeight: 18, color: theme.colors.ui.white72 },
  insightB: { fontWeight: '600' },

  /* 关心动作 */
  care: { marginTop: theme.sp(3), flexDirection: 'row', alignItems: 'center', gap: theme.sp(2), padding: 11, paddingLeft: 13, borderRadius: 14, backgroundColor: theme.colors.ui.white12, borderWidth: 1, borderColor: theme.colors.ui.white22 },
  careTxt: { flex: 1, fontSize: 11.5, color: theme.colors.ui.white72, lineHeight: 17 },
  careBtn: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 100, backgroundColor: theme.colors.ui.white22, borderWidth: 1, borderColor: theme.colors.ui.white28 },
  careBtnTxt: { fontSize: 11, color: theme.colors.textWhite },

  privacy: { fontSize: 9.5, color: theme.colors.ui.white50, lineHeight: 16, marginTop: theme.sp(3) },
});
