import React, { useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet, Pressable, ScrollView, Animated, BackHandler, ImageBackground, StatusBar, TouchableOpacity, Image } from 'react-native';
import { useNavigation, useRoute } from '@react-navigation/native';
import { theme } from '../theme/theme';
import { mm } from '../theme/mindmate';
import ScreenContainer from '../components/ScreenContainer';
import Icon from '../components/Icon';
import { LinearGradient } from 'expo-linear-gradient';
import BreathingPlayer from '../components/breathing/BreathingPlayer';
import MeditationPlayer from '../components/meditation/MeditationPlayer';
import ListCard, { type ListItem } from '../components/ListCard';
import { MEDITATION_TRACKS } from '../data/meditation/tracks';
import { PRESET_THUMBS, THUMB_DAILY_IMG } from './AIMeditateScreen'; // ★ AI 冥想入口卡同款风景缩略图
import type { MeditationTrack } from '../data/meditation/tracks';
import { AIMeditate } from '../meditation/AIMeditateEngine'; // ★ 2026-11-30：AI 冥想

// —— 呼吸引导配图 ——（v2 = 2026-10-13 换真实自然风景照，Unsplash 免版权）
const IMG_BOX = require('../assets/breathing/thumb_box_v2.jpg');
const IMG_CALM_BREATH = require('../assets/breathing/thumb_calm_v2.jpg');
const IMG_SLEEP_BREATH = require('../assets/breathing/thumb_sleep_v2.jpg');
const IMG_ENERGIZE = require('../assets/breathing/thumb_energize_v2.jpg');

// —— Pattern keys（共享类型）——
type PatternKey = 'box' | 'calm' | 'energize' | 'sleep' | 'stress';

// —— 呼吸引导（Breathing）——
interface BreathTrack { title: string; duration: string; patternKey: PatternKey; thumb: number; }
const BREATH_TRACKS: BreathTrack[] = [
  { title: '箱式呼吸',  duration: '4-4-4-4 · 平衡自主神经', patternKey: 'box',     thumb: IMG_BOX },
  { title: '放松呼吸',  duration: '4-2-6 · 延长呼气',       patternKey: 'calm',    thumb: IMG_CALM_BREATH },
  { title: '睡前呼吸',  duration: '4-7-8 · 助眠',           patternKey: 'sleep',   thumb: IMG_SLEEP_BREATH },
  { title: '提神呼吸',  duration: '6-2 · 激活交感',         patternKey: 'energize',thumb: IMG_ENERGIZE },
];

// —— Mini Courses ——
interface Course { title: string; meta: string; tag?: 'live' | 'course'; patternKey: PatternKey; duration: number; }
const COURSES: Course[] = [
  { title: '轻松冥想入门', meta: '8 小时系列课程', tag: 'course', patternKey: 'box',  duration: 5 },
  { title: '线上团体课',   meta: '6 人在线',       tag: 'live',   patternKey: 'calm', duration: 5 },
];

// —— 睡眠科学（v18.42 并入：斯坦福平衡激素法则中与睡眠相关的条目收拢在这里）——
const SLEEP_CARDS: ListItem[] = [
  { dot: mm.colors.limeMid, title: '褪黑素怕光', sub: '夜间哪怕中等亮度也会压制褪黑素——睡前把灯调暗、屏幕拿远，比任何补剂都靠谱。' },
  { dot: mm.colors.limeMid, title: '深睡是修复窗口', sub: '生长激素主要在深睡分泌，皮肤屏障与身体修复都在这里发生；睡眠债会直接写在状态上。' },
  { dot: mm.colors.limeMid, title: '热水澡是降温开关', sub: '热水把血带到体表，出浴后核心温度下降——身体降温正是入睡的开关。' },
  { dot: mm.colors.limeMid, title: 'NSDR：20 分钟快速回血', sub: '非睡眠深度休息（身体扫描/瑜伽休憩）能降低皮质醇、恢复多巴胺，午后低谷比咖啡好用。' },
];

/** ★ 2026-11-30（用户「稳定睡眠里加 AI 冥想模块」）：入口卡 —— 点卡片进 AI 冥想页。 */
function AIMeditateCard({ onOpen }: { onOpen: () => void }) {
  const [status, setStatus] = useState<ReturnType<typeof AIMeditate.getStatus>>(AIMeditate.getStatus());
  useEffect(() => AIMeditate.subscribe(setStatus), []);
  const label = status.playing
    ? `播放中：${status.preset?.name ?? ''} · 摇一摇停止`
    : '按当下心率 / HRV 推荐一段冥想 · 点开看看';
  // ★ 2026-11-30 视觉统一：撤紫色方块 icon，改用与下方卡片同款「风景缩略图 + 磨砂玻璃钮」；
  //   播放中缩略图跟随当前预设、玻璃钮变暂停。交互与冥想音频行同约定（整卡单 Pressable，
  //   玻璃钮为指示 View 不嵌套 —— Android 嵌套 Pressable 内层会被外层吞掉）：播放中点卡=停止，空闲=进详情页。
  const thumb = (status.playing && status.preset && PRESET_THUMBS[status.preset.id]) || THUMB_DAILY_IMG;
  return (
    <Pressable style={({ pressed }) => [styles.trackItem, { marginBottom: theme.space.card }, pressed && { opacity: 0.7 }]}
      onPress={status.playing ? () => void AIMeditate.stop() : onOpen}>
      <View style={styles.trackInfo}>
        <Text style={styles.trackTitle}>AI 冥想{status.playing ? ' · 播放中' : ''}</Text>
        <Text style={styles.trackDuration} numberOfLines={2}>{label}</Text>
      </View>
      <View style={styles.thumbWrap}>
        <Image source={thumb} style={styles.trackThumb} />
        <View style={[styles.glassBtn, status.playing && { backgroundColor: theme.colors.ui.black45 }]}>
          <Icon name={status.playing ? 'pause' : 'play'} size={14} color="#fff" strokeWidth={2.4} />
        </View>
      </View>
    </Pressable>
  );
}
/* ★ 2026-11-29（用户：呼吸会话全屏页底下露出一层别的页面）：
   RN 0.74 的 Modal 只加 statusBarTranslucent 时盖不住底部导航条 inset（≈110px），
   底层列表页从缝里透出来（navigationBarTranslucent 要 RN 0.76+，本机 0.74 用不了）。
   改页内绝对定位遮罩：挂在根 View 下（ScreenContainer 外，v154 同款），
   absoluteFill 铺满整屏（含状态栏与导航条 inset），180ms 淡入，返回键经 BackHandler 关闭。 */
function FullOverlay({ children, onRequestClose }: { children: React.ReactNode; onRequestClose: () => void }) {
  const fade = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.timing(fade, { toValue: 1, duration: 180, useNativeDriver: true }).start();
  }, [fade]);
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => { onRequestClose(); return true; });
    return () => sub.remove();
  }, [onRequestClose]);
  return (
    <Animated.View style={[StyleSheet.absoluteFill, { opacity: fade }]}>
      {children}
    </Animated.View>
  );
}

export default function BreathingScreen() {
  const navigation = useNavigation<any>();
  // ★ 十八改：支持深链直达具体练习 —— 首页建议卡「去呼吸」带 params.breath，
  //   进入本页直接打开对应节奏的播放器（不再让用户在聚合页里自己找）。
  const route = useRoute<{ key: string; name: string; params?: { breath?: PatternKey; completionId?: string } }>();
  const [breathPlayer, setBreathPlayer] = useState<null | { patternKey: PatternKey; duration: number; completionId?: string }>(null);
  const [meditationTrack, setMeditationTrack] = useState<MeditationTrack | null>(null);

  // ★ 2026-11-30：AI 冥想入口卡（展示引擎实时状态：播放中/推荐名，随订阅刷新）
  const [aiStatus, setAiStatus] = useState<ReturnType<typeof AIMeditate.getStatus>>(AIMeditate.getStatus());
  useEffect(() => AIMeditate.subscribe(setAiStatus), []);

  const breathParam = route.params?.breath;
  useEffect(() => {
    if (!breathParam) return;
    const t = BREATH_TRACKS.find((x) => x.patternKey === breathParam);
    if (t) setBreathPlayer({ patternKey: t.patternKey, duration: 5, completionId: route.params?.completionId });
  }, [breathParam, route.params?.completionId]);

  return (
    <View style={{ flex: 1 }}>
      {/* v16：全白底（与 Insight/Tools 同款做法），盖住 App 根渐变 */}
      <LinearGradient
        colors={[...theme.colors.bgGradStops] as unknown as string[]}
        locations={[...theme.colors.bgGradLocs] as unknown as number[]}
        style={StyleSheet.absoluteFill}
      />
    <ScreenContainer compactTop topFadeColor={theme.colors.bgTop}>
      {/* v16：白底 */}
      <StatusBar barStyle="dark-content" />

      {/* ——— 返回 + 标题 ——— */}
      <View style={styles.head}>
        <TouchableOpacity activeOpacity={0.7} onPress={() => navigation.goBack()} style={styles.back}
            accessibilityRole="button"
            accessibilityLabel="返回"
            hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}>
          <Icon name="back" size={theme.fontSize.h2} color={mm.colors.ink} strokeWidth={2.2} />
        </TouchableOpacity>
        <View style={styles.headText}>
          <Text style={styles.title}>稳定睡眠</Text>
          <Text style={styles.sub}>呼吸放松 · 正念冥想</Text>
        </View>
      </View>

      {/* ——— ★ AI 推荐（按当下 HR·HRV 推荐；摇一摇仅用于停止播放；置于页首）——— */}
      <Text style={[styles.sectionTitle, { marginTop: 0 }]}>AI 推荐</Text>
      <AIMeditateCard onOpen={() => navigation.navigate('AIMeditate')} />

      {/* ——— 呼吸引导（可视化节奏）——— */}
      <Text style={styles.sectionTitle}>呼吸引导</Text>
      <View style={styles.trackList}>
        {BREATH_TRACKS.map((t, i) => (
          <Pressable key={i} style={({ pressed }) => [styles.trackItem, pressed && { opacity: 0.7 }]}
            onPress={() => setBreathPlayer({ patternKey: t.patternKey, duration: 5 })}
          >
            <View style={styles.trackInfo}>
              <Text style={styles.trackTitle}>{t.title}</Text>
              <Text style={styles.trackDuration}>{t.duration}</Text>
            </View>
            <View style={styles.thumbWrap}>
              <Image source={t.thumb} style={styles.trackThumb} />
              <View style={styles.glassBtn}>
                <Icon name="play" size={14} color="#fff" strokeWidth={2.4} />
              </View>
            </View>
          </Pressable>
        ))}
      </View>

      {/* ——— 冥想音频（白噪声 / 自然声）——— */}
      <Text style={styles.sectionTitle}>冥想音频</Text>
      <View style={styles.trackList}>
        {MEDITATION_TRACKS.map((t, i) => (
          <Pressable key={i} style={({ pressed }) => [styles.trackItem, pressed && { opacity: 0.7 }]}
            onPress={() => setMeditationTrack(t)}
          >
            <View style={styles.trackInfo}>
              <Text style={styles.trackTitle}>{t.title}</Text>
              <Text style={styles.trackDuration}>{t.subtitle}</Text>
            </View>
            <View style={styles.thumbWrap}>
              <Image source={t.thumb} style={styles.trackThumb} />
              <View style={styles.glassBtn}>
                <Icon name="play" size={14} color="#fff" strokeWidth={2.4} />
              </View>
            </View>
          </Pressable>
        ))}
      </View>

      {/* ——— 精选课程 ——— */}
      <Text style={styles.sectionTitle}>精选课程</Text>
      <View style={styles.courseList}>
        {COURSES.map((c, i) => (
          <Pressable key={i} style={({ pressed }) => [styles.courseItem, pressed && { opacity: 0.8 }]}
            onPress={() => setBreathPlayer({ patternKey: c.patternKey, duration: c.duration })}
          >
            <View style={[styles.courseIcon, c.tag === 'live' ? { backgroundColor: mm.colors.purpleCore } : { backgroundColor: mm.colors.limeMid }]}>
              <Icon name={c.tag === 'live' ? 'mind' : 'learn'} size={theme.fontSize.card} color={theme.colors.textWhite} strokeWidth={1.8} />
            </View>
            <View style={styles.courseInfo}>
              <Text style={styles.courseTitle}>{c.title}</Text>
              <Text style={styles.courseMeta}>{c.meta}</Text>
            </View>
            {c.tag === 'live' && <View style={styles.liveDot} />}
          </Pressable>
        ))}
      </View>

      {/* ——— 睡眠科学（平衡激素法则 × 睡眠，v18.42 并入）——— */}
      <View style={{ marginTop: theme.space.lg, marginBottom: theme.space.xl }}>
        <ListCard title="睡眠科学" items={SLEEP_CARDS} />
      </View>

    </ScreenContainer>

    {/* ★ 2026-11-29：两个全屏播放器遮罩挂在根 View 下（ScreenContainer 外），
        absoluteFill 才能铺满整屏 —— 挂在 ScreenContainer 内会被其 insets 内边距顶住，
        状态栏区域漏蓝带；Modal 方案则盖不住底部导航条（底部漏出底层页面）。 */}
    {breathPlayer && (
      <FullOverlay onRequestClose={() => setBreathPlayer(null)}>
        <View style={styles.modalBg}>
          <BreathingPlayer
            patternKey={breathPlayer.patternKey}
            completionId={breathPlayer.completionId}
            duration={breathPlayer.duration}
            onClose={() => setBreathPlayer(null)}
          />
        </View>
      </FullOverlay>
    )}
    {meditationTrack && (
      <FullOverlay onRequestClose={() => setMeditationTrack(null)}>
        <MeditationPlayer track={meditationTrack} onClose={() => setMeditationTrack(null)} />
      </FullOverlay>
    )}
    </View>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', marginTop: theme.sp(2), marginBottom: theme.space.lg },
  back: { width: theme.sp(9), height: theme.sp(9), borderRadius: theme.radius.pill, alignItems: 'center', justifyContent: 'center' },
  headText: { flex: 1 },
  title: { fontSize: theme.fontSize.h2, fontWeight: theme.weight.medium as any, color: theme.colors.textTitle },
  sub: { fontSize: theme.fontSize.body, color: theme.colors.textSub, marginTop: theme.sp(1) },

  sectionTitle: {
    fontSize: theme.fontSize.card, fontWeight: theme.weight.medium as any,
    color: mm.colors.ink,
    marginTop: theme.space.lg, marginBottom: theme.space.card,
  },

  trackThumb: { width: 52, height: 52, borderRadius: theme.radius.sm },
  thumbWrap: { width: 52, height: 52, position: 'relative' },
  // 玻璃拟态播放钮（与呼吸/冥想播放器同款语言，压在照片缩略图上）
  glassBtn: {
    position: 'absolute', top: 6, left: 6, width: 40, height: 40, borderRadius: theme.radius.pill,
    backgroundColor: theme.colors.ui.black32,
    borderWidth: 1, borderColor: theme.colors.ui.white45,
    alignItems: 'center', justifyContent: 'center',
  },
  trackList: { gap: theme.space.card },
  trackItem: {
    flexDirection: 'row', alignItems: 'center',
    backgroundColor: theme.colors.cardBg, borderRadius: theme.radius.md,
    padding: theme.space.cardPad, gap: theme.space.md,
    shadowColor: theme.colors.ui.shadowBlack, shadowOpacity: 0.05,
    shadowOffset: { width: 0, height: 2 }, shadowRadius: 8,
    elevation: 0,
  },
  trackInfo: { flex: 1, gap: 2 },
  trackTitle: { fontSize: theme.fontSize.body, fontWeight: theme.weight.semibold, color: theme.colors.textBody },
  trackDuration: { fontSize: theme.fontSize.sm, color: theme.colors.textSub },

  courseList: { gap: theme.space.card, marginBottom: theme.space.xl },
  courseItem: {
    flexDirection: 'row', alignItems: 'center',
    backgroundColor: theme.colors.cardBg, borderRadius: theme.radius.md,
    padding: theme.space.cardPad, gap: theme.space.md,
    shadowColor: theme.colors.ui.shadowBlack, shadowOpacity: 0.05,
    shadowOffset: { width: 0, height: 2 }, shadowRadius: 8,
    elevation: 0,
  },
  courseIcon: { width: 40, height: 40, borderRadius: theme.radius.sm, alignItems: 'center', justifyContent: 'center' },
  courseInfo: { flex: 1, gap: 2 },
  courseTitle: { fontSize: theme.fontSize.body, fontWeight: theme.weight.semibold, color: theme.colors.textBody },
  courseMeta: { fontSize: theme.fontSize.sm, color: theme.colors.textSub },
  liveDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: mm.colors.purpleCore },

  modalBg: {
    flex: 1,
    backgroundColor: '#000',
  },
  modalCard: {
    width: '100%', height: '72%',
    borderRadius: theme.radius.card, overflow: 'hidden',
    shadowColor: theme.colors.ui.shadowDeep, shadowOpacity: 0.2,
    shadowOffset: { width: 0, height: theme.sp(4) }, shadowRadius: theme.sp(8),
    elevation: 0,
  },
});
