/**
 * WalkCheckInCalendarScreen —— 打卡日历（2026-12-06，用户反馈）。
 *
 * 用户原话：「注意做个日历，可以点击看到每一天他都在哪打了卡。之前的看参考那个日本的那个 APP。」
 *
 * 结构（对齐 Dokoka 式到访日历）：
 *   · 顶部月份切换（‹ 2026 年 12 月 ›）
 *   · 月历网格：打过卡的日子底下有圆点，今天描边
 *   · 点某一天 → 下方列出那天所有打卡：地点 / 照片 / 一句话 / 走过多少
 *   · 空态给一句平实话，不催、不评分
 *
 * 口径（品牌铁律）：只呈现「你来过这里」的事实，不做评分、不做认知反馈。
 */
import React, { useEffect, useMemo, useState } from 'react';
import {
  View, Text, StyleSheet, TouchableOpacity, ScrollView, Image,
} from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { LinearGradient } from 'expo-linear-gradient';
import { theme } from '../theme/theme';
import {
  ensureWalkCheckInsLoaded, checkInsOn, checkInsByDay, subscribeWalkCheckIns,
  photoUriOf, walkDayKeyOf, type WalkCheckIn,
} from '../data/walkCheckInStore';

const WEEK = ['一', '二', '三', '四', '五', '六', '日'];

function fmtTime(ts: number) {
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** 一条打卡记录卡 */
function CheckInCard({ rec }: { rec: WalkCheckIn }) {
  const photo = photoUriOf(rec.photoName);
  return (
    <View style={styles.recCard}>
      <View style={styles.recHead}>
        <Text style={styles.recTime}>{fmtTime(rec.atMs)}</Text>
        <Text style={styles.recTag}>户外步行</Text>
      </View>
      <Text style={styles.recPlace} numberOfLines={2}>{rec.place || '这一站'}</Text>
      {rec.address ? <Text style={styles.recAddr} numberOfLines={1}>{rec.address}</Text> : null}
      {photo ? <Image source={{ uri: photo }} style={styles.recPhoto} resizeMode="cover" /> : null}
      {rec.note ? <Text style={styles.recNote}>{rec.note}</Text> : null}
      <Text style={styles.recFact}>
        走过 {rec.distanceM >= 1000 ? `${(rec.distanceM / 1000).toFixed(1)} km` : `${Math.round(rec.distanceM)} m`}
        {rec.loop ? ' · 往返' : ''}
      </Text>
    </View>
  );
}

export default function WalkCheckInCalendarScreen() {
  const navigation = useNavigation<any>();
  const now = new Date();
  const [year, setYear] = useState(now.getFullYear());
  const [month, setMonth] = useState(now.getMonth()); // 0-based
  const [selected, setSelected] = useState<string>(walkDayKeyOf(Date.now()));
  const [selectedRecsVersion, setSelectedRecsVersion] = useState(0);

  useEffect(() => {
    void ensureWalkCheckInsLoaded().then(() => setSelectedRecsVersion((v) => v + 1));
    return subscribeWalkCheckIns(() => setSelectedRecsVersion((v) => v + 1));
  }, []);

  // 月历格子：周一开头，前后补空
  const cells = useMemo(() => {
    const firstDow = (new Date(year, month, 1).getDay() + 6) % 7;
    const days = new Date(year, month + 1, 0).getDate();
    const out: Array<{ day: number; key: string } | null> = [];
    for (let i = 0; i < firstDow; i++) out.push(null);
    for (let d = 1; d <= days; d++) out.push({ day: d, key: walkDayKeyOf(new Date(year, month, d).getTime()) });
    while (out.length % 7 !== 0) out.push(null);
    return out;
  }, [year, month]);

  // 有打卡的日期集合（跨整月，供圆点用）
  const marked = useMemo(() => {
    const set = new Set<string>();
    const byDay = checkInsByDay();
    for (const k of Object.keys(byDay)) if (byDay[k]?.length) set.add(k);
    return set;
    // versionState 触发重算（订阅刷新）
  }, [year, month, selectedRecsVersion]);

  const selectedRecs = useMemo(() => checkInsOn(selected), [selected, selectedRecsVersion]);
  const todayKey = walkDayKeyOf(Date.now());

  const shiftMonth = (delta: number) => {
    let y = year;
    let m = month + delta;
    if (m < 0) { m = 11; y -= 1; }
    if (m > 11) { m = 0; y += 1; }
    setYear(y);
    setMonth(m);
    // 切月时选中该月今天（若为当前月）或 1 号
    const d = y === now.getFullYear() && m === now.getMonth() ? now.getDate() : 1;
    setSelected(walkDayKeyOf(new Date(y, m, d).getTime()));
  };

  return (
    <View style={styles.page}>
      <LinearGradient
        colors={[...theme.colors.bgGradStops] as unknown as string[]}
        locations={[...theme.colors.bgGradLocs] as unknown as number[]}
        style={StyleSheet.absoluteFill}
      />
      <View style={styles.top}>
        <TouchableOpacity style={styles.back} onPress={() => navigation.goBack()}>
          <Text style={styles.backTxt}>‹</Text>
        </TouchableOpacity>
        <Text style={styles.title}>打卡日历</Text>
        <View style={{ width: 34 }} />
      </View>

      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.scroll}>
        <View style={styles.monthRow}>
          <TouchableOpacity style={styles.monthBtn} onPress={() => shiftMonth(-1)}>
            <Text style={styles.monthBtnTxt}>‹</Text>
          </TouchableOpacity>
          <Text style={styles.monthTitle}>{year} 年 {month + 1} 月</Text>
          <TouchableOpacity style={styles.monthBtn} onPress={() => shiftMonth(1)}>
            <Text style={styles.monthBtnTxt}>›</Text>
          </TouchableOpacity>
        </View>

        <View style={styles.weekRow}>
          {WEEK.map((w) => <Text key={w} style={styles.weekTxt}>{w}</Text>)}
        </View>

        <View style={styles.grid}>
          {cells.map((c, i) => {
            if (!c) return <View key={i} style={styles.cellEmpty} />;
            const isToday = c.key === todayKey;
            const isSel = c.key === selected;
            const has = marked.has(c.key);
            return (
              <TouchableOpacity
                key={i}
                style={[styles.cell, isSel && styles.cellSel, isToday && !isSel && styles.cellToday]}
                onPress={() => setSelected(c.key)}
                activeOpacity={0.75}
              >
                <Text style={[styles.cellNum, isSel && styles.cellNumSel]}>{c.day}</Text>
                {has ? <View style={[styles.dot, isSel && styles.dotSel]} /> : null}
              </TouchableOpacity>
            );
          })}
        </View>

        <View style={styles.dayHeader}>
          <Text style={styles.dayTitle}>{selected === todayKey ? '今天' : selected.slice(5).replace('-', ' 月 ')} 的打卡</Text>
          <Text style={styles.dayCount}>{selectedRecs.length ? `${selectedRecs.length} 站` : ''}</Text>
        </View>

        {selectedRecs.length ? (
          selectedRecs.map((r) => <CheckInCard key={r.id} rec={r} />)
        ) : (
          <View style={styles.empty}>
            <Text style={styles.emptyIcon}>◎</Text>
            <Text style={styles.emptyTxt}>这一天还没有打卡</Text>
            <Text style={styles.emptySub}>走到一个想去的地方，拍张照留下来。</Text>
          </View>
        )}

        <TouchableOpacity style={styles.walkBtn} onPress={() => navigation.navigate('WalkBox' as never)}>
          <Text style={styles.walkBtnTxt}>去走一程</Text>
        </TouchableOpacity>
        <View style={{ height: theme.sp(10) }} />
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  top: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: theme.sp(4), paddingTop: 58, paddingBottom: theme.sp(3),
  },
  back: {
    width: 34, height: 34, borderRadius: 17,
    backgroundColor: theme.colors.cardBg, borderWidth: 1, borderColor: theme.colors.cardBorder,
    alignItems: 'center', justifyContent: 'center',
  },
  backTxt: { color: theme.colors.textWhite, fontSize: 24, lineHeight: 26, marginTop: -2 },
  title: { color: theme.colors.textWhite, fontSize: theme.fontSize.h2, fontWeight: theme.weight.semibold as any },
  scroll: { paddingHorizontal: theme.sp(4) },
  monthRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: theme.sp(3), marginBottom: theme.sp(4) },
  monthBtn: {
    width: 36, height: 36, borderRadius: 18,
    backgroundColor: theme.colors.cardBg, borderWidth: 1, borderColor: theme.colors.cardBorder,
    alignItems: 'center', justifyContent: 'center',
  },
  monthBtnTxt: { color: theme.colors.textWhite, fontSize: 22, lineHeight: 24 },
  monthTitle: { color: theme.colors.textWhite, fontSize: theme.fontSize.card, fontWeight: theme.weight.semibold as any },
  weekRow: { flexDirection: 'row', marginBottom: theme.sp(2) },
  weekTxt: { flex: 1, textAlign: 'center', color: theme.colors.textSub, fontSize: theme.fontSize.sm },
  grid: { flexDirection: 'row', flexWrap: 'wrap' },
  cell: {
    width: `${100 / 7}%`, aspectRatio: 1,
    alignItems: 'center', justifyContent: 'center',
    borderRadius: theme.radius.card * 0.6,
  },
  cellEmpty: { width: `${100 / 7}%`, aspectRatio: 1 },
  cellSel: { backgroundColor: '#FFFFFF' },
  cellToday: { borderWidth: 1, borderColor: theme.colors.accentText },
  cellNum: { color: theme.colors.textWhite, fontSize: theme.fontSize.card, fontWeight: theme.weight.medium as any },
  cellNumSel: { color: '#1B2240', fontWeight: theme.weight.bold as any },
  dot: { width: 5, height: 5, borderRadius: 3, backgroundColor: theme.colors.accentText, marginTop: 3 },
  dotSel: { backgroundColor: '#7C6AE0' },
  dayHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: theme.sp(6), marginBottom: theme.sp(3) },
  dayTitle: { color: theme.colors.textWhite, fontSize: theme.fontSize.card, fontWeight: theme.weight.semibold as any },
  dayCount: { color: theme.colors.textSub, fontSize: theme.fontSize.sm },
  recCard: {
    backgroundColor: theme.colors.cardBg, borderWidth: 1, borderColor: theme.colors.cardBorder,
    borderRadius: theme.radius.card, padding: theme.sp(4), marginBottom: theme.sp(3),
  },
  recHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  recTime: { color: theme.colors.accentText, fontSize: theme.fontSize.sm, fontWeight: theme.weight.semibold as any },
  recTag: { color: theme.colors.textSub, fontSize: theme.fontSize.xs },
  recPlace: { color: theme.colors.textWhite, fontSize: theme.fontSize.card, fontWeight: theme.weight.semibold as any, marginTop: theme.sp(2) },
  recAddr: { color: theme.colors.textSub, fontSize: theme.fontSize.sm, marginTop: 2 },
  recPhoto: { width: '100%', height: theme.sp(56), borderRadius: theme.radius.card * 0.7, marginTop: theme.sp(3) },
  recNote: { color: theme.colors.textBody, fontSize: theme.fontSize.card, lineHeight: theme.sp(5.5), marginTop: theme.sp(3) },
  recFact: { color: theme.colors.textSub, fontSize: theme.fontSize.sm, marginTop: theme.sp(3) },
  empty: { alignItems: 'center', paddingVertical: theme.sp(12) },
  emptyIcon: { color: theme.colors.accentText, fontSize: theme.sp(14) },
  emptyTxt: { color: theme.colors.textWhite, fontSize: theme.fontSize.card, marginTop: theme.sp(2) },
  emptySub: { color: theme.colors.textSub, fontSize: theme.fontSize.sm, marginTop: theme.sp(1), textAlign: 'center' },
  walkBtn: {
    alignSelf: 'center', marginTop: theme.sp(3),
    paddingHorizontal: theme.sp(8), paddingVertical: theme.sp(3),
    borderRadius: theme.radius.pill, backgroundColor: '#FFFFFF',
  },
  walkBtnTxt: { color: '#1B2240', fontSize: theme.fontSize.card, fontWeight: theme.weight.semibold as any },
});
