/**
 * AvatarStack —— 首页多头像栈（本人 + 已绑定家人）
 *
 * 绑定家人后，头像叠加显示。点击单个头像 → onSelect(id)（本人 self 也走此回调）；
 * 点击虚线"+" → onAdd()（唤起绑定流程）。叠放 + 负 margin 做出"重叠"层次感。
 */
import React from 'react';
import { View, Text, TouchableOpacity } from 'react-native';
import { theme } from '../theme/theme';
import { familyStore, useFamilyMembers, familyToneColor } from '../data/familyStore';

interface Props {
  onSelect?: (id: string) => void;
  onAdd?: () => void;
  size?: number;
  /** 是否在头像外圈加"状态环" + 右上角状态表情（仅给结论，不曝光数据）。默认开。 */
  showStatus?: boolean;
  /** mono 白玻璃模式：头像全白半透明 + 白描边 + 暗字（首页用）。 */
  mono?: boolean;
}

export default function AvatarStack({ onSelect, onAdd, size = theme.sp(7), showStatus = true, mono = false }: Props) {
  const members = useFamilyMembers();
  const shown = members.filter((m) => m.bound);
  const overlap = size * 0.36;
  const badgeSize = Math.max(12, size * 0.4);
  // ★ 2026-11-03（用户：首页家人区全部白色）：mono → 隐藏彩色状态环/表情
  //   ★ 2026-12-06（用户：「圆环就白色的磨砂底就行了，不要搞各种颜色」）：
  //   mono 态不渲染大彩色状态环/表情。
  //   ★ 2026-12-07（用户：「恢复略慢那个圈可以稍微设计一下能看出来」）：
  //   仅当成员状态为 fair/low 时，在该头像右上角加一枚 **App 粉色小圆点**
  //   （FAMILY_TONE_COLOR，与账户页/详情页同源）——白磨砂整体不变、
  //   good 与无结论依旧安静，只有「需要关心的人」能被一眼认出。

  return (
    <View style={{ flexDirection: 'row', alignItems: 'center' }}>
      {shown.map((m, i) => {
        // ★ 2026-11-06：无状态结论时不再取到 undefined 颜色（原来会渲染成无色文字）
        const toneColor = showStatus ? (familyToneColor(m.statusTone) ?? theme.colors.cardBorder) : theme.colors.cardBorder;
        // ★ 2026-12-16（用户）：首页头像磨砂底与右上角设置图标统一——
        //   0.55 白底 + 0.75 白描边 + 1px，字母保留深蓝保证可读。
        const avatarBg = mono ? 'rgba(255,255,255,0.55)' : m.avatarColor;
        const avatarBorder = mono ? 'rgba(255,255,255,0.75)' : toneColor;
        const letterColor = mono ? 'rgba(10,30,55,0.92)' : '#fff';
        return (
          <TouchableOpacity
            key={m.id}
            onPress={() => onSelect?.(m.id)}
            activeOpacity={0.8}
            style={{ marginLeft: i === 0 ? 0 : -overlap, zIndex: shown.length - i }}
          >
            <View
              style={{
                width: size, height: size, borderRadius: size / 2,
                backgroundColor: avatarBg,
                borderWidth: mono ? 1 : 2.5, borderColor: avatarBorder,
                alignItems: 'center', justifyContent: 'center',
              }}
            >
              <Text style={{ color: letterColor, fontWeight: '600', fontSize: size * 0.42 }}>{m.avatarLetter}</Text>
              {showStatus && !mono && m.statusEmoji ? (
                <View
                  style={{
                    position: 'absolute', top: -size * 0.12, right: -size * 0.12,
                    width: badgeSize, height: badgeSize, borderRadius: badgeSize / 2,
                    backgroundColor: toneColor, borderWidth: 1.5, borderColor: '#fff',
                    alignItems: 'center', justifyContent: 'center',
                  }}
                >
                  <Text style={{ fontSize: badgeSize * 0.62, lineHeight: badgeSize * 0.66 }}>{m.statusEmoji}</Text>
                </View>
              ) : null}
              {/* ★ 2026-12-07（用户）：mono 态「需要关心」小圆点——仅 fair/low，
                  App 粉（FAMILY_TONE_COLOR 同源）、深描边保证在白磨砂上看清；good/无结论不渲染。 */}
              {mono && (m.statusTone === 'fair' || m.statusTone === 'low') ? (
                <View
                  style={{
                    position: 'absolute', top: -1, right: -1,
                    width: size * 0.26, height: size * 0.26, borderRadius: size * 0.13,
                    backgroundColor: familyToneColor(m.statusTone) ?? '#F2A3C6',
                    borderWidth: 1.5, borderColor: 'rgba(16,49,79,0.9)',
                  }}
                />
              ) : null}
            </View>
          </TouchableOpacity>
        );
      })}
      {onAdd ? (
        <TouchableOpacity
          onPress={onAdd}
          activeOpacity={0.8}
          style={{ marginLeft: -overlap, zIndex: 0 }}
        >
          <View
            style={{
              width: size, height: size, borderRadius: size / 2,
              backgroundColor: mono ? 'rgba(255,255,255,0.14)' : theme.colors.ui.white10,
              borderWidth: 1.5, borderStyle: 'dashed', borderColor: mono ? 'rgba(255,255,255,0.62)' : theme.colors.cardBorder,
              alignItems: 'center', justifyContent: 'center',
            }}
          >
            <Text style={{ color: mono ? '#fff' : theme.colors.textSub, fontSize: size * 0.5, fontWeight: '600' }}>+</Text>
          </View>
        </TouchableOpacity>
      ) : null}
    </View>
  );
}
