/**
 * GentleMovementScreen —— 轻活动（2026-12-09 v4：多动作版）
 *
 * 两段式：默认进「轻活动首页」= 场景动作列表；点某张卡 → 该动作详情页。
 *   首页：三个场景（床上/椅子/站着）各一个动作 + 4 个动作要点 + 语音引导标注。
 *   详情：真人示范图 + Edge-TTS 预生成引导音（播一遍即止）+ 计时器 + 动作清单 + 自报完成。
 *
 * 产品铁律：不对人下判断、不生成心理评分、不自造监测数据；用户自报为主。
 * 工程口径：数字/安全/筛选走代码，第一版规则方案零模型调用。
 *
 * 与 App 一致性（2026-12-09 用户反馈「顶部那个行动 + 字号不一致」）：
 *   - 返回一律用统一 BackButton（圆形箭头），不再自造「‹ 行动」文字返回；
 *   - 所有字号走 theme.fontSize.* 令牌，不裸传 fs(小数)。
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  View, Text, StyleSheet, TouchableOpacity, Image, ScrollView,
  AppState, type AppStateStatus, Animated, Easing,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Audio, Video, ResizeMode } from 'expo-av';
import { LinearGradient } from 'expo-linear-gradient';
import CalmHero, { calmPageGradient } from '../components/calm/CalmHero';
import { useNavigation } from '@react-navigation/native';
import BackButton from '../components/BackButton';
import GlassCTA, { glassText } from '../components/GlassCTA';
import LunaMiraFace from '../components/LunaMiraFace';
import { useRingState } from '../hooks/useRingState';
import { buildCoachSummary, type CoachSummary } from '../lib/coachSummary';
import { theme } from '../theme/theme';
import { logSelfReport } from '../data/selfReportLog';
import { todayKey } from '../data/microTasks';

const { colors, sp, fontSize } = theme;

type Activity = {
  id: string;
  scene: '床上' | '椅子' | '站着';
  title: string;
  subtitle: string;
  durationSec: number;
  kcal: number;
  steps: { name: string; cue: string }[];
  image: any;
  /** 列表卡竖版缩略图（详情页用 image 横幅图，避免竖图被 cover 裁掉人物） */
  thumb?: any;
  /** ★ 2026-12-09：AI 生成动作循环短片（有则用视频替代静态图 Ken Burns） */
  video?: any;
  audio: any;
  voice: string;
};

/** 轻活动动作库（3 场景）：扩动作只需往数组里加条目，页内结构不用改。 */
const ACTIVITIES: Activity[] = [
  {
    id: 'bed_stretch',
    scene: '床上',
    title: '床上舒展',
    subtitle: '躺姿完成 · 无需器械',
    durationSec: 360,
    kcal: 38,
    steps: [
      { name: '仰卧呼吸', cue: '90 秒' },
      { name: '肩绕环', cue: '左右各 8 次' },
      { name: '抱膝舒展', cue: '60 秒' },
      { name: '仰卧扭转', cue: '左右各 45 秒' },
    ],
    image: require('../assets/activity/gentle_stretch_bed.jpg'),
    thumb: require('../assets/activity/thumb_bed.jpg'),
    audio: require('../assets/meditation/guided_gentle_stretch_xiaoxiao.mp3'),
    video: require('../assets/activity/vid_bed.mp4'),
    voice: '晓晓 · 自然女声',
  },
  {
    id: 'chair_stretch',
    scene: '椅子',
    title: '椅子舒展',
    subtitle: '坐姿完成 · 随时能做',
    durationSec: 300,
    kcal: 32,
    steps: [
      { name: '坐稳呼吸', cue: '60 秒' },
      { name: '耸肩放松', cue: '左右各 8 次' },
      { name: '颈部转动', cue: '左右各 30 秒' },
      { name: '坐姿侧展', cue: '左右各 45 秒' },
    ],
    image: require('../assets/activity/gentle_stretch_chair.jpg'),
    thumb: require('../assets/activity/thumb_chair.jpg'),
    audio: require('../assets/meditation/guided_chair_stretch_xiaoxiao.mp3'),
    video: require('../assets/activity/vid_chair.mp4'),
    voice: '晓晓 · 自然女声',
  },
  {
    id: 'stand_relax',
    scene: '站着',
    title: '站着放松',
    subtitle: '站姿完成 · 不用垫子',
    durationSec: 240,
    kcal: 26,
    steps: [
      { name: '站稳呼吸', cue: '45 秒' },
      { name: '双臂上举', cue: '8 次' },
      { name: '双臂放下', cue: '8 次' },
      { name: '腰身轻转', cue: '左右各 30 秒' },
    ],
    image: require('../assets/activity/gentle_relax_stand.jpg'),
    thumb: require('../assets/activity/thumb_stand.jpg'),
    audio: require('../assets/meditation/guided_stand_relax_xiaoxiao.mp3'),
    video: require('../assets/activity/vid_stand.mp4'),
    voice: '晓晓 · 自然女声',
  },
];

function fmt(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function minLabel(sec: number): string {
  return `${Math.round(sec / 60)} 分钟`;
}

function nowHM(): string {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** 分钟 → "6h12m"（分析卡数字，由代码算，不交给模型） */
function sleepHM(min: number): string {
  const h = Math.floor(min / 60);
  const m = Math.round(min % 60);
  return `${h}h${String(m).padStart(2, '0')}m`;
}

/** 分析卡文案：只陈述摘要里真实有的数字，缺项不编造，不替用户决定 */
function buildInsightLine(s: CoachSummary): { main: string; diff?: string; phase?: string; hasNum: boolean } {
  const hasNum = s.sleep_min != null;
  const main = hasNum ? `昨晚睡了 ${sleepHM(s.sleep_min!)}` : '还没有读到昨晚的睡眠记录';
  let diff: string | undefined;
  if (s.sleep_min != null && s.sleep_baseline_min != null) {
    const d = s.sleep_baseline_min - s.sleep_min; // 正=比均值少
    if (Math.abs(d) >= 5) diff = d > 0 ? `比近 30 天平均少 ${sleepHM(d)}` : `比近 30 天平均多 ${sleepHM(-d)}`;
  }
  // 周期阶段可以写（如「经期 第3天」），但不带括号说明（2026-12-10 用户：括号里那种话不需要）
  const phase = s.cycle_phase
    ? (s.cycle_day && s.cycle_day > 0 ? `${s.cycle_phase} 第${s.cycle_day}天` : s.cycle_phase)
    : undefined;
  return { main, diff, phase, hasNum };
}

/* ------------------------------ 首页：动作列表 ------------------------------ */

/** 聚合页顶部的「问 Mira」分析卡：数字来自戒指摘要+代码算差值，AI 用 Luna Mira 头像 */
function MiraInsightCard({ summary, onPick, onAsk }: {
  summary: CoachSummary;
  onPick: (a: Activity) => void;
  onAsk: () => void;
}) {
  const line = buildInsightLine(summary);
  // 建议就是三种真实运动（床上/椅子/站着），睡得比平时少时把最省力的床上舒展排最前
  const suggestions = line.diff && line.diff.includes('少')
    ? ACTIVITIES
    : [...ACTIVITIES].sort((a, b) => a.durationSec - b.durationSec);
  return (
    <View style={styles.insightCard}>
      <View style={styles.insightHd}>
        <LunaMiraFace size={30} glow={false} />
        <TouchableOpacity onPress={onAsk} style={styles.askMini} activeOpacity={0.82}>
          <Text style={styles.askMiniTxt}>问一问</Text>
          <Text style={styles.askMiniArrow}>›</Text>
        </TouchableOpacity>
      </View>

      <Text style={styles.insightPara}>
        {line.main}。{line.diff ? `${line.diff}。` : ''}
        {line.phase ? `${line.phase}。` : ''}
        {line.hasNum ? '想动的话，从轻的开始就好。' : '今天想动，从轻的开始就好。'}
      </Text>

      <Text style={styles.insightLbl}>挑一个 · 点了直接开始</Text>
      <View style={styles.insightOpts}>
        {suggestions.map((a) => (
          <TouchableOpacity key={a.id} style={styles.insightOpt} onPress={() => onPick(a)} activeOpacity={0.8}>
            <Image source={a.thumb ?? a.image} style={styles.insightOptImg} resizeMode="cover" />
            <View style={styles.insightOptTx}>
              <Text style={styles.insightOptTitle}>{a.title} · {minLabel(a.durationSec)}</Text>
              <Text style={styles.insightOptSub}>{a.subtitle}</Text>
            </View>
            <Text style={styles.insightOptGo}>›</Text>
          </TouchableOpacity>
        ))}
      </View>
    </View>
  );
}

function Home({ onPick, onBack }: { onPick: (a: Activity) => void; onBack: () => void }) {
  const navigation = useNavigation<any>();
  const rs = useRingState();
  // 进页快照一次摘要：聊天过程中戒指数据推进不改变这次分析的依据
  const summaryRef = useRef(buildCoachSummary(rs || null, '轻松运动'));
  const askCoach = () => {
    const q = summaryRef.current.sleep_min != null
      ? '昨晚没睡好，今天怎么动比较合适？'
      : '今天怎么动比较合适？';
    navigation.navigate('CoachChat', { question: q });
  };
  return (
    <View style={styles.page}>
      {/* 有大图头：根渐变在图头区间保持 bgTop，避免图头底部硬切线 */}
      <LinearGradient {...calmPageGradient()} style={StyleSheet.absoluteFill} />
      {/* ★ 2026-12-09 五页统一：列表页加大图头（与睡眠/情绪同一套 CalmHero） */}
      <CalmHero
        source={require('../assets/tool_activity.jpg')}
        kicker="MOVE · GENTLE"
        title="轻松运动"
        sub="从现在的位置开始 · 不用换衣服"
        onBack={onBack}
      />
      <ScrollView contentContainerStyle={[styles.scroll, { paddingTop: theme.sp(3) }]} showsVerticalScrollIndicator={false}>
        {/* ★ 2026-12-10 v26：Luna Mira 分析卡即页面主体（建议带图可直达），下方场景列表已并入建议 */}
        <MiraInsightCard summary={summaryRef.current} onPick={onPick} onAsk={askCoach} />

        <Text style={styles.homeFoot}>按你的节奏来。做多做少，都由你自己记。</Text>
      </ScrollView>
    </View>
  );
}

/* ------------------------------ 详情页：单个动作 ------------------------------ */
function Detail({ activity, onBack }: { activity: Activity; onBack: () => void }) {
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  // ★ 2026-12-09（用户：静止图奇奇怪怪）：Ken Burns 缓慢推拉，静态图有了"呼吸感"
  const stageScale = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    const kb = Animated.loop(
      Animated.sequence([
        Animated.timing(stageScale, { toValue: 1.14, duration: 9000, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
        Animated.timing(stageScale, { toValue: 1.0, duration: 9000, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
      ])
    );
    kb.start();
    return () => kb.stop();
  }, [stageScale, activity.id]);
  const [left, setLeft] = useState(activity.durationSec);
  const [running, setRunning] = useState(false);
  const [finished, setFinished] = useState(false);
  const [voiceOn, setVoiceOn] = useState(true);
  // ★ 2026-12-11 BUG-004：expo-av 系统全屏播放器退出 / 从问答页 push 返回后，
  //   原生 Video 实例状态残留 → 再点「开始」重渲染时视频区黑屏。用递增 key 强制重建
  //   原生播放器实例；在「重新聚焦本页」与「点开始」时各 bump 一次，确保计时开始时画面干净。
  const [videoKey, setVideoKey] = useState(0);
  const bumpVideo = useCallback(() => setVideoKey((k) => k + 1), []);
  const soundRef = useRef<Audio.Sound | null>(null);
  const videoRef = useRef<Video>(null);

  // 从问答页等 push 页面返回时重建视频（presentFullscreenPlayer 由系统接管，返回事件不保证触发）
  useEffect(() => {
    const unsub = navigation.addListener('focus', bumpVideo);
    return unsub;
  }, [navigation, bumpVideo]);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const endRef = useRef(0);

  const stopTimer = useCallback(() => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const unloadSound = useCallback(async () => {
    try {
      if (soundRef.current) {
        await soundRef.current.stopAsync();
        await soundRef.current.unloadAsync();
        soundRef.current = null;
      }
    } catch { /* 忽略解码/卸载失败 */ }
  }, []);

  const playVoice = useCallback(async () => {
    if (!voiceOn) return;
    try {
      await Audio.setAudioModeAsync({ playsInSilentModeIOS: true, staysActiveInBackground: false });
      await unloadSound();
      const { sound } = await Audio.Sound.createAsync(activity.audio, { shouldPlay: true, volume: 1 });
      soundRef.current = sound;
    } catch { /* 音频失败不影响计时 */ }
  }, [voiceOn, unloadSound, activity.audio]);

  /** ★ 2026-12-11：语音开关收进右上角；关闭时立即停掉正在播的语音 */
  const toggleVoice = useCallback(() => {
    setVoiceOn((v) => {
      if (v) void unloadSound();
      return !v;
    });
  }, [unloadSound]);

  /** ★ 2026-12-11：点视频 → 系统全屏播放（可放大看清动作细节） */
  const openFullscreen = useCallback(() => {
    if (!activity.video) return;
    try {
      void videoRef.current?.presentFullscreenPlayer();
    } catch { /* 全屏失败不影响主流程 */ }
  }, [activity.video]);

  const finish = useCallback(() => {
    stopTimer();
    setRunning(false);
    setLeft(0);
    setFinished(true);
    void unloadSound();
  }, [stopTimer, unloadSound]);

  const start = useCallback(async () => {
    if (running) {
      stopTimer();
      setRunning(false);
      await unloadSound();
      return;
    }
    // ★ BUG-004：开始计时前重建一次视频实例，规避全屏退出/问答返回后的原生播放器残留黑屏
    bumpVideo();
    let nextLeft = left;
    if (finished) {
      setFinished(false);
      nextLeft = activity.durationSec;
      setLeft(nextLeft);
    }
    endRef.current = Date.now() + nextLeft * 1000;
    setRunning(true);
    stopTimer();
    timerRef.current = setInterval(() => {
      const remain = Math.max(0, Math.ceil((endRef.current - Date.now()) / 1000));
      setLeft(remain);
      if (remain === 0) finish();
    }, 250);
    void playVoice();
  }, [running, finished, left, stopTimer, playVoice, unloadSound, finish, activity.durationSec, bumpVideo]);

  /** 自报完成：只写「做完了 / 自报时长」，不写热量、不写强度分、不写监测数据 */
  const reportDone = useCallback(async () => {
    const minutes = Math.max(1, Math.round((activity.durationSec - left) / 60));
    await logSelfReport({
      type: 'event',
      dk: todayKey(),
      time: nowHM(),
      title: '轻活动 · 做完了',
      sub: `${activity.title} · 自报 ${minutes} 分钟`,
      emoji: '🌿',
      color: colors.stateCalm,
    });
    navigation.goBack();
  }, [left, navigation, activity]);

  useEffect(() => {
    const onState = (s: AppStateStatus) => {
      if (s === 'background') void unloadSound();
    };
    const sub = AppState.addEventListener('change', onState);
    return () => {
      sub.remove();
      stopTimer();
      void unloadSound();
    };
  }, [stopTimer, unloadSound]);

  const progress = Math.min(1, (activity.durationSec - left) / activity.durationSec);
  const pct = Math.round(progress * 100);

  return (
    <View style={styles.page}>
      <ScrollView contentContainerStyle={[styles.scroll, { paddingTop: sp(7) + insets.top }]} showsVerticalScrollIndicator={false}>
        <View style={styles.headRow}>
          <BackButton onPress={onBack} color={colors.accentText} />
          <View style={styles.headText}>
            <Text style={styles.h1}>{activity.title}</Text>
            <Text style={styles.sub}>{activity.subtitle}</Text>
          </View>
          {/* ★ 2026-12-11：语音引导收进右上角一颗小玻璃按钮（喇叭+语音） */}
          <TouchableOpacity onPress={toggleVoice} style={styles.voicePill} activeOpacity={0.8} accessibilityLabel="语音引导开关">
            <Text style={styles.voicePillIcon}>{voiceOn ? '🔊' : '🔇'}</Text>
            <Text style={styles.voicePillTxt}>语音</Text>
          </TouchableOpacity>
        </View>

        <View style={styles.stage}>
          {activity.video ? (
            <TouchableOpacity style={styles.stageImg} activeOpacity={0.9} onPress={openFullscreen} accessibilityLabel="放大视频全屏观看">
              <Video
                key={videoKey}
                ref={videoRef}
                source={activity.video}
                style={StyleSheet.absoluteFill}
                resizeMode={ResizeMode.COVER}
                shouldPlay
                isLooping
                isMuted
                useNativeControls={false}
              />
              <View style={styles.fsHint} pointerEvents="none">
                <Text style={styles.fsHintTxt}>⛶ 全屏</Text>
              </View>
            </TouchableOpacity>
          ) : (
            <Animated.Image
              source={activity.image}
              style={[styles.stageImg, { transform: [{ scale: stageScale }] }]}
              resizeMode="cover"
            />
          )}
          <View style={styles.stageVeil} pointerEvents="none" />
          {/* ★ 2026-12-10：视频是 20 秒动作示意，不是跟练计时；明说避免和卡片步骤时长对不上 */}
          <View style={styles.demoTag} pointerEvents="none">
            <Text style={styles.demoTagTxt}>动作示意 · 照下方步骤练习</Text>
          </View>
        </View>

        <View style={styles.stats}>
          <View style={styles.stat}><Text style={styles.statNum}>{fmt(left)}</Text><Text style={styles.statLbl}>剩余</Text></View>
          <View style={styles.stat}><Text style={styles.statNum}>{activity.kcal}</Text><Text style={styles.statLbl}>千卡（估算）</Text></View>
          <View style={styles.stat}><Text style={styles.statNum}>{activity.steps.length}</Text><Text style={styles.statLbl}>个动作</Text></View>
        </View>

        <View style={styles.bar}><View style={[styles.barFill, { width: `${pct}%` }]} /></View>

        <View style={styles.steps}>
          {activity.steps.map((s, i) => (
            <View key={s.name} style={styles.step}>
              <View style={styles.stepNo}><Text style={styles.stepNoTxt}>{i + 1}</Text></View>
              <Text style={styles.stepName}>{s.name}</Text>
              <Text style={styles.stepCue}>{s.cue}</Text>
            </View>
          ))}
        </View>

      </ScrollView>

      <View style={styles.dock}>
        {/* ★ 2026-12-11：问教练 + 开始 并排两个按钮；语音开关已移到视频下方 */}
        <View style={styles.dockRow}>
          <GlassCTA
            variant="secondary"
            onPress={() => (navigation as any).navigate('CoachChat', {
              plan: `${activity.title} · ${minLabel(activity.durationSec)}`,
            })}
            style={styles.dockBtnSec}
            accessibilityLabel="问教练今天怎么动"
          >
            <Text style={styles.dockBtnTxt}>问教练</Text>
          </GlassCTA>
          <GlassCTA onPress={start} style={styles.dockBtnPri}>
            <Text style={styles.dockBtnTxt}>
              {running ? '暂停' : finished ? '再做一次' : left === activity.durationSec ? '开始' : '继续'}
            </Text>
          </GlassCTA>
        </View>
        {finished && (
          <GlassCTA variant="secondary" onPress={reportDone} style={styles.done} contentStyle={styles.doneGlass}>
            <Text style={glassText.secondary}>做完了</Text>
          </GlassCTA>
        )}
        <Text style={styles.foot}>记录只存你自报的「做完了 / 多久」</Text>
      </View>
    </View>
  );
}

/* ------------------------------ 容器：两段切换 ------------------------------ */
export default function GentleMovementScreen() {
  const navigation = useNavigation();
  const [active, setActive] = useState<Activity | null>(null);

  if (active) {
    return <Detail key={active.id} activity={active} onBack={() => setActive(null)} />;
  }
  return <Home onPick={setActive} onBack={() => navigation.goBack()} />;
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.bgBottom },
  scroll: { paddingHorizontal: sp(5), paddingTop: sp(7), paddingBottom: sp(48) },
  headRow: { flexDirection: 'row', alignItems: 'center', gap: sp(2), marginBottom: sp(4) },
  headText: { flex: 1 },
  h1: { color: '#FFFFFF', fontSize: fontSize.h1, fontWeight: '700', marginTop: sp(1) },
  sub: { color: 'rgba(255,255,255,0.62)', fontSize: fontSize.pageSub, marginTop: sp(1) },
  /* ★ 2026-12-10 聚合页顶部分析卡：字号全部走 theme 令牌，与全 App 一致 */
  insightCard: {
    borderRadius: 20, padding: sp(4), marginBottom: sp(5),
    backgroundColor: 'rgba(191,203,255,0.14)', borderWidth: 1, borderColor: 'rgba(191,203,255,0.34)',
  },
  insightHd: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  askMini: {
    flexDirection: 'row', alignItems: 'center', gap: 2, paddingHorizontal: sp(3), paddingVertical: sp(2),
    borderRadius: 999, backgroundColor: 'rgba(255,255,255,0.22)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.5)',
  },
  askMiniTxt: { color: '#FFFFFF', fontSize: fontSize.sm, fontWeight: '700' },
  askMiniArrow: { color: '#FFFFFF', fontSize: fontSize.body, lineHeight: fontSize.body },
  insightPara: { color: 'rgba(255,255,255,0.86)', fontSize: fontSize.body, lineHeight: fontSize.lg, marginTop: sp(3) },
  insightLbl: { color: colors.stateCalm, fontSize: fontSize.tiny, fontWeight: '700', marginTop: sp(3.5), marginBottom: sp(2) },
  insightOpts: { gap: sp(2) },
  insightOpt: {
    flexDirection: 'row', alignItems: 'center', gap: sp(2.5), padding: sp(2.5),
    borderRadius: 16, backgroundColor: 'rgba(255,255,255,0.07)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.13)',
  },
  insightOptImg: { width: 60, height: 80, borderRadius: 12 }, // 3:4，与缩略图同比例不裁人
  insightOptTx: { flex: 1 },
  insightOptTitle: { color: '#FFFFFF', fontSize: fontSize.sm, fontWeight: '600' },
  insightOptSub: { color: 'rgba(255,255,255,0.55)', fontSize: fontSize.tiny, marginTop: 2 },
  insightOptGo: { color: 'rgba(255,255,255,0.55)', fontSize: fontSize.lg },
  sectionLbl: { marginTop: sp(3), marginBottom: sp(2) },
  sectionLblTxt: { color: 'rgba(255,255,255,0.72)', fontSize: fontSize.body, fontWeight: '600' },
  list: { gap: sp(3) },
  card: {
    flexDirection: 'row', alignItems: 'center', gap: sp(3), padding: sp(3), borderRadius: 22,
    backgroundColor: 'rgba(255,255,255,0.11)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.18)',
  },
  cardImg: { width: 84, height: 112, borderRadius: 14 }, // 3:4，与缩略图 300×400 同比例，cover 不裁人
  cardBody: { flex: 1 },
  cardScene: {
    alignSelf: 'flex-start', borderRadius: 999, paddingHorizontal: 9, paddingVertical: 2,
    backgroundColor: 'rgba(188,203,98,0.18)',
  },
  cardSceneTxt: { color: colors.stateCalm, fontSize: fontSize.tiny, fontWeight: '700' },
  cardTitle: { color: '#FFFFFF', fontSize: fontSize.card, fontWeight: '700', marginTop: 4 },
  cardDesc: { color: 'rgba(255,255,255,0.70)', fontSize: fontSize.sm, marginTop: 2 },
  cardMeta: { color: 'rgba(255,255,255,0.55)', fontSize: fontSize.tiny, marginTop: 5 },
  cardArrow: { color: 'rgba(255,255,255,0.55)', fontSize: fontSize.lg },
  homeFoot: {
    color: 'rgba(255,255,255,0.55)', fontSize: fontSize.tiny, lineHeight: fontSize.body,
    textAlign: 'center', marginTop: sp(6),
  },
  stage: { height: 180, borderRadius: 24, overflow: 'hidden', marginTop: sp(4), borderWidth: 1, borderColor: 'rgba(255,255,255,0.22)' },
  stageImg: { ...StyleSheet.absoluteFillObject, width: '100%', height: '100%' },
  stageVeil: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(10,41,79,0.28)' },
  demoTag: {
    position: 'absolute', top: 10, left: 10, borderRadius: 999,
    paddingHorizontal: 10, paddingVertical: 5,
    backgroundColor: 'rgba(10,41,79,0.62)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.22)',
  },
  demoTagTxt: { color: 'rgba(255,255,255,0.86)', fontSize: fontSize.tiny, fontWeight: '600' },
  stats: { flexDirection: 'row', gap: 8, marginTop: sp(4) },
  stat: {
    flex: 1, alignItems: 'center', paddingVertical: sp(2.5), borderRadius: 16,
    backgroundColor: 'rgba(255,255,255,0.11)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.18)',
  },
  statNum: { color: '#FFFFFF', fontSize: fontSize.lg, fontWeight: '800' },
  statLbl: { color: 'rgba(255,255,255,0.62)', fontSize: fontSize.micro, marginTop: 2 },
  bar: { height: 6, borderRadius: 999, backgroundColor: 'rgba(255,255,255,0.14)', marginTop: sp(4), overflow: 'hidden' },
  barFill: { height: '100%', borderRadius: 999, backgroundColor: colors.stateCalm },
  steps: {
    marginTop: sp(5), paddingHorizontal: sp(4), paddingVertical: sp(2), borderRadius: 24,
    backgroundColor: 'rgba(255,255,255,0.13)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.22)',
  },
  step: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: sp(2) },
  stepNo: { width: 22, height: 22, borderRadius: 11, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(188,203,98,0.20)' },
  stepNoTxt: { color: colors.stateCalm, fontSize: fontSize.tiny, fontWeight: '800' },
  stepName: { color: '#FFFFFF', fontSize: fontSize.card, fontWeight: '600', flex: 1 },
  stepCue: { color: 'rgba(255,255,255,0.62)', fontSize: fontSize.sm },
  dock: {
    position: 'absolute', left: 0, right: 0, bottom: 0,
    paddingHorizontal: sp(5), paddingTop: sp(3), paddingBottom: sp(4),
    backgroundColor: colors.bgBottom,
  },
  /* ★ 2026-12-11 语音引导：右上角小玻璃按钮（喇叭+语音） */
  voicePill: {
    flexDirection: 'row', alignItems: 'center', gap: sp(1.2),
    paddingHorizontal: sp(2.2), paddingVertical: sp(1.4), borderRadius: 999,
    backgroundColor: 'rgba(255,255,255,0.14)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.30)',
  },
  voicePillIcon: { fontSize: fontSize.body },
  voicePillTxt: { color: '#FFFFFF', fontSize: fontSize.tiny, fontWeight: '600' },
  fsHint: {
    position: 'absolute', right: sp(2.5), bottom: sp(2.5),
    paddingHorizontal: sp(2), paddingVertical: sp(1), borderRadius: 999,
    backgroundColor: 'rgba(0,0,0,0.38)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.30)',
  },
  fsHintTxt: { color: '#FFFFFF', fontSize: fontSize.tiny, fontWeight: '600' },
  /* ★ 2026-12-11 问教练 + 开始 并排 */
  dockRow: { flexDirection: 'row', gap: sp(2.5) },
  dockBtnSec: { flex: 1, borderRadius: 999, overflow: 'hidden', borderWidth: 1, borderColor: 'rgba(255,255,255,0.28)' },
  dockBtnPri: { flex: 1.35, borderRadius: 999, overflow: 'hidden', borderWidth: 1, borderColor: 'rgba(255,255,255,0.48)' },
  /* ★ 2026-12-11 问教练 + 开始 并排：字号统一、底色走 GlassCTA 默认（主亮次暗） */
  dockBtnTxt: {
    color: '#FFFFFF', fontSize: fontSize.card, fontWeight: '700',
    textShadowColor: 'rgba(0,0,0,0.25)', textShadowOffset: { width: 0, height: 1 }, textShadowRadius: 3,
  },
  done: { marginTop: sp(2), borderRadius: 999, overflow: 'hidden', borderWidth: 1, borderColor: 'rgba(255,255,255,0.26)' },
  doneGlass: { paddingVertical: sp(2.5), alignItems: 'center', backgroundColor: 'rgba(255,255,255,0.10)' },
  doneTxt: { color: '#FFFFFF', fontSize: fontSize.card, fontWeight: '700' },
  foot: { color: 'rgba(255,255,255,0.55)', fontSize: fontSize.tiny, lineHeight: fontSize.body, textAlign: 'center', marginTop: sp(2) },
});
