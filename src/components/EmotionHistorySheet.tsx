/**
 * EmotionHistorySheet —— 情绪调节 · 历史日历（2026-11-29 v159）
 *
 * 入口：情绪调节聚合页头部右侧「历史」按钮。
 * 结构：月历（有记录的日子带彩点）→ 点某一天 → 下方列出当天的完成记录
 *      （时间 + 类型名 + 内容摘要）。
 * 数据：data/interventionLog（本地 JSON，只存设备；含呼吸 / 冥想完成记录）。
 * 口径：只看「做过什么 + 什么时候」，不评分、不连续天数、不勋章（Mira 铁律）。
 * 视觉：与情绪调节各弹窗同款 —— 页内绝对定位上滑卡（透明蒙层）。
 */
import React, { useEffect, useMemo, useState } from 'react';
import {
  View, Text, StyleSheet, TouchableOpacity, ScrollView,
  Animated, BackHandler, useWindowDimensions,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { theme } from '../theme/theme';
import { mm } from '../theme/mindmate';
import Icon from './Icon';
import {
  ensureInterventionLogLoaded, allInterventionEntries,
  interventionKindMeta, type InterventionEntry,
} from '../data/interventionLog';

const WEEK_LABELS = ['一', '二', '三', '四', '五', '六', '日'];

function ymKey(y: number, m0: number): string {
  return `${y}-${String(m0 + 1).padStart(2, '0')}`;
}

export default function EmotionHistorySheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { height: winH } = useWindowDimensions();
  const enter = useState(new Animated.Value(1))[0];
  const [entries, setEntries] = useState<InterventionEntry[]>([]);
  const today = useMemo(() => new Date(), []);
  const [viewY, setViewY] = useState(today.getFullYear());
  const [viewM0, setViewM0] = useState(today.getMonth());
  const [sel, setSel] = useState<Date>(today);
  /** ★ v160：展开看完整原文的记录（key = ts-kind）；再点一下收起 */
  const [expanded, setExpanded] = useState<string | null>(null);

  /* ★ 2026-11-29（用户：点筛选 Tab 日历会重新弹起来）：原 effect 把动画、加载、BackHandler
     揉在一起且依赖 [open, enter, onClose] —— onClose 是父组件的内联箭头，每次重渲染都是新
     引用，于是点 chip / 选日期等任何重渲染都会重跑 effect：enter.setValue(1) 把开着的日历
     整个砸回屏幕下方再重新滑上来（看起来就像"点 Tab 弹出日历"）。
     拆开：入场动画只跟 open 走；返回键订阅单独一个 effect（重订阅无副作用）。 */
  useEffect(() => {
    if (!open) return;
    enter.setValue(1);
    setExpanded(null);
    Animated.timing(enter, { toValue: 0, duration: 240, useNativeDriver: true }).start();
    // 每次打开都重新读一遍（可能刚做完一条新的）
    void ensureInterventionLogLoaded().then(() => setEntries([...allInterventionEntries()]));
  }, [open, enter]);

  useEffect(() => {
    if (!open) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => { onClose(); return true; });
    return () => sub.remove();
  }, [open, onClose]);

  const byDay = useMemo(() => {
    const map = new Map<string, InterventionEntry[]>();
    for (const e of entries) {
      const d = new Date(e.ts);
      const k = `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
      const arr = map.get(k);
      if (arr) arr.push(e); else map.set(k, [e]);
    }
    return map;
  }, [entries]);

  // 月历格子：周一开头（JS getDay 周日=0 → 偏移 6）
  const cells = useMemo(() => {
    const first = new Date(viewY, viewM0, 1);
    const lead = (first.getDay() + 6) % 7;
    const days = new Date(viewY, viewM0 + 1, 0).getDate();
    const out: (Date | null)[] = Array.from({ length: lead }, () => null);
    for (let d = 1; d <= days; d++) out.push(new Date(viewY, viewM0, d));
    while (out.length % 7 !== 0) out.push(null);
    return out;
  }, [viewY, viewM0]);

  const selList = useMemo(() => {
    const arr = byDay.get(`${sel.getFullYear()}-${sel.getMonth()}-${sel.getDate()}`) ?? [];
    return [...arr].sort((a, b) => a.ts - b.ts);
  }, [byDay, sel]);

  if (!open) return null;
  const sameDay = (a: Date, b: Date) =>
    a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

  const shiftMonth = (delta: number) => {
    const d = new Date(viewY, viewM0 + delta, 1);
    setViewY(d.getFullYear());
    setViewM0(d.getMonth());
  };

  return (
    <Animated.View
      style={[
        hs.overlay,
        StyleSheet.absoluteFill,
        { transform: [{ translateY: Animated.multiply(enter, winH) }] },
      ]}
    >
      <TouchableOpacity style={{ flex: 1 }} activeOpacity={1} onPress={onClose} accessibilityLabel="收起历史" />
      <View style={hs.card}>
        {/* ★ 2026-11-29（v161）：卡底统一为 bgMid→bgBottom 渐变（与其它说明弹窗一致，不再纯深色） */}
        <LinearGradient
          colors={[theme.colors.bgMid, theme.colors.bgBottom] as unknown as string[]}
          style={StyleSheet.absoluteFill}
          pointerEvents="none"
        />
        <View style={hs.grabber} />

        {/* ★ 2026-11-29（用户反馈：弹窗不好关）：右上角常驻 ✕，点任意位置都能一眼看到关闭出口 */}
        <TouchableOpacity
          activeOpacity={0.7}
          onPress={onClose}
          style={hs.closeBtn}
          accessibilityRole="button"
          accessibilityLabel="收起历史"
          hitSlop={{ top: 14, bottom: 14, left: 14, right: 14 }}
        >
          <Icon name="close" size={theme.fs(16)} color={mm.colors.ink} strokeWidth={2.4} />
        </TouchableOpacity>

        {/* 头部：月份切换 */}
        <View style={hs.head}>
          <TouchableOpacity activeOpacity={0.7} onPress={() => shiftMonth(-1)} style={s_hit} accessibilityLabel="上个月">
            <Icon name="chevronRight" size={theme.fs(18)} color={mm.colors.ink} strokeWidth={2.2} style={{ transform: [{ rotate: '180deg' }] }} />
          </TouchableOpacity>
          <Text style={hs.headTitle}>{viewY} 年 {viewM0 + 1} 月</Text>
          <TouchableOpacity activeOpacity={0.7} onPress={() => shiftMonth(1)} style={s_hit} accessibilityLabel="下个月">
            <Icon name="chevronRight" size={theme.fs(18)} color={mm.colors.ink} strokeWidth={2.2} />
          </TouchableOpacity>
        </View>

        {/* 星期行 */}
        <View style={hs.weekRow}>
          {WEEK_LABELS.map((w) => (
            <Text key={w} style={hs.weekLabel}>{w}</Text>
          ))}
        </View>

        {/* 月历格 */}
        <View style={hs.grid}>
          {cells.map((d, i) => {
            if (!d) return <View key={`e${i}`} style={hs.cell} />;
            const on = sameDay(d, sel);
            const isToday = sameDay(d, today);
            const dots = byDay.get(`${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`);
            const kinds = dots ? Array.from(new Set(dots.slice(0, 3).map((e) => e.kind))) : [];
            return (
              <TouchableOpacity key={d.getDate()} activeOpacity={0.7} style={hs.cell} onPress={() => { setSel(d); setExpanded(null); }}>
                <View style={[hs.dayCircle, on && hs.dayCircleOn, !on && isToday && hs.dayCircleToday]}>
                  <Text style={[hs.dayText, on && hs.dayTextOn, !on && isToday && hs.dayTextToday]}>{d.getDate()}</Text>
                </View>
                {kinds.length > 0 && (
                  <View style={hs.dotRow}>
                    {kinds.map((k) => (
                      <View key={k} style={[hs.dot, { backgroundColor: interventionKindMeta(k).color }]} />
                    ))}
                  </View>
                )}
              </TouchableOpacity>
            );
          })}
        </View>

        {/* 当天记录 */}
        <Text style={hs.dayHead}>
          {sel.getMonth() + 1} 月 {sel.getDate()} 日 · {selList.length > 0 ? `做了 ${selList.length} 件` : '还没有记录'}
        </Text>
        <ScrollView showsVerticalScrollIndicator={false} bounces style={{ flex: 1 }}>
          {selList.length === 0 ? (
            <Text style={hs.empty}>这一天没做过小练习。做了的都会自动记在这里，只留在手机上。</Text>
          ) : (
            selList.map((e, i) => {
              const d = new Date(e.ts);
              const meta = interventionKindMeta(e.kind);
              const key = `${e.ts}-${e.kind}-${i}`;
              const isOpen = expanded === key;
              return (
                <View key={key}>
                  <TouchableOpacity
                    activeOpacity={0.7}
                    style={hs.row}
                    onPress={() => setExpanded(isOpen ? null : key)}
                    disabled={!e.content}
                    accessibilityRole={e.content ? 'button' : undefined}
                    accessibilityLabel={`${meta.title}${e.content ? '，点开看完整内容' : ''}`}
                  >
                    <Text style={hs.rowTime}>{String(d.getHours()).padStart(2, '0')}:{String(d.getMinutes()).padStart(2, '0')}</Text>
                    <View style={[hs.rowEmojiWrap, { backgroundColor: `${meta.color}26` }]}>
                      <Text style={hs.rowEmoji}>{meta.emoji}</Text>
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={hs.rowTitle}>{meta.title}</Text>
                      {/* 列表里只露摘要（2 行截断）；完整原文点开看 */}
                      {!!e.detail && <Text style={hs.rowSub} numberOfLines={2}>{e.detail}</Text>}
                      {!!e.content && (
                        <Text style={hs.rowMore}>{isOpen ? '收起' : '看完整内容'}</Text>
                      )}
                    </View>
                  </TouchableOpacity>
                  {/* ★ v160：展开的完整原文卡 —— 全量展示当时写下的内容 */}
                  {isOpen && !!e.content && (
                    <View style={hs.contentCard}>
                      <Text style={hs.contentText}>{e.content}</Text>
                    </View>
                  )}
                </View>
              );
            })
          )}
          <View style={{ height: theme.sp(4) }} />
        </ScrollView>
      </View>
    </Animated.View>
  );
}

const s_hit = { padding: theme.sp(2) } as const;

const hs = StyleSheet.create({
  overlay: { flex: 1, backgroundColor: 'transparent', justifyContent: 'flex-end' },
  card: {
    height: '82%', backgroundColor: theme.colors.bgBottom, overflow: 'hidden',
    borderTopLeftRadius: theme.radius.xl, borderTopRightRadius: theme.radius.xl,
    borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.colors.cardBorder,
    paddingHorizontal: theme.space.screen, paddingTop: theme.sp(2),
  },
  grabber: {
    alignSelf: 'center', width: theme.sp(9), height: theme.sp(1),
    borderRadius: theme.radius.pill, backgroundColor: theme.colors.cardBorder, marginBottom: theme.sp(2),
  },
  /* ★ v162：右上角 ✕ 关闭钮（与月份标题同排右侧，浅色圆底保证在海色渐变上可见） */
  closeBtn: {
    position: 'absolute', top: theme.sp(2.5), right: theme.space.screen,
    width: theme.sp(6), height: theme.sp(6), borderRadius: theme.radius.pill,
    alignItems: 'center', justifyContent: 'center',
    backgroundColor: 'rgba(255,255,255,0.14)',
  },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: theme.sp(1.5) },
  headTitle: { fontSize: theme.fontSize.h2, fontWeight: theme.weight.semibold as never, color: mm.colors.ink },
  weekRow: { flexDirection: 'row', marginBottom: theme.sp(0.5) },
  weekLabel: { flex: 1, textAlign: 'center', fontSize: theme.fontSize.micro, color: mm.colors.inkFaint },
  grid: { flexDirection: 'row', flexWrap: 'wrap' },
  cell: { width: '14.28%', alignItems: 'center', paddingVertical: theme.sp(0.6), minHeight: theme.sp(7) },
  dayCircle: {
    width: theme.sp(5.4), height: theme.sp(5.4), borderRadius: theme.radius.pill,
    alignItems: 'center', justifyContent: 'center',
  },
  dayCircleOn: { backgroundColor: mm.colors.skyCore },
  dayCircleToday: { borderWidth: 1.5, borderColor: mm.colors.skyDeep },
  dayText: { fontSize: theme.fontSize.sm, color: mm.colors.ink },
  dayTextOn: { color: theme.colors.textWhite, fontWeight: theme.weight.semibold as never },
  dayTextToday: { color: mm.colors.skyDeep, fontWeight: theme.weight.semibold as never },
  dotRow: { flexDirection: 'row', gap: 3, marginTop: 2 },
  dot: { width: 5, height: 5, borderRadius: 3 },
  dayHead: {
    fontSize: theme.fontSize.body, fontWeight: theme.weight.semibold as never, color: mm.colors.ink,
    marginTop: theme.sp(1.5), marginBottom: theme.sp(1.5),
  },
  empty: {
    fontSize: theme.fontSize.sm, lineHeight: theme.fs(21), color: mm.colors.inkFaint,
    textAlign: 'center', marginTop: theme.sp(6), paddingHorizontal: theme.sp(4),
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: theme.sp(2), marginBottom: theme.sp(2) },
  rowTime: { width: 44, fontSize: theme.fontSize.xs, color: mm.colors.inkFaint },
  rowEmojiWrap: {
    width: theme.sp(7), height: theme.sp(7), borderRadius: theme.radius.md,
    alignItems: 'center', justifyContent: 'center',
  },
  rowEmoji: { fontSize: theme.fs(18) },
  rowTitle: { fontSize: theme.fontSize.body, fontWeight: theme.weight.semibold as never, color: mm.colors.ink },
  rowSub: { fontSize: theme.fontSize.xs, color: mm.colors.inkSoft, marginTop: 2 },
  rowMore: { fontSize: theme.fontSize.micro, color: mm.colors.skyCore, marginTop: theme.sp(0.8) },
  /* ★ v160：完整原文卡（展开时显示） */
  contentCard: {
    backgroundColor: 'rgba(255,255,255,0.07)', borderRadius: theme.radius.md,
    padding: theme.sp(2.5), marginBottom: theme.sp(2), marginLeft: theme.sp(6.5),
  },
  contentText: {
    fontSize: theme.fontSize.sm, lineHeight: theme.fs(22),
    color: mm.colors.ink, fontWeight: theme.weight.regular as never,
  },
});
