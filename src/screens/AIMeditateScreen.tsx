/**
 * AI 冥想页。
 *   - 展示基于当下 HR / HRV / 时段的本地规则推荐（引擎 recommendNow 同一条规则）；
 *   - 手动开始/停止；2026-12-01 起摇一摇只用于停止这里开始的播放，不再启动冥想；
 *   - v2：按「冥想类型」组织（类型 × 适合谁）；
 *   - ★ v3（用户「按钮位置奇怪 / icon 不一致 / 不是磨砂玻璃」）：整页对齐呼吸冥想页标准——
 *     行 = 信息在左 + 52x52 自然风景缩略图（thumbWrap）压磨砂玻璃播放钮（glassBtn）在右，
 *     与「呼吸引导 / 冥想音频」完全同款；去掉独立大播放按钮和图形 icon。
 *   素材全部本地打包（可商用授权口径见引擎头注释）。
 */
import React, { useEffect, useState } from 'react';
import { View, Text, StyleSheet, StatusBar, Pressable, Image } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { useNavigation } from '@react-navigation/native';
import { theme } from '../theme/theme';
import { mm } from '../theme/mindmate';
import ScreenContainer from '../components/ScreenContainer';
import Icon from '../components/Icon';
import BackButton from '../components/BackButton';
import { AIMeditate, AI_MEDITATE_PRESETS, type AIMeditatePreset, type AIMeditateStatus, type AIMeditateRecommendation } from '../meditation/AIMeditateEngine';

// —— 风景缩略图（与呼吸冥想页同源：Unsplash 免版权自然风景 v2）——
const THUMB_GUIDED = require('../assets/breathing/thumb_calm_v2.jpg');
const THUMB_CALM = require('../assets/meditation/thumb_rain_v2.jpg');
const THUMB_SLEEP = require('../assets/breathing/thumb_sleep_v2.jpg');
const THUMB_FOCUS = require('../assets/meditation/thumb_pinknoise_v2.jpg');
const THUMB_DAILY = require('../assets/meditation/thumb_whitenoise_v2.jpg');
/** 预设 → 风景缩略图（UI 侧映射，不进引擎；入口卡复用，见 BreathingScreen.AIMeditateCard） */
export const PRESET_THUMBS: Record<string, number> = {
  guided_breath: THUMB_GUIDED,
  drone_calm: THUMB_CALM,
  drone_sleep: THUMB_SLEEP,
  drone_focus: THUMB_FOCUS,
  drone_default: THUMB_DAILY,
};
export const THUMB_DAILY_IMG = THUMB_DAILY;
const thumbFor = (p: AIMeditatePreset) => PRESET_THUMBS[p.id] ?? THUMB_DAILY;

export default function AIMeditateScreen() {
  const navigation = useNavigation<any>();
  const [rec, setRec] = useState<AIMeditateRecommendation | null>(null);
  const [status, setStatus] = useState<AIMeditateStatus>(AIMeditate.getStatus());

  useEffect(() => {
    setRec(AIMeditate.recommendNow());
    const un = AIMeditate.subscribe(setStatus);
    return un;
  }, []);

  const isPlayingCurrent = status.playing && status.preset?.id === rec?.preset.id;
  const toggle = (p: AIMeditatePreset) => {
    if (status.playing && status.preset?.id === p.id) void AIMeditate.stop();
    else void AIMeditate.start({ preset: p, reason: '', snapshot: rec?.snapshot ?? { hr: null, hrv: null, hour: new Date().getHours(), emotionLabel: null } }, 'manual');
  };

  return (
    <View style={{ flex: 1 }}>
      <LinearGradient
        colors={[...theme.colors.bgGradStops] as unknown as string[]}
        locations={[...theme.colors.bgGradLocs] as unknown as number[]}
        style={StyleSheet.absoluteFill}
      />
      <ScreenContainer compactTop topFadeColor={theme.colors.bgTop}>
        <StatusBar barStyle="dark-content" />
        <View style={styles.head}>
          <BackButton onPress={() => navigation.goBack()} />
          <View style={styles.headText}>
            <Text style={styles.title}>AI 冥想</Text>
            <Text style={styles.sub}>按你当下的身体状态推荐</Text>
          </View>
        </View>

        {/* ——— 推荐（按当下状态命中一条类型；行样式 = 呼吸冥想页同款）——— */}
        {rec && (
          <Text style={styles.sectionTitle}>为你推荐</Text>
        )}
        {rec && (
          <Pressable style={({ pressed }) => [styles.trackItem, pressed && { opacity: 0.7 }]} onPress={() => toggle(rec.preset)}>
            <View style={styles.trackInfo}>
              <Text style={styles.trackTitle}>{rec.preset.name}{isPlayingCurrent ? ' · 播放中' : ''}</Text>
              <Text style={styles.trackSub} numberOfLines={2}>{rec.reason}</Text>
            </View>
            <View style={styles.thumbWrap}>
              <Image source={thumbFor(rec.preset)} style={styles.trackThumb} />
              <View style={[styles.glassBtn, isPlayingCurrent && styles.glassBtnActive]}>
                <Icon name={isPlayingCurrent ? 'pause' : 'play'} size={14} color="#fff" strokeWidth={2.4} />
              </View>
            </View>
          </Pressable>
        )}

        {/* ——— 冥想类型（类型 × 适合谁；点任意一个直接播）——— */}
        <Text style={styles.sectionTitle}>冥想类型</Text>
        <View style={styles.trackList}>
          {AI_MEDITATE_PRESETS.map((p) => {
            const active = status.playing && status.preset?.id === p.id;
            return (
              <Pressable key={p.id} style={({ pressed }) => [styles.trackItem, pressed && { opacity: 0.7 }]}
                onPress={() => toggle(p)}>
                <View style={styles.trackInfo}>
                  <Text style={styles.trackTitle}>{p.name}{active ? ' · 播放中' : ''}</Text>
                  <Text style={styles.trackSub} numberOfLines={2}>{p.desc}</Text>
                </View>
                <View style={styles.thumbWrap}>
                  <Image source={thumbFor(p)} style={styles.trackThumb} />
                  <View style={[styles.glassBtn, active && styles.glassBtnActive]}>
                    <Icon name={active ? 'pause' : 'play'} size={14} color="#fff" strokeWidth={2.4} />
                  </View>
                </View>
              </Pressable>
            );
          })}
        </View>
      </ScreenContainer>
    </View>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', marginTop: theme.sp(2), marginBottom: theme.space.lg },
  headText: { flex: 1 },
  title: { fontSize: theme.fontSize.h2, fontWeight: theme.weight.medium as any, color: theme.colors.textTitle },
  sub: { fontSize: theme.fontSize.body, color: theme.colors.textSub, marginTop: theme.sp(1) },

  sectionTitle: {
    fontSize: theme.fontSize.card, fontWeight: theme.weight.medium as any, color: mm.colors.ink,
    marginTop: theme.space.lg, marginBottom: theme.space.card,
  },

  // —— 与 BreathingScreen 同款行样式（trackItem / trackInfo / thumbWrap / glassBtn / trackThumb）——
  trackList: { gap: theme.space.card, marginBottom: theme.space.xl },
  trackItem: {
    flexDirection: 'row', alignItems: 'center',
    backgroundColor: theme.colors.cardBg, borderRadius: theme.radius.md,
    padding: theme.space.cardPad, gap: theme.space.md,
    shadowColor: theme.colors.ui.shadowBlack, shadowOpacity: 0.05,
    shadowOffset: { width: 0, height: 2 }, shadowRadius: 8, elevation: 0,
  },
  trackInfo: { flex: 1, gap: 2 },
  trackTitle: { fontSize: theme.fontSize.body, fontWeight: theme.weight.semibold, color: theme.colors.textBody },
  trackSub: { fontSize: theme.fontSize.sm, color: theme.colors.textSub },
  thumbWrap: { width: 52, height: 52, position: 'relative' },
  trackThumb: { width: 52, height: 52, borderRadius: theme.radius.sm },
  // 玻璃拟态播放钮（与呼吸/冥想播放器同款语言，压在照片缩略图上）
  glassBtn: {
    position: 'absolute', top: 6, left: 6, width: 40, height: 40, borderRadius: theme.radius.pill,
    backgroundColor: theme.colors.ui.black32, borderWidth: 1, borderColor: theme.colors.ui.white45,
    alignItems: 'center', justifyContent: 'center',
  },
  glassBtnActive: { backgroundColor: theme.colors.ui.black45 },
});
