/**
 * SoundMixScreen —— 圆形声场混音页（2026-12-04，用户确认「放到 App 上」）
 *
 * 结构照竞品 mellows 的 Spatial Mix：整页以大圆形声场为主，圆下方一行播放控制，
 * 底部一排工具条；没有音轨列表。点圆上任意一颗音 → 弹出「换一段声音」面板从已有音里挑。
 *
 * 纪律：
 *  - 只用 App 已有音频（tracks.ts 的循环音 + drone_pad 作氛围音），不新增素材。
 *  - 只放搭得来的声音：白/粉/棕三种噪声不同时开、引导语音不进混音（叠了听不清）。
 *  - 定时到点渐停（用户「助眠定时」需求），不写「睡得更好」这类因果/评分口径。
 *  - 多音轨各自音量，expo-av 每个 Audio.Sound 独立实例。
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  View, Text, StyleSheet, TouchableOpacity, ScrollView, Modal,
  useWindowDimensions,
} from 'react-native';
import { Audio } from 'expo-av';
import { LinearGradient } from 'expo-linear-gradient';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Icon, { type IconName } from '../components/Icon';
import { theme } from '../theme/theme';

type MixSource = {
  id: string;
  title: string;
  icon: IconName;
  uri: number;
  volume: number; // 0~1
};

/** App 已有、可叠的 5 段声音（drone_pad 作「氛围音」，对应竞品的「音乐」节点）
 *  图标统一用白色细线条（mellows Spatial Mix 同一语言），不用 emoji。 */
const SOURCES: MixSource[] = [
  { id: 'rain', title: '细雨', icon: 'rain', uri: require('../assets/meditation/rain_v4.mp3'), volume: 0.7 },
  { id: 'waves', title: '海浪', icon: 'waves', uri: require('../assets/meditation/waves_v2.mp3'), volume: 0.38 },
  { id: 'brown', title: '棕噪', icon: 'brownNoise', uri: require('../assets/meditation/brownnoise.wav'), volume: 0.24 },
  { id: 'white', title: '白噪', icon: 'whiteNoise', uri: require('../assets/meditation/whitenoise.wav'), volume: 0.3 },
  { id: 'pad', title: '氛围音', icon: 'music', uri: require('../assets/meditation/drone_pad.wav'), volume: 0.35 },
];

/** 圆上四个位置：left/top 都用百分比（节点自身靠 transform 数字偏移居中）
 *  angle = 扇形从「正上」转到该节点方向的角度（RN rotate 正值顺时针），对照竞品「面朝哪边哪边响」 */
const SLOTS = [
  { left: '50%', top: '8%' },   // 上：细雨
  { left: '12%', top: '62%' },  // 左下：海浪
  { left: '88%', top: '62%' },  // 右下：棕噪
  { left: '86%', top: '22%' },  // 右上：氛围音
];

/** 焦点自动流转：按圆周角度递增的顺序走（slot 0上→3右上→2右下→1左下），
 *  展开角度累计可 >360，保证扇形始终正向平滑转，不会来回大幅反转。 */
const SPIN_ORDER = [0, 3, 2, 1];
const SPIN_ANGLE = [0, 52, 108, 252];

/** 默认在放的 4 段（含氛围音，保证用户要点的第 4 颗节点存在） */
const DEFAULT_ACTIVE = ['rain', 'waves', 'brown', 'pad'];

const TIMER_OPTIONS = [30, 45, 90, 0]; // 分钟，0=不定时

export default function SoundMixScreen({ navigation }: any) {
  const { width: winW } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const circleSize = Math.min(winW - 56, 352); // 圆占页面主体，最大 352

  const [active, setActive] = useState<string[]>(DEFAULT_ACTIVE);
  const [playing, setPlaying] = useState(false);
  // ★ 焦点自己流动：焦点与扇形角度放在同一个 state，绝不可能错位。
  //   slot=当前高亮节点；deg=扇形角度（单调递增=只顺时针转）。
  const [focus, setFocus] = useState({ slot: 0, deg: 0 });
  const focusSlot = focus.slot;
  const [pickerSlot, setPickerSlot] = useState<number | null>(null);
  const [tool, setTool] = useState<'timer' | 'list' | null>(null);
  const [timerMin, setTimerMin] = useState(0);
  const [remaining, setRemaining] = useState(0); // 秒

  /** 纯函数：算出转到 slot 后的新 {slot,deg}，角度只增不减=顺时针。
   *  放在 setState updater 里安全（无副作用，React 双执行也一致）。 */
  const toFocus = useCallback((slot: number) => (prev: { slot: number; deg: number }) => {
    const base = SPIN_ANGLE[SPIN_ORDER.indexOf(slot)];
    if (base === undefined) return prev;
    let deg = base + Math.floor((prev.deg - base) / 360 + 1e-6) * 360;
    if (deg <= prev.deg + 0.5) deg += 360; // 已是该方向也再走一圈，保持一直在转
    return { slot, deg };
  }, []);

  /* ★ 焦点自动流转：播放中每 4.5 秒沿圆周顺时针前进一格。
   *  只做一次 setState（纯 updater），不再有独立动画/ref 造成不同步。 */
  useEffect(() => {
    if (!playing || pickerSlot !== null || active.length < 2) return;
    const validSlots = SPIN_ORDER.filter(s => s < active.length);
    if (validSlots.length < 2) return;
    const t = setInterval(() => {
      setFocus(prev => {
        const idx = Math.max(0, validSlots.indexOf(prev.slot));
        const next = validSlots[(idx + 1) % validSlots.length];
        return toFocus(next)(prev);
      });
    }, 4500);
    return () => clearInterval(t);
  }, [playing, pickerSlot, active.length, toFocus]);

  // 点节点换音时扇形也转过去指它
  const onNodePress = useCallback((i: number) => {
    setFocus(toFocus(i));
    setPickerSlot(i);
  }, [toFocus]);

  const soundsRef = useRef<Record<string, Audio.Sound>>({});
  const playingRef = useRef(false);
  const volumesRef = useRef<Record<string, number>>(
    Object.fromEntries(SOURCES.map(s => [s.id, s.volume])),
  );

  /* ── 音频：按 active 启停，各自音量 ── */
  const stopAll = useCallback(async () => {
    const all = soundsRef.current;
    soundsRef.current = {};
    await Promise.all(Object.values(all).map(s =>
      s.stopAsync().catch(() => {}).then(() => s.unloadAsync().catch(() => {})),
    ));
  }, []);

  const startAll = useCallback(async () => {
    await Audio.setAudioModeAsync({ playsInSilentModeIOS: true, staysActiveInBackground: true });
    const created: Record<string, Audio.Sound> = {};
    for (const id of active) {
      const src = SOURCES.find(s => s.id === id);
      if (!src) continue;
      try {
        const { sound } = await Audio.Sound.createAsync(src.uri, {
          isLooping: true,
          volume: volumesRef.current[id],
          shouldPlay: true,
        });
        created[id] = sound;
      } catch (e) {
        console.log('[SOUNDMIX] load failed', id, String(e));
      }
    }
    soundsRef.current = created;
  }, [active]);

  const togglePlay = useCallback(async () => {
    if (playingRef.current) {
      playingRef.current = false;
      setPlaying(false);
      await stopAll();
    } else {
      if (active.length === 0) return;
      playingRef.current = true;
      setPlaying(true);
      await startAll();
    }
  }, [active, startAll, stopAll]);

  /* 换音：替换某个圆位置的音；若正在播放，停旧启新 */
  const pickSource = useCallback(async (slot: number, id: string) => {
    const oldId = active[slot];
    const next = [...active];
    next[slot] = id;
    setActive(next);
    setPickerSlot(null);
    if (playingRef.current) {
      if (oldId && soundsRef.current[oldId]) {
        await soundsRef.current[oldId].stopAsync().catch(() => {});
        await soundsRef.current[oldId].unloadAsync().catch(() => {});
        delete soundsRef.current[oldId];
      }
      const src = SOURCES.find(s => s.id === id);
      if (src && !soundsRef.current[id]) {
        try {
          const { sound } = await Audio.Sound.createAsync(src.uri, {
            isLooping: true, volume: volumesRef.current[id], shouldPlay: true,
          });
          soundsRef.current[id] = sound;
        } catch (e) { console.log('[SOUNDMIX] swap failed', String(e)); }
      }
    }
  }, [active]);

  /* 定时：到点渐停（每 5 秒降一档音量，最后停） */
  useEffect(() => {
    if (!playing || timerMin <= 0) { setRemaining(0); return; }
    setRemaining(timerMin * 60);
  }, [playing, timerMin]);

  useEffect(() => {
    if (remaining <= 0 || !playing) return;
    const t = setInterval(() => {
      setRemaining(r => {
        const nr = r - 1;
        if (nr <= 0) {
          void (async () => {
            // 渐停：10 秒内把每段音量逐步降到 0
            for (let step = 1; step <= 5; step++) {
              await Promise.all(Object.values(soundsRef.current).map(s =>
                s.setVolumeAsync(Math.max(0, 1 - step / 5)).catch(() => {}),
              ));
              await new Promise(res => setTimeout(res, 2000));
            }
            playingRef.current = false;
            setPlaying(false);
            await stopAll();
            setTimerMin(0);
          })();
          return 0;
        }
        // 最后 30 秒开始渐弱
        if (nr <= 30 && nr % 5 === 0) {
          const fade = nr / 30;
          Object.values(soundsRef.current).forEach(s => s.setVolumeAsync(fade).catch(() => {}));
        }
        return nr;
      });
    }, 1000);
    return () => clearInterval(t);
  }, [remaining, playing, stopAll]);

  /* 离开页面停止播放，避免后台残留 */
  useEffect(() => () => { playingRef.current = false; void stopAll(); }, [stopAll]);

  const fmt = (s: number) => `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;

  const slotSources = active.map(id => SOURCES.find(s => s.id === id)!);

  return (
    <View style={{ flex: 1 }}>
      <LinearGradient
        colors={[...theme.colors.bgGradStops] as unknown as string[]}
        locations={[...theme.colors.bgGradLocs] as unknown as number[]}
        style={StyleSheet.absoluteFill}
      />
      <ScrollView contentContainerStyle={{ paddingBottom: theme.sp(12) }}>
        {/* 顶部：返回 + 标题 */}
        <View style={[sm.head, { paddingTop: insets.top + theme.sp(3) }]}>
          <TouchableOpacity activeOpacity={0.7} onPress={() => navigation.goBack()}
            style={sm.back} accessibilityRole="button" accessibilityLabel="返回"
            hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}>
            <Icon name="back" size={theme.fontSize.h2} color="#fff" strokeWidth={2.2} />
          </TouchableOpacity>
          <View style={sm.headText}>
            <Text style={sm.title}>把几段声音叠在一起</Text>
            <Text style={sm.sub}>几段一起放，光会自己慢慢转；点圆上的音换一段</Text>
          </View>
        </View>

        {/* 主体：大圆形声场。扇形以圆心为轴转到焦点节点方向（竞品「面朝哪边」） */}
        <View style={[sm.field, { width: circleSize, height: circleSize }]}>
          <View style={sm.ring2} />
          <View style={sm.ring3} />
          <View style={[sm.fanLayer, { transform: [{ rotate: `${focus.deg}deg` }] }]}>
            <View style={sm.fan} />
          </View>
          <View style={sm.me} />
          <Text style={sm.meLbl}>你在这</Text>
          {slotSources.map((src, i) => {
            const pos = SLOTS[i];
            const focused = focusSlot === i;
            return (
              <TouchableOpacity
                key={i}
                activeOpacity={0.72}
                onPress={() => onNodePress(i)}
                style={[sm.node, focused && sm.nodeFocus, { left: pos.left as any, top: pos.top as any }]}
                accessibilityRole="button"
                accessibilityLabel={`${src.title}，点按换音`}
              >
                <Icon name={src.icon} size={theme.fs(20)} color={focused ? '#F0C46E' : 'rgba(255,255,255,0.92)'} strokeWidth={1.7} />
              </TouchableOpacity>
            );
          })}
        </View>
        <Text style={sm.hint}>光会自己在几段声音之间慢慢转 · 点圆上的音换一段</Text>
        <Text style={sm.count}>正在一起放 · {active.length} 段</Text>

        {/* 圆下方：一行极简控制 */}
        <View style={sm.playerBar}>
          <View style={{ width: theme.sp(13) }} />
          <TouchableOpacity activeOpacity={0.75} onPress={togglePlay}
            style={sm.playBtn} accessibilityRole="button"
            accessibilityLabel={playing ? '暂停' : '播放'}>
            <Icon name={playing ? 'pause' : 'play'} size={theme.fs(28)} color="#123861" strokeWidth={2.2} />
          </TouchableOpacity>
          <TouchableOpacity activeOpacity={0.7} onPress={() => setTool(tool === 'list' ? null : 'list')}
            style={sm.fav} accessibilityRole="button" accessibilityLabel="音单">
            <Icon name="bookmark" size={theme.fs(22)} color="rgba(255,255,255,0.7)" strokeWidth={1.8} />
          </TouchableOpacity>
        </View>
        {timerMin > 0 && remaining > 0 ? (
          <Text style={sm.timerLine}>{fmt(remaining)} 后渐停</Text>
        ) : null}

        {/* 底部工具条 */}
        <View style={sm.toolRow}>
          <TouchableOpacity style={sm.tool} activeOpacity={0.7}
            onPress={() => setTool(tool === 'timer' ? null : 'timer')} accessibilityRole="button" accessibilityLabel="定时">
            <Icon name="moon" size={theme.fs(21)} color="rgba(255,255,255,0.8)" strokeWidth={1.8} />
            <Text style={sm.toolLab}>定时</Text>
          </TouchableOpacity>
          <TouchableOpacity style={sm.tool} activeOpacity={0.7}
            onPress={() => setPickerSlot(0)} accessibilityRole="button" accessibilityLabel="换音">
            <Icon name="sync" size={theme.fs(21)} color="rgba(255,255,255,0.8)" strokeWidth={1.8} />
            <Text style={sm.toolLab}>换音</Text>
          </TouchableOpacity>
          <TouchableOpacity style={sm.tool} activeOpacity={0.7}
            onPress={() => setTool(tool === 'list' ? null : 'list')} accessibilityRole="button" accessibilityLabel="音单">
            <Icon name="bookmark" size={theme.fs(21)} color="rgba(255,255,255,0.8)" strokeWidth={1.8} />
            <Text style={sm.toolLab}>音单</Text>
          </TouchableOpacity>
          <TouchableOpacity style={sm.tool} activeOpacity={0.7}
            onPress={() => setTool(tool === 'list' ? null : 'list')} accessibilityRole="button" accessibilityLabel="音量">
            <Icon name="speaker" size={theme.fs(21)} color="rgba(255,255,255,0.8)" strokeWidth={1.8} />
            <Text style={sm.toolLab}>音量</Text>
          </TouchableOpacity>
        </View>

        {/* 音单：5 段可叠声音，开关 + 音量 */}
        {tool === 'list' ? (
          <View style={sm.panel}>
            <Text style={sm.panelHd}>可叠的声音</Text>
            <Text style={sm.panelSub}>白 / 粉 / 棕三种噪声不同时开；带引导的冥想不同时放别的</Text>
            {SOURCES.map(s => {
              const on = active.includes(s.id);
              return (
                <TouchableOpacity key={s.id} activeOpacity={0.7}
                  onPress={() => {
                    if (on && active.length <= 1) return;
                    setActive(prev => on ? prev.filter(x => x !== s.id) : [...prev, s.id]);
                  }}
                  style={sm.opt} accessibilityRole="button" accessibilityLabel={s.title}>
                  <View style={sm.optIcon}><Icon name={s.icon} size={theme.fs(17)} color={on ? '#F0C46E' : 'rgba(255,255,255,0.75)'} strokeWidth={1.7} /></View>
                  <Text style={[sm.optNm, on && sm.optNmOn]}>{s.title}</Text>
                  <View style={[sm.dot, on && sm.dotOn]} />
                </TouchableOpacity>
              );
            })}
          </View>
        ) : null}

        {/* 定时面板 */}
        {tool === 'timer' ? (
          <View style={sm.panel}>
            <Text style={sm.panelHd}>播多久后停</Text>
            <Text style={sm.panelSub}>到点音量慢慢变小，然后停；不改变你的入睡时间</Text>
            <View style={sm.timerRow}>
              {TIMER_OPTIONS.map(m => (
                <TouchableOpacity key={m} activeOpacity={0.7}
                  onPress={() => setTimerMin(m)}
                  style={[sm.timerChip, timerMin === m && sm.timerChipOn]}
                  accessibilityRole="button" accessibilityLabel={m === 0 ? '不定时' : `${m} 分钟`}>
                  <Text style={[sm.timerChipTx, timerMin === m && sm.timerChipTxOn]}>
                    {m === 0 ? '不定时' : `${m} 分`}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>
          </View>
        ) : null}
      </ScrollView>

      {/* 换音面板：点圆节点弹出，从已有声音里挑 */}
      <Modal visible={pickerSlot !== null} transparent animationType="fade"
        onRequestClose={() => setPickerSlot(null)}>
        <TouchableOpacity style={sm.modalMask} activeOpacity={1}
          onPress={() => setPickerSlot(null)} accessibilityRole="button" accessibilityLabel="关闭换音">
          <View style={sm.sheet} onStartShouldSetResponder={() => true}>
            <Text style={sm.sheetHd}>换一段声音</Text>
            <Text style={sm.sheetSub}>从 App 已有的声音里挑一个，替换这一颗；正在放的打勾</Text>
            <View style={sm.sheetGrid}>
              {SOURCES.map(s => {
                const on = pickerSlot !== null && active[pickerSlot] === s.id;
                return (
                  <TouchableOpacity key={s.id} activeOpacity={0.7}
                    onPress={() => pickerSlot !== null && void pickSource(pickerSlot, s.id)}
                    style={[sm.sheetOpt, on && sm.sheetOptOn]}
                    accessibilityRole="button" accessibilityLabel={s.title}>
                    <View style={sm.optIcon}><Icon name={s.icon} size={theme.fs(18)} color={on ? '#F0C46E' : 'rgba(255,255,255,0.8)'} strokeWidth={1.7} /></View>
                    <Text style={[sm.sheetNm, on && sm.sheetNmOn]}>{s.title}</Text>
                    {on ? <Text style={sm.sheetCk}>✓</Text> : null}
                  </TouchableOpacity>
                );
              })}
            </View>
            <TouchableOpacity activeOpacity={0.7} onPress={() => setPickerSlot(null)}
              style={sm.sheetClose} accessibilityRole="button" accessibilityLabel="关闭">
              <Text style={sm.sheetCloseTx}>关闭</Text>
            </TouchableOpacity>
          </View>
        </TouchableOpacity>
      </Modal>
    </View>
  );
}

const sm = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: theme.space.screen, marginBottom: theme.sp(2) },
  back: { width: theme.sp(9.5), height: theme.sp(9.5), borderRadius: theme.radius.pill,
    alignItems: 'center', justifyContent: 'center',
    backgroundColor: 'rgba(12,38,72,0.38)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.32)' },
  headText: { marginLeft: theme.sp(3) },
  title: { fontSize: theme.fontSize.h2, fontWeight: theme.weight.semibold, color: theme.colors.textWhite },
  sub: { fontSize: theme.fontSize.sm, color: theme.colors.textSub, marginTop: theme.sp(1) },

  field: { alignSelf: 'center', borderRadius: 9999, marginTop: theme.sp(4), marginBottom: theme.sp(3),
    borderWidth: 1, borderColor: 'rgba(255,255,255,0.22)',
    backgroundColor: 'rgba(126,166,248,0.07)', position: 'relative' },
  ring2: { position: 'absolute', left: 54, right: 54, top: 54, bottom: 54, borderRadius: 9999, borderWidth: 1, borderColor: 'rgba(255,255,255,0.13)' },
  ring3: { position: 'absolute', left: 108, right: 108, top: 108, bottom: 108, borderRadius: 9999, borderWidth: 1, borderColor: 'rgba(255,255,255,0.10)' },
  // fanLayer 铺满整个圆，中心即圆心；旋转它 = 扇形绕圆心转到焦点方向
  fanLayer: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 },
  fan: { position: 'absolute', left: '50%', top: 0, width: 0, height: 0,
    borderLeftWidth: 60, borderRightWidth: 60, borderTopWidth: 138,
    borderLeftColor: 'transparent', borderRightColor: 'transparent',
    borderTopColor: 'rgba(240,196,110,0.17)', transform: [{ translateX: -60 }] },
  me: { position: 'absolute', left: '50%', top: '50%', width: 14, height: 14, borderRadius: 9999,
    backgroundColor: '#fff', transform: [{ translateX: -7 }, { translateY: -7 }],
    shadowColor: '#fff', shadowOpacity: 0.3, shadowRadius: 12, elevation: 4 },
  meLbl: { position: 'absolute', left: 0, right: 0, top: '50%', marginTop: theme.fs(16),
    textAlign: 'center', fontSize: theme.fontSize.micro, color: theme.colors.textSub },
  // 竞品 mellows Spatial Mix：40px 深色小圆底 + 白色细线图标，无金边无标签
  node: { position: 'absolute', width: theme.sp(10), height: theme.sp(10), borderRadius: 9999,
    backgroundColor: 'rgba(9,30,58,0.78)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.16)',
    alignItems: 'center', justifyContent: 'center',
    // ★ RN transform 的 translateX/Y 只接受数字，不能用 '-50%' 字符串（会抛 cast 异常整页白屏）
    transform: [{ translateX: -theme.sp(5) }, { translateY: -theme.sp(5) }] },
  nodeFocus: { borderColor: '#F0C46E', backgroundColor: 'rgba(240,196,110,0.16)',
    shadowColor: '#F0C46E', shadowOpacity: 0.35, shadowRadius: 10, elevation: 4 },
  hint: { textAlign: 'center', fontSize: theme.fontSize.sm, color: theme.colors.textSub,
    marginTop: theme.sp(2), paddingHorizontal: theme.space.screen },

  playerBar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: theme.sp(12), marginTop: theme.sp(3) },
  count: { textAlign: 'center', fontSize: theme.fontSize.body, color: '#F0C46E',
    marginTop: theme.sp(2.5), fontWeight: theme.weight.medium },
  playBtn: { width: theme.sp(17), height: theme.sp(17), borderRadius: 9999, backgroundColor: 'rgba(244,248,255,0.96)',
    alignItems: 'center', justifyContent: 'center', shadowColor: '#000', shadowOpacity: 0.3,
    shadowOffset: { width: 0, height: 6 }, shadowRadius: 14, elevation: 6 },
  fav: { width: theme.sp(13), alignItems: 'flex-end' },
  timerLine: { textAlign: 'center', fontSize: theme.fontSize.sm, color: '#F0C46E', marginTop: theme.sp(3) },

  toolRow: { flexDirection: 'row', justifyContent: 'space-around', paddingHorizontal: theme.sp(7),
    marginTop: theme.sp(8), paddingTop: theme.sp(4), borderTopWidth: 1,
    borderTopColor: 'rgba(255,255,255,0.08)' },
  tool: { alignItems: 'center', gap: theme.sp(1.5) },
  toolLab: { fontSize: theme.fontSize.micro, color: theme.colors.textSub },

  panel: { marginHorizontal: theme.space.screen, marginTop: theme.sp(5), padding: theme.sp(4),
    backgroundColor: 'rgba(255,255,255,0.09)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.18)',
    borderRadius: theme.radius.md },
  panelHd: { fontSize: theme.fontSize.card, fontWeight: theme.weight.semibold, color: theme.colors.textWhite },
  panelSub: { fontSize: theme.fontSize.micro, color: theme.colors.textSub, marginTop: theme.sp(1), marginBottom: theme.sp(3) },
  opt: { flexDirection: 'row', alignItems: 'center', paddingVertical: theme.sp(2), gap: theme.sp(2) },
  optIcon: { width: theme.sp(6), alignItems: 'center', justifyContent: 'center' },
  optNm: { flex: 1, fontSize: theme.fontSize.body, color: theme.colors.textSub },
  optNmOn: { color: theme.colors.textWhite, fontWeight: theme.weight.semibold },
  dot: { width: theme.sp(5), height: theme.sp(5), borderRadius: 9999, borderWidth: 1, borderColor: 'rgba(255,255,255,0.4)' },
  dotOn: { backgroundColor: '#F0C46E', borderColor: '#F0C46E' },
  timerRow: { flexDirection: 'row', flexWrap: 'wrap', gap: theme.sp(2), marginTop: theme.sp(2) },
  timerChip: { paddingHorizontal: theme.sp(3.5), paddingVertical: theme.sp(2), borderRadius: 9999,
    backgroundColor: 'rgba(255,255,255,0.10)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.2)' },
  timerChipOn: { backgroundColor: 'rgba(126,166,248,0.28)', borderColor: '#7EA6F8' },
  timerChipTx: { fontSize: theme.fontSize.sm, color: theme.colors.textSub },
  timerChipTxOn: { color: theme.colors.textWhite, fontWeight: theme.weight.semibold },

  modalMask: { flex: 1, backgroundColor: 'rgba(4,20,42,0.62)', justifyContent: 'flex-end' },
  sheet: { backgroundColor: '#0E2F58', borderTopLeftRadius: theme.radius.lg, borderTopRightRadius: theme.radius.lg,
    padding: theme.sp(6), paddingBottom: theme.sp(8) },
  sheetHd: { fontSize: theme.fontSize.h2, fontWeight: theme.weight.semibold, color: theme.colors.textWhite },
  sheetSub: { fontSize: theme.fontSize.sm, color: theme.colors.textSub, marginTop: theme.sp(1.5), marginBottom: theme.sp(4) },
  sheetGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: theme.sp(3) },
  sheetOpt: { width: '46%', flexDirection: 'row', alignItems: 'center', gap: theme.sp(2),
    padding: theme.sp(3), borderRadius: theme.radius.sm,
    backgroundColor: 'rgba(255,255,255,0.09)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.18)' },
  sheetOptOn: { borderColor: '#F0C46E', backgroundColor: 'rgba(240,196,110,0.14)' },
  sheetNm: { flex: 1, fontSize: theme.fontSize.body, color: theme.colors.textSub },
  sheetNmOn: { color: '#F0C46E', fontWeight: theme.weight.semibold },
  sheetCk: { color: '#F0C46E', fontSize: theme.fontSize.body, fontWeight: theme.weight.semibold },
  sheetClose: { marginTop: theme.sp(5), height: theme.sp(11), borderRadius: theme.radius.sm,
    backgroundColor: 'rgba(255,255,255,0.12)', alignItems: 'center', justifyContent: 'center' },
  sheetCloseTx: { fontSize: theme.fontSize.body, color: theme.colors.textWhite },
});
