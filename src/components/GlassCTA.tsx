/**
 * GlassCTA —— 全 App 统一的磨砂玻璃主/副按钮
 *
 * 2026-12-10：用户确认「其它页面主按钮也统一成磨砂玻璃」。
 * 配方沿用 GentleMovementScreen / SleepInfoSheet 已在真机验证过的方案：
 *   BlurView(intensity=26, tint=light) + 半透明白填充 + 1px 亮白描边
 * - primary   ：白 alpha 0.30 / 边框 0.48（主操作，深海背景上够醒目）
 * - secondary ：白 alpha 0.12 / 边框 0.26（副操作，仍比裸文字有体量）
 *
 * 只负责「按钮外壳」，文字/图标由调用方传 children，方便保留各页原有文案与排版。
 */
import React from 'react';
import { StyleSheet, TouchableOpacity, View, type StyleProp, type ViewStyle } from 'react-native';
import { BlurView } from 'expo-blur';
import { theme } from '../theme/theme';

type Props = {
  children: React.ReactNode;
  onPress: () => void;
  variant?: 'primary' | 'secondary';
  style?: StyleProp<ViewStyle>;
  contentStyle?: StyleProp<ViewStyle>;
  activeOpacity?: number;
  disabled?: boolean;
  accessibilityLabel?: string;
  /** ★ 2026-12-16：草稿卡等小尺寸场景用纯色铺满，避免 BlurView 在小胶囊上渲染出"背景空隙" */
  solid?: boolean;
};

export default function GlassCTA({
  children,
  onPress,
  variant = 'primary',
  style,
  contentStyle,
  activeOpacity = 0.78,
  disabled,
  accessibilityLabel,
  solid = false,
}: Props) {
  const primary = variant === 'primary';
  const fillStyle = [s.fill, primary ? s.fillPrimary : s.fillSecondary, contentStyle];
  return (
    <TouchableOpacity
      onPress={onPress}
      activeOpacity={activeOpacity}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      style={[s.touch, primary ? s.touchPrimary : s.touchSecondary, style]}
    >
      {solid ? (
        <View style={fillStyle}>{children}</View>
      ) : (
        <BlurView intensity={26} tint="light" style={fillStyle}>
          {children}
        </BlurView>
      )}
    </TouchableOpacity>
  );
}

/** 玻璃按钮上的文字口径：白字 + 极轻阴影，保证半透明底上仍清楚 */
export const glassText = StyleSheet.create({
  primary: {
    color: '#FFFFFF',
    fontSize: theme.fontSize.card,
    fontWeight: theme.weight.bold,
    textShadowColor: 'rgba(0,0,0,0.25)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 3,
  },
  secondary: {
    color: 'rgba(255,255,255,0.94)',
    fontSize: theme.fontSize.body,
    fontWeight: theme.weight.semibold,
    textShadowColor: 'rgba(0,0,0,0.20)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 2,
  },
});

const s = StyleSheet.create({
  touch: { borderRadius: 999, overflow: 'hidden', borderWidth: 1 },
  touchPrimary: { borderColor: 'rgba(255,255,255,0.48)' },
  touchSecondary: { borderColor: 'rgba(255,255,255,0.26)' },
  fill: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: theme.sp(3.2),
    // ★ 2026-12-11 Android BlurView 不继承父圆角，四角会露出深底（"颜色不完全"）；
    //   显式补圆角让玻璃层与外壳同形。
    borderRadius: 999,
  },
  fillPrimary: { backgroundColor: 'rgba(255,255,255,0.30)' },
  fillSecondary: { backgroundColor: 'rgba(255,255,255,0.12)' },
});
