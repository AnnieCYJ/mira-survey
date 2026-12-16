/**
 * CalmHero —— Calm 式全幅自然大图头（2026-12-04，用户确认「去掉中央呼吸气泡」后的结构）
 *
 * 只做「结构」：一张铺满的自然大图 + 深蓝渐变 veil + 顶部返回/可选历史 + 底部标题，
 * 底部用渐变化入 App 深蓝底，与下方当日推荐大卡无缝衔接。
 *
 * 纪律：
 *  - 不新增图片：source 由调用方传 App 已有的 require 图。
 *  - 不放呼吸气泡（用户明确不要）。
 *  - 不写死文案：kicker/title/sub 由调用方传，与原页一致。
 *  - ★ 2026-12-04（14:45 用户）：删掉底部三个页码点——大图不能横滑，三点暗示可滑是误导。
 *  - ★ 过渡：veil 底部填纯 theme.colors.bgTop；调用方页面根渐变须在 Hero 高度区间保持 bgTop
 *    同色（见 BreathingScreen / EmotionInterveneScreen 的 BG_STOPS），否则 Hero 底与页面色差会出现硬切线。
 */

/**
 * Hero 高度（dp）——★ 2026-12-09 五页统一：按屏宽×0.69（对照稿 208/300 等比），
 * 约 270dp，替代原 392dp（图头占比过大、主体被裁）。调用方据此让根渐变在 Hero 区间保持同色。
 */
export const CALM_HERO_HEIGHT = Math.round((Dimensions.get('window').width || 390) * 0.69);

/**
 * 页面根渐变配置：Hero 高度区间内保持纯 bgTop（与 Hero veil 底部同色），
 * 之后才按原 stops 渐变到 bgBottom。这样 Hero 底与页面不再有硬切线。
 * locations 用「Hero 占屏比例」切入，跨机型自适应（不写死像素）。
 */
export function calmPageGradient() {
  const screenH = Dimensions.get('window').height || 800;
  const heroFrac = Math.min(0.62, CALM_HERO_HEIGHT / screenH);
  const stops = theme.colors.bgGradStops; // [bgTop, mid, bgBottom]
  const locs = theme.colors.bgGradLocs;   // [0, 0.46, 1]
  // 0→heroFrac 保持 bgTop；heroFrac→1 把原渐变完整压缩进去（0.46 处的 mid 映射到 heroFrac+0.46*(1-heroFrac)）
  const colors = [stops[0], stops[0], stops[1], stops[2]];
  const locations = [0, heroFrac, heroFrac + locs[1] * (1 - heroFrac), 1];
  return { colors: colors as unknown as string[], locations };
}
import React from 'react';
import { View, Text, StyleSheet, ImageBackground, TouchableOpacity, Dimensions } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Icon from '../Icon';
import { theme } from '../../theme/theme';
import { mm } from '../../theme/mindmate';

interface Props {
  source: any;
  kicker: string;
  title: string;
  sub: string;
  onBack: () => void;
  /** 右上角可选按钮（如「历史」），整块由调用方渲染 */
  right?: React.ReactNode;
}

export default function CalmHero({ source, kicker, title, sub, onBack, right }: Props) {
  const insets = useSafeAreaInsets();
  return (
    <View style={[ch.hero, { height: CALM_HERO_HEIGHT }]}>
      <ImageBackground source={source} style={[ch.hero, { height: CALM_HERO_HEIGHT }]} resizeMode="cover">
        <LinearGradient
          colors={[
            'rgba(8,35,68,0.55)',    // 顶部压暗，压住状态栏与返回/历史钮
            'rgba(8,35,68,0.06)',    // 上部让图透出来
            'rgba(24,62,102,0.16)',  // ★ 中段轻染（对照稿 veil 52% 处的配方）：图从中段就开始慢慢"变冷"靠向藏蓝，避免透明→渐隐的明暗落差成带
            'rgba(31,76,126,0.34)',  // 过渡连续加深，无跳档
            'rgba(31,76,126,0.58)',
            'rgba(31,76,126,0.80)',
            theme.colors.bgTop,      // 末端纯 bgTop，与页面根渐变同色 → 无缝
          ]}
          locations={[0, 0.18, 0.44, 0.62, 0.76, 0.88, 1]}
          style={ch.veil}
          pointerEvents="none"
        />
        <View style={[ch.top, { top: insets.top + theme.sp(2) }]}>
          <TouchableOpacity
            activeOpacity={0.7}
            onPress={onBack}
            style={ch.roundBtn}
            accessibilityRole="button"
            accessibilityLabel="返回"
            hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
          >
            <Icon name="back" size={theme.fontSize.h2} color="#fff" strokeWidth={2.2} />
          </TouchableOpacity>
          <View style={{ flex: 1 }} />
          {right}
        </View>
        <View style={ch.copy}>
          <Text style={ch.kicker}>{kicker}</Text>
          <Text style={ch.title}>{title}</Text>
          <Text style={ch.sub}>{sub}</Text>
        </View>
      </ImageBackground>
    </View>
  );
}

const ch = StyleSheet.create({
  hero: { height: CALM_HERO_HEIGHT, overflow: 'hidden' },
  veil: { ...StyleSheet.absoluteFillObject },
  top: { position: 'absolute', left: theme.space.screen, right: theme.space.screen, flexDirection: 'row', alignItems: 'center' },
  roundBtn: {
    width: theme.sp(9.5), height: theme.sp(9.5), borderRadius: theme.radius.pill,
    alignItems: 'center', justifyContent: 'center',
    backgroundColor: 'rgba(12,38,72,0.38)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.32)',
  },
  copy: { position: 'absolute', left: theme.space.screen, right: theme.space.screen, bottom: theme.sp(8) },
  kicker: { fontSize: theme.fontSize.micro, letterSpacing: 2.2, color: 'rgba(255,255,255,0.82)', marginBottom: theme.sp(1.5) },
  title: { fontSize: theme.fontSize.h1, lineHeight: theme.fs(44), fontWeight: theme.weight.semibold, color: mm.colors.ink, textShadowColor: 'rgba(0,0,0,0.32)', textShadowOffset: { width: 0, height: 2 }, textShadowRadius: 12 },
  sub: { fontSize: theme.fontSize.body, color: 'rgba(255,255,255,0.88)', marginTop: theme.sp(1.5), textShadowColor: 'rgba(0,0,0,0.3)', textShadowOffset: { width: 0, height: 1 }, textShadowRadius: 5 },
});
