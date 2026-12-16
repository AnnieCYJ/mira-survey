/**
 * 行动页（Meditation / Tools）
 *
 * ★ 2026-12-02 视觉重设计：按概念稿 tests/docs/action_page_redesign.html 的
 *   「深蓝延续版」落到 RN（与其余模块统一深海渐变底）。结构 = 标题/副标题 → 倾斜蓝卡（今日一件小事）→
 *   分类胶囊 → 「查看全部」→ 横滑工具卡 → 底部悬浮 tab。
 *   保留原有：性别闸门入口文案、4 个真实工具及其路由、每日任务轮换与完成状态。
 *   移除：原「今日一练」勾选卡（内容并入倾斜蓝卡）、叠牌手势/小点指示器。
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  View, Text, StyleSheet, TouchableOpacity, Image, Animated, ScrollView,
  StatusBar, useWindowDimensions,
} from 'react-native';
import Svg, { Circle, Path } from 'react-native-svg';
import { LinearGradient } from 'expo-linear-gradient';
import { useNavigation, useFocusEffect, CompositeNavigationProp } from '@react-navigation/native';
import type { BottomTabNavigationProp } from '@react-navigation/bottom-tabs';
import type { StackNavigationProp } from '@react-navigation/stack';
import { theme } from '../theme/theme';
import ScreenContainer from '../components/ScreenContainer';
import GlassCTA, { glassText } from '../components/GlassCTA';
import type { RootStackParamList } from '../navigation/RootStackNavigator';
import type { TabParamList } from '../navigation/BottomTabNavigator';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  todayTask, isTodayDone, toggleTodayDone, isWalkDone, WALK_TASK_IDS,
} from '../data/microTasks';
import { loadFoodLogs, dateKeyOf } from '../lib/foodAi';
import { useShowCycle } from '../data/cycleScope';
import { TOOL_IMAGE_DATA } from '../assets/toolImageData';

/* 资源下载链路曾在真机失败 → 图片统一走内联 data URI，下面 require 作兜底。 */
const TOOL_IMAGES_FALLBACK: Record<string, number> = {
  '情绪调节': require('../assets/tool_emotion.jpg'),
  '提升颜值': require('../assets/tool_recovery.jpg'),
  '营养搭配': require('../assets/tool_food.jpg'),
  '运动建议': require('../assets/tool_activity.jpg'),
  '运动盲盒': require('../assets/tool_walkbox.jpg'),
  '稳定睡眠': require('../assets/tool_sleep.jpg'),
  '知识科普': require('../assets/tool_learn.jpg'),
};

function ToolCardImage({ toolKey }: { toolKey: string }) {
  const [stage, setStage] = React.useState(0);
  const uri = TOOL_IMAGE_DATA[toolKey];
  const fallback = TOOL_IMAGES_FALLBACK[toolKey];
  if (stage === 0 && uri) {
    return <Image source={{ uri }} style={StyleSheet.absoluteFill} resizeMode="cover" onError={() => setStage(1)} />;
  }
  if (stage <= 1 && fallback) {
    return <Image source={fallback} style={StyleSheet.absoluteFill} resizeMode="cover" onError={() => setStage(2)} />;
  }
  return (
    <View style={[StyleSheet.absoluteFill, cardImgFail.box]}>
      <Text style={cardImgFail.text}>图片加载失败 · {toolKey}</Text>
    </View>
  );
}

const cardImgFail = StyleSheet.create({
  box: { alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(255,255,255,0.11)' },
  text: { color: '#E2554E', fontSize: theme.fontSize.xs, fontWeight: '600' },
});

type ToolItem = {
  key: string;
  /** 显示名（2026-12-09 用户：运动建议 → 轻松运动）。key 保持内部标识不动，图片/任务别名不受影响。 */
  label?: string;
  d?: string;
  m?: string;
  route?: { name: keyof RootStackParamList | string; params?: any };
};

// ★ 2026-12-09 轻活动：复用已有「运动建议」图与分类，指向最小可跑课程页。
//   口径：轻活动不叫运动/健身，不做热量挑战；文案平实、不命令。
const GENTLE_TOOL: ToolItem = {
  key: '运动建议', label: '轻松运动', d: '不用换衣服，从现在的位置开始。', m: '床上 / 椅子 / 站着 · 3–6 分钟 · 语音引导', route: { name: 'GentleMovement' },
};

const TOOLS_CYCLE: ToolItem[] = [
  { key: '稳定睡眠', d: '睡好，恢复更快，状态更稳。', m: '3 段助眠音 · 睡眠回顾', route: { name: 'Breathing' } },
  { key: '情绪调节', d: '缓一缓，把紧绷的情绪松下来。', m: '4 段冥想 · 3 个呼吸练习', route: { name: 'EmotionIntervene' } },
  { key: '营养搭配', d: '吃对，激素稳，能量也更平稳。', m: '6 份食谱 · 经期饮食指南', route: { name: 'FoodScan' } },
  GENTLE_TOOL,
  { key: '运动盲盒', d: '跟着箭头走，到了才知道去哪。', m: '1–5 km · 到达才揭晓', route: { name: 'WalkBox' } },
];

const TOOLS_GENERAL: ToolItem[] = [
  { key: '稳定睡眠', d: '睡好，恢复更快，状态更稳。', m: '3 段助眠音 · 睡眠回顾', route: { name: 'Breathing' } },
  { key: '情绪调节', d: '缓一缓，把紧绷的情绪松下来。', m: '4 段冥想 · 3 个呼吸练习', route: { name: 'EmotionIntervene' } },
  { key: '营养搭配', d: '吃对，一天的精力更平稳。', m: '6 份食谱 · 日常饮食指南', route: { name: 'FoodScan' } },
  GENTLE_TOOL,
  { key: '运动盲盒', d: '跟着箭头走，到了才知道去哪。', m: '1–5 km · 到达才揭晓', route: { name: 'WalkBox' } },
];

/* 深蓝延续配色（与其余模块同一套 theme 渐变） */
const INK = '#FFFFFF';
const INK_SOFT = 'rgba(255,255,255,0.78)';
const META = 'rgba(255,255,255,0.62)';
const CHIP_BG = 'rgba(255,255,255,0.13)';
const CHIP_INK = 'rgba(255,255,255,0.78)';

/** 今日任务 → 配图与「去看看」入口：按任务内容匹配，不再固定用同一张图。 */
const TASK_TOOL_KEY: Record<string, string> = {
  walk5: '运动盲盒', nosound: '运动盲盒', stretch: '运动建议', sun5: '运动建议',
  breath6: '稳定睡眠', eyes5: '稳定睡眠', phone: '稳定睡眠',
  eatmind: '营养搭配', water1: '营养搭配',
  praise: '情绪调节', note1: '情绪调节', good1: '情绪调节',
};
const TASK_ROUTE: Record<string, { name: any; params?: any }> = {
  walk5: { name: 'WalkBox' }, nosound: { name: 'WalkBox' }, stretch: { name: 'WalkBox' }, sun5: { name: 'WalkBox' },
  breath6: { name: 'Breathing' }, eyes5: { name: 'Breathing' }, phone: { name: 'Breathing' },
  eatmind: { name: 'FoodScan' }, water1: { name: 'FoodScan' },
  praise: { name: 'EmotionIntervene' }, note1: { name: 'EmotionIntervene' }, good1: { name: 'EmotionIntervene' },
};

export default function MeditationScreen() {
  const showCycle = useShowCycle();
  const tools = showCycle ? TOOLS_CYCLE : TOOLS_GENERAL;

  type NavProp = CompositeNavigationProp<BottomTabNavigationProp<TabParamList>, StackNavigationProp<RootStackParamList>>;
  const navigation = useNavigation<NavProp>();
  const { width: winW } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const bleedW = Math.min(winW, theme.layout.maxWidth ?? winW);

  /* 浅底页 → 状态栏深色图标；离开时恢复其它深底页的浅色图标 */
  useFocusEffect(useCallback(() => {
    StatusBar.setBarStyle('light-content', true);
    return () => StatusBar.setBarStyle('light-content', true);
  }, []));

  /* 头部随滚动淡出（与首页同一套强度） */
  const scrollY = useRef(new Animated.Value(0)).current;
  const headOpacity = scrollY.interpolate({ inputRange: [0, 110], outputRange: [1, 0], extrapolate: 'clamp' });
  const headLift = scrollY.interpolate({ inputRange: [0, 110], outputRange: [0, -14], extrapolate: 'clamp' });

  /* 今日一件小事：同一天恒定、跨天自然换。
   * ★ 2026-12-02（用户）：走路任务（walk5/nosound）没真走不能标完成——
   *   完成只认运动盲盒写入的真实距离标记，不接受点卡面手动打卡。
   *   「有一餐专心吃」仍可由真实饮食记录自动完成；其余仍自报打卡。 */
  const task = useMemo(() => todayTask(), []);
  const isWalkTask = WALK_TASK_IDS.has(task.id);
  const [manualDone, setManualDone] = useState(false);
  const [autoDone, setAutoDone] = useState(false);
  const refreshDone = useCallback(() => {
    if (isWalkTask) {
      isWalkDone().then(setAutoDone).catch(() => setAutoDone(false));
      setManualDone(false); // 走路任务不读手动打卡
      return;
    }
    isTodayDone().then(setManualDone).catch(() => {});
    if (task.id === 'eatmind') {
      try { setAutoDone(loadFoodLogs().some((l) => l.dateKey === dateKeyOf())); }
      catch { setAutoDone(false); }
    } else {
      setAutoDone(false);
    }
  }, [task.id, isWalkTask]);
  useEffect(refreshDone, [refreshDone]);
  useFocusEffect(refreshDone);
  const done = isWalkTask ? autoDone : (manualDone || autoDone);

  const onHeroExplore = useCallback(() => {
    const r = TASK_ROUTE[task.id];
    if (r) navigation.navigate(r.name, r.params);
  }, [navigation, task.id]);

  const onHeroPress = () => {
    if (isWalkTask) { onHeroExplore(); return; } // 走路任务：点卡面 = 去真正走一趟，不打卡
    if (autoDone) return; // 已发生的事实不能点掉
    toggleTodayDone().then(setManualDone).catch(() => {});
  };

  /* 分类胶囊：全部 + 4 个真实工具；点击筛选下方卡片 */
  const [filter, setFilter] = useState('all');
  const shown = filter === 'all' ? tools : tools.filter((t) => t.key === filter);

  /* 2026-12-03 修复：从「全部」滑到最右再点分类，卡片轨道 offset 不归零，
     筛选后只剩 1 张卡却停在视口外 → 用户看到空白。切换分类时强制回到 x=0。 */
  const railRef = useRef<ScrollView | null>(null);
  const changeFilter = useCallback((next: string) => {
    setFilter(next);
    try { railRef.current?.scrollTo({ x: 0, animated: false }); } catch { /* noop */ }
  }, []);
  useEffect(() => {
    // 渲染提交后再兜底归零一次，避免 contentSize 变化把 offset clamp 到非 0
    const id = requestAnimationFrame(() => {
      try { railRef.current?.scrollTo({ x: 0, animated: false }); } catch { /* noop */ }
    });
    return () => cancelAnimationFrame(id);
  }, [filter]);
  const openTool = useCallback((item: ToolItem) => {
    if (!item.route) return;
    // @ts-ignore —— route.name 为已知导航名，params 已按各页约定写好
    navigation.navigate(item.route.name as any, item.route.params);
  }, [navigation]);
  const heroToolKey = TASK_TOOL_KEY[task.id] || '情绪调节';
  const heroUri = TOOL_IMAGE_DATA[heroToolKey];
  const heroSource: any = heroUri ? { uri: heroUri } : TOOL_IMAGES_FALLBACK[heroToolKey];
  const heroW = bleedW - 28; // 左右各留 14pt：比内容区各外扩 10pt，同时保证右侧圆角不出屏
  const heroH = Math.round(Math.min(190, bleedW * 0.48));

  return (
    <View style={styles.page}>
      <LinearGradient
        colors={['#1F4C7E', '#113861', '#0A294F']}
        locations={[0, 0.46, 1]}
        style={StyleSheet.absoluteFill}
      />
      <ScreenContainer
        compactTop
        scrollY={scrollY}
        topFadeColor={theme.colors.bgTop}
        // 行动页内容较少：收紧内容底与悬浮 Tab 的留白（全局 pageBottomPad 留了 raised+20 偏多）
        contentStyle={{ paddingBottom: theme.layout.tabBarHeight + insets.bottom + 12 }}
      >
        <Animated.View style={{ opacity: headOpacity, transform: [{ translateY: headLift }] }}>
          <Text style={styles.title}>行动</Text>
          <Text style={styles.subtitle}>小的改变，积累起来也很了不起</Text>
        </Animated.View>

        {/* 倾斜磨砂玻璃卡（2026-12-04 用户：实色蓝改磨砂透明质感）：照片全幅铺底 +
            深色半透渐变压住文字侧，照片从玻璃后透出；走路任务点卡面=去真走一趟（不打卡），其余点卡面标记完成 */}
        <View style={[styles.hero, { width: heroW, height: heroH, marginLeft: -(theme.space.screen - 14) }]}>
          <Image source={heroSource} style={styles.heroPhoto} resizeMode="cover" />
          <LinearGradient
            colors={['rgba(13,36,74,0.86)', 'rgba(13,36,74,0.60)', 'rgba(13,36,74,0.24)', 'rgba(13,36,74,0.08)']}
            locations={[0.12, 0.42, 0.72, 1]}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 0 }}
            style={StyleSheet.absoluteFill}
          />
          {/* 卡面点击层：单独一层，不与「去看看」按钮嵌套，避免点按钮时误打卡 */}
          <TouchableOpacity
            style={StyleSheet.absoluteFill}
            activeOpacity={1}
            onPress={onHeroPress}
            accessibilityRole="button"
            accessibilityLabel={
              isWalkTask
                ? (done ? `今日已完成：${task.title}` : `去完成：${task.title}`)
                : (done ? '取消今日完成标记' : '标记今日小事已完成')
            }
          />
          <View style={styles.heroTxt} pointerEvents="box-none">
            <Svg pointerEvents="none" width={34} height={22} viewBox="0 0 34 22" fill="none" stroke="#FFFFFF" strokeWidth={2} strokeLinecap="round">
              <Path d="M4 18 10 6" /><Path d="M14 20 20 8" /><Path d="M24 18 30 10" />
            </Svg>
            <Text style={styles.heroTitle} numberOfLines={1}>{task.title}</Text>
            <Text style={styles.heroSub}>今日一件小事</Text>
            {/* ★ 2026-12-04（用户）：没完成 = 「去看看」；完成 = 「已完成」大字、够明显，二者不再同屏 */}
            {done ? (
              <View style={styles.heroDonePill} pointerEvents="none">
                <Svg width={20} height={20} viewBox="0 0 24 24">
                  <Circle cx={12} cy={12} r={10} fill="#1FA36B" />
                  <Path d="M7.3 12.3l3.1 3.1 6.3-6.6" fill="none" stroke="#FFFFFF" strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round" />
                </Svg>
                <Text style={styles.heroDoneTxt}>已完成</Text>
              </View>
            ) : (
              <GlassCTA
                onPress={onHeroExplore}
                style={styles.heroBtn}
                contentStyle={styles.heroBtnInner}
                accessibilityLabel={`去看看：${task.title}`}
              >
                <Text style={[glassText.primary, styles.heroBtnTxt]}>去看看</Text>
                <Svg width={15} height={15} viewBox="0 0 24 24" fill="none" stroke="#FFFFFF" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round">
                  <Path d="M5 12h13M13 7l5 5-5 5" />
                </Svg>
              </GlassCTA>
            )}
          </View>
        </View>

        {/* 分类胶囊（下方无横线，紧贴卡片；同轨道一样出血，避免右侧被裁出硬边） */}
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={styles.railScroll}
          contentContainerStyle={styles.chips}
        >
          <TouchableOpacity
            key="all"
            activeOpacity={0.8}
            onPress={() => changeFilter('all')}
            style={[styles.chip, filter === 'all' && styles.chipOn]}
          >
            <Text style={[styles.chipTxt, filter === 'all' && styles.chipTxtOn]}>全部</Text>
          </TouchableOpacity>
          {tools.map((t) => (
            <TouchableOpacity
              key={t.key}
              activeOpacity={0.8}
              onPress={() => changeFilter(t.key)}
              style={[styles.chip, filter === t.key && styles.chipOn]}
            >
              <Text style={[styles.chipTxt, filter === t.key && styles.chipTxtOn]}>{t.label ?? t.key}</Text>
            </TouchableOpacity>
          ))}
        </ScrollView>

        <View style={styles.sectionHead}>
          <TouchableOpacity activeOpacity={0.7} onPress={() => changeFilter('all')}>
            <Text style={styles.sectionAction}>查看全部 ›</Text>
          </TouchableOpacity>
        </View>

        {/* ★ 2026-12-04 修复（用户：饮食/运动卡右边能看见一条竖线边）：
            轨道曾被 ScreenContainer 的横向 padding 裁窄，卡片右侧被硬切出一条竖直边。
            轨道出血到全屏宽，padding 由内容区自己负责，卡片再也不会被裁。 */}
        <ScrollView
          ref={railRef}
          horizontal
          showsHorizontalScrollIndicator={false}
          style={styles.railScroll}
          contentContainerStyle={styles.rail}
        >
          {shown.map((t) => (
            <TouchableOpacity
              key={t.key}
              activeOpacity={0.9}
              onPress={() => openTool(t)}
              accessibilityRole="button"
              accessibilityLabel={`打开${t.key}`}
              style={styles.tool}
            >
              <View style={styles.thumb}>
                <ToolCardImage toolKey={t.key} />
                {t.key === '稳定睡眠' ? (
                  <View style={styles.badge}><Text style={styles.badgeTxt}>常用</Text></View>
                ) : null}
              </View>
              <View style={styles.nameRow}>
                <Text style={styles.name} numberOfLines={1}>{t.label ?? t.key}</Text>
                <View style={styles.go}>
                  <Svg width={13} height={13} viewBox="0 0 24 24" fill="none" stroke={INK} strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round">
                    <Path d="M9 6l6 6-6 6" />
                  </Svg>
                </View>
              </View>
              {t.d ? <Text style={styles.desc} numberOfLines={1}>{t.d}</Text> : null}
              {t.m ? <Text style={styles.meta} numberOfLines={1}>{t.m}</Text> : null}
            </TouchableOpacity>
          ))}
        </ScrollView>
      </ScreenContainer>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  title: {
    fontSize: theme.fontSize.h1,
    fontWeight: theme.weight.medium,
    color: INK,
    letterSpacing: -0.5,
    marginBottom: theme.sp(0.5),
  },
  subtitle: {
    fontSize: theme.fontSize.sm,
    color: INK_SOFT,
    fontWeight: theme.weight.medium as any,
    marginTop: theme.sp(1),
  },

  /* 磨砂玻璃卡（2026-12-05：按用户要求放正，不再倾斜） */
  hero: {
    marginTop: 48,
    borderRadius: 28,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.22)',
    shadowColor: '#0A294F',
    shadowOffset: { width: 0, height: 12 },
    shadowOpacity: 0.3,
    shadowRadius: 20,
    elevation: 6,
  },
  heroPhoto: {
    position: 'absolute', top: 0, bottom: 0, right: 0, width: '100%',
  },
  heroTxt: {
    position: 'absolute', left: 20, top: 18, right: 20, alignItems: 'flex-start',
  },
  heroTitle: {
    marginTop: 14,
    fontSize: 31,
    lineHeight: 36,
    fontWeight: '800',
    letterSpacing: -1.2,
    color: '#FFFFFF',
    textShadowColor: 'rgba(16,52,120,0.35)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 6,
  },
  heroSub: {
    marginTop: 0,
    fontSize: 13,
    fontWeight: '600',
    color: 'rgba(255,255,255,0.9)',
    textShadowColor: 'rgba(16,52,120,0.35)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 5,
  },
  /* 已完成态：大一号白底绿勾胶囊，替代「去看看」，一眼看清今天做完了 */
  heroDonePill: {
    marginTop: 14,
    flexDirection: 'row', alignItems: 'center', gap: 8,
    paddingHorizontal: 18, paddingVertical: 11,
    borderRadius: 999, backgroundColor: '#FFFFFF',
    shadowColor: '#0A294F', shadowOffset: { width: 0, height: 5 },
    shadowOpacity: 0.24, shadowRadius: 10, elevation: 3,
  },
  heroDoneTxt: { color: '#1FA36B', fontSize: 16, fontWeight: '800' },
  /* ★ 2026-12-10：去看看改磨砂玻璃，与全 App 主按钮统一 */
  heroBtn: { marginTop: 16, borderRadius: 999 },
  heroBtnInner: {
    flexDirection: 'row', alignItems: 'center', gap: 8,
    paddingHorizontal: 17, paddingVertical: 10,
  },
  heroBtnTxt: { fontSize: 13 },

  /* 分类胶囊 */
  chips: {
    flexDirection: 'row', alignItems: 'center', gap: 8,
    marginTop: 48, paddingLeft: theme.space.screen, paddingRight: theme.space.screen,
  },
  chip: {
    paddingHorizontal: 15, paddingVertical: 8, borderRadius: 999,
    backgroundColor: CHIP_BG, borderWidth: 1, borderColor: 'rgba(255,255,255,0.18)', alignItems: 'center', justifyContent: 'center',
  },
  chipOn: { backgroundColor: '#FFFFFF' },
  chipTxt: { fontSize: 12.5, fontWeight: '600', color: CHIP_INK },
  chipTxtOn: { color: '#1B2240' },

  /* 区块：无横线、与卡片紧贴 */
  sectionHead: {
    minHeight: 18, marginTop: 6, marginBottom: 2, alignItems: 'flex-end',
  },
  sectionAction: { fontSize: 12.5, fontWeight: '600', color: theme.colors.accentText, paddingVertical: 4 },

  /* 横滑工具卡：负 margin 出血到全屏宽，避免被内容区 padding 裁出竖边 */
  railScroll: { marginLeft: -theme.space.screen, marginRight: -theme.space.screen },
  rail: {
    flexDirection: 'row', gap: 12,
    paddingLeft: theme.space.screen, paddingRight: theme.space.screen, paddingBottom: 6,
  },
  tool: { width: 158 },
  thumb: {
    position: 'relative', width: 158, height: 136,
    borderRadius: 16, overflow: 'hidden', backgroundColor: 'rgba(255,255,255,0.11)',
    borderWidth: 1, borderColor: 'rgba(255,255,255,0.18)',
    shadowColor: INK, shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.12, shadowRadius: 14, elevation: 3,
  },
  badge: {
    position: 'absolute', top: 9, left: 9,
    paddingHorizontal: 8, paddingVertical: 4, borderRadius: 999,
    backgroundColor: 'rgba(255,255,255,0.94)',
  },
  badgeTxt: { fontSize: 10, fontWeight: '700', color: '#1B2240' }, // 白底徽标固定深字，不随主题变量变白
  nameRow: { flexDirection: 'row', alignItems: 'center', marginTop: 10 },
  name: { flex: 1, fontSize: 14, fontWeight: '600', color: INK },
  go: {
    width: 24, height: 24, borderRadius: 12, alignItems: 'center', justifyContent: 'center',
    backgroundColor: 'rgba(255,255,255,0.16)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.18)',
  },
  desc: { marginTop: 5, fontSize: 11.5, color: INK_SOFT, lineHeight: 16 },
  meta: { marginTop: 2, fontSize: 11, color: META, lineHeight: 15 },
});
