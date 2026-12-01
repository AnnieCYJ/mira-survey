/**
 * AI 冥想引擎 —— 单例，独立于页面存在（摇一摇在息屏/任意页面都能触发）。
 *
 *   职责：
 *   1. 本地规则推荐：读 RingBle 当前 HR / HRV / 情绪标签 + 时段 → 选一个冥想预设；
 *   2. 播放编排：expo-av 循环播放 + 30 分钟定时自动停止 + 摇一摇/手动停止；
 *   3. 摇一摇策略（★ 2026-12-01 用户拍板「先关掉摇一摇打开，实现摇一摇关闭」）：
 *      设置页开关开启后，RingGesture shake 事件经 6s 去抖调 handleShake() ——
 *      只有正在播放时才停止；空闲摇一摇明确不启动任何冥想。
 *      决策逻辑抽在 shakePolicy.js（纯函数，Node 可单测）。
 *   4. 语音引导：预生成人声引导轨 + 环境音床。
 *
 *   设计约束（与用户对齐）：全本地、无后端、不实时生成音频（预置素材循环）。
 */
import { Audio } from 'expo-av';
import { NativeModules } from 'react-native';
import { RingBle } from '../ble/RingBleManager';
import * as prefs from '../utils/prefs';
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { decideShakeAction } = require('./shakePolicy') as {
  decideShakeAction: (p: {
    playing: boolean; enabled: boolean; now: number; lastShakeAt: number; debounceMs?: number;
  }) => 'debounced' | 'disabled' | 'stop' | 'idle';
};

// ── 开关键（设置页「摇一摇控制冥想」）──
const SWITCH_KEY = 'shake_meditation_enabled';
// ★ 2026-11-30（用户「引导人声都一样」）：引导课音色选择 —— 每个音色是一条完整预生成引导轨
const GUIDED_VOICE_KEY = 'meditate_guided_voice';

/** 引导课音色（可商用：Edge-TTS 试听包，商用前切 Azure 授权通道）。
 * ★ 2026-11-30（用户反馈 Kokoro 小贝有东北口音）：移除小贝，默认 = 晓晓。 */
export const GUIDED_VOICES: { id: string; label: string; note: string }[] = [
  { id: 'edge_xiaoxiao', label: '晓晓 · 自然女声', note: '微软音色（试用）' },
  { id: 'edge_yunxi', label: '云希 · 沉稳男声', note: '微软音色（试用）' },
];
const GUIDED_TRACKS: Record<string, number> = {
  edge_xiaoxiao: require('../assets/meditation/guided_breath_xiaoxiao.mp3'),
  edge_yunxi: require('../assets/meditation/guided_breath_yunxi.mp3'),
};
// ★ 选中即试听：每个音色一段 4.5s 人声样本（从各引导轨截取），点选立刻听到差异
const GUIDED_PREVIEWS: Record<string, number> = {
  edge_xiaoxiao: require('../assets/meditation/preview_xiaoxiao.mp3'),
  edge_yunxi: require('../assets/meditation/preview_yunxi.mp3'),
};

// ── 播放参数 ──
const FADE_IN_MS = 3000;
const FADE_OUT_MS = 4000;      // 手动/摇一摇停止的淡出
const AUTO_STOP_MIN = 30;      // 30 分钟自动淡出
// ★ 2026-11-30 真机实锤：一轮摇动固件会连发多个 TAKEPHOTO_CAN，实测可拖 3-4s+
//   （15:35:46.9 首事件 → 15:35:49.8 尾事件）。2s 去抖挡不住同轮尾波 →
//   「刚开始 3 秒就被同一轮摇动关掉」。放宽到 6s。
const SHAKE_DEBOUNCE_MS = 6000;

// ── 语音引导 ──
// ★ 2026-11-30（用户「人声和环境音混在一起」）：专业混音口径 —— 环境音是垫底床，
//   常驻音量 0.4（不是 1.0），说话时再压到 0.12；人声永远浮在最上面。
const BED_VOLUME = 0.7;   // ★ 音床响度：素材已提至 -23dB，播放端 0.7 保证手机扬声器可闻

export interface AIMeditatePreset {
  id: string;
  name: string;
  /** 一句话说明（卡片副标题） */
  desc: string;
  /** 素材来源标注（开源致谢口径） */
  source: string;
  /** require() 音频资源（环境音床，循环） */
  uri: number;
  /** ★ 人声引导轨（Kokoro 预生成 mp3，播一遍不循环；结束时环境音床继续） */
  voiceTrack?: number;
  /** 匹配规则：字段全为可选，按数组顺序第一条命中即用；都 miss → fallback */
  match?: {
    hrvLt?: number;        // HRV 低于该值
    hrGt?: number;         // 心率高于该值
    /** 时段闭开区间 [startHour, endHour)，支持跨午夜如 [21, 6] */
    hours?: [number, number];
    /** 情绪标签（RingState.emotion.emotionLabel） */
    emotion?: string;
  };
}

/**
 * ★ 2026-11-30（用户给的「8 种冥想」 taxonomy + 「背景要音波不要沙沙声」）：
 *   预设改为「类型优先」：环境音床全部换成纯音叠加的音波（drone，零嘶嘶声），
 *   专业人声引导用 Kokoro TTS（Apache-2.0 可商用）离线预生成打包。
 *   v1 类型：引导冥想（新人/难入静，P0）+ 音波床三类；正念/慈悲/数息等类型按 roadmap 扩。
 */
export const AI_MEDITATE_PRESETS: AIMeditatePreset[] = [
  {
    id: 'guided_breath',
    name: '引导冥想 · 呼吸放松',
    desc: '适合：新手 · 难入静 · 需要陪伴感。跟人声以 4-2-6 节奏呼吸，几分钟沉下来。',
    source: '人声引导 · 可商用音色 · Om 音波床',
    uri: require('../assets/meditation/drone_om.wav'),
    voiceTrack: GUIDED_TRACKS.edge_xiaoxiao, // 实际播放按用户选择的音色（见 guidedTrackFor）；默认晓晓
  },
  {
    id: 'drone_calm',
    name: '音波平复 · 心率回落',
    desc: '适合：心率偏高 · 身体紧绷。低频音波垫底，把呼吸放长。',
    source: 'Om 音波 · 自制合成（可商用）',
    uri: require('../assets/meditation/drone_om.wav'),
    match: { hrGt: 85 },
  },
  {
    id: 'drone_sleep',
    name: '音波助眠 · 夜间',
    desc: '适合：睡前 · 大脑停不下来。更沉的低频音波，盖过杂念。',
    source: '深层音波 · 自制合成（可商用）',
    uri: require('../assets/meditation/drone_deep.wav'),
    match: { hours: [21, 6] }, // 21:00-06:00 跨午夜
  },
  {
    id: 'drone_focus',
    name: '音波舒缓 · 午后',
    desc: '适合：午后低谷 · 注意力涣散。温和音波把注意力拉回来。',
    source: '暖垫音波 · 自制合成（可商用）',
    uri: require('../assets/meditation/drone_pad.wav'),
    match: { hours: [13, 17] },
  },
  {
    id: 'drone_default',
    name: '音波平衡 · 日常',
    desc: '适合：状态平稳的日常。纯音波帮你稳住注意力。',
    source: '暖垫音波 · 自制合成（可商用）',
    uri: require('../assets/meditation/drone_pad.wav'),
  },
];

export interface AIMeditateSnapshot {
  hr: number | null;
  hrv: number | null;
  hour: number;
  emotionLabel: string | null;
}

export interface AIMeditateRecommendation {
  preset: AIMeditatePreset;
  /** 推荐理由（给用户看的一句话，含数据依据） */
  reason: string;
  snapshot: AIMeditateSnapshot;
}

export interface AIMeditateStatus {
  playing: boolean;
  preset: AIMeditatePreset | null;
  startedAt: number | null;
  /** 触发来源：shake=摇一摇 / manual=页面手动 */
  trigger: 'shake' | 'manual' | null;
  /** 最近一次摇一摇被忽略的原因（开关未开等），供页面提示 */
  lastShakeNote: string | null;
}

function inHours(hour: number, range: [number, number]): boolean {
  const [s, e] = range;
  return s <= e ? hour >= s && hour < e : hour >= s || hour < e; // 跨午夜
}

// ★ 2026-12-01（敲击判定 0 事件 + 用户「摇一摇容易误触」）：
//   手势监听改为「按需开启」（方案文档 S1/P0）：start 成功 → 打开摇一摇通道；
//   stop/失败清理 → 关闭。平时不监听，空闲摇一摇不可能误触。
const VeepooNative: any = (NativeModules as any)?.VeepooRing ?? null;
function armGestureChannel() {
  try { VeepooNative?.openCameraGesture?.()?.then?.((ok: boolean) => console.log(`[AIMeditate] gesture channel open=${ok}`)); } catch { /* 老包无此方法 */ }
}
function disarmGestureChannel() {
  try { VeepooNative?.closeCameraGesture?.()?.then?.((ok: boolean) => console.log(`[AIMeditate] gesture channel closed=${ok}`)); } catch { /* 老包无此方法 */ }
}

function takeSnapshot(): AIMeditateSnapshot {
  const st = RingBle.getState();
  return {
    hr: st.metrics?.hr ?? null,
    hrv: st.metrics?.hrv ?? null,
    hour: new Date().getHours(),
    emotionLabel: st.emotion?.emotionLabel ?? null,
  };
}

function recommend(snapshot: AIMeditateSnapshot): AIMeditateRecommendation {
  let hit: AIMeditatePreset = AI_MEDITATE_PRESETS[AI_MEDITATE_PRESETS.length - 1]; // fallback 白噪
  for (const p of AI_MEDITATE_PRESETS) {
    const m = p.match;
    if (!m) continue;
    if (m.hrvLt != null && (snapshot.hrv == null || snapshot.hrv >= m.hrvLt)) continue;
    if (m.hrGt != null && (snapshot.hr == null || snapshot.hr <= m.hrGt)) continue;
    if (m.hours && !inHours(snapshot.hour, m.hours)) continue;
    if (m.emotion && snapshot.emotionLabel !== m.emotion) continue;
    hit = p;
    break;
  }
  // 理由文案：有数据给数据，没数据给时段
  const parts: string[] = [];
  if (snapshot.hrv != null) parts.push(`HRV ${snapshot.hrv}ms`);
  if (snapshot.hr != null) parts.push(`心率 ${snapshot.hr}`);
  if (parts.length === 0) parts.push(snapshot.hour >= 21 || snapshot.hour < 6 ? '夜间时段' : '当前时段');
  return { preset: hit, reason: `根据你的 ${parts.join(' · ')}，为你选了「${hit.name}」`, snapshot };
}

class AIMeditateEngineImpl {
  private sound: Audio.Sound | null = null;
  /** 人声引导轨（Kokoro 预生成，播一遍即止；与环境音床并行） */
  private guidedSound: Audio.Sound | null = null;
  private playingPreset: AIMeditatePreset | null = null;
  private startedAt: number | null = null;
  private trigger: 'shake' | 'manual' | null = null;
  private lastShakeAt = 0;
  private lastShakeNote: string | null = null;
  private autoTimer: ReturnType<typeof setTimeout> | null = null;
  private fadeTimer: ReturnType<typeof setInterval> | null = null;
  private enabledCache: boolean | null = null;
  private guidedVoiceCache: string | null | undefined = undefined;
  private listeners = new Set<(s: AIMeditateStatus) => void>();

  // ── 引导课音色选择 ──
  private previewSound: Audio.Sound | null = null;
  /** 选中即试听：播 4.5s 人声样本，播完自动卸载 */
  async playVoicePreview(id: string): Promise<void> {
    const res = GUIDED_PREVIEWS[id];
    if (!res) return;
    if (this.previewSound) {
      await this.previewSound.stopAsync().catch(() => {});
      await this.previewSound.unloadAsync().catch(() => {});
      this.previewSound = null;
    }
    try {
      const { sound } = await Audio.Sound.createAsync(
        res as any,
        { shouldPlay: true, volume: this.playingPreset ? 0.9 : 1 },
        (st: any) => {
          if (st?.didJustFinish) { void sound.unloadAsync().catch(() => {}); if (this.previewSound === sound) this.previewSound = null; }
        },
      );
      this.previewSound = sound;
      console.log('[AIMeditate] preview playing: %s', id);
    } catch (e) { console.log('[AIMeditate] preview failed', e); }
  }
  async setGuidedVoice(id: string): Promise<void> {
    this.guidedVoiceCache = id;
    await prefs.setItem(GUIDED_VOICE_KEY, id);
    console.log('[AIMeditate] guided voice selected: %s', id);
    // ★ 播放中选音色 → 热切换人声轨（用户预期：选完立刻变声，不用停止重开）
    if (this.playingPreset?.voiceTrack && this.guidedSound) {
      const old = this.guidedSound;
      this.guidedSound = null;
      try {
        const res = GUIDED_TRACKS[id] ?? this.playingPreset.voiceTrack;
        const { sound: guided } = await Audio.Sound.createAsync(
          res as any,
          { shouldPlay: true, volume: 1 },
          (st: any) => {
            if (st?.didJustFinish) { void guided.unloadAsync().catch(() => {}); if (this.guidedSound === guided) this.guidedSound = null; }
          },
        );
        await old.stopAsync().catch(() => {});
        await old.unloadAsync().catch(() => {});
        this.guidedSound = guided;
        console.log('[AIMeditate] guided voice hot-swapped to %s', id);
      } catch (e) {
        this.guidedSound = old; // 新轨加载失败 → 回退旧轨，别让人声断掉
        console.log('[AIMeditate] hot-swap failed, keep old voice', e);
      }
    }
  }
  async getGuidedVoice(): Promise<string> {
    if (this.guidedVoiceCache != null) return this.guidedVoiceCache;
    const v = await prefs.getItem(GUIDED_VOICE_KEY);
    this.guidedVoiceCache = GUIDED_TRACKS[v ?? ''] ? v! : GUIDED_VOICES[0].id;
    return this.guidedVoiceCache;
  }
  /** 当前音色的引导轨资源；trigger='shake' 时即使纯音波 preset 也返回引导轨（用户要求摇一摇必带语音） */
  async guidedTrackFor(preset: AIMeditatePreset, trigger?: 'shake' | 'manual' | null): Promise<number | undefined> {
    const id = await this.getGuidedVoice();
    const track = GUIDED_TRACKS[id] ?? preset.voiceTrack;
    if (trigger === 'shake' && !track) {
      const fallback = GUIDED_TRACKS[GUIDED_VOICES[0].id] ?? GUIDED_TRACKS['edge_xiaoxiao'];
      console.log('[AIMeditate] shake forces guided voice=%s → track res=%d', id, fallback);
      return fallback;
    }
    console.log('[AIMeditate] guided voice=%s → track res=%d', id, track ?? -1);
    return track;
  }

  // ── 开关 ──
  async setEnabled(v: boolean): Promise<void> {
    this.enabledCache = v;
    await prefs.setItem(SWITCH_KEY, v ? '1' : '0');
    // 关闭开关时若在播，顺手停掉（用户明确关掉手势，别留一个没法摇停的播放）
    if (!v && this.playingPreset) await this.stop(FADE_OUT_MS);
    this.notify();
  }
  async isEnabled(): Promise<boolean> {
    if (this.enabledCache != null) return this.enabledCache;
    const v = await prefs.getItem(SWITCH_KEY);
    this.enabledCache = v === '1';
    return this.enabledCache;
  }

  // ── 推荐 ──
  recommendNow(): AIMeditateRecommendation {
    return recommend(takeSnapshot());
  }

  // ── 播放编排 ──
  async start(rec?: AIMeditateRecommendation, trigger: 'shake' | 'manual' = 'manual'): Promise<void> {
    const r = rec ?? this.recommendNow();
    if (this.playingPreset) await this.stop(1200); // 换曲：快淡出再开新的
    try {
      await Audio.setAudioModeAsync({
        playsInSilentModeIOS: true,
        // ★ Android 锁屏/后台持续播放：expo-av 的键是 staysActiveInBackground（AVManager.java 读这个）；
        //   shouldPlayInBackground 是 Android WebView/视频用的，对音频无效。
        staysActiveInBackground: true,
        interruptionModeAndroid: 'DoNotMix',
      } as any);
      const { sound } = await Audio.Sound.createAsync(
        r.preset.uri as any, // ★ require() 数字资源 ID 直接传（包 {uri} 或 String() 都会导致加载失败）
        // ★ 2026-11-30 摇一摇无声根因（audio_flinger 实锤）：Android 上播放中 setStatusAsync({volume})
        //   不生效（track 音量全程 -inf），初始 volume:0 会导致永久静音；试听轨初始 volume:1 则正常发声。
        //   → 初始音量直接给 BED_VOLUME，放弃 setStatusAsync 渐入/渐出。
        { isLooping: true, volume: BED_VOLUME, shouldPlay: true },
      );
      this.sound = sound;
      this.playingPreset = r.preset;
      this.startedAt = Date.now();
      this.trigger = trigger;
      this.armAutoStop();
      // ★ 人声引导轨：预生成（播一遍不循环，播完音床继续）；音色走用户选择；有引导轨就不再叠加系统 TTS
      //   ★ 2026-11-30（用户「摇了以后只有嗡嗡声没有语音」）：摇一摇始终叠加人声引导——
      //   即便数据命中纯音波 preset，也把引导人声垫上去（人声播完音床继续）；页面手动选音波类型才纯音波。
      const guidedRes = await this.guidedTrackFor(r.preset, trigger);
      if (guidedRes) {
        try {
          const { sound: guided } = await Audio.Sound.createAsync(
            guidedRes as any,
            { shouldPlay: true, volume: 1 },
            (st: any) => {
              if (st?.didJustFinish) { void guided.unloadAsync().catch(() => {}); if (this.guidedSound === guided) this.guidedSound = null; }
            },
          );
          this.guidedSound = guided;
        } catch (e) { console.log('[AIMeditate] guided track failed', e); }
      }
      // ★ 2026-11-30（用户「生硬的声音老出现」）：纯音波类型不再叠加系统 TTS 念引导词——
      //   系统合成语音生硬，专业口径 = 人声引导只在「引导冥想」类型（预生成轨），其余纯音波。
      this.notify();
      console.log(`[AIMeditate] start preset=${r.preset.id} trigger=${trigger} rec=${r.reason}`);
      armGestureChannel(); // 播放中才监听摇一摇（误触治理 S1）
    } catch (e) {
      console.log('[AIMeditate] start failed', e);
      this.cleanup();
    }
  }

  async stop(fadeMs: number = FADE_OUT_MS): Promise<void> {
    if (!this.sound) { this.cleanup(); return; }
    this.clearAutoStop();
    const s = this.sound;
    this.sound = null;
    this.playingPreset = null;
    this.startedAt = null;
    this.trigger = null;
    this.notify();
    // ★ 2026-11-30：setStatusAsync({volume}) 在 Android 无效（见 start 内注释），渐出静音不可用 → 直接停
    try {
      if (this.guidedSound) { await this.guidedSound.stopAsync().catch(() => {}); await this.guidedSound.unloadAsync().catch(() => {}); this.guidedSound = null; }
      await s.stopAsync().catch(() => {});
      await s.unloadAsync().catch(() => {});
    } catch { /* 已卸载 */ }
    console.log(`[AIMeditate] stopped (${fadeMs}ms)`);
    disarmGestureChannel(); // 停止即关监听（误触治理 S1）
  }

  getStatus(): AIMeditateStatus {
    return {
      playing: !!this.playingPreset,
      preset: this.playingPreset,
      startedAt: this.startedAt,
      trigger: this.trigger,
      lastShakeNote: this.lastShakeNote,
    };
  }

  subscribe(cb: (s: AIMeditateStatus) => void): () => void {
    this.listeners.add(cb);
    cb(this.getStatus());
    return () => this.listeners.delete(cb);
  }

  private notify() {
    const s = this.getStatus();
    this.listeners.forEach((cb) => { try { cb(s); } catch {} });
  }

  /**
   * 摇一摇入口（RingGesture 事件驱动）。
   * ★ 2026-12-01：只停不启 —— 空闲摇一摇不再推荐/开始冥想，避免误触出声。
   * 返回动作字符串，便于真机日志与自动化验收断言。
   */
  async handleShake(): Promise<string> {
    const now = Date.now();
    const prevShakeAt = this.lastShakeAt;
    this.lastShakeAt = now; // 与原逻辑一致：先落时间戳，再判定（尾波不会滚到下一轮）

    const enabled = await this.isEnabled();
    const action = decideShakeAction({
      playing: !!this.playingPreset, enabled, now, lastShakeAt: prevShakeAt,
      debounceMs: SHAKE_DEBOUNCE_MS,
    });
    // 用拼好的整串日志（Android logcat 对 console.log('%s',arg) 会保留格式符，脚本难断言）
    console.log(`[AIMeditate] shake action=${action} playing=${!!this.playingPreset} enabled=${enabled} since=${prevShakeAt ? now - prevShakeAt : -1}ms`);

    if (action === 'disabled') {
      this.lastShakeNote = '摇一摇停止冥想未开启（设置页可打开）';
      this.notify();
      return 'disabled';
    }
    if (action === 'debounced') return 'debounced';
    if (action === 'idle') {
      // 明确不启动：只记一句日志，不出声、不建音轨、不弹页面
      this.lastShakeNote = '当前没有播放中的冥想';
      this.notify();
      return 'idle';
    }
    this.lastShakeNote = null;
    console.log('[AIMeditate] shake → stop');
    await this.stop(FADE_OUT_MS);
    return 'stopped';
  }

  // ── 内部 ──
  // ★ 2026-11-30：startFade/fadeSound 已删除——Android 上播放中 setStatusAsync({volume}) 无效，
  //   渐入/渐出形同虚设（track 全程 -inf 静音）。音量只在 createAsync 初始参数里设置。

  private armAutoStop() {
    this.clearAutoStop();
    this.autoTimer = setTimeout(() => {
      console.log('[AIMeditate] 30min 到点自动淡出');
      void this.stop(10000); // 自然到点：10s 长淡出
    }, AUTO_STOP_MIN * 60 * 1000);
  }
  private clearAutoStop() {
    if (this.autoTimer) { clearTimeout(this.autoTimer); this.autoTimer = null; }
    if (this.fadeTimer) { clearInterval(this.fadeTimer); this.fadeTimer = null; }
  }

  private cleanup() {
    this.clearAutoStop();
    disarmGestureChannel(); // 异常路径同样关监听，避免无人播放时通道常开
    if (this.guidedSound) { void this.guidedSound.unloadAsync().catch(() => {}); this.guidedSound = null; }
    this.sound = null;
    this.playingPreset = null;
    this.startedAt = null;
    this.trigger = null;
    this.notify();
  }
}

export const AIMeditate = new AIMeditateEngineImpl();
