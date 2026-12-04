import React, { useEffect, useMemo, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, TextInput, TouchableOpacity } from 'react-native';
import { theme } from '../theme/theme';
import { mm } from '../theme/mindmate';
import { macroCals, type FoodLog } from '../lib/foodAi';
import {
  buildFoodLibrary, FOOD_CATS, type LibFood, type FoodCatFilter,
} from '../lib/foodLibrary';
import BottomSheetOverlay from './BottomSheetOverlay';

/**
 * FoodLibraryView — 食物库 + 「今天吃什么」随机抽签（2026-12-04 饮食改版新增，参考「食小记」形态）：
 *  · 搜索 + 分类 chips + 3 列网格（emoji 玻璃格 + 菜名 + kcal + 三色宏量比例条）
 *  · 「吃什么」→ 底部弹层：卡牌扇形堆叠，打开即抽一张（减少空等），可再抽 / 记入今日 / 只看不做
 *  · 数据 = buildFoodLibrary（内置 36 种 + 用户历史自定义菜，常吃频次降序）
 *  · 不编数据：历史菜缺热量 → 标「待补充」，不显示猜测值
 *
 * 视觉口径：深海玻璃（cardBg / cardBorder），分类格底用 mm.chipBg 色相玻璃，与手动选菜 chips 同族。
 */

/** 分类 → 色相玻璃（格底/字） */
const CAT_TINT: Record<string, { bg: string; fg: string }> = {
  主食: { bg: mm.chipBg.butter.bg, fg: mm.chipBg.butter.fg },
  蛋白: { bg: mm.chipBg.cyan.bg, fg: mm.chipBg.cyan.fg },
  蔬果: { bg: mm.chipBg.lime.bg, fg: mm.chipBg.lime.fg },
  饮品: { bg: mm.chipBg.lav.bg, fg: mm.chipBg.lav.fg },
  零食: { bg: mm.chipBg.pink.bg, fg: mm.chipBg.pink.fg },
};

export default function FoodLibraryView({ logs, onRecord, onClose }: {
  logs: FoodLog[];
  /** 抽中 / 点格 → 记入今日（父层走 saveMeal 入库 + 反馈） */
  onRecord: (f: LibFood) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState('');
  const [cat, setCat] = useState<FoodCatFilter>('全部');
  const [drawOpen, setDrawOpen] = useState(false);
  const list = useMemo(() => buildFoodLibrary(logs), [logs]);
  const shown = useMemo(() => {
    const q = query.trim();
    return list.filter((f) => (cat === '全部' || f.cat === cat) && (!q || f.name.includes(q)));
  }, [list, query, cat]);

  return (
    <View style={lv.page}>
      <ScrollView style={lv.scroll} contentContainerStyle={lv.scrollContent} showsVerticalScrollIndicator={false} bounces>
        {/* 搜索 + 吃什么 */}
        <View style={lv.searchRow}>
          <View style={lv.search}>
            <TextInput
              style={lv.searchInput}
              value={query}
              onChangeText={setQuery}
              placeholder="搜索食物"
              placeholderTextColor={mm.colors.inkFaint}
              returnKeyType="search"
            />
            {!!query ? (
              <TouchableOpacity hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }} onPress={() => setQuery('')} accessibilityLabel="清空搜索">
                <Text style={lv.searchClear}>✕</Text>
              </TouchableOpacity>
            ) : null}
          </View>
          <TouchableOpacity
            activeOpacity={0.8}
            style={lv.drawBtn}
            onPress={() => setDrawOpen(true)}
            accessibilityRole="button"
            accessibilityLabel="今天吃什么，随机抽一张"
          >
            <Text style={lv.drawBtnText}>🎲 吃什么</Text>
          </TouchableOpacity>
        </View>

        {/* 分类 chips */}
        <View style={lv.chips}>
          {FOOD_CATS.map((c) => {
            const on = c === cat;
            return (
              <TouchableOpacity key={c} activeOpacity={0.8} onPress={() => setCat(c)} style={[lv.chip, on && lv.chipOn]}>
                <Text style={[lv.chipText, on && lv.chipTextOn]}>{c}</Text>
              </TouchableOpacity>
            );
          })}
        </View>

        {/* 网格 */}
        {shown.length > 0 ? (
          <View style={lv.grid}>
            {shown.map((f) => {
              const tint = CAT_TINT[f.cat] ?? CAT_TINT.零食;
              const c = f.pending ? null : macroCals({ protein: f.protein, carbs: f.carbs, fat: f.fat });
              const total = Math.max(1, c?.total ?? 1);
              return (
                <TouchableOpacity
                  key={f.name}
                  activeOpacity={0.8}
                  style={lv.cell}
                  onPress={() => onRecord(f)}
                  accessibilityRole="button"
                  accessibilityLabel={`记一餐 ${f.name}，${f.pending ? '热量待补充' : `${f.kcal} 千卡`}`}
                >
                  <View style={[lv.ph, { backgroundColor: tint.bg }]}>
                    <Text style={lv.phEmoji}>{f.emoji}</Text>
                    {f.freq > 0 ? <View style={lv.freqBadge}><Text style={lv.freqBadgeText}>{f.freq}</Text></View> : null}
                  </View>
                  <View style={lv.fi}>
                    <Text style={lv.fn} numberOfLines={1}>{f.name}</Text>
                    {f.pending ? (
                      <Text style={lv.fkPending}>待补充</Text>
                    ) : (
                      <>
                        <Text style={lv.fk}>{f.kcal} kcal</Text>
                        <View style={lv.fd}>
                          <View style={[lv.fdSeg, { flex: Math.max(1, Math.round((c!.protein / total) * 10)), backgroundColor: mm.colors.skyCore }]} />
                          <View style={[lv.fdSeg, { flex: Math.max(1, Math.round((c!.carbs / total) * 10)), backgroundColor: mm.colors.honeyCore }]} />
                          <View style={[lv.fdSeg, { flex: Math.max(1, Math.round((c!.fat / total) * 10)), backgroundColor: mm.colors.limeMid }]} />
                        </View>
                      </>
                    )}
                  </View>
                </TouchableOpacity>
              );
            })}
          </View>
        ) : (
          <View style={lv.empty}>
            <Text style={lv.emptyTitle}>没有匹配的食物</Text>
            <Text style={lv.emptySub}>换个关键词，或用「吃什么」抽一张。</Text>
          </View>
        )}

        {/* 口径说明（不编数据） */}
        <View style={lv.note}>
          <Text style={lv.noteText}>
            食物库只放常吃 / 记过的食物，热量取记录值；缺数据的标「待补充」，点格记一餐时可在分析卡里手填克数。
          </Text>
        </View>
      </ScrollView>

      {drawOpen ? (
        <BottomSheetOverlay onRequestClose={() => setDrawOpen(false)} closeLabel="关闭抽签">
          <DrawSheet list={list} onRecord={(f) => { setDrawOpen(false); onRecord(f); }} onClose={() => setDrawOpen(false)} />
        </BottomSheetOverlay>
      ) : null}
    </View>
  );
}

/* ── 抽签弹层 ── */
function DrawSheet({ list, onRecord, onClose }: {
  list: LibFood[];
  onRecord: (f: LibFood) => void;
  onClose: () => void;
}) {
  const [drawn, setDrawn] = useState<LibFood | null>(null);
  const [sides, setSides] = useState<LibFood[]>([]);
  const draw = () => {
    if (list.length === 0) return;
    const pool = [...list];
    const pick = pool.splice(Math.floor(Math.random() * pool.length), 1)[0];
    const others: LibFood[] = [];
    while (others.length < 4 && pool.length > 0) {
      others.push(pool.splice(Math.floor(Math.random() * pool.length), 1)[0]);
    }
    setDrawn(pick);
    setSides(others);
  };
  // 打开即抽一张：少一步「点抽取才见结果」的空等
  useEffect(() => { draw(); /* eslint-disable-line react-hooks/exhaustive-deps */ }, []);

  // 侧卡位置：左右各两张，扇形展开（±11°/±5°）
  const sidePos = [
    { tx: -72, ty: -10, rot: '-11deg' },
    { tx: -40, ty: -4, rot: '-5deg' },
    { tx: 40, ty: -4, rot: '5deg' },
    { tx: 72, ty: -10, rot: '11deg' },
  ];

  return (
    <View style={ds.sheet}>
      <View style={ds.grab} />
      <View style={ds.head}>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={ds.headTitle}>今天吃什么</Text>
          <Text style={ds.headSub}>从 {list.length} 种常吃食物里随机抽一张</Text>
        </View>
        <TouchableOpacity style={ds.xBtn} onPress={onClose} accessibilityLabel="关闭抽签" hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
          <Text style={ds.xBtnText}>✕</Text>
        </TouchableOpacity>
      </View>

      <View style={ds.deck}>
        {drawn ? (
          <>
            {sides.map((f, i) => {
              const p = sidePos[i];
              return (
                <View key={`${f.name}-${i}`} style={[ds.card, { transform: [{ translateX: p.tx }, { translateY: p.ty }, { rotate: p.rot }] }]}>
                  <View style={[ds.cardTile, { backgroundColor: (CAT_TINT[f.cat] ?? CAT_TINT.零食).bg }]}>
                    <Text style={ds.cardEmoji}>{f.emoji}</Text>
                  </View>
                  <View style={ds.cardCap}>
                    <Text style={ds.cardCapName} numberOfLines={1}>{f.name}</Text>
                    <Text style={ds.cardCapKcal}>{f.pending ? '待补充' : `${f.kcal} kcal`}</Text>
                  </View>
                </View>
              );
            })}
            {/* 选中卡：放大 + 蜜色描边 */}
            <View style={[ds.card, ds.cardWin]}>
              <View style={ds.badge}><Text style={ds.badgeText}>选中</Text></View>
              <View style={[ds.cardTile, { backgroundColor: (CAT_TINT[drawn.cat] ?? CAT_TINT.零食).bg }]}>
                <Text style={[ds.cardEmoji, { fontSize: theme.fs(44) }]}>{drawn.emoji}</Text>
              </View>
              <View style={ds.cardCap}>
                <Text style={[ds.cardCapName, { fontSize: theme.fontSize.sm }]} numberOfLines={1}>{drawn.name}</Text>
                <Text style={ds.cardCapKcal}>{drawn.pending ? '待补充' : `${drawn.kcal} kcal · ${drawn.portion}`}</Text>
              </View>
            </View>
          </>
        ) : (
          <View style={[ds.card, ds.cardWin, { alignItems: 'center', justifyContent: 'center' }]}>
            <Text style={ds.cardEmpty}>还没有可抽的食物</Text>
          </View>
        )}
      </View>

      <View style={ds.ctaRow}>
        <TouchableOpacity
          activeOpacity={0.8}
          style={ds.primary}
          disabled={!drawn}
          onPress={() => { if (drawn) onRecord(drawn); }}
          accessibilityRole="button"
          accessibilityLabel={drawn ? `记一餐 ${drawn.name}` : '抽一张'}
        >
          <Text style={ds.primaryText}>{drawn ? `记这一餐 · ${drawn.name}` : '抽一张'}</Text>
        </TouchableOpacity>
        <TouchableOpacity activeOpacity={0.7} style={ds.ghost} onPress={draw} accessibilityRole="button" accessibilityLabel="再抽一次">
          <Text style={ds.ghostText}>再抽一次</Text>
        </TouchableOpacity>
      </View>
      <Text style={ds.note}>不想吃就再抽一次或关掉，抽签不自动写入记录</Text>
    </View>
  );
}

/* ── 样式 ── */
const lv = StyleSheet.create({
  page: { flex: 1, width: '100%' },
  scroll: { flex: 1, width: '100%' },
  scrollContent: { paddingBottom: theme.sp(4) },
  searchRow: { flexDirection: 'row', alignItems: 'center', gap: theme.sp(2), marginBottom: theme.sp(2.5) },
  search: {
    flex: 1, minWidth: 0, height: theme.sp(10), borderRadius: theme.radius.pill,
    backgroundColor: theme.colors.cardBg, borderWidth: 1, borderColor: theme.colors.cardBorder,
    flexDirection: 'row', alignItems: 'center', paddingHorizontal: theme.sp(3), gap: theme.sp(1.5),
  },
  searchInput: { flex: 1, minWidth: 0, fontSize: theme.fontSize.sm, color: mm.colors.ink, paddingVertical: 0 },
  searchClear: { fontSize: theme.fontSize.sm, color: mm.colors.inkFaint },
  drawBtn: {
    height: theme.sp(10), paddingHorizontal: theme.sp(3), borderRadius: theme.radius.pill, flex: 0,
    alignItems: 'center', justifyContent: 'center',
    backgroundColor: mm.chipBg.lav.bg, borderWidth: 1, borderColor: 'rgba(157,138,240,0.55)',
  },
  drawBtnText: { fontSize: theme.fontSize.xs, fontWeight: theme.weight.semibold as never, color: '#D9CFF9' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: theme.sp(1.5), marginBottom: theme.sp(3) },
  chip: {
    height: theme.sp(7.5), paddingHorizontal: theme.sp(3), borderRadius: theme.radius.pill,
    alignItems: 'center', justifyContent: 'center',
    backgroundColor: mm.colors.emptyFill, borderWidth: 1, borderColor: theme.colors.ui.borderSoft,
  },
  chipOn: { backgroundColor: 'rgba(255,255,255,0.9)', borderColor: 'transparent' },
  chipText: { fontSize: theme.fontSize.xs, color: mm.colors.inkSoft },
  chipTextOn: { color: '#123055', fontWeight: theme.weight.semibold as never },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: theme.sp(2), justifyContent: 'space-between' },
  cell: {
    // ★ 一行三张：31.4% 在 328dp 内容宽（360dp 屏 − 2×16dp 页边）下放不下第三张（3×w+2×gap>宽）
    //   → 收到 31% 并用 space-between 吸收余量（用户反馈：必须一行三个）
    width: '31%', flexGrow: 0, borderRadius: theme.sp(3.5), overflow: 'hidden',
    backgroundColor: theme.colors.cardBg, borderWidth: 1, borderColor: theme.colors.cardBorder,
  },
  ph: { width: '100%', aspectRatio: 1, alignItems: 'center', justifyContent: 'center' },
  phEmoji: { fontSize: theme.fs(34) },
  freqBadge: {
    position: 'absolute', top: theme.sp(1.5), right: theme.sp(1.5),
    minWidth: theme.sp(5), height: theme.sp(5), borderRadius: theme.radius.pill,
    alignItems: 'center', justifyContent: 'center', paddingHorizontal: theme.sp(1),
    backgroundColor: 'rgba(10,41,79,0.55)',
  },
  freqBadgeText: { fontSize: theme.fontSize.tiny, fontWeight: theme.weight.bold as never, color: mm.colors.honeyCore },
  fi: { paddingHorizontal: theme.sp(2), paddingTop: theme.sp(1.5), paddingBottom: theme.sp(2) },
  fn: { fontSize: theme.fontSize.micro, fontWeight: theme.weight.semibold as never, color: mm.colors.ink },
  fk: { fontSize: theme.fontSize.micro, color: mm.colors.honeyCore, marginTop: 2, fontWeight: theme.weight.semibold as never },
  fkPending: { fontSize: theme.fontSize.micro, color: mm.colors.inkFaint, marginTop: 2 },
  fd: { flexDirection: 'row', gap: 2, marginTop: theme.sp(1.5) },
  fdSeg: { height: theme.sp(1), borderRadius: theme.radius.pill },
  empty: { alignItems: 'center', paddingVertical: theme.sp(10) },
  emptyTitle: { fontSize: theme.fontSize.body, fontWeight: theme.weight.semibold as never, color: mm.colors.ink },
  emptySub: { fontSize: theme.fontSize.xs, color: mm.colors.inkFaint, marginTop: theme.sp(1) },
  note: {
    marginTop: theme.sp(3), borderRadius: theme.sp(3), padding: theme.sp(2.5),
    backgroundColor: mm.colors.emptyFill, borderWidth: 1, borderColor: theme.colors.ui.borderSoft,
  },
  noteText: { fontSize: theme.fontSize.tiny, lineHeight: theme.fs(15), color: 'rgba(255,255,255,0.6)' },
});

const ds = StyleSheet.create({
  sheet: {
    height: theme.sp(142),
    borderTopLeftRadius: theme.sp(6.5), borderTopRightRadius: theme.sp(6.5),
    backgroundColor: theme.colors.bgMid, borderTopWidth: 1, borderTopColor: theme.colors.cardBorder,
    paddingHorizontal: theme.sp(4.5), paddingTop: theme.sp(2.5), paddingBottom: theme.sp(5),
  },
  grab: { width: theme.sp(9.5), height: theme.sp(1), borderRadius: theme.radius.pill, backgroundColor: 'rgba(255,255,255,0.28)', alignSelf: 'center', marginBottom: theme.sp(3.5) },
  head: { flexDirection: 'row', alignItems: 'flex-start', gap: theme.sp(2) },
  headTitle: { fontSize: theme.fontSize.lg, fontWeight: theme.weight.semibold as never, color: mm.colors.ink },
  headSub: { fontSize: theme.fontSize.xs, color: mm.colors.inkFaint, marginTop: theme.sp(1) },
  xBtn: {
    width: theme.sp(7.5), height: theme.sp(7.5), borderRadius: theme.radius.pill,
    alignItems: 'center', justifyContent: 'center',
    backgroundColor: mm.colors.emptyFill, borderWidth: 1, borderColor: theme.colors.cardBorder,
  },
  xBtnText: { fontSize: theme.fontSize.sm, color: mm.colors.inkSoft },
  deck: { flex: 1, minHeight: 0, marginVertical: theme.sp(2.5) },
  card: {
    position: 'absolute', left: '50%', top: '50%',
    width: theme.sp(37), height: theme.sp(47),
    marginLeft: -theme.sp(18.5), marginTop: -theme.sp(23.5),
    borderRadius: theme.sp(4), overflow: 'hidden',
    // ★ D-04：近实底深海蓝——半透明 glass 会让底层网格文字穿透卡面显乱
    backgroundColor: 'rgba(16,49,86,0.97)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.20)',
  },
  cardWin: {
    borderColor: 'rgba(240,196,110,0.85)', borderWidth: 1.5,
    transform: [{ scale: 1.12 }],
    // RN 无 zindex elevated API for siblings order → 放最后 + scale 即可视觉置顶
  },
  cardTile: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  cardEmoji: { fontSize: theme.fs(34) },
  cardCap: {
    paddingHorizontal: theme.sp(2), paddingTop: theme.sp(1), paddingBottom: theme.sp(2),
    backgroundColor: 'rgba(10,41,79,0.82)',
  },
  cardCapName: { fontSize: theme.fontSize.micro, fontWeight: theme.weight.semibold as never, color: mm.colors.ink },
  cardCapKcal: { fontSize: theme.fontSize.tiny, color: mm.colors.honeyCore, marginTop: 1 },
  cardEmpty: { fontSize: theme.fontSize.sm, color: mm.colors.inkFaint, textAlign: 'center', paddingHorizontal: theme.sp(3) },
  badge: {
    position: 'absolute', top: theme.sp(2.5), alignSelf: 'center', zIndex: 2,
    backgroundColor: mm.colors.honeyCore, borderRadius: theme.radius.pill,
    paddingHorizontal: theme.sp(3), paddingVertical: theme.sp(0.75),
  },
  badgeText: { fontSize: theme.fontSize.tiny, fontWeight: theme.weight.bold as never, color: '#123055' },
  ctaRow: { flexDirection: 'row', alignItems: 'center', gap: theme.sp(2.5) },
  primary: {
    flex: 1, height: theme.sp(13), borderRadius: theme.radius.pill,
    alignItems: 'center', justifyContent: 'center',
    backgroundColor: 'rgba(255,255,255,0.32)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.30)',
  },
  primaryText: { fontSize: theme.fontSize.body, fontWeight: theme.weight.semibold as never, color: mm.colors.btnTextOnGrad },
  ghost: {
    height: theme.sp(13), paddingHorizontal: theme.sp(4), borderRadius: theme.radius.pill,
    alignItems: 'center', justifyContent: 'center',
    backgroundColor: theme.colors.cardBg, borderWidth: 1, borderColor: theme.colors.cardBorder,
  },
  ghostText: { fontSize: theme.fontSize.xs, fontWeight: theme.weight.semibold as never, color: mm.colors.inkFaint },
  note: { fontSize: theme.fontSize.tiny, color: mm.colors.inkFaint, textAlign: 'center', marginTop: theme.sp(2.5) },
});
