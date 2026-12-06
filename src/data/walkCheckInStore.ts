/**
 * walkCheckInStore —— 运动盲盒「目的地打卡」记录（2026-12-06，用户反馈）。
 *
 * 玩法（用户原话）：
 *   「到了目的地其实有一个打卡的这么一个东西可以加上，比方说拍照拍照上传，
 *     然后那个可以看到那个比方说的啊可以记个笔记然后已经来这儿打卡之类的，
 *     然后注意做个做个那个日历，可以点击看到每一天他都在哪打了卡。」
 *   参考日本 App（Dokoka）的到访记录：一张照片 + 一句话 + 日历上可回看。
 *
 * 口径（品牌铁律）：只记录「你来过这里」（地点/照片/笔记/距离/用时），
 *   不做评分、不做认知反馈、不做疗愈/诊断表述。
 *
 * 存储：documentDirectory/walkCheckIns.json（只存本机）。
 *   图片只存文件名，读取时按当前 documentDirectory 重建 URI —— 容器迁移/重装后绝对路径会变，
 *   和 FoodScan 的 rowToLog.resolvePhotoUri 同一套口径。
 */
import * as FileSystem from 'expo-file-system';

const FILE = `${FileSystem.documentDirectory ?? ''}walkCheckIns.json`;
/** 打卡照片落在 documentDirectory/walkCheckins/ 下，库里只存文件名 */
export const WALK_CHECKIN_PHOTO_DIR = `${FileSystem.documentDirectory ?? ''}walkCheckins/`;

export interface WalkCheckIn {
  id: string;
  /** 打卡时刻（ms） */
  atMs: number;
  /** 本地日期 YYYY-MM-DD（日历按它归档） */
  dateKey: string;
  /** 目的地名称 */
  place: string;
  address?: string;
  /** 用户写的笔记（可空） */
  note: string;
  /** 照片文件名（不含目录）；读取用 photoUriOf 重建 */
  photoName?: string;
  lat: number;
  lon: number;
  /** 这一程走了多远（米） */
  distanceM: number;
  elapsedSec: number;
  /** 是否往返环线 */
  loop: boolean;
}

type Listener = () => void;
const listeners = new Set<Listener>();
let cached: WalkCheckIn[] | null = null;
let writeChain: Promise<void> = Promise.resolve();

/** 本地时区的 YYYY-MM-DD（不用 toISOString——那是 UTC，跨时区会错一天） */
export function walkDayKeyOf(ts: number): string {
  const d = new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function notify() {
  for (const fn of listeners) { try { fn(); } catch { /* 单监听异常不影响其它 */ } }
}

/** 照片文件名 → 可显示 URI（只存文件名，路径按当前容器重建） */
export function photoUriOf(photoName?: string): string | null {
  if (!photoName) return null;
  if (photoName.startsWith('file:') || photoName.startsWith('/')) return photoName; // 兼容旧数据
  return `${WALK_CHECKIN_PHOTO_DIR}${photoName}`;
}

export function subscribeWalkCheckIns(fn: Listener): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

/** 同步读（首次需先 ensureWalkCheckInsLoaded）。返回按时间倒序 */
export function getWalkCheckInsSync(): WalkCheckIn[] {
  return cached ?? [];
}

export async function ensureWalkCheckInsLoaded(): Promise<void> {
  if (cached) return;
  try {
    const raw = await FileSystem.readAsStringAsync(FILE);
    const arr = JSON.parse(raw);
    cached = Array.isArray(arr) ? (arr as WalkCheckIn[]) : [];
  } catch {
    cached = [];
  }
  cached.sort((a, b) => b.atMs - a.atMs);
}

/** 持久化（串行写，避免连续打卡互相覆盖） */
function persist(): Promise<void> {
  const snapshot = JSON.stringify(cached ?? []);
  writeChain = writeChain
    .then(() => FileSystem.writeAsStringAsync(FILE, snapshot))
    .catch(() => {});
  return writeChain;
}

/** 新增一条打卡，返回它 */
export async function addWalkCheckIn(input: Omit<WalkCheckIn, 'id' | 'atMs' | 'dateKey'>): Promise<WalkCheckIn> {
  await ensureWalkCheckInsLoaded();
  const now = Date.now();
  const rec: WalkCheckIn = {
    ...input,
    id: `wc_${now}_${Math.random().toString(36).slice(2, 7)}`,
    atMs: now,
    dateKey: walkDayKeyOf(now),
  };
  cached = [rec, ...(cached ?? [])];
  notify();
  await persist();
  return rec;
}

/** 删除一条（连同照片文件） */
export async function removeWalkCheckIn(id: string): Promise<void> {
  await ensureWalkCheckInsLoaded();
  const target = (cached ?? []).find((r) => r.id === id);
  cached = (cached ?? []).filter((r) => r.id !== id);
  notify();
  await persist();
  if (target?.photoName) {
    const uri = photoUriOf(target.photoName);
    if (uri) { try { await FileSystem.deleteAsync(uri, { idempotent: true }); } catch { /* 忽略 */ } }
  }
}

/** 某一天的所有打卡（按时间倒序） */
export function checkInsOn(dateKey: string): WalkCheckIn[] {
  return (cached ?? []).filter((r) => r.dateKey === dateKey);
}

/** 所有打卡（按日期分组，倒序） */
export function checkInsByDay(): Record<string, WalkCheckIn[]> {
  const out: Record<string, WalkCheckIn[]> = {};
  for (const r of cached ?? []) {
    (out[r.dateKey] ??= []).push(r);
  }
  return out;
}

/** 保存照片：从 ImagePicker 的临时 URI 拷进沙盒，返回只含文件名的 name */
export async function saveWalkCheckInPhoto(srcUri: string): Promise<string> {
  await FileSystem.makeDirectoryAsync(WALK_CHECKIN_PHOTO_DIR, { intermediates: true }).catch(() => {});
  const name = `walk_${Date.now()}.jpg`;
  try {
    await FileSystem.copyAsync({ from: srcUri, to: `${WALK_CHECKIN_PHOTO_DIR}${name}` });
    return name;
  } catch {
    // 拷贝失败就退回原 URI（可能容器迁移后失效，但至少本次会话能显示）
    return srcUri;
  }
}
