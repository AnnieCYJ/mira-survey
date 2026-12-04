/**
 * CalmCards —— Calm 式「当日推荐大卡 + 横向大图卡轨道」（2026-12-04）
 *
 * 把竖列表（左文字 + 右小方图）换成大图主导的卡片组织方式：
 *  - DailyCard：一张铺满的图 + 渐变叠字，承载「今日推荐 / 缓一缓」单条。
 *  - Rail：小节标题 + 可横滑的大图卡轨道，替代一组竖列表。
 *
 * 纪律：不新增图片（source 由调用方传 App 已有 require 图）；
 *       卡片整卡一个 Pressable，播放/角标是 View 不是嵌套 Pressable
 *       （Android 嵌套 Pressable 内层会被外层吞掉，见 BreathingScreen 既有注释）。
 */
import React from 'react';
import { View, Text, StyleSheet, ImageBackground, TouchableOpacity, ScrollView } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import Icon from '../Icon';
import { theme } from '../../theme/theme';
import { mm } from '../../theme/mindmate';

export interface CalmItem {
  key: string;
  title: string;
  sub: string;
  source: any;
  tag?: string;
  onPress: () => void;
  /** 播放中：右上角角标显示暂停而非播放（AI 冥想入口卡用） */
  playing?: boolean;
}

/** 当日推荐大卡：图铺满 + 顶部播放角标 + 底部标签/标题/一行说明 */
export function DailyCard({ item, tagColor }: { item: CalmItem; tagColor?: string }) {
  return (
    <TouchableOpacity
      activeOpacity={theme.press.opacity}
      onPress={item.onPress}
      accessibilityRole="button"
      accessibilityLabel={item.title}
    >
      <ImageBackground source={item.source} style={cc.daily} imageStyle={{ borderRadius: theme.radius.card }} resizeMode="cover">
        <LinearGradient colors={['rgba(8,32,62,0.04)', 'rgba(8,32,62,0.78)']} locations={[0.22, 1]} style={cc.dailyVeil} pointerEvents="none" />
        <View style={cc.playBadge} pointerEvents="none">
          <Icon name={item.playing ? 'pause' : 'play'} size={theme.fontSize.body} color="#fff" strokeWidth={2.4} />
        </View>
        <View style={cc.dailyCopy}>
          {item.tag ? (
            <View style={[cc.tag, tagColor ? { backgroundColor: tagColor } : null]} pointerEvents="none">
              <Text style={[cc.tagText, tagColor ? { color: '#26334A' } : null]}>{item.tag}</Text>
            </View>
          ) : null}
          <Text style={cc.dailyTitle} numberOfLines={1}>{item.title}</Text>
          <Text style={cc.dailySub} numberOfLines={2}>{item.sub}</Text>
        </View>
      </ImageBackground>
    </TouchableOpacity>
  );
}

/** 小节头：左标题 + 右说明/入口（纯展示，入口若要可点由调用方另放） */
export function SectionHead({ title, right }: { title: string; right?: string }) {
  return (
    <View style={cc.secHead}>
      <Text style={cc.secTitle}>{title}</Text>
      {right ? <Text style={cc.secRight}>{right}</Text> : null}
    </View>
  );
}

/** 横向大图卡轨道：一组可横滑的大图卡，替代原竖列表 */
export function Rail({ items }: { items: CalmItem[] }) {
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={cc.railContent}
      style={cc.rail}
    >
      {items.map((it) => (
        <TouchableOpacity
          key={it.key}
          activeOpacity={theme.press.opacity}
          onPress={it.onPress}
          accessibilityRole="button"
          accessibilityLabel={it.title}
        >
          <ImageBackground source={it.source} style={cc.tile} imageStyle={{ borderRadius: theme.radius.card }} resizeMode="cover">
            <LinearGradient colors={['rgba(8,30,60,0.02)', 'rgba(8,30,60,0.82)']} locations={[0.28, 1]} style={cc.tileVeil} pointerEvents="none" />
            {it.tag ? (
              <View style={cc.tileTag} pointerEvents="none"><Text style={cc.tileTagText}>{it.tag}</Text></View>
            ) : null}
            <View style={cc.tilePlay} pointerEvents="none">
              <Icon name="play" size={theme.fontSize.sm} color="#fff" strokeWidth={2.4} />
            </View>
            <View style={cc.tileCopy}>
              <Text style={cc.tileTitle} numberOfLines={2}>{it.title}</Text>
              <Text style={cc.tileSub} numberOfLines={2}>{it.sub}</Text>
            </View>
          </ImageBackground>
        </TouchableOpacity>
      ))}
    </ScrollView>
  );
}

const cc = StyleSheet.create({
  daily: { height: theme.sp(45), borderRadius: theme.radius.card, overflow: 'hidden', borderWidth: 1, borderColor: theme.colors.cardBorder },
  dailyVeil: { ...StyleSheet.absoluteFillObject },
  playBadge: {
    position: 'absolute', right: theme.sp(3.5), top: theme.sp(3.5),
    width: theme.sp(10), height: theme.sp(10), borderRadius: theme.radius.pill,
    alignItems: 'center', justifyContent: 'center',
    // ★ 2026-12-04 真机：浅色缩略图（缓一缓/粉噪声）上纯白角标看不见 → 深色底 + 白描边，深浅图通用
    backgroundColor: 'rgba(10,36,70,0.52)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.7)',
  },
  dailyCopy: { position: 'absolute', left: theme.sp(4), right: theme.sp(4), bottom: theme.sp(3.5) },
  tag: { alignSelf: 'flex-start', borderRadius: theme.radius.pill, paddingHorizontal: theme.sp(2.5), paddingVertical: theme.sp(0.6), backgroundColor: mm.colors.honeyCore, marginBottom: theme.sp(1.5) },
  tagText: { fontSize: theme.fontSize.micro, fontWeight: theme.weight.bold, color: '#fff' },
  dailyTitle: { fontSize: theme.fontSize.card, fontWeight: theme.weight.semibold, color: '#fff', textShadowColor: 'rgba(0,0,0,0.35)', textShadowOffset: { width: 0, height: 2 }, textShadowRadius: 8 },
  dailySub: { fontSize: theme.fontSize.xs, color: 'rgba(255,255,255,0.9)', marginTop: theme.sp(1), lineHeight: theme.fs(17), textShadowColor: 'rgba(0,0,0,0.3)', textShadowOffset: { width: 0, height: 1 }, textShadowRadius: 4 },

  secHead: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', marginTop: theme.space.lg, marginBottom: theme.space.card, paddingHorizontal: theme.space.screen },
  secTitle: { fontSize: theme.fontSize.card, fontWeight: theme.weight.semibold, color: mm.colors.ink },
  secRight: { fontSize: theme.fontSize.xs, color: mm.colors.inkFaint },

  rail: { width: '100%' },
  railContent: { paddingHorizontal: theme.space.screen, gap: theme.sp(3), paddingTop: theme.sp(1), paddingBottom: theme.sp(2) },
  tile: { width: theme.sp(43), height: theme.sp(49), borderRadius: theme.radius.card, overflow: 'hidden', borderWidth: 1, borderColor: theme.colors.cardBorder },
  tileVeil: { ...StyleSheet.absoluteFillObject },
  tileTag: { position: 'absolute', left: theme.sp(2.5), top: theme.sp(2.5), borderRadius: theme.radius.pill, paddingHorizontal: theme.sp(2), paddingVertical: theme.sp(0.5), backgroundColor: 'rgba(10,36,70,0.6)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.26)' },
  tileTagText: { fontSize: theme.fontSize.micro, color: '#fff' },
  // ★ 2026-12-04 真机：深色底 + 白描边，浅色缩略图上也看得见
  tilePlay: { position: 'absolute', right: theme.sp(2.5), top: theme.sp(2.5), width: theme.sp(7), height: theme.sp(7), borderRadius: theme.radius.pill, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(10,36,70,0.52)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.7)' },
  tileCopy: { position: 'absolute', left: theme.sp(3), right: theme.sp(3), bottom: theme.sp(3) },
  tileTitle: { fontSize: theme.fontSize.body, fontWeight: theme.weight.semibold, color: '#fff', textShadowColor: 'rgba(0,0,0,0.4)', textShadowOffset: { width: 0, height: 2 }, textShadowRadius: 7 },
  tileSub: { fontSize: theme.fontSize.micro, color: 'rgba(255,255,255,0.88)', marginTop: theme.sp(1), lineHeight: theme.fs(15), textShadowColor: 'rgba(0,0,0,0.3)', textShadowOffset: { width: 0, height: 1 }, textShadowRadius: 4 },
});
