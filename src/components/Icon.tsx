import React from 'react';
import { type StyleProp, type ViewStyle } from 'react-native';
import Svg, { Path, Circle, G } from 'react-native-svg';
import { theme } from '../theme/theme';

export type IconName =
  | 'home'
  | 'insights'
  | 'orb'
  | 'tools'
  | 'calendar'
  | 'back'
  | 'arrowRight'
  | 'sparkle'
  | 'send'
  | 'check'
  | 'plus'
  | 'breath'
  | 'mind'
  | 'focus'
  | 'learn'
  | 'chevronLeft'
  | 'chevronRight'
  | 'chevronDown'
  | 'bookmark'
  | 'pen'
  | 'image'
  | 'close'
  | 'pause'
  | 'play'
  | 'bell'
  | 'sync'
  | 'ring'
  | 'heart'
  | 'drop'
  | 'thermometer'
  | 'activity'
  | 'food'
  | 'run'
  | 'mic'
  | 'speaker'
  | 'speaker_off'  // 🔇 喇叭关
  | 'briefcase'    // 💼 工作
  | 'moon'         // 🌙 睡眠
  | 'people'       // 👥 社交
  | 'plane'        // ✈️ 出行
  // 声音混音节点（竞品 mellows Spatial Mix 风格：白色细线条，不用 emoji）
  | 'rain'         // 🌧 细雨：云 + 雨丝
  | 'waves'        // 🌊 海浪：双层波纹
  | 'brownNoise'   // 棕噪：低频大起伏
  | 'whiteNoise'   // 白噪：高频碎波
  | 'music';       // 🎵 氛围音：音符

type Node = { p: string } | { cx: number; cy: number; r: number; fill?: boolean };

interface IconDef {
  mode: 'stroke' | 'fill';
  nodes: Node[];
}

const ICONS: Record<IconName, IconDef> = {
  home: { mode: 'fill', nodes: [{ p: 'M10 20v-6h4v6h5v-8h3L12 3 2 12h3v8z' }] },
  insights: { mode: 'stroke', nodes: [{ p: 'M3 3v18h18' }, { p: 'M7 15l4-5 3 3 5-7' }] },
  orb: {
    mode: 'stroke',
    nodes: [
      { cx: 12, cy: 12, r: 7 },
      { cx: 12, cy: 12, r: 2.5, fill: true },
      { cx: 12, cy: 4, r: 1.6, fill: true },
      { cx: 20, cy: 12, r: 1.6, fill: true },
      { cx: 12, cy: 20, r: 1.6, fill: true },
      { cx: 4, cy: 12, r: 1.6, fill: true },
    ],
  },
  tools: {
    mode: 'stroke',
    nodes: [
      { p: 'M3 3h7v7H3z' },
      { p: 'M14 3h7v7h-7z' },
      { p: 'M3 14h7v7H3z' },
      { p: 'M14 14h7v7h-7z' },
    ],
  },
  calendar: {
    mode: 'stroke',
    nodes: [{ p: 'M3 4h18v18H3z' }, { p: 'M16 2v4M8 2v4M3 10h18' }],
  },
  back: { mode: 'stroke', nodes: [{ p: 'M15 18l-6-6 6-6' }] },
  arrowRight: { mode: 'stroke', nodes: [{ p: 'M5 12h13M13 6l6 6-6 6' }] },
  sparkle: {
    mode: 'stroke',
    nodes: [{ p: 'M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z' }],
  },
  send: { mode: 'stroke', nodes: [{ p: 'M22 2L11 13M22 2l-7 20-4-9-9-4z' }] },
  check: { mode: 'stroke', nodes: [{ p: 'M20 6L9 17l-5-5' }] },
  plus: { mode: 'stroke', nodes: [{ p: 'M12 5v14M5 12h14' }] },
  breath: {
    mode: 'stroke',
    nodes: [
      { p: 'M12 22c4.97 0 9-4.03 9-9-4.5 0-9-4.5-9-9 0 4.5-4.5 9-9 9 0 4.97 4.03 9 9 9z' },
    ],
  },
  mind: {
    mode: 'stroke',
    nodes: [
      { p: 'M9.5 2a5.5 5.5 0 0 0-3.3 9.9A4.5 4.5 0 0 0 8 21h1v-6h6v6h1a4.5 4.5 0 0 0 1.8-9.1A5.5 5.5 0 0 0 14.5 2z' },
    ],
  },
  focus: {
    mode: 'stroke',
    nodes: [
      { p: 'M13 2L4.1 12.8a1 1 0 0 0 .8 1.6H11l-1 7.6 8.9-10.8a1 1 0 0 0-.8-1.6H12l1-7.6z' },
    ],
  },
  learn: {
    mode: 'stroke',
    nodes: [
      { p: 'M4 19.5A2.5 2.5 0 0 1 6.5 17H20' },
      { p: 'M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z' },
    ],
  },
  chevronLeft: { mode: 'stroke', nodes: [{ p: 'M15 18l-6-6 6-6' }] },
  chevronRight: { mode: 'stroke', nodes: [{ p: 'M9 18l6-6-6-6' }] },
  chevronDown: { mode: 'stroke', nodes: [{ p: 'M6 9l6 6 6-6' }] },
  bookmark: {
    mode: 'stroke',
    nodes: [{ p: 'M6 3h12a1 1 0 0 1 1 1v17l-7-4-7 4V4a1 1 0 0 1 1-1z' }],
  },
  pen: {
    mode: 'stroke',
    nodes: [
      { p: 'M17 3a2.828 2.828 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5L17 3z' },
    ],
  },
  image: {
    mode: 'stroke',
    nodes: [
      { p: 'M19 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V5a2 2 0 0 0-2-2z' },
      { p: 'M8.5 10a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3z' },
      { p: 'M21 15l-5-5L5 21' },
    ],
  },
  close: {
    mode: 'stroke',
    nodes: [
      { p: 'M18 6L6 18' },
      { p: 'M6 6l12 12' },
    ],
  },
  pause: {
    mode: 'fill',
    nodes: [
      { p: 'M6 4h4v16H6z' },
      { p: 'M14 4h4v16h-4z' },
    ],
  },
  play: {
    mode: 'fill',
    nodes: [{ p: 'M8 5v14l11-7z' }],
  },
  bell: {
    mode: 'stroke',
    nodes: [{ p: 'M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9' }, { p: 'M13.73 21a2 2 0 0 1-3.46 0' }],
  },
  sync: {
    mode: 'stroke',
    nodes: [
      { p: 'M4 12a8 8 0 0 1 13.7-5.6L20 8' },
      { p: 'M20 4v4h-4' },
      { p: 'M20 12a8 8 0 0 1-13.7 5.6L4 16' },
      { p: 'M4 20v-4h4' },
    ],
  },
  ring: {
    mode: 'stroke',
    nodes: [{ cx: 12, cy: 12, r: 8 }, { cx: 12, cy: 12, r: 3.4 }],
  },
  speaker: {
    mode: 'stroke',
    nodes: [
      { p: 'M11 5L6 9H2v6h4l5 4V5z' },
      { p: 'M15.54 8.46a5 5 0 0 1 0 7.07' },
      { p: 'M19.07 4.93a10 10 0 0 1 0 14.14' },
    ],
  },
  speaker_off: {
    mode: 'stroke',
    nodes: [
      { p: 'M11 5L6 9H2v6h4l5 4V5z' },
      { p: 'M23 9l-6 6M17 9l6 6' },
    ],
  },
  // 🍽 叉勺（fork + knife）：与 HTML 预览 CTA 图标 1:1
  food: {
    mode: 'stroke',
    nodes: [
      { p: 'M6 3v4M8 3v4M10 3v4' },
      { p: 'M6 7h4' },
      { p: 'M8 7v14' },
      { p: 'M18 3v18' },
      { p: 'M18 3c-3 1-5 3-5 7' },
    ],
  },
  run: {
    mode: 'stroke',
    nodes: [
      { p: 'M13 4a2 2 0 1 1-4 0 2 2 0 0 1 4 0z' },
      { p: 'M9 21l2-6 3-2 4 2-1 2-3-1-2 5z' },
      { p: 'M12 13l-3-4 4-1 3 3-4 2' },
    ],
  },
  heart: {
    mode: 'fill',
    nodes: [
      {
        p: 'M12 21s-6.7-4.35-9.3-8.5C.9 9.4 2.1 5.5 5.6 5.5c2 0 3.3 1.1 4.4 2.6 1.1-1.5 2.4-2.6 4.4-2.6 3.5 0 4.7 3.9 2.9 7C18.7 16.65 12 21 12 21z',
      },
    ],
  },
  drop: {
    mode: 'fill',
    nodes: [{ p: 'M12 2.5s6 6.2 6 11a6 6 0 0 1-12 0c0-4.8 6-11 6-11z' }],
  },
  thermometer: {
    mode: 'stroke',
    nodes: [
      { p: 'M14 14.76V4a2 2 0 0 0-4 0v10.76a4 4 0 1 0 4 0z' },
      { cx: 12, cy: 18, r: 1.6 },
    ],
  },
  // 🎤 麦克风：按住说话
  mic: {
    mode: 'stroke',
    nodes: [
      { p: 'M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3z' },
      { p: 'M19 10v2a7 7 0 0 1-14 0v-2' },
      { p: 'M12 19v3' },
    ],
  },
  activity: {
    mode: 'stroke',
    nodes: [{ p: 'M22 12h-4l-3 9L9 3l-3 9H2' }],
  },
  briefcase: {
    mode: 'stroke',
    nodes: [
      { p: 'M3 8a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z' },
      { p: 'M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2' },
      { p: 'M3 11h18' },
    ],
  },
  moon: {
    mode: 'stroke',
    nodes: [{ p: 'M21 12.8A9 9 0 1 1 11.2 3 7 7 0 0 0 21 12.8z' }],
  },
  people: {
    mode: 'stroke',
    nodes: [
      { p: 'M8 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6z' },
      { p: 'M2 20a6 6 0 0 1 12 0' },
      { p: 'M18 11a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z' },
      { p: 'M14.5 20a4.5 4.5 0 0 1 7-3.7' },
    ],
  },
  plane: {
    mode: 'stroke',
    nodes: [{ p: 'M21 16v-2l-8-5V3.5a1.5 1.5 0 0 0-3 0V9l-8 5v2l8-2.5V19l-2 1.5V22l3.5-1 3.5 1v-1.5L13 19v-5.5z' }],
  },
  // ── 声音节点：单色细线，和竞品 Spatial Mix 的白色线条图标同一语言 ──
  rain: {
    mode: 'stroke',
    nodes: [
      { p: 'M6 13a3.5 3.5 0 0 1 .6-6.9 5 5 0 0 1 9.5 1.2A3.3 3.3 0 0 1 17 13H6z' },
      { p: 'M8 16.5l-1 2.5M12.5 16.5l-1 2.5M17 16.5l-1 2.5' },
    ],
  },
  waves: {
    mode: 'stroke',
    nodes: [
      { p: 'M2 9c2.5 0 2.5 2 5 2s2.5-2 5-2 2.5 2 5 2 2.5-2 5-2' },
      { p: 'M2 15c2.5 0 2.5 2 5 2s2.5-2 5-2 2.5 2 5 2 2.5-2 5-2' },
    ],
  },
  brownNoise: {
    mode: 'stroke',
    nodes: [{ p: 'M2 13c3 0 3-7 6-7s3 12 6 12 3-10 8-10' }],
  },
  whiteNoise: {
    mode: 'stroke',
    nodes: [{ p: 'M2 12h2l2-6 2.5 12L11 8l2.5 8L16 10l2 4h4' }],
  },
  music: {
    mode: 'stroke',
    nodes: [
      { p: 'M9 18V5l11-2v13' },
      { cx: 6.5, cy: 18, r: 2.5 },
      { cx: 17.5, cy: 16, r: 2.5 },
    ],
  },
};

interface IconProps {
  name: IconName;
  size?: number;
  color?: string;
  strokeWidth?: number;
  /** 外层样式（如 marginRight 留白），透传给底层 Svg */
  style?: StyleProp<ViewStyle>;
}

export default function Icon({
  name,
  size = theme.fontSize.orb,
  color = theme.colors.textSub,
  strokeWidth = 2,
  style,
}: IconProps) {
  const def = ICONS[name];
  const isStroke = def.mode === 'stroke';
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" style={style}>
      <G
        fill={isStroke ? 'none' : color}
        stroke={isStroke ? color : 'none'}
        strokeWidth={isStroke ? strokeWidth : 0}
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        {def.nodes.map((n, i) =>
          'p' in n ? (
            <Path key={i} d={n.p} />
          ) : (
            <Circle
              key={i}
              cx={n.cx}
              cy={n.cy}
              r={n.r}
              fill={n.fill ? color : 'none'}
              stroke={n.fill ? 'none' : color}
              strokeWidth={n.fill ? 0 : strokeWidth}
            />
          )
        )}
      </G>
    </Svg>
  );
}
