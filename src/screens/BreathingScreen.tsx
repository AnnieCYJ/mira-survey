import React, { useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet, Animated, BackHandler, StatusBar, TouchableOpacity, Image } from 'react-native';
import { useNavigation, useRoute } from '@react-navigation/native';
import { theme } from '../theme/theme';
import Icon from '../components/Icon';
import { mm } from '../theme/mindmate';
import ScreenContainer from '../components/ScreenContainer';
import { LinearGradient } from 'expo-linear-gradient';
import BreathingPlayer from '../components/breathing/BreathingPlayer';
import MeditationPlayer from '../components/meditation/MeditationPlayer';
import ListCard, { type ListItem } from '../components/ListCard';
import CalmHero, { calmPageGradient } from '../components/calm/CalmHero';
import { DailyCard, SectionHead, Rail, type CalmItem } from '../components/calm/CalmCards';
import { MEDITATION_TRACKS } from '../data/meditation/tracks';
import { PRESET_THUMBS, THUMB_DAILY_IMG } from './AIMeditateScreen'; // ★ AI 冥想入口卡同款风景缩略图
import type { MeditationTrack } from '../data/meditation/tracks';
import { AIMeditate } from '../meditation/AIMeditateEngine'; // ★ 2026-11-30：AI 冥想

// —— 呼吸引导配图 ——（v2 = 2026-10-13 换真实自然风景照，Unsplash 免版权）
const IMG_BOX = require('../assets/breathing/thumb_box_v2.jpg');
const IMG_CALM_BREATH = require('../assets/breathing/thumb_calm_v2.jpg');
const IMG_SLEEP_BREATH = require('../assets/breathing/thumb_sleep_v2.jpg');
const IMG_ENERGIZE = require('../assets/breathing/thumb_energize_v2.jpg');
// ★ 2026-12-04 Calm 式结构：顶部全幅大图沿用 App 原有夜空水面图，不新增素材
const IMG_HERO = require('../assets/breathing/bg_sleep_v2.jpg');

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

// —— Mini Courses（★ 2026-12-04：补缩略图 = 复用同页呼吸图，供横向大图卡轨道用，不新增素材）——
interface Course { title: string; meta: string; tag?: 'live' | 'course'; patternKey: PatternKey; duration: number; thumb: number; }
const COURSES: Course[] = [
  { title: '轻松冥想入门', meta: '8 小时系列课程', tag: 'course', patternKey: 'box',  duration: 5, thumb: IMG_BOX },
  { title: '线上团体课',   meta: '6 人在线',       tag: 'live',   patternKey: 'calm', duration: 5, thumb: IMG_CALM_BREATH },
];

// —— 睡眠科学（v18.42 并入：斯坦福平衡激素法则中与睡眠相关的条目收拢在这里）——
const SLEEP_CARDS: ListItem[] = [
  { dot: mm.colors.limeMid, title: '褪黑素怕光', sub: '夜间哪怕中等亮度也会压制褪黑素——睡前把灯调暗、屏幕拿远，比任何补剂都靠谱。' },
  { dot: mm.colors.limeMid, title: '深睡是修复窗口', sub: '生长激素主要在深睡分泌，皮肤屏障与身体修复都在这里发生；睡眠债会直接写在状态上。' },
  { dot: mm.colors.limeMid, title: '热水澡是降温开关', sub: '热水把血带到体表，出浴后核心温度下降——身体降温正是入睡的开关。' },
  { dot: mm.colors.limeMid, title: 'NSDR：20 分钟快速回血', sub: '非睡眠深度休息（身体扫描/瑜伽休憩）能降低皮质醇、恢复多巴胺，午后低谷比咖啡好用。' },
];

/** ★ 2026-11-30（用户「稳定睡眠里加 AI 冥想模块」）：入口卡 —— 点卡片进 AI 冥想页。
 *  ★ 2026-12-04 Calm 式结构：从「左文字+右小图」行改成当日推荐大卡，交互与状态完全不变。 */
function AIMeditateCard({ onOpen }: { onOpen: () => void }) {
  const [status, setStatus] = useState<ReturnType<typeof AIMeditate.getStatus>>(AIMeditate.getStatus());
  useEffect(() => AIMeditate.subscribe(setStatus), []);
  const label = status.playing
    ? `播放中：${status.preset?.name ?? ''} · 摇一摇停止`
    : '按当下心率 / HRV 推荐一段冥想 · 点开看看';
  const thumb = (status.playing && status.preset && PRESET_THUMBS[status.preset.id]) || THUMB_DAILY_IMG;
  const item: CalmItem = {
    key: 'ai',
    title: `AI 冥想${status.playing ? ' · 播放中' : ''}`,
    sub: label,
    source: thumb,
    tag: '今日推荐',
    playing: status.playing,
    onPress: status.playing ? () => void AIMeditate.stop() : onOpen,
  };
  return <DailyCard item={item} />;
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
        {...calmPageGradient()}
        style={StyleSheet.absoluteFill}
      />
    {/* ★ 2026-12-04 Calm 式：顶部零留白让大图全幅到状态栏；左右留白交给各区块自己控制（大卡/轨道贴边） */}
    <ScreenContainer contentStyle={{ paddingTop: 0 }} innerStyle={{ paddingHorizontal: 0 }} topFadeColor={null}>
      <StatusBar barStyle="light-content" />

      {/* ——— ★ 2026-12-04 Calm 式结构：全幅大图头 → 当日推荐大卡 → 横向大图卡轨道 ———
          文案/分类/点击行为与改版前完全一致，只换组织方式；中央呼吸气泡不放。 */}
      <CalmHero
        source={IMG_HERO}
        kicker="SLEEP · RESTORE"
        title="稳定睡眠"
        sub="呼吸放松 · 正念冥想"
        onBack={() => navigation.goBack()}
      />

      {/* ——— 当日推荐（按当下 HR·HRV 推荐；摇一摇仅用于停止播放）——— */}
      <View style={{ paddingHorizontal: theme.space.screen, marginTop: -theme.sp(4) }}>
        <AIMeditateCard onOpen={() => navigation.navigate('AIMeditate')} />
      </View>

      {/* ——— 呼吸引导（可视化节奏）——— */}
      <SectionHead title="呼吸引导" right="4 种节奏" />
      <Rail items={BREATH_TRACKS.map((t) => ({
        key: t.patternKey, title: t.title, sub: t.duration, source: t.thumb,
        onPress: () => setBreathPlayer({ patternKey: t.patternKey, duration: 5 }),
      }))} />

      {/* ——— 冥想音频（白噪声 / 自然声）——— */}
      <SectionHead title="冥想音频" right="白噪音 · 自然声" />
      <Rail items={MEDITATION_TRACKS.map((t) => ({
        key: t.id, title: t.title, sub: t.subtitle, source: t.thumb,
        onPress: () => setMeditationTrack(t),
      }))} />

      {/* ——— 圆形声场混音入口（2026-12-05 定稿语义）：选几段声音，轮流放，光指到哪个哪个响 ——— */}
      <SectionHead title="几种声音轮着放" right="轮着放" />
      <View style={{ paddingHorizontal: theme.space.screen }}>
        <TouchableOpacity activeOpacity={0.72}
          onPress={() => navigation.navigate('SoundMix')}
          style={styles.mixEntry} accessibilityRole="button" accessibilityLabel="进入圆形声场混音">
          <Image source={require('../assets/meditation/bg_rain_v2.jpg')} style={styles.mixEntryImg} />
          <View style={styles.mixEntryBody}>
            <Text style={styles.mixEntryTitle}>选几段声音，轮着放</Text>
            <Text style={styles.mixEntrySub}>点圆上的音随时换 · 可设播多久后停</Text>
          </View>
          <Icon name="arrowRight" size={theme.fontSize.body} color="#fff" strokeWidth={2} />
        </TouchableOpacity>
      </View>

      {/* ——— 精选课程 ——— */}
      <SectionHead title="精选课程" right="2 门" />
      <Rail items={COURSES.map((c) => ({
        key: c.patternKey + c.title, title: c.title, sub: c.meta, source: c.thumb,
        tag: c.tag === 'live' ? '在线' : undefined,
        onPress: () => setBreathPlayer({ patternKey: c.patternKey, duration: c.duration }),
      }))} />

      {/* ——— 睡眠科学（平衡激素法则 × 睡眠，v18.42 并入）——— */}
      <View style={{ marginTop: theme.space.lg, marginBottom: theme.space.xl, paddingHorizontal: theme.space.screen }}>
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
  // ★ 2026-12-04：head/track/course 竖列表样式随 Calm 式改造移除（保留播放器遮罩样式）
  mixEntry: { flexDirection: 'row', alignItems: 'center', gap: theme.sp(3),
    backgroundColor: theme.colors.cardBg, borderWidth: 1, borderColor: theme.colors.ui.white14,
    borderRadius: theme.radius.md, padding: theme.sp(3), marginBottom: theme.sp(2) },
  mixEntryImg: { width: theme.sp(14), height: theme.sp(14), borderRadius: theme.radius.sm },
  mixEntryBody: { flex: 1, gap: theme.sp(1) },
  mixEntryTitle: { fontSize: theme.fontSize.body, fontWeight: theme.weight.semibold, color: theme.colors.textWhite },
  mixEntrySub: { fontSize: theme.fontSize.sm, color: theme.colors.textSub },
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
