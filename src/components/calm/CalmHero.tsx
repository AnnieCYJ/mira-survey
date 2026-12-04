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
 */
import React from 'react';
import { View, Text, StyleSheet, ImageBackground, TouchableOpacity } from 'react-native';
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
  /** 底部页码点数量（默认 3，呼应 Calm 首页可横滑的大图；仅作视觉提示，不诱导点击） */
  dots?: number;
}

export default function CalmHero({ source, kicker, title, sub, onBack, right, dots = 3 }: Props) {
  const insets = useSafeAreaInsets();
  return (
    <View style={ch.hero}>
      <ImageBackground source={source} style={ch.hero} resizeMode="cover">
        <LinearGradient
          colors={['rgba(8,35,68,0.62)', 'rgba(8,35,68,0.06)', 'rgba(10,41,79,0.30)', theme.colors.bgTop]}
          locations={[0, 0.28, 0.6, 1]}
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
        {dots > 0 ? (
          <View style={ch.dots} pointerEvents="none">
            {Array.from({ length: dots }).map((_, i) => <View key={i} style={[ch.dot, i === 0 && ch.dotOn]} />)}
          </View>
        ) : null}
      </ImageBackground>
    </View>
  );
}

const ch = StyleSheet.create({
  hero: { height: theme.sp(98), overflow: 'hidden' },
  veil: { ...StyleSheet.absoluteFillObject },
  top: { position: 'absolute', left: theme.space.screen, right: theme.space.screen, flexDirection: 'row', alignItems: 'center' },
  roundBtn: {
    width: theme.sp(9.5), height: theme.sp(9.5), borderRadius: theme.radius.pill,
    alignItems: 'center', justifyContent: 'center',
    backgroundColor: 'rgba(12,38,72,0.38)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.32)',
  },
  copy: { position: 'absolute', left: theme.space.screen, right: theme.space.screen, bottom: theme.sp(10.5) },
  kicker: { fontSize: theme.fontSize.micro, letterSpacing: 2.2, color: 'rgba(255,255,255,0.82)', marginBottom: theme.sp(1.5) },
  title: { fontSize: theme.fontSize.h1, lineHeight: theme.fs(44), fontWeight: theme.weight.semibold, color: mm.colors.ink, textShadowColor: 'rgba(0,0,0,0.32)', textShadowOffset: { width: 0, height: 2 }, textShadowRadius: 12 },
  sub: { fontSize: theme.fontSize.body, color: 'rgba(255,255,255,0.88)', marginTop: theme.sp(1.5), textShadowColor: 'rgba(0,0,0,0.3)', textShadowOffset: { width: 0, height: 1 }, textShadowRadius: 5 },
  dots: { position: 'absolute', left: 0, right: 0, bottom: theme.sp(5.5), flexDirection: 'row', justifyContent: 'center', gap: theme.sp(1.5) },
  dot: { width: theme.sp(1.5), height: theme.sp(1.5), borderRadius: theme.radius.pill, backgroundColor: 'rgba(255,255,255,0.42)' },
  dotOn: { width: theme.sp(4.5), backgroundColor: '#fff' },
});
