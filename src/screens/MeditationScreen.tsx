import React, { useCallback, useEffect, useRef, useMemo, useState } from 'react';
import {
  View, Text, StyleSheet, TouchableOpacity, Image, Animated, ScrollView, Pressable,
  PanResponder, Easing, useWindowDimensions, StatusBar,
} from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { LinearGradient } from 'expo-linear-gradient';
import { useNavigation, useFocusEffect, CompositeNavigationProp } from '@react-navigation/native';
import type { BottomTabNavigationProp } from '@react-navigation/bottom-tabs';
import type { StackNavigationProp } from '@react-navigation/stack';
import { theme } from '../theme/theme';
import { mm } from '../theme/mindmate';
import ScreenContainer from '../components/ScreenContainer';
import type { RootStackParamList } from '../navigation/RootStackNavigator';
import type { TabParamList } from '../navigation/BottomTabNavigator';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { RingBle } from '../ble/RingBleManager';
import { buildToolCtx } from '../lib/toolRecommend';
import { getToolPhaseLine } from '../lib/toolTips';
import { listHabits, undoHabit, type HabitEntry } from '../data/habitSuggestions';
import DailyMicroTaskCard from '../components/DailyMicroTaskCard'; // ★ 2026-11-30：每日一练勾选卡
import { useShowCycle } from '../data/cycleScope';


/* ★ 2026-10-11 重做版：6 张工具卡图全部重新产出（源图按 4:5 精确裁切，无拉伸、无模糊补边）。
   所有图自身比例就是卡片的 4:5，渲染统一 cover 铺满，不再有任何「模糊铺底 + contain」分支。
   ⚠️ 真机曾出现「卡片区域渲染为纯色块」：Metro 的资源下载链路在设备上没走通（bundle 里 asset 记录、
   HTTP 200、字节数全部核对无误，但设备端就是不显示）。
   对策：图片改为 **内联 base64 data URI**（随 JS bundle 一起下发，不经过 asset 下载器），
   下面这份 require 仅作为 data URI 万一失败时的兜底。 */
import { TOOL_IMAGE_DATA } from '../assets/toolImageData';

const TOOL_IMAGES_FALLBACK: Record<string, number> = {
  '情绪调节': require('../assets/tool_emotion.jpg'),
  '提升颜值': require('../assets/tool_recovery.jpg'),
  '营养搭配': require('../assets/tool_food.jpg'),
  '运动建议': require('../assets/tool_activity.jpg'),
  // ★ 2026-12-01：运动盲盒专属配图（散步背影，与工具卡摄影风一致）
  '运动盲盒': require('../assets/tool_walkbox.jpg'),
  '稳定睡眠': require('../assets/tool_sleep.jpg'),
  '知识科普': require('../assets/tool_learn.jpg'),
};

/** 卡片配图三级兜底：① 内联 data URI（随 bundle 必达）→ ② require（Metro asset）→ ③ 明示失败文字。
 *  第 ③ 态是为了下一次真机截图能直接判定：看到红字说明两种加载都失败，而不是「图不对」。 */
function ToolCardImage({ toolKey }: { toolKey: string }) {
  const [stage, setStage] = React.useState(0);
  const uri = TOOL_IMAGE_DATA[toolKey];
  const fallback = TOOL_IMAGES_FALLBACK[toolKey];

  if (stage === 0 && uri) {
    return (
      <Image
        source={{ uri }}
        style={StyleSheet.absoluteFill}
        resizeMode="cover"
        onError={() => setStage(1)}
      />
    );
  }
  if (stage <= 1 && fallback) {
    return (
      <Image
        source={fallback}
        style={StyleSheet.absoluteFill}
        resizeMode="cover"
        onError={() => setStage(2)}
      />
    );
  }
  return (
    <View style={[StyleSheet.absoluteFill, cardImgFail.box]}>
      <Text style={cardImgFail.text}>图片加载失败 · {toolKey}</Text>
    </View>
  );
}

const cardImgFail = StyleSheet.create({
  box: { alignItems: 'center', justifyContent: 'center', backgroundColor: '#F6F4F1' },
  text: { color: '#E2554E', fontSize: theme.fontSize.xs, fontWeight: '600' },
});

/* ★ 2026-10-12（用户重做口径）—— 卡面文案区 = **底部一块白色磨砂玻璃蒙层 + 白字 + 一个按钮**：
   · 蒙层：**只一层**——同一张照片复制一份、整片用同一个模糊半径（18）铺满蒙层区，
     再叠一层白色磨砂玻璃渐变（顶透明 → 底 0.40 白），上缘与清晰图无缝相接。
     ⚠️ 之前用「三层不同模糊」叠出递增糊度，结果**三层之间出现可见的分界台阶**
     （用户：感觉蒙层有两三个不同的层级）——改成单一模糊半径，整片均匀一层，没有接缝。
   · 文案（全白字 + 淡投影托底）：
       ① 小字行：工具名 · 最近处于什么时期（如「黄体期 · 第 24 天」，未记录则「周期未记录」）
       ② 标题行：当下状态（取**真实**数据，如「今日情绪波动 3 次」「昨晚睡眠 82」；无数据显示「—」）
       ③ 建议行：怎么改善（每日微文案，按周期阶段每天轮换）
       ④ 小字行：该工具真实资源数（如「4 段冥想 · 3 个呼吸练习」）
   纯 JS（Image.blurRadius）实现，无原生模块依赖，可热更。 */
const FADE_H_RATIO = 0.40;               // 蒙层区高度 = 卡高 × 该比例（★ 本轮 0.44→0.40：露出更多照片）
const FROST_BLUR = 18;                   // 模糊半径（单一值，整片均匀）
/* ★ 2026-10-12（用户：蒙层要做**渐渐进**的，现在边界太齐、像一块）——
   把蒙层区纵向切成 FROST_STEPS 条，每条都是同一张模糊图（坐标系与卡片一致）、
   但**不透明度逐条递增**（最上面接近 0 → 最下面 1）。
   ⇒ 从清晰到模糊是连续过渡的，看不出"蒙层从哪一行开始"，边界彻底消失。
   相邻两条只差 ~8% 不透明度，肉眼不可分辨；比"叠几层不同模糊"干净得多（后者会露出台阶）。 */
const FROST_STEPS = 8;
/** 第 i 条（0 = 最上）的不透明度：越往下越实，顶部用幂函数压得更淡，收尾更柔 */
const frostAlpha = (i: number) => Math.pow((i + 0.5) / FROST_STEPS, 1.25);

function CardGlassCaption({
  t, toolCtx, cardH, showCycle,
}: { t: ToolItem; toolCtx: any; cardH: number; showCycle: boolean }) {
  // ★ 2026-11-14（用户）：男性不展示「黄体期 · 第 24 天 / 周期未记录」这类女性周期口径。
  const phaseLine = !showCycle
    ? '按今天的状态挑一件'
    : (toolCtx ? (getToolPhaseLine(toolCtx) || '周期未记录') : '周期未记录');

  const uri = TOOL_IMAGE_DATA[t.key];
  const fallback = TOOL_IMAGES_FALLBACK[t.key];
  const src: any = uri ? { uri } : fallback ? Image.resolveAssetSource(fallback) : null;
  const fadeH = Math.round(cardH * FADE_H_RATIO);

  return (
    // box-none：蒙层本身不拦触摸（点卡片任意处 = 打开该工具），但里面的按钮要能收到点击
    <View style={[styles.cardFade, { height: fadeH }]} pointerEvents="none">
      {/* ★ 渐渐进的磨砂蒙层：纵向 12 条，每条同一张模糊图、不透明度从顶到底递增 */}
      {src ? (
        <View style={[StyleSheet.absoluteFill, styles.fadeClip]}>
          {Array.from({ length: FROST_STEPS }).map((_, k) => {
            const i = FROST_STEPS - 1 - k;          // k=0 是最下面那条（最实）
            const sliceH = fadeH / FROST_STEPS;
            return (
              <View
                key={k}
                style={[
                  styles.frostSlice,
                  { height: sliceH + 0.5, bottom: k * sliceH, opacity: frostAlpha(i) },
                ]}
              >
                <Image
                  source={src}
                  style={{ position: 'absolute', left: 0, right: 0, bottom: -(k * sliceH), height: cardH }}
                  resizeMode="cover"
                  blurRadius={FROST_BLUR}
                />
              </View>
            );
          })}
        </View>
      ) : null}
      {/* ① 白色磨砂玻璃感（顶透明 → 底 0.30 白）：保留「奶白磨砂」的质感 */}
      <LinearGradient
        colors={['rgba(255,255,255,0)', 'rgba(255,255,255,0.12)', 'rgba(255,255,255,0.24)', 'rgba(255,255,255,0.3)']}
        locations={[0, 0.28, 0.68, 1]}
        style={StyleSheet.absoluteFill}
        pointerEvents="none"
      />
      {/* ② 压深（顶透明 → 底 0.50 黑）：用户反馈白字看不清，叠一层向下加深的暗色把字托住。
            两层叠加后底部仍带一点奶白的磨砂味，但整体是「偏深的磨砂玻璃」，白字对比度足够。 */}
      <LinearGradient
        colors={['rgba(0,0,0,0)', 'rgba(0,0,0,0.16)', 'rgba(0,0,0,0.36)', 'rgba(0,0,0,0.5)']}
        locations={[0, 0.28, 0.68, 1]}
        style={StyleSheet.absoluteFill}
        pointerEvents="none"
      />
      <View style={styles.fadeInner}>
        {/* ① 类别名（放大当主标题，一眼分清是哪类工具） */}
        <Text style={styles.cgCat} numberOfLines={1}>{t.key}</Text>
        {/* ② 周期阶段（小字） */}
        <Text style={styles.cgPhase} numberOfLines={1}>{phaseLine}</Text>
        {/* ③ 用途描述（小字，原 t.d 一直没上卡，现在补上） */}
        {t.d ? <Text style={styles.cgDesc} numberOfLines={2}>{t.d}</Text> : null}
      </View>
    </View>
  );
}

// 卡片比例固定 4:5（0.8）—— 与 6 张卡图自身比例完全一致，cover 即整图，不裁不拉不变形。
const CARD_RATIO = 0.8;
const CARD_RADIUS = theme.fs(26);

/* ★ 2026-11-28 v152（用户房产卡参考图像素级定稿）：只显示 3 张。
   按参考图实测（前卡宽 640px；后卡 602/566px = 94%/88%；后卡顶边左低右高约 1.3°；
   后卡露出高度 25/50px = 前卡宽的 4%/8%）：
     depth 0: y=0      scale=1      rotate=0
     depth 1: y=-25    scale=.94    rotate=1.3deg
     depth 2: y=-50    scale=.88    rotate=1.3deg
   y 已抵消 scale 造成的卡顶回缩 (1-s)×cardH/2，净露边 ≈ 13/25 逻辑点（前卡宽的 4%/8%）。
   三张左右居中对齐、不左右错位；后两张同向微斜、像参考图那样平行叠放。
   再往后 opacity=0。左右滑 = 前卡退回牌堆、下一张被抽到最前；
   点分类 pill / 点露出的边 = 直接把那张抽到最前。 */
/* ★ 2026-12-01（用户「问题也优化了」回归实测）：原来 [0,-25,-50] 的露边被缩小(0.94/0.88)吃掉后
 *  实际可点条只剩 ~10px，真机点露边会被最前卡拦截。放大到 [-44,-88]：
 *  depth1 实际可点 ≈30px、depth2 ≈60px，露边肉眼可见且真的能点；deckH 随 STACK_Y 自适应。 */
const STACK_Y = [0, -25, -50];
const STACK_SCALE = [1, 0.94, 0.88];
const STACK_ROT = [0, 1.3, 1.3];
// 参考图三张卡左右居中对齐，不要左右错位
const STACK_X = [0, 0, 0];
const STACK_VISIBLE = 3;
const STACK_HIDDEN_Y = -130;
const STACK_HIDDEN_SCALE = 0.78;
const STACK_HIDDEN_ROT = 0;
const STACK_HIDDEN_X = 0;

/** 相对当前卡的叠放深度（0=最前，1..3=露边，>=4=藏起） */
function stackDepth(i: number, active: number, n: number) {
  return (i - active + n) % n;
}

/* ★ 2026-10-11（用户定稿 P4，2026-10-11 方案 B 修正）：工具 = 一排连接式圆形图标（贯穿细线串起来），共 6 个；
   每张工具都是一样大的纯图卡片（无蒙层字，文案压在底部磨砂玻璃卡上），左右滑切换，点中间卡片进入对应功能页；
   「我的建议」已移出横滑卡，改为顶部「我收藏的建议」叠卡（见 SavedAdviceDeck）。 */
type ToolItem = {
  key: string;
  d?: string;
  m?: string;
  route?: { name: keyof RootStackParamList | string; params?: any };
};
const TOOLS_CYCLE: ToolItem[] = [
  // ★ 2026-11-30（用户：稳定睡眠放第一个 tab、进入行动页默认点亮）：稳定睡眠从末位挪到首位
  { key: '稳定睡眠', d: '睡好，恢复更快，状态更稳。', m: '3 段助眠音 · 睡眠回顾', route: { name: 'Breathing' } },
  { key: '情绪调节', d: '缓一缓，把紧绷的情绪松下来。', m: '4 段冥想 · 3 个呼吸练习', route: { name: 'EmotionIntervene' } },
  { key: '提升颜值', d: '跟着周期养气色，状态更稳。', m: '5 个护肤提醒 · 周期建议', route: { name: 'ToolTopic', params: { topic: 'glow' } } },
  { key: '营养搭配', d: '吃对，激素稳，能量也更平稳。', m: '6 份食谱 · 经期饮食指南', route: { name: 'FoodScan' } },
  { key: '运动建议', d: '今天怎么动，看身体状态。', m: '4 类运动 · 按周期推荐', route: { name: 'ToolTopic', params: { topic: 'sport' } } },
  { key: '知识科普', d: '读懂身体的每个变化。', m: '12 篇科普 · 每周更新', route: { name: 'ToolTopic', params: { topic: 'learn' } } },
  // ★ 2026-12-01（用户定稿）：运动盲盒 —— Dokoka 玩法（选距离 → 只有一个箭头 → 30 米内揭晓），放牌堆末尾
  { key: '运动盲盒', d: '跟着箭头走，到了才知道去哪。', m: '1–5 km · 到达才揭晓', route: { name: 'WalkBox' } },
];

/** ★ 2026-11-14（用户）：男性版工具卡 —— 入口与路由完全一致，只换掉周期/激素口径的文案。 */
const TOOLS_GENERAL: ToolItem[] = [
  // ★ 2026-11-30（用户：稳定睡眠放第一个 tab、进入行动页默认点亮）：稳定睡眠从末位挪到首位
  { key: '稳定睡眠', d: '睡好，恢复更快，状态更稳。', m: '3 段助眠音 · 睡眠回顾', route: { name: 'Breathing' } },
  { key: '情绪调节', d: '缓一缓，把紧绷的情绪松下来。', m: '4 段冥想 · 3 个呼吸练习', route: { name: 'EmotionIntervene' } },
  { key: '提升颜值', d: '睡好、吃稳、防晒，状态更稳。', m: '5 个护肤提醒 · 日常建议', route: { name: 'ToolTopic', params: { topic: 'glow' } } },
  { key: '营养搭配', d: '吃对，一天的精力更平稳。', m: '6 份食谱 · 日常饮食指南', route: { name: 'FoodScan' } },
  { key: '运动建议', d: '今天怎么动，看身体状态。', m: '4 类运动 · 按恢复状态推荐', route: { name: 'ToolTopic', params: { topic: 'sport' } } },
  { key: '知识科普', d: '读懂身体的每个变化。', m: '12 篇科普 · 每周更新', route: { name: 'ToolTopic', params: { topic: 'learn' } } },
  // ★ 2026-12-01：运动盲盒（男女同口径——玩法本身不涉及周期）
  { key: '运动盲盒', d: '跟着箭头走，到了才知道去哪。', m: '1–5 km · 到达才揭晓', route: { name: 'WalkBox' } },
];

// 与 mockup 同款线性图标（stroke=currentColor）
const ICON_PATHS: string[] = [  'M12 20.6C12 20.6 3.6 15.3 3.6 9.5c0-3 2.3-5 4.8-5 1.6 0 2.8.8 3.6 1.9.8-1.1 2-1.9 3.6-1.9 2.5 0 4.8 2 4.8 5 0 5.8-8.4 11.1-8.4 11.1z',
  'M11 3.4l1.5 4.1 4.1 1.5-4.1 1.5L11 14.6 9.5 10.5 5.4 9l4.1-1.5zM18.3 14.1l.7 1.9 1.9.7-1.9.7-.7 1.9-.7-1.9-1.9-.7 1.9-.7z',
  'M7 3.4v5.4a2.3 2.3 0 0 0 4.6 0V3.4M9.3 11.1V20.6M17.2 3.4c-1.3 1.5-1.9 3.4-1.9 5.5 0 1.7.6 2.7 1.9 2.9v8.8',
  'M13 3l-8 10.5h5.2L10 21l8-10.5h-5.2z',
  'M20.2 14.3A8.2 8.2 0 0 1 9.7 3.8a7.7 7.7 0 1 0 10.5 10.5z',
  'M12 6.7c-1.1-1.3-2.7-2-5-2H4.6v12.1H7c2.3 0 3.9.7 5 2 1.1-1.3 2.7-2 5-2h2.4V4.7H17c-2.3 0-3.9.7-5 2zM12 6.7v12.1',
];

function ToolIcon({ path, size, color }: { path: string; size: number; color: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round">
      <Path d={path} />
    </Svg>
  );
}

/** ★ 2026-11-29（用户）：本轮先下线的工具卡（数据保留，放开时清空此集合即可） */
const HIDDEN_TOOL_KEYS = new Set<string>(['提升颜值', '运动建议', '知识科普']);

export default function MeditationScreen() {
  // ★ 2026-11-14（用户）：工具页也要接统一性别闸门，否则男性仍看到「经期饮食指南」。
  const showCycle = useShowCycle();
  // ★ 2026-11-29（用户）：先隐藏「提升颜值 / 运动建议 / 知识科普」三张卡，后续版本再放开。
  const tools = (showCycle ? TOOLS_CYCLE : TOOLS_GENERAL).filter((t) => !HIDDEN_TOOL_KEYS.has(t.key));
  // ★ mira-ocean：深底 → 状态栏亮图标（失焦恢复，避免影响其它白底 tab）
  useFocusEffect(useCallback(() => {
    StatusBar.setBarStyle('light-content', true);
    return () => StatusBar.setBarStyle('light-content', true);
  }, []));
  // ★ 滚动联动：头部随滚动溶解（与首页同一套强度，数值含义见 TodayScreen）
  const scrollY = useRef(new Animated.Value(0)).current;
  const headOpacity = scrollY.interpolate({ inputRange: [0, 110], outputRange: [1, 0], extrapolate: 'clamp' });
  const headLift = scrollY.interpolate({ inputRange: [0, 110], outputRange: [0, -14], extrapolate: 'clamp' });

  // ★ 2026-10-11（用户定稿方案 B）：「我收藏的建议」叠卡置于图标条上方，
  //   由 SavedAdviceDeck 渲染（最近 3 张叠起，点开看全部）。
  const [habits, setHabits] = useState<HabitEntry[]>([]);
  const refreshHabits = useCallback(() => {
    listHabits().then(setHabits).catch(() => {});
  }, []);
  useFocusEffect(useCallback(() => { refreshHabits(); }, [refreshHabits]));

  // ★ 2026-10-10（用户）：今日旅程已迁到日历页「日」Tab，工具页不再显示。
  type NavProp = CompositeNavigationProp<BottomTabNavigationProp<TabParamList>, StackNavigationProp<RootStackParamList>>;
  const navigation = useNavigation<NavProp>();

  // ★ 2026-10-11（方案 A）：工具卡「每日微文案」需要的当日上下文（阶段 / 周期第 N 天 / 状态）。
  //   屏幕挂载即取当天数据，跨天重进页面自然刷新。
  const toolCtx = useMemo(() => {
    try {
      return buildToolCtx(RingBle.getState());
    } catch {
      return null;
    }
  }, []);

  // ★ 2026-11-28 v148：图标条 + 「一摞牌」叠卡 + 下方小点
  const [active, setActive] = useState(0);
  // 记录正在被拖走的那张，松手后它退回牌堆时仍带着 dragX 弹簧归零（避免瞬间跳回）
  const [dragOwnerState, setDragOwnerState] = useState(-1);
  const activeRef = useRef(0);
  const N = tools.length;

  // 每张卡的叠放动画值（y / scale / rotate / opacity）——原生驱动，切卡时弹簧过渡
  const stack = useRef(
    Array.from({ length: 6 }, (_, i) => {
      const d = i < STACK_VISIBLE ? i : STACK_VISIBLE;
      const rot = new Animated.Value(d < STACK_VISIBLE ? STACK_ROT[d] : STACK_HIDDEN_ROT);
      return {
        y: new Animated.Value(d < STACK_VISIBLE ? STACK_Y[d] : STACK_HIDDEN_Y),
        scale: new Animated.Value(d < STACK_VISIBLE ? STACK_SCALE[d] : STACK_HIDDEN_SCALE),
        x: new Animated.Value(d < STACK_VISIBLE ? STACK_X[d] : STACK_HIDDEN_X),
        rot,
        // RN transform.rotate 只吃 'Ndeg' 字符串 → 把数值动画插值为角度
        rotDeg: rot.interpolate({ inputRange: [-8, 8], outputRange: ['-8deg', '8deg'] }),
        opacity: new Animated.Value(d < STACK_VISIBLE ? 1 : 0),
      };
    }),
  ).current;
  // 拖拽只作用在被拖走的那张卡上（切卡后它退回牌堆，拖位移随弹簧归零）
  const dragX = useRef(new Animated.Value(0)).current;

  const { width: winW, height: winH } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const bleedW = Math.min(winW, theme.layout.maxWidth ?? winW);
  // ★ v152（用户参考图）：前卡加宽到屏宽 ~90%（360 逻辑宽 → 324），左右各留一点边；
  //   上限按屏宽留 2×12pt 安全边，避免小屏压到底栏。
  //   ★ 2026-11-30（用户：「底下的卡片稍微小一点往下一点」）：0.9 → 0.82，DECK_DROP 20 → 34。
  const cardW = Math.max(1, Math.min(bleedW - 24, Math.round(bleedW * 0.82)));
  const cardH = Math.round(cardW / CARD_RATIO);
  // 容器只需容下「最上面那张露边的卡」+ 旋转外扩，隐藏位不占可视空间
  const deckH = cardH + Math.abs(STACK_Y[STACK_VISIBLE - 1]) + theme.sp(4);

  // 用「标题+今日一练卡+胶囊 tab 实测占位」和「底部悬浮 tab 预留」反推上边距：
  // 保证前卡底边 + 小点都在底栏上方，不被遮住；clamp 防止极端屏高顶到分类条。
  // ★ 2026-11-30（用户：叠卡要放在底部 tab 的上面）：HEADER_BLOCK 210→300（补上新加的
  //   「今日一练」卡与 tab 行的真实高度），BOTTOM_RESERVE 64→96（含下方小点行），
  //   clamp 上限 96→150——让牌堆自然下沉到贴近底部悬浮 tab，不再悬在页面中间。
  // ★ 2026-11-30（用户：叠卡与 tab 重叠，卡片往下）：300→270 使 deckMT 从 clamp 下限 -44 释放
  //   约 +30pt，卡片整体下移、与胶囊 tab 拉开距离；底部小点仍留足空间。
  const HEADER_BLOCK = 270;
  const BOTTOM_RESERVE = theme.layout.tabBarHeight + 48; // tab 48 + 下方小点/呼吸 ~48
  const DECK_DROP = 8;
  // ★ 2026-11-30 实测（winH=746/deckH=435/raw=-81）：clamp 下限 -44 会把卡片顶到 tab 上、
  //   下限 0 又让底部小点压到悬浮栏 → 折中 -20（相对原位置下移 24pt，两端都留呼吸）。
  const deckMT = Math.max(
    -20,
    Math.min(96, winH - insets.top - insets.bottom - BOTTOM_RESERVE - HEADER_BLOCK - deckH + DECK_DROP),
  );

  const goTo = useCallback((i: number) => {
    const idx = ((i % N) + N) % N;
    if (idx === activeRef.current) return;
    activeRef.current = idx;
    setActive(idx);
    Animated.spring(dragX, { toValue: 0, friction: 9, tension: 110, useNativeDriver: true }).start();
  }, [N, dragX]);

  const advance = useCallback((step: number) => {
    goTo(activeRef.current + step);
  }, [goTo]);

  // ★ 2026-11-30（用户：每次进入行动页首先看到「稳定睡眠」被点亮）：
  //   tab 页面常驻不卸载，必须 focus 时主动复位到第一张（稳定睡眠），否则保留上次切到的卡。
  useFocusEffect(useCallback(() => {
    activeRef.current = 0;
    setActive(0);
    dragX.setValue(0);
  }, [dragX]));

  // active 变化 → 所有卡弹簧过渡到新深度
  useEffect(() => {
    stack.forEach((s, i) => {
      const d = stackDepth(i, active, N);
      const visible = d < STACK_VISIBLE;
      Animated.parallel([
        Animated.spring(s.y, {
          toValue: visible ? STACK_Y[d] : STACK_HIDDEN_Y,
          friction: 9, tension: 95, useNativeDriver: true,
        }),
        Animated.spring(s.scale, {
          toValue: visible ? STACK_SCALE[d] : STACK_HIDDEN_SCALE,
          friction: 12, tension: 110, useNativeDriver: true,
        }),
        Animated.spring(s.rot, {
          toValue: visible ? STACK_ROT[d] : STACK_HIDDEN_ROT,
          friction: 12, tension: 110, useNativeDriver: true,
        }),
        Animated.spring(s.x, {
          toValue: visible ? STACK_X[d] : STACK_HIDDEN_X,
          friction: 12, tension: 110, useNativeDriver: true,
        }),
        Animated.timing(s.opacity, {
          toValue: visible ? 1 : 0,
          duration: 200, easing: Easing.out(Easing.quad), useNativeDriver: true,
        }),
      ]).start();
    });
  }, [active, N, stack]);

  // 左右拖最前卡 → 松手超过阈值就抽下一张；轻拖回弹
  const pan = useRef(PanResponder.create({
    onMoveShouldSetPanResponder: (_e, g) => Math.abs(g.dx) > 6 && Math.abs(g.dx) > Math.abs(g.dy),
    onPanResponderGrant: () => {
      setDragOwnerState(activeRef.current);
      dragX.setValue(0);
    },
    onPanResponderMove: (_e, g) => dragX.setValue(g.dx * 0.85),
    onPanResponderRelease: (_e, g) => {
      if (Math.abs(g.dx) > 64 || Math.abs(g.vx) > 0.45) {
        advance(g.dx < 0 ? 1 : -1);
      } else {
        Animated.spring(dragX, { toValue: 0, friction: 9, tension: 130, useNativeDriver: true }).start();
      }
    },
    onPanResponderTerminate: () => {
      Animated.spring(dragX, { toValue: 0, friction: 9, tension: 130, useNativeDriver: true }).start();
    },
  })).current;

  const openTool = useCallback((item: ToolItem) => {
    if (!item.route) return;
    // @ts-ignore —— route.name 为已知导航名，params 已按各页约定写好
    navigation.navigate(item.route.name as any, item.route.params);
  }, [navigation]);

  return (
    <View style={styles.page}>
      {/* ★ mira-ocean（2026-10-17）：工具页背景由白底改深海渐变（Calm 式钢蓝→蓝紫，同 App 根渐变） */}
      <LinearGradient
        colors={[...theme.colors.bgGradStops] as unknown as string[]}
        locations={[...theme.colors.bgGradLocs] as unknown as number[]}
        style={StyleSheet.absoluteFill}
      />
      <ScreenContainer compactTop scrollY={scrollY} topFadeColor={theme.colors.bgTop}>
        <Animated.View style={{ opacity: headOpacity, transform: [{ translateY: headLift }] }}>
          <Text style={styles.title}>行动</Text>
          <Text style={styles.subtitle}>小的改变积累起来也很了不起</Text>
        </Animated.View>

      {/* ★ 2026-11-30（用户）：「今日一练」每日微习惯勾选卡（空圈→完成打勾），位于 type 胶囊行上方 */}
      <DailyMicroTaskCard />

      {/* ★ 2026-11-03(2)：胶囊型分类 tab（情绪调节 / 营养搭配 …），位于副标题与卡片之间；
          选中 = 亮白 pill；点击滚动到对应工具卡（与下方横滑卡联动）。 */}
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.toolTabs}
      >
        {tools.map((t, i) => (
          <TouchableOpacity
            key={t.key}
            activeOpacity={0.8}
            onPress={() => goTo(i)}
            style={[styles.toolPill, i === active && styles.toolPillOn]}
            accessibilityRole="button"
            accessibilityState={{ selected: i === active }}
          >
            <Text style={[styles.toolPillTxt, i === active && styles.toolPillTxtOn]}>{t.key}</Text>
          </TouchableOpacity>
        ))}
      </ScrollView>

      {/* ★ 2026-11-28 v148：一摞牌叠卡 —— 前卡可左右拖，后面 3 张从上方露边；
          点分类 pill / 点露出的边 → 直接把那张抽到最前；点最前卡 → 进入对应工具。 */}
      <View
        style={[
          styles.deckWrap,
          { width: bleedW, height: deckH, marginHorizontal: -theme.space.screen, marginTop: deckMT },
        ]}
      >
        {tools.map((t, i) => {
          const d = stackDepth(i, active, N);
          const depth = d < STACK_VISIBLE ? d : STACK_VISIBLE;
          const s = stack[i];
          return (
            <Animated.View
              key={t.key}
              pointerEvents={depth === STACK_VISIBLE ? 'none' : 'auto'}
              style={{
                position: 'absolute',
                bottom: 0,
                left: (bleedW - cardW) / 2,
                width: cardW,
                height: cardH,
                zIndex: STACK_VISIBLE - depth,
                opacity: s.opacity,
                // ★ v152：后 2 张带 4°/8° 同向旋转 + 左右错位，与参考图一致的有角度层次
                transform: [{ translateY: s.y }, { translateX: s.x }, { scale: s.scale }, { rotate: s.rotDeg }],
              }}
            >
              <Animated.View
                style={{ flex: 1, transform: [{ translateX: i === dragOwnerState ? dragX : 0 }] }}
                {...(depth === 0 ? pan.panHandlers : {})}
              >
                <TouchableOpacity
                  activeOpacity={depth === 0 ? theme.press.scaleCard : 1}
                  style={[styles.card, { height: cardH }]}
                  onPress={() => (depth === 0 ? openTool(t) : goTo(i))}
                  /* ★ 2026-12-01（用户：叠牌视觉改回 25/50）：露边条实测 41-51px（含 4° 旋转），
                   * 人手可点；不加 hitSlop（会与上层卡 slop 区打架偷命中）。 */
                  accessibilityRole="button"
                  accessibilityLabel={depth === 0 ? `打开${t.key}` : `切换到${t.key}`}
                >
                  <ToolCardImage toolKey={t.key} />
                  {depth === 0 ? (
                    <CardGlassCaption t={t} toolCtx={toolCtx} cardH={cardH} showCycle={showCycle} />
                  ) : null}
                </TouchableOpacity>
              </Animated.View>
            </Animated.View>
          );
        })}
      </View>

      {/* ★ H2 版：tab 行删除后，用一排小点补上「共 6 张 / 滑到第几张」的位置感。
         当前项拉长为胶囊（墨色），未选中 = 18% 淡墨；点不可点（滑动即切换）。 */}
      <View style={styles.dots}>
        {tools.map((_, i) => (
          <View key={i} style={[styles.dot, i === active && styles.dotOn]} />
        ))}
      </View>

      </ScreenContainer>
    </View>
  );
}

const styles = StyleSheet.create({
  // ★ H2 版：6 点指示器（当前项 = 墨色胶囊）
  dots: {
    flexDirection: 'row', justifyContent: 'center', alignItems: 'center',
    gap: theme.sp(1.5), marginTop: theme.sp(2.5),
  },
  dot: { width: 5, height: 5, borderRadius: 2.5, backgroundColor: theme.colors.ui.white25 },
  dotOn: { width: 14, backgroundColor: mm.colors.ink },
  page: { flex: 1 },
  title: {
    fontSize: theme.fontSize.h1,
    fontWeight: theme.weight.medium,
    color: mm.colors.ink,
    marginBottom: theme.sp(1),
  },
  subtitle: {
    fontSize: theme.fontSize.card,
    color: mm.colors.inkSoft,
    marginTop: theme.sp(1.5),
    marginBottom: theme.space.lg,
    fontWeight: theme.weight.medium as any,
  },
  // ★ 2026-11-03(2)：胶囊型分类 tab —— ★ 本轮（用户："tab 再往下一点点"）：加 marginTop 让整排 tab 下移，与上方副标题拉开距离
  //   ★ 本轮（用户："tab 往左一点"）：左内边距减半（24→12），整排往左挪约 12pt；右内边距保留 24 保证横滑不顶边
  toolTabs: { gap: theme.sp(1.5), paddingLeft: theme.sp(3), paddingRight: theme.space.screen, paddingVertical: theme.sp(1), marginTop: theme.sp(5) },
  toolPill: {
    paddingHorizontal: theme.sp(4),
    paddingVertical: theme.sp(2),
    borderRadius: theme.radius.pill,
    backgroundColor: theme.colors.ui.white12,
    borderWidth: 1,
    borderColor: theme.colors.ui.white22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  toolPillOn: { backgroundColor: '#FFFFFF', borderColor: '#FFFFFF' },
  toolPillTxt: {
    fontSize: theme.fontSize.sm,
    fontWeight: theme.weight.semibold as any,
    color: theme.colors.ui.white85,
  },
  toolPillTxtOn: { color: '#1B2240' },
  // 细线：left/right 由调用方按 NODE/2 传入（只连到首尾节点圆心）
  /* ★ 2026-10-12（用户选 D 版）：选中态不描边、不反色 ——
     底色由浅 pastel 压深一档（deepen()）+ 放大 1.12，图标保持原深色。 */
  // ★ v148：叠牌容器（卡由绝对定位 + 动画值摆放，容器只负责高度/出血）
  deckWrap: {
    alignSelf: 'center',
    overflow: 'visible',
  },
  card: {
    width: '100%',
    borderRadius: CARD_RADIUS,
    overflow: 'hidden',
    backgroundColor: theme.colors.cardBg,
    // 极轻投影，避免「灰底」观感（用户：不要灰底）
    shadowColor: theme.colors.ui.onGlassInk,
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.08,
    shadowRadius: 18,
    elevation: 0,
  },
  // ★ 图卡底部「白色磨砂玻璃蒙层」文案区（贴卡底、无边界的渐入蒙层）
  cardFade: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    justifyContent: 'flex-end',
  },
  fadeClip: { overflow: 'hidden' },
  // 渐入蒙层的一条（bottom / height / opacity 由调用方按序号给出）
  frostSlice: {
    position: 'absolute',
    left: 0,
    right: 0,
    overflow: 'hidden',
  },
  fadeInner: {
    paddingHorizontal: theme.sp(4),
    paddingBottom: theme.sp(4),
    alignItems: 'flex-start',
  },
  // ① 类别名（放大当主标题，一眼分清是哪类工具）
  cgCat: {
    fontSize: theme.fontSize.lg,
    fontWeight: theme.weight.semibold,
    color: theme.colors.textWhite,
    letterSpacing: -0.2,
    textShadowColor: theme.colors.ui.black45,
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 5,
  },
  // ② 周期阶段（小字）
  cgPhase: {
    fontSize: theme.fontSize.micro,
    fontWeight: theme.weight.medium,
    color: theme.colors.ui.white78,
    letterSpacing: 0.2,
    marginTop: theme.sp(1),
    textShadowColor: theme.colors.ui.black42,
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 4,
  },
  // ③ 用途描述（小字，原 t.d 一直没上卡，现在补上）
  cgDesc: {
    marginTop: theme.sp(0.5),
    fontSize: theme.fontSize.xs,
    fontWeight: theme.weight.regular,
    color: theme.colors.ui.white92,
    lineHeight: theme.fontSize.card,
    textShadowColor: theme.colors.ui.black42,
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 4,
  },
});
