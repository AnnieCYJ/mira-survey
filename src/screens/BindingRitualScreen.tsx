/**
 * BindingRitualScreen —— 添加家人 · 绑定仪式（方案 A · 光束融合）
 *
 * ★ 2026-12-07（用户拍板「仪式动画就选 A」）：按 add-family-ritual-v2-design.html 方案 A 落 RN。
 *   流程 = 两束光（我 + 家人）从两侧靠近 → 抵中心一瞬闪光 → 长出终态图形：
 *     · 父母（father/mother）= 三层年轮（缓慢呼吸）；
 *     · 其余（老公/孩子/…）= 一笔画出的心（描画 + 心跳脉冲）。
 *   分关系文案（FAMILY BOND / TWO HEARTS），绑定纪念卡日期 + 引言随关系切换。
 *   原方案（2026-10-19）的双 halo 汇聚与震动保留；彩带 Confetti 按设计稿撤下，以径向闪光替代。
 *
 * 数据边界：finish() 里 bindMember / markBound 仍是本地模拟（真实云端绑定未接），
 *   与 AccountHub 恢复入口时的口径一致——先让流程通，云端化是独立前置。
 */
import React, { useEffect, useRef, useState } from 'react';
import {
  View, Text, TouchableOpacity, StyleSheet, Animated, Easing, Vibration, Dimensions, Share, StatusBar,
} from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { LinearGradient } from 'expo-linear-gradient';
import { useNavigation, useRoute } from '@react-navigation/native';
import type { StackNavigationProp } from '@react-navigation/stack';
import type { RouteProp } from '@react-navigation/native';
import type { RootStackParamList } from '../navigation/RootStackNavigator';
import { theme } from '../theme/theme';
import { familyStore, REL_LABEL, REL_COLOR, type Relationship } from '../data/familyStore';

const { width } = Dimensions.get('window');
const SEP = width * 0.2;

type NavProp = StackNavigationProp<RootStackParamList, 'BindingRitual'>;
type RouteProp_ = RouteProp<RootStackParamList, 'BindingRitual'>;

interface Params { relationship?: Relationship; name?: string; memberId?: string }

/** 终态色（按关系类型）：父母 = 暖金年轮；伴侣/其他 = 爱心粉 */
const RING_COLOR = '#F3C98B';
const HEART_COLOR = '#FF9FB6';

/** 心形路径（viewBox 0 0 100 100，一笔画，周长约 360） */
const HEART_D = 'M50 84 C28 66 12 52 12 34 C12 22 21 14 32 14 C40 14 47 19 50 26 C53 19 60 14 68 14 C79 14 88 22 88 34 C88 52 72 66 50 84 Z';
const AnimatedPath = Animated.createAnimatedComponent(Path);

function Halo({ color, style }: { color: string; style?: any }) {
  return (
    <View style={[{ alignItems: 'center', justifyContent: 'center' }, style]}>
      <View style={[styles.glow, { backgroundColor: color, opacity: 0.10, transform: [{ scale: 2.4 }] }]} />
      <View style={[styles.glow, { backgroundColor: color, opacity: 0.20, transform: [{ scale: 1.6 }] }]} />
      <View style={[styles.glow, { backgroundColor: color, opacity: 0.95 }]} />
    </View>
  );
}

/** 终态 · 三层年轮（父母）：seed 实心 + 三圈描边，外两圈缓慢呼吸 */
function Rings({ color, breathe1, breathe2 }: { color: string; breathe1: Animated.Value; breathe2: Animated.Value }) {
  const ring = (size: number, opacity: number) => ({
    position: 'absolute' as const, width: size, height: size, borderRadius: size / 2,
    borderWidth: 1.5, borderColor: color, opacity,
  });
  return (
    <View style={{ width: 150, height: 150, alignItems: 'center', justifyContent: 'center' }}>
      <View style={ring(56, 0.85)} />
      <Animated.View style={[ring(92, 0.55), { transform: [{ scale: breathe1 }] }]} />
      <Animated.View style={[ring(132, 0.3), { transform: [{ scale: breathe2 }] }]} />
      <View style={{ width: 18, height: 18, borderRadius: 9, backgroundColor: color, shadowColor: color, shadowOpacity: 0.9, shadowRadius: 12 }} />
    </View>
  );
}

export default function BindingRitualScreen() {
  const navigation = useNavigation<NavProp>();
  const route = useRoute<RouteProp_>();
  const params: Params = route.params ?? {};
  const relationship: Relationship = params.relationship ?? 'spouse';
  // ★ 2026-11-06 审查（docs/audit/02 🔵#5）：**删除写死的演示姓名兜底**。
  //   params.name 缺省只兜「家人」，绝不凭空冒出已删除的演示人。
  const name = params.name?.trim() || '家人';

  const selfMember = familyStore.getMember('self');
  const ownerColor = selfMember?.avatarColor ?? '#9D8AF0';
  const ownerLetter = selfMember?.avatarLetter ?? '我';
  const ownerName = selfMember?.name ?? '我';
  const inColor = REL_COLOR[relationship] ?? '#7EA6F8';

  const isParent = relationship === 'father' || relationship === 'mother';
  const finaleColor = isParent ? RING_COLOR : HEART_COLOR;

  // ★ 2026-12-07（方案 A）：分关系文案（设计稿 COPY 表）
  const copy = isParent
    ? { k: 'FAMILY BOND · MIRA', t: '从此，多了一份牵挂', s: `你和${name}的生命节律，开始彼此照应。`, quote: '有些节律，从今天起不再是一个人的事。' }
    : { k: 'TWO HEARTS · MIRA', t: '从此，心跳有了回响', s: `你和${name}的节律，开始同频。`, quote: '两个人的节奏，慢慢靠近成一个。' };

  const [phase, setPhase] = useState<'merging' | 'done'>('merging');

  const leftX = useRef(new Animated.Value(-SEP)).current;
  const rightX = useRef(new Animated.Value(SEP)).current;
  // 融合闪光：一次径向扩散（scale .5→1.9，opacity 0→.6→0）
  const flash = useRef(new Animated.Value(0)).current;
  // 终态入场上身：scale .72→1
  const finaleIn = useRef(new Animated.Value(0)).current;
  // 年轮呼吸（外两圈，错相位）
  const breathe1 = useRef(new Animated.Value(1)).current;
  const breathe2 = useRef(new Animated.Value(1)).current;
  // 心形一笔画（strokeDashoffset 360→0）
  const heartDraw = useRef(new Animated.Value(360)).current;
  // 心跳脉冲
  const heartBeat = useRef(new Animated.Value(1)).current;
  // 文案三行错峰上浮
  const capK = useRef(new Animated.Value(0)).current;
  const capT = useRef(new Animated.Value(0)).current;
  const capS = useRef(new Animated.Value(0)).current;
  const cardIn = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    StatusBar.setBarStyle('light-content', true);
    Animated.parallel([
      Animated.timing(leftX, { toValue: 0, duration: 1700, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
      Animated.timing(rightX, { toValue: 0, duration: 1700, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
    ]).start(() => {
      setPhase('done');
      Vibration.vibrate([0, 30, 45, 30]);
    });
  }, [leftX, rightX]);

  useEffect(() => {
    if (phase !== 'done') return;
    // 闪光（700ms）→ 终态入场（900ms，与闪光尾段重叠）→ 文案三行 → 纪念卡
    Animated.sequence([
      Animated.timing(flash, { toValue: 1, duration: 700, easing: Easing.out(Easing.quad), useNativeDriver: true }),
    ]).start();
    Animated.timing(finaleIn, { toValue: 1, duration: 900, delay: 60, easing: Easing.out(Easing.exp), useNativeDriver: true }).start();
    const cap = (v: Animated.Value, delay: number) =>
      Animated.timing(v, { toValue: 1, duration: 620, delay, easing: Easing.out(Easing.exp), useNativeDriver: true }).start();
    cap(capK, 560); cap(capT, 690); cap(capS, 830);
    Animated.timing(cardIn, { toValue: 1, duration: 700, delay: 1010, easing: Easing.out(Easing.exp), useNativeDriver: true }).start();
    // 终态循环动效：父母=年轮呼吸；其余=心形描画 + 心跳脉冲
    if (isParent) {
      const breathe = (v: Animated.Value, delay: number) =>
        Animated.loop(Animated.sequence([
          Animated.timing(v, { toValue: 1.07, duration: 1600, delay, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
          Animated.timing(v, { toValue: 1, duration: 1600, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
        ]));
      breathe(breathe1, 0).start();
      breathe(breathe2, 200).start();
    } else {
      Animated.timing(heartDraw, { toValue: 0, duration: 1000, delay: 60, easing: Easing.out(Easing.quad), useNativeDriver: false }).start();
      Animated.loop(Animated.sequence([
        Animated.timing(heartBeat, { toValue: 1.09, duration: 340, delay: 1050, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
        Animated.timing(heartBeat, { toValue: 1, duration: 340, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
        Animated.timing(heartBeat, { toValue: 1.05, duration: 340, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
        Animated.timing(heartBeat, { toValue: 1, duration: 340, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
      ])).start();
    }
  }, [phase]);

  const today = new Date().toLocaleDateString('zh-CN', { year: 'numeric', month: 'long', day: 'numeric' });

  const finish = () => {
    if (params.memberId) {
      // 第二枚戒指激活：标记已有的"待绑定"成员为已绑定
      familyStore.markBound(params.memberId);
    } else {
      // 全新添加：写入一位新家人并标记已绑定（本地模拟，云端化前置见文件头注）
      familyStore.bindMember(relationship, name);
    }
    navigation.goBack();
  };
  const share = () => {
    Share.share({
      title: 'Mira 绑定纪念',
      message: isParent
        ? `从此，多了一份牵挂 💞\n我和${name}在 Mira 绑定了家人节律。`
        : `从此，心跳有了回响 💞\n我和${name}在 Mira 绑定了双人节律。`,
    });
  };

  return (
    <View style={[s.root, { backgroundColor: theme.colors.bgBottom }]}>
      <LinearGradient style={StyleSheet.absoluteFill} colors={['#0A294F', '#113861', '#1F4C7E']} locations={[0, 0.55, 1]} />

      <TouchableOpacity style={s.close} onPress={() => navigation.goBack()} activeOpacity={0.7}>
        <Text style={s.closeX}>✕</Text>
      </TouchableOpacity>

      <View style={s.stage}>
        {phase === 'merging' ? (
          <>
            <Animated.View style={[styles.haloPos, { transform: [{ translateX: leftX }] }]}>
              <Halo color={ownerColor} />
            </Animated.View>
            <Animated.View style={[styles.haloPos, { transform: [{ translateX: rightX }] }]}>
              <Halo color={inColor} />
            </Animated.View>
            <Text style={s.mergingText}>正在建立连接…</Text>
          </>
        ) : (
          <>
            {/* 融合闪光（径向扩散一次） */}
            <Animated.View
              pointerEvents="none"
              style={[styles.flash, {
                opacity: flash.interpolate({ inputRange: [0, 0.35, 1], outputRange: [0, 0.6, 0] }),
                transform: [{ scale: flash.interpolate({ inputRange: [0, 1], outputRange: [0.5, 1.9] }) }],
                backgroundColor: finaleColor,
              }]}
            />
            {/* 终态：父母=年轮 / 其余=心 */}
            <Animated.View style={{ alignItems: 'center', justifyContent: 'center', transform: [{ scale: finaleIn }] }}>
              {isParent ? (
                <Rings color={RING_COLOR} breathe1={breathe1} breathe2={breathe2} />
              ) : (
                <Animated.View style={{ alignItems: 'center', justifyContent: 'center', transform: [{ scale: heartBeat }] }}>
                  <View style={{ position: 'absolute', width: 70, height: 70, borderRadius: 35, backgroundColor: HEART_COLOR, opacity: 0.24 }} />
                  <Svg width={118} height={118} viewBox="0 0 100 100">
                    <AnimatedPath
                      d={HEART_D}
                      fill="none"
                      stroke={HEART_COLOR}
                      strokeWidth={3.4}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      strokeDasharray={360}
                      strokeDashoffset={heartDraw}
                    />
                  </Svg>
                </Animated.View>
              )}
            </Animated.View>
          </>
        )}
      </View>

      {phase === 'done' ? (
        <View style={s.doneWrap}>
          <Animated.Text style={[s.copyK, { opacity: capK }]}>{copy.k}</Animated.Text>
          <Animated.Text style={[s.headline, { opacity: capT }]}>{copy.t}</Animated.Text>
          <Animated.Text style={[s.subline, { opacity: capS }]}>{copy.s}</Animated.Text>

          {/* 绑定纪念卡 */}
          <Animated.View style={[s.card, { opacity: cardIn, transform: [{ translateY: cardIn.interpolate({ inputRange: [0, 1], outputRange: [10, 0] }) }] }]}>
            <Text style={s.cardTag}>绑定纪念 · Mira</Text>
            <View style={s.cardAvatars}>
              <View style={[s.cardAvatar, { backgroundColor: ownerColor, marginRight: -theme.sp(2) }]}>
                <Text style={s.cardAvatarL}>{ownerLetter}</Text>
              </View>
              <View style={[s.cardAvatar, { backgroundColor: finaleColor, borderWidth: 2, borderColor: theme.colors.bgMid }]}>
                <Text style={s.cardAvatarL}>{name.slice(0, 1)}</Text>
              </View>
            </View>
            <Text style={s.cardNames}>{ownerName} & {name}</Text>
            <Text style={s.cardDate}>{REL_LABEL[relationship]} · {today}</Text>
            <Text style={s.cardQuote}>{copy.quote}</Text>
          </Animated.View>

          <View style={s.btnRow}>
            <TouchableOpacity style={s.shareBtn} onPress={share} activeOpacity={0.85}>
              <Text style={s.shareTxt}>分享到朋友圈</Text>
            </TouchableOpacity>
            <TouchableOpacity style={s.doneBtn} onPress={finish} activeOpacity={0.85}>
              <Text style={s.doneTxt}>完成</Text>
            </TouchableOpacity>
          </View>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  glow: { width: 120, height: 120, borderRadius: 60 },
  haloPos: { position: 'absolute', top: '50%', left: '50%', marginLeft: -60, marginTop: -60 },
  flash: { position: 'absolute', width: 170, height: 170, borderRadius: 85 },
  mergedCore: { width: 120, height: 120, borderRadius: 60, alignItems: 'center', justifyContent: 'center', borderWidth: 2, borderColor: theme.colors.ui.white60 },
});
// 注：s.* 在下方 StyleSheet.create 中定义（与 styles.* 分区，便于阅读）
const s = StyleSheet.create({
  root: { flex: 1 },
  close: { position: 'absolute', top: 50, right: 20, zIndex: 10, width: 36, height: 36, borderRadius: theme.radius.pill, backgroundColor: theme.colors.ui.white12, alignItems: 'center', justifyContent: 'center' },
  closeX: { color: theme.colors.textWhite, fontSize: theme.fontSize.card },
  stage: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  mergingText: { position: 'absolute', bottom: '22%', color: theme.colors.ui.white85, fontSize: theme.fontSize.body },
  doneWrap: { position: 'absolute', left: 0, right: 0, bottom: 0, paddingHorizontal: theme.space.screen, paddingBottom: theme.space.xl, alignItems: 'center' },
  copyK: { color: theme.colors.ui.white50, fontSize: theme.fontSize.micro, letterSpacing: 2.4 },
  headline: { color: theme.colors.textWhite, fontSize: theme.fontSize.h1, fontWeight: theme.weight.semibold as any, textAlign: 'center', marginTop: theme.sp(1.2) },
  subline: { color: theme.colors.ui.white78, fontSize: theme.fontSize.body, textAlign: 'center', marginTop: theme.sp(1), lineHeight: 22 },
  card: { width: '100%', marginTop: theme.sp(3.5), padding: theme.space.cardPad, borderRadius: theme.radius.xl, backgroundColor: theme.colors.ui.white14, borderWidth: 1, borderColor: theme.colors.ui.white28, alignItems: 'center' },
  cardTag: { color: theme.colors.accentText, fontSize: theme.fontSize.micro, letterSpacing: 1 },
  cardAvatars: { flexDirection: 'row', marginTop: theme.sp(2), marginBottom: theme.sp(1) },
  cardAvatar: { width: theme.sp(9), height: theme.sp(9), borderRadius: theme.sp(4.5), alignItems: 'center', justifyContent: 'center' },
  cardAvatarL: { color: theme.colors.textWhite, fontSize: theme.fontSize.h2, fontWeight: '700' },
  cardNames: { color: theme.colors.textWhite, fontSize: theme.fontSize.card, fontWeight: theme.weight.semibold as any },
  cardDate: { color: theme.colors.ui.white70, fontSize: theme.fontSize.micro, marginTop: theme.sp(0.5) },
  cardQuote: { color: theme.colors.ui.white85, fontSize: theme.fontSize.sm, textAlign: 'center', marginTop: theme.sp(1.5), lineHeight: 20 },
  btnRow: { flexDirection: 'row', gap: theme.sp(2.5), marginTop: theme.sp(4), width: '100%' },
  shareBtn: { flex: 1, paddingVertical: theme.sp(2.5), borderRadius: theme.radius.pill, backgroundColor: theme.colors.accentSolid, alignItems: 'center' },
  shareTxt: { color: theme.colors.textWhite, fontSize: theme.fontSize.card, fontWeight: theme.weight.medium as any },
  doneBtn: { flex: 1, paddingVertical: theme.sp(2.5), borderRadius: theme.radius.pill, backgroundColor: theme.colors.ui.white16, alignItems: 'center' },
  doneTxt: { color: theme.colors.textWhite, fontSize: theme.fontSize.card, fontWeight: theme.weight.medium as any },
});
