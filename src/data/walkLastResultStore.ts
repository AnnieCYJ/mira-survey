/**
 * walkLastResultStore —— 最近一次运动盲盒结果（2026-12-06，用户反馈 FB-09）。
 *
 * 背景：用户走完回到首页，看不到「刚走的这一程」——首页只认戒指归档数据，
 * 而步行是 GPS + 戒指混合结算，没有一个跨屏可见的结果位。
 *
 * 本 store 只存**最后一次**摘要（AsyncStorage 落盘，杀进程后仍在），打印在首页 TodayScreen：
 *   · WalkBoxScreen 到达/放弃结算时 write()
 *   · TodayScreen 挂载 + 订阅拿到最新摘要，显示「刚走完的一程」小卡
 *
 * 口径（品牌铁律）：只报事实（距离/目的地/用时/是否走完），**不做评分、不做认知反馈**。
 */
// 持久化走项目统一的 utils/prefs（expo-file-system 版 KV）；本工程无 AsyncStorage 原生模块
import * as AsyncStorage from '../utils/prefs';

const KEY = 'mira.walk.lastResult.v1';

type Listener = () => void;
const listeners = new Set<Listener>();

export interface WalkLastResult {
  atMs: number;
  phase: 'arrived' | 'quit';
  distanceM: number;
  elapsedSec: number;
  /** 揭晓的目的地名称（可能还在查，空串表示未定） */
  place: string;
  /** 是否往返环线 */
  loop: boolean;
  /** 本次戒指结算指标（拿不到为 null，首页显示「—」） */
  hr: number | null;
  kcal: number | null;
}

let cached: WalkLastResult | null = null;
let loaded = false;

function notify() {
  for (const fn of listeners) { try { fn(); } catch { /* 单监听异常不影响其它 */ } }
}

/** 同步读缓存（首次需先 ensureWalkLastResultLoaded） */
export function getWalkLastResultSync(): WalkLastResult | null {
  return cached;
}

export async function ensureWalkLastResultLoaded(): Promise<void> {
  if (loaded) return;
  loaded = true;
  try {
    const raw = await AsyncStorage.getItem(KEY);
    if (raw) cached = JSON.parse(raw) as WalkLastResult;
  } catch {
    cached = null;
  }
}

export async function writeWalkLastResult(r: WalkLastResult): Promise<void> {
  cached = r;
  notify();
  try { await AsyncStorage.setItem(KEY, JSON.stringify(r)); } catch { /* 落盘失败不影响本次会话展示 */ }
}

export function clearWalkLastResult(): void {
  cached = null;
  void AsyncStorage.setItem(KEY, '').catch(() => {});
  notify();
}

export function subscribeWalkLastResult(fn: Listener): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}
