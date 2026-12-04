import React, { useEffect, useRef } from 'react';
import { View, Text, TouchableOpacity, Animated, BackHandler, Easing, Dimensions, StyleSheet } from 'react-native';
import { theme } from '../theme/theme';

interface Props {
  children: React.ReactNode;
  onRequestClose: () => void;
  /** 无障碍标签（遮罩关闭按钮） */
  closeLabel?: string;
}

/**
 * 底部弹层容器（2026-12-04 自 FoodScanScreen 抽出复用：食物库「今天吃什么」抽签也要用）。
 * 页内 absoluteFill（盖满整屏含导航条 inset），背景遮罩 200ms 淡入 + 面板 320ms
 * 从屏幕底 translateY 上滑。返回键关闭。挂载点在根 fragment（styles.page 外）。
 */
export default function BottomSheetOverlay({ children, onRequestClose, closeLabel = '关闭弹层' }: Props) {
  const fade = useRef(new Animated.Value(0)).current;
  const rise = useRef(new Animated.Value(1)).current;
  const winH = useRef(Dimensions.get('window').height).current;
  useEffect(() => {
    Animated.parallel([
      Animated.timing(fade, { toValue: 1, duration: 200, useNativeDriver: true }),
      Animated.timing(rise, { toValue: 0, duration: 320, easing: Easing.out(Easing.cubic), useNativeDriver: true }),
    ]).start();
  }, [fade, rise]);
  const closeRef = useRef(onRequestClose);
  closeRef.current = onRequestClose;
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => { closeRef.current(); return true; });
    return () => sub.remove();
  }, []);
  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="box-none">
      {/* box-none：容器自身不做触摸目标，顶部暗区点击才落到底部背景关闭层。
          实测（v167 真机）不加这属性时，上滑层的透明区域会拦住背景点击 → 点暗区没反应。 */}
      <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: theme.colors.ui.scrim, opacity: fade }]}>
        <TouchableOpacity style={StyleSheet.absoluteFill} activeOpacity={1} onPress={onRequestClose} accessibilityLabel={closeLabel} />
      </Animated.View>
      <Animated.View pointerEvents="box-none" style={[StyleSheet.absoluteFill, { justifyContent: 'flex-end', transform: [{ translateY: Animated.multiply(rise, winH) }] }]}>
        {children}
      </Animated.View>
    </View>
  );
}
