import React, { useState } from 'react';
import { View } from 'react-native';
import Svg, { Path, Line } from 'react-native-svg';

/**
 * TickGauge — 饮食记录页热量刻度环（2026-12-04 饮食改版，参考「卡路里追踪」参考稿形态）：
 * 上半圆宽弧 + 45 根径向刻度；进度部分品牌色实心、其余半透明，一眼读出进度。
 * 几何固定 300×168 设计稿坐标，Svg 随容器宽等比缩放；children 绝对定位在弧心
 * （kcal 数字 / 目标编辑沿用原 CalorieRing 的内容，不改行为）。
 */
const VB_W = 300;
const VB_H = 168;
const CX = 150;
const CY = 150;
const R = 118;
const TICKS = 45;

export function TickGauge({ pct, color, children }: {
  /** 0–100 百分数（与 ArcGauge 契约一致，超出自动夹紧） */
  pct: number;
  /** 进度弧 / 命中刻度的颜色（蜜 honeyCore） */
  color: string;
  /** 弧心内容（数字 + 目标行），绝对定位居中 */
  children?: React.ReactNode;
}) {
  const [W, setW] = useState(0);
  const cp = Math.max(0, Math.min(100, pct)) / 100;
  const pt = (a: number, r: number) => `${CX + r * Math.cos(a)} ${CY + r * Math.sin(a)}`;
  const arc = (a0: number, a1: number, r: number) =>
    `M ${pt(a0, r)} A ${r} ${r} 0 ${a1 - a0 > Math.PI ? 1 : 0} 1 ${pt(a1, r)}`;
  const aEnd = Math.PI + Math.PI * cp;

  const ticks = [];
  for (let i = 0; i < TICKS; i++) {
    const t = i / (TICKS - 1);
    const a = Math.PI + Math.PI * t;
    const on = t <= cp;
    ticks.push(
      <Line
        key={i}
        x1={CX + (R - 16) * Math.cos(a)}
        y1={CY + (R - 16) * Math.sin(a)}
        x2={CX + (R - 27) * Math.cos(a)}
        y2={CY + (R - 27) * Math.sin(a)}
        stroke={on ? color : 'rgba(255,255,255,0.22)'}
        strokeWidth={on ? 2 : 1.6}
        strokeLinecap="round"
        opacity={on ? 0.95 : 1}
      />
    );
  }
  const H = W > 0 ? (W * VB_H) / VB_W : 0;
  return (
    <View
      style={{ width: '100%', alignItems: 'center' }}
      onLayout={(e) => {
        const w = e.nativeEvent.layout.width;
        if (Math.abs(w - W) > 0.5) setW(w);
      }}
    >
      {W > 0 ? (
        <View style={{ width: W, height: H }}>
          <Svg width={W} height={H} viewBox={`0 0 ${VB_W} ${VB_H}`}>
            {/* 轨道弧 */}
            <Path d={arc(Math.PI, Math.PI * 2, R)} stroke="rgba(255,255,255,0.16)" strokeWidth={10} fill="none" strokeLinecap="round" />
            {/* 进度弧 */}
            {cp > 0 ? (
              <Path d={arc(Math.PI, aEnd, R)} stroke={color} strokeWidth={10} fill="none" strokeLinecap="round" />
            ) : null}
            {/* 径向刻度 */}
            {ticks}
          </Svg>
          {/* 弧心内容：约在 38% 高度处与设计稿对齐 */}
          <View style={{ position: 'absolute', left: 0, right: 0, top: '34%', alignItems: 'center' }} pointerEvents="box-none">
            {children}
          </View>
        </View>
      ) : null}
    </View>
  );
}
