import React, { useEffect, useRef, useState } from 'react';
import {
  Modal,
  Animated,
  View,
  TouchableWithoutFeedback,
  StyleSheet,
  Easing,
  Text,
  Dimensions,
  type ViewStyle,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { LinearGradient } from 'expo-linear-gradient';
import { theme } from '../theme/theme';
import Icon from './Icon';

interface Props {
  visible: boolean;
  onClose: () => void;
  children: React.ReactNode;
  style?: ViewStyle;
}

export default function Sheet({ visible, onClose, children, style }: Props) {
  const insets = useSafeAreaInsets();
  const [mounted, setMounted] = useState(visible);
  const tx = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    if (visible) setMounted(true);
    Animated.timing(tx, {
      toValue: visible ? 0 : 1,
      // 进场减速 / 离场加速，且离场更快（用户更不耐受「消失得慢」）
      duration: visible ? theme.motion.sheet : theme.motion.sheetExit,
      easing: visible ? theme.motion.easeEnter : theme.motion.easeExit,
      useNativeDriver: true,
    }).start(() => {
      if (!visible) setMounted(false);
    });
    // ★ 2026-12-07 兜底：Modal 的 visible 硬编码为 true（动画手动控制），若退场动画
    //   回调因任何原因不触发（被打断/useNativeDriver 异常），全屏 Modal 骨架会永远
    //   悬浮在最顶层、把下面所有页面的点击全部吞掉（表现=「点了没反应」）。
    //   退场开始后最长 1s 强制卸载，宁可少一段离场动画也不吞手势。
    if (!visible) {
      const t = setTimeout(() => setMounted(false), 1000);
      return () => clearTimeout(t);
    }
  }, [visible, tx]);

  if (!mounted) return null;

  return (
    <Modal visible transparent animationType="none" onRequestClose={onClose}>
      <TouchableWithoutFeedback onPress={onClose}>
        <View style={styles.backdrop} />
      </TouchableWithoutFeedback>
      <Animated.View
        style={[
          styles.panel,
          style,
          {
            top: insets.top,
            transform: [
              {
                translateX: tx.interpolate({
                  inputRange: [0, 1],
                  outputRange: [0, Dimensions.get('window').width],
                }),
              },
            ],
          },
        ]}
      >
        {/* ★ v161：面板底统一 bgMid→bgBottom 渐变（原纯 bgMid），与全站说明弹窗一致 */}
        <LinearGradient
          colors={[theme.colors.bgMid, theme.colors.bgBottom] as unknown as string[]}
          style={StyleSheet.absoluteFill}
          pointerEvents="none"
        />
        {children}
      </Animated.View>
    </Modal>
  );
}

export function SheetHead({
  title,
  subtitle,
  onBack,
  right,
}: {
  title: string;
  subtitle?: string;
  onBack: () => void;
  right?: React.ReactNode;
}) {
  return (
    <View style={styles.head}>
      <TouchableWithoutFeedback onPress={onBack}>
        <View style={styles.back}>
          <Icon
            name="back"
            size={theme.fontSize.h2}
            color={theme.colors.textTitle}
            strokeWidth={2.2}
          />
        </View>
      </TouchableWithoutFeedback>
      <View style={styles.headText}>
        <Text style={styles.sheetTitle}>{title}</Text>
        {subtitle ? <Text style={styles.sheetSub}>{subtitle}</Text> : null}
      </View>
      {right}
    </View>
  );
}

const styles = StyleSheet.create({
  backdrop: { ...StyleSheet.absoluteFillObject, backgroundColor: theme.colors.overlay },
  panel: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 0,
    right: 0,
    backgroundColor: theme.colors.bgMid,
    borderTopLeftRadius: theme.radius.card,
    borderBottomLeftRadius: theme.radius.card,
    ...theme.shadow.sheet,
  },
  head: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: theme.space.screen,
    paddingTop: theme.space.xl,
    paddingBottom: theme.space.sm,
  },
  back: {
    width: theme.sp(9),
    height: theme.sp(9),
    borderRadius: theme.radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: theme.colors.ui.white70,
    marginRight: theme.space.sm,
  },
  headText: { flex: 1 },
  sheetTitle: {
    fontSize: theme.fontSize.h2,
    fontWeight: theme.weight.medium,
    color: theme.colors.textTitle,
  },
  sheetSub: {
    fontSize: theme.fontSize.micro,
    color: theme.colors.textSub,
    marginTop: theme.sp(1),
  },
});
