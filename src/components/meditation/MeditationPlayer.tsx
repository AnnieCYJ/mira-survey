import React, { useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet, Pressable, ImageBackground, SafeAreaView } from 'react-native';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';
import { Audio } from 'expo-av';
import { theme } from '../../theme/theme';
import { mm } from '../../theme/mindmate';
import Icon from '../Icon';
import type { MeditationTrack } from '../../data/meditation/tracks';
import { useRingState } from '../../hooks/useRingState';
import Confetti from '../../components/Confetti';
import { addBreathCompletion } from '../../data/interventionLog';
import { registerShakeStoppable } from '../../meditation/shakeStop';

interface Props {
  track: MeditationTrack | null;
  onClose: () => void;
}

// ★ 2026-10-13：诚实口径的「状态变化」文案（与呼吸播放器同款）
function stateChangeLine(
  before?: string | null,
  after?: string | null,
  beforeV?: number | null,
  afterV?: number | null,
): string {
  if (!before && !after) return '这一程听完，身体会慢慢松下来。';
  if (before && after && before !== after) {
    return `状态从「${before}」到了「${after}」，松快了些。`;
  }
  if (beforeV != null && afterV != null) {
    if (afterV >= beforeV + 2) return `状态值从 ${beforeV} 升到 ${afterV}，精神好一点了。`;
    if (afterV <= beforeV - 2) return `状态值从 ${beforeV} 落到 ${afterV}，紧绷感少了些。`;
  }
  return `这一程听完，当下还是「${before ?? after}」，慢慢松下来。`;
}

export default function MeditationPlayer({ track, onClose }: Props) {
  const [playing, setPlaying] = useState(false);
  const soundRef = useRef<Audio.Sound | null>(null);
  // ★ 2026-12-03 摇一摇暂停：镜像 playing 到 ref 供注册表轮询读取（state 闭包拿不到最新值）
  const playingRef = useRef(false);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // ★ 2026-10-13：进入即快照当前状态，完成时再取一次做前后对比
  const ring = useRingState();
  const beforeRef = useRef<{
    level: string | null;
    value: number | null;
    metrics: { hr: number | null; spo2: number | null; hrv: number | null; rr: number | null };
  } | null>(null);
  if (beforeRef.current === null && track && ring?.curveStatus) {
    beforeRef.current = {
      level: ring.curveStatus.level ?? null,
      value: typeof ring.curveStatus.value === 'number' ? ring.curveStatus.value : null,
      metrics: {
        hr: ring.metrics?.hr ?? null, spo2: ring.metrics?.spo2 ?? null,
        hrv: ring.metrics?.hrv ?? null, rr: ring.metrics?.rr ?? null,
      },
    };
  }

  const [done, setDone] = useState(false);
  const [doneSummary, setDoneSummary] = useState('');
  const [doneTitle, setDoneTitle] = useState('');
  // ★ 2026-11-29：用户可选的冥想时长，顶部常驻选择器
  //   ★ 2026-11-30（用户）：3/5/10 → 5/15/30（音频为循环音，时长只是倒计时，改数字安全）
  const [durationMin, setDurationMin] = useState(5);
  const [secondsLeft, setSecondsLeft] = useState(5 * 60);
  const DURATION_OPTIONS = [5, 15, 30];
  const completedRef = useRef(false);
  const changeDuration = (m: number) => {
    if (m === durationMin) return;
    setDurationMin(m);
    setSecondsLeft(m * 60);
  };
  const [metricDiffs, setMetricDiffs] = useState<Array<{ label: string; before: string; after: string; down: boolean }>>([]);

  const handleComplete = () => {
    if (completedRef.current) return;
    completedRef.current = true;
    const after = ring.curveStatus;
    const b = beforeRef.current ?? { level: null, value: null };
    const aLevel = after?.level ?? null;
    const aVal = typeof after?.value === 'number' ? after.value : null;
    const summary = stateChangeLine(b.level, aLevel, b.value, aVal);
    // ★ 真实指标数值前后对比（只显示前后都有值且变化的）
    const diffs: Array<{ label: string; before: string; after: string; down: boolean }> = [];
    const defs: Array<{ key: 'hr' | 'hrv' | 'spo2' | 'rr'; label: string }> = [
      { key: 'hr', label: '心率' }, { key: 'hrv', label: 'HRV' },
      { key: 'spo2', label: '血氧' }, { key: 'rr', label: '呼吸率' },
    ];
    for (const d of defs) {
      const bv = (b as any).metrics?.[d.key] ?? null;
      const av = ring.metrics?.[d.key] ?? null;
      if (bv == null || av == null || !Number.isFinite(bv) || !Number.isFinite(av)) continue;
      if (Math.abs(av - bv) < 1) continue;
      diffs.push({ label: d.label, before: String(Math.round(bv)), after: String(Math.round(av)), down: av < bv });
    }
    setMetricDiffs(diffs);
    addBreathCompletion('meditate', `${track?.title ?? '冥想'} · ${durationMin} 分钟`, {
      stateBefore: b.level,
      stateAfter: aLevel,
      valueBefore: b.value,
      valueAfter: aVal,
      minutes: durationMin,
    });
    setDoneTitle(track?.title ?? '冥想');
    setDoneSummary(summary);
    setDone(true);
    if (closeTimer.current) clearTimeout(closeTimer.current);
    closeTimer.current = setTimeout(() => {
      setDone(false);
      onClose?.();
    }, 2800);
  };

  useEffect(() => {
    if (!track) return;
    let mounted = true;
    let sound: Audio.Sound | null = null;

    (async () => {
      try {
        await Audio.setAudioModeAsync({ playsInSilentModeIOS: true });
        const { sound: s } = await Audio.Sound.createAsync(track.uri, {
          isLooping: track.loop,
          volume: 0.8,
        });
        sound = s;
        soundRef.current = s;
        if (mounted) {
          s.setOnPlaybackStatusUpdate((status: any) => {
            // ★ 2026-12-03 真机实锤（华为 P30）：expo-av Android 循环音在循环边界
            //   也会发 didJustFinish —— 不加 !isLooping 守卫时，60s 一循环的
            //   白噪声/粉噪声/棕噪声/细雨/海浪每分钟被误判「完成」弹完成卡。
            //   循环音的结束只能来自倒计时（handleComplete），不走这里。
            if (status.isLoaded && status.didJustFinish && !status.isLooping) {
              playingRef.current = false;
              setPlaying(false);
              // ★ 二十改 + 2026-10-13：音频播完才记录（中途退出不记）；改为弹完成卡 + 撒花，再关闭
              handleComplete();
            }
          });
          await s.playAsync();
          playingRef.current = true;
          setPlaying(true);
        }
      } catch (e) {
        console.warn('[MeditationPlayer] load fail', e);
      }
    })();

    return () => {
      mounted = false;
      if (sound) { sound.stopAsync().catch(() => {}); sound.unloadAsync().catch(() => {}); }
      soundRef.current = null;
    };
  }, [track?.id]);

  // ★ 2026-11-29：按用户所选时长倒计时（播放时递减，暂停时停），到 0 弹完成卡
  useEffect(() => {
    if (!playing || done) return;
    const t = setInterval(() => {
      setSecondsLeft((s) => {
        if (s <= 1) {
          clearInterval(t);
          handleComplete();
          return 0;
        }
        return s - 1;
      });
    }, 1000);
    return () => clearInterval(t);
  }, [playing, done]);

  // ★ 2026-12-03 摇一摇暂停（与 AI 冥想同一设置开关；暂停可续播，不销毁会话）
  useEffect(() => registerShakeStoppable({
    id: 'meditation-pack',
    label: '白噪声/自然声冥想',
    isPlaying: () => playingRef.current,
    pause: async () => {
      playingRef.current = false;
      await soundRef.current?.pauseAsync();
      setPlaying(false);
    },
  }), []);

  useEffect(() => () => {
    if (closeTimer.current) clearTimeout(closeTimer.current);
  }, []);

  const handleToggle = async () => {
    const s = soundRef.current;
    if (!s) return;
    if (playing) {
      playingRef.current = false;
      await s.pauseAsync();
      setPlaying(false);
    } else {
      playingRef.current = true;
      await s.playAsync();
      setPlaying(true);
    }
  };

  if (!track) return null;

  return (
    <View style={styles.root}>
      <ImageBackground source={track.bg} style={styles.bg} imageStyle={{ resizeMode: 'cover' }}>
        {/* 压暗渐变层：顶部/底部加重，让白字与玻璃控件在任何照片上都可读 */}
        <Svg style={StyleSheet.absoluteFill} pointerEvents="none">
          <Defs>
            <LinearGradient id="mShade" x1="0" y1="0" x2="0" y2="1">
              <Stop offset="0" stopColor="#0A0A14" stopOpacity="0.32" />
              <Stop offset="0.45" stopColor="#0A0A14" stopOpacity="0.10" />
              <Stop offset="1" stopColor="#0A0A14" stopOpacity="0.38" />
            </LinearGradient>
          </Defs>
          <Rect x="0" y="0" width="100%" height="100%" fill="url(#mShade)" />
        </Svg>

        {/* 关闭按钮 —— 玻璃拟态，SafeAreaView 外层确保不被裁 */}
        <Pressable onPress={onClose} style={({ pressed }) => [styles.closeBtn, pressed && { opacity: 0.6 }]}>
          <Icon name="close" size={18} color="#fff" />
        </Pressable>

        <SafeAreaView style={styles.safe}>
          {/* 标题 */}
          <View style={styles.header}>
            <Text style={styles.title}>{track.title}</Text>
            <Text style={styles.subtitle}>{track.subtitle}</Text>
          </View>

          {/* ★ 2026-11-29：顶部常驻时长选择——明显、随时可改，带引导语 */}
          <View style={styles.durationPicker}>
            <Text style={styles.durationHint}>想冥想多久？随时可以调整</Text>
            <View style={styles.durationOptions}>
              {DURATION_OPTIONS.map((m) => (
                <Pressable
                  key={m}
                  onPress={() => changeDuration(m)}
                  style={[styles.durationChip, m === durationMin && styles.durationChipOn]}
                  accessibilityLabel={`${m} 分钟`}
                >
                  <Text style={[styles.durationChipText, m === durationMin && styles.durationChipTextOn]}>{m} 分钟</Text>
                </Pressable>
              ))}
            </View>
          </View>

          {/* 中部留白：让风景主体露出来 */}
          <View style={{ flex: 1 }} />

          {/* 剩余时间 + 循环状态 */}
          <Text style={styles.loopHint}>
            {Math.floor(secondsLeft / 60)}:{String(secondsLeft % 60).padStart(2, '0')} 剩余 · {track.loop ? '∞ 循环音' : '单次音'}
          </Text>

          {/* 播放/暂停（合并为一个玻璃开关） */}
          <View style={styles.controls}>
            <Pressable onPress={handleToggle} style={({ pressed }) => [styles.playBtn, pressed && { opacity: 0.8 }]}>
              <Icon name={playing ? 'pause' : 'play'} size={24} color="#fff" />
            </Pressable>
          </View>
        </SafeAreaView>
      </ImageBackground>

      {/* ★ 2026-10-13：完成卡 + 撒花（听完才出现，2.8s 后自动关闭） */}
      {done && (
        <View style={styles.doneOverlay} pointerEvents="none">
          <Confetti visible duration={2600} count={90} />
          <View style={styles.doneCard}>
            <View style={styles.doneBadge}><Text style={styles.doneCheck}>✓</Text></View>
            <Text style={styles.doneTitle}>完成 · {doneTitle}</Text>
            <Text style={styles.doneLine}>{doneSummary}</Text>
            {metricDiffs.length > 0 && (
              <View style={styles.doneMetricBox}>
                {metricDiffs.map((d) => (
                  <View key={d.label} style={styles.doneMetricRow}>
                    <Text style={styles.doneMetricLabel}>{d.label}</Text>
                    <Text style={styles.doneMetricArrow}>{d.before} → </Text>
                    <Text style={[styles.doneMetricAfter, d.down && styles.doneMetricDown]}>{d.after}</Text>
                  </View>
                ))}
              </View>
            )}
          </View>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#000' },
  bg: { flex: 1 },
  closeBtn: {
    position: 'absolute', top: 50, right: theme.space.card,
    width: 36, height: 36, borderRadius: 18,
    backgroundColor: theme.colors.ui.white16,
    borderWidth: 1, borderColor: theme.colors.ui.white30,
    justifyContent: 'center', alignItems: 'center', zIndex: 10,
  },
  // ★ 2026-11-30：与 BreathingPlayer 一致，显式 paddingTop 避开 Android 状态栏——
  //   Android 上 SafeAreaView 不生效，此前标题从 y=0 渲染被状态栏盖住半截（用户反馈「上边文字被挡」）
  safe: { flex: 1, paddingHorizontal: theme.space.card, paddingTop: 60, paddingBottom: 40, zIndex: 2 },
  header: { alignItems: 'center', marginTop: 12, marginBottom: theme.space.xl },
  title: {
    fontSize: theme.fontSize.h2, fontWeight: theme.weight.medium as any, color: theme.colors.textWhite,
    textShadowColor: theme.colors.ui.black35, textShadowOffset: { width: 0, height: 1 }, textShadowRadius: 8,
  },
  subtitle: {
    fontSize: theme.fontSize.body, color: theme.colors.ui.white85, marginTop: 4,
    textShadowColor: theme.colors.ui.black35, textShadowOffset: { width: 0, height: 1 }, textShadowRadius: 6,
  },
  loopHint: {
    fontSize: theme.fontSize.sm, color: theme.colors.ui.white70, textAlign: 'center',
    letterSpacing: 1, marginBottom: theme.space.md,
    textShadowColor: theme.colors.ui.black35, textShadowOffset: { width: 0, height: 1 }, textShadowRadius: 6,
  },
  // ★ 2026-11-29：顶部常驻时长选择器
  durationPicker: { alignItems: 'center', marginTop: theme.space.sm, zIndex: 10 },
  durationHint: { fontSize: 13, color: theme.colors.ui.white75, marginBottom: 8 },
  durationOptions: { flexDirection: 'row', gap: 10 },
  durationChip: {
    paddingVertical: 8, paddingHorizontal: 16, borderRadius: 18,
    backgroundColor: theme.colors.ui.white12, borderWidth: 1, borderColor: theme.colors.ui.white25,
  },
  durationChipOn: { backgroundColor: '#FFFFFF', borderColor: '#FFFFFF' },
  durationChipText: { fontSize: 14, color: theme.colors.ui.white85 },
  durationChipTextOn: { color: '#1B2440', fontWeight: '600' as any },
  controls: { justifyContent: 'center', alignItems: 'center', marginBottom: theme.space.md },
  playBtn: {
    width: 64, height: 64, borderRadius: theme.radius.xl,
    backgroundColor: theme.colors.ui.white18,
    borderWidth: 1, borderColor: theme.colors.ui.white45,
    justifyContent: 'center', alignItems: 'center',
    shadowColor: theme.colors.ui.shadowBlack, shadowOpacity: 0.25, shadowOffset: { width: 0, height: 8 }, shadowRadius: 16,
    elevation: 0,
  },
  // ★ 完成卡 + 撒花
  doneOverlay: { ...StyleSheet.absoluteFillObject, zIndex: 1002, alignItems: 'center', justifyContent: 'center', pointerEvents: 'none' },
  doneCard: {
    width: '82%', maxWidth: 320,
    backgroundColor: 'rgba(20,18,28,0.82)',
    borderRadius: theme.radius.xl, paddingVertical: 26, paddingHorizontal: 22, alignItems: 'center',
    shadowColor: theme.colors.ui.shadowBlack, shadowOpacity: 0.4, shadowOffset: { width: 0, height: 10 }, shadowRadius: 24, elevation: 0,
  },
  doneBadge: {
    width: 56, height: 56, borderRadius: theme.radius.xl,
    backgroundColor: mm.colors.limeMid, alignItems: 'center', justifyContent: 'center', marginBottom: 14,
  },
  doneCheck: { color: theme.colors.ui.onGlassInk, fontSize: theme.fontSize.stat, fontWeight: '700' },
  doneTitle: { color: theme.colors.textWhite, fontSize: theme.fontSize.lg, fontWeight: '600' as any, textAlign: 'center' },
  doneLine: { color: theme.colors.ui.white92, fontSize: theme.fontSize.body, lineHeight: 22, marginTop: 12, textAlign: 'center' },
  doneMetricBox: { width: '100%', marginTop: 14, paddingVertical: 8, paddingHorizontal: 12, backgroundColor: 'rgba(255,255,255,0.08)', borderRadius: 12 },
  doneMetricRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 3 },
  doneMetricLabel: { color: 'rgba(255,255,255,0.72)', fontSize: 13, width: 56 },
  doneMetricArrow: { color: 'rgba(255,255,255,0.55)', fontSize: 14, flex: 1 },
  doneMetricAfter: { color: '#C9E88A', fontSize: 15, fontWeight: '600' as any },
  doneMetricDown: { color: '#F2B8D0' },
});
