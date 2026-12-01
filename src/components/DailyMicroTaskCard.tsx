/**
 * DailyMicroTaskCard —— 行动页「每日一练」勾选卡
 * ★ 2026-11-30（用户）：参考「Get your physical card」式勾选卡——
 *   左侧圆圈（未完成空圈 / 完成绿底白勾），标题 + 一句平实副文案。
 *   点击整卡切换完成状态，可反悔（再点取消）。任务每天自动轮换（见 data/microTasks）。
 * ★ 2026-12-01（用户）：任务被真实行为完成时自动打勾 —— 今日任务若是「有一餐专心吃」，
 *   只要今天记录过一餐（拍一餐/手动，见 foodAi 的饮食记录），卡就自动变完成态；
 *   自动完成不能手点取消（那是已发生的事实），页面每次切回时都会重新核对。
 */
import React, { useCallback, useEffect, useState } from 'react';
import { Text, StyleSheet, TouchableOpacity, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import Svg, { Path, Circle } from 'react-native-svg';
import { theme } from '../theme/theme';
import { mm } from '../theme/mindmate';
import { todayTask, isTodayDone, toggleTodayDone } from '../data/microTasks';
import { loadFoodLogs, dateKeyOf } from '../lib/foodAi';

export default function DailyMicroTaskCard() {
  const task = todayTask();
  const [manualDone, setManualDone] = useState(false);
  /** 由真实行为自动达成的完成（目前：eatmind = 今天记录过一餐） */
  const [autoDone, setAutoDone] = useState(false);

  const refresh = useCallback(() => {
    isTodayDone().then(setManualDone).catch(() => {});
    if (task.id === 'eatmind') {
      try {
        setAutoDone(loadFoodLogs().some((l) => l.dateKey === dateKeyOf()));
      } catch { setAutoDone(false); }
    } else {
      setAutoDone(false);
    }
  }, [task.id]);

  useEffect(refresh, [refresh]);
  // ★ 每次页面切回（如记完一餐回到行动页）都重新核对，保证刚记的那餐立刻变成勾
  useFocusEffect(refresh);

  const done = manualDone || autoDone;

  const onToggle = () => {
    if (autoDone) return; // 事实完成的打卡，不能再点掉
    setManualDone((d) => !d); // 乐观更新
    toggleTodayDone().then(setManualDone).catch(() => {});
  };

  const subText = done
    ? (autoDone ? '完成 ✓ 这一餐已经记下来了' : '完成 ✓ 明天换一个小练习')
    : task.sub;

  return (
    <TouchableOpacity
      style={styles.card}
      activeOpacity={autoDone ? 1 : theme.press.opacity}
      onPress={onToggle}
      accessibilityRole="button"
      accessibilityState={{ checked: done }}
      accessibilityLabel={`今日一练：${task.title}`}
    >
      {/* 左侧勾选圈：未完成 = 空圈；完成 = 绿色实心 + 白勾 */}
      {done ? (
        <Svg width={26} height={26} viewBox="0 0 26 26">
          <Circle cx={13} cy={13} r={12} fill={mm.colors.limeMid} />
          <Path d="M7.5 13.2l3.6 3.6 7-7.5" fill="none" stroke="#FFFFFF" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" />
        </Svg>
      ) : (
        <Svg width={26} height={26} viewBox="0 0 26 26">
          <Circle cx={13} cy={13} r={11.5} fill="none" stroke={theme.colors.ui.white25} strokeWidth={1.8} />
        </Svg>
      )}

      <View style={styles.col}>
        <Text style={[styles.title, done && styles.titleDone]}>{task.title}</Text>
        <Text style={styles.sub} numberOfLines={2}>
          {subText}
        </Text>
      </View>

      <Text style={styles.tag}>每日一练</Text>
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.sp(2.5),
    backgroundColor: theme.colors.cardBg,
    borderRadius: theme.radius.card,
    borderWidth: 1,
    borderColor: theme.colors.ui.white14,
    paddingHorizontal: theme.sp(3),
    paddingVertical: theme.sp(3),
    marginHorizontal: theme.sp(2), // ★ 2026-11-30（用户：卡片宽一点，文案展示完整）
    marginTop: theme.sp(1),
  },
  col: { flex: 1, gap: 2 },
  title: {
    fontSize: theme.fontSize.card,
    fontWeight: theme.weight.medium,
    color: mm.colors.ink,
  },
  titleDone: { color: mm.colors.inkSoft },
  sub: {
    fontSize: theme.fontSize.sm,
    color: mm.colors.inkSoft,
    fontWeight: theme.weight.medium as any,
  },
  tag: {
    fontSize: theme.fontSize.sm,
    color: theme.colors.ui.white25,
    fontWeight: theme.weight.medium as any,
  },
});
