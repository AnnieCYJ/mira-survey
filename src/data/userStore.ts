/**
 * userStore —— 账户登录态 + 用户基础资料
 * ---------------------------------------------------------------------------
 * ★ 2026-12-11：账号体系上云（Cloudflare Workers + D1）。
 *
 *   之前是本地 mock（expo-file-system KV，明文密码，卸载即丢、换设备不同步）。
 *   现在权威数据在云端 `data.lunamiraring.com/v1/account/*`：
 *     - 密码 PBKDF2 哈希，库里不存明文；token 只存 sha256。
 *     - 本地 KV 退化为「离线镜像」：无网络时用最后一次成功的会话继续用。
 *
 *   ★ 对外 API（register / login / completeOnboarding / completeRingSetup /
 *     signOut / loadSession / getCachedSession / onSessionChange）签名完全不变，
 *     所有调用方（LoginScreen / TodayScreen / CalmWaveHome / InsightScreen ...）零改动。
 *
 *   ★ 老账号迁移（seed）：本机 mira_accounts_v1 里若有旧 mock 账号，登录时云端
 *     若报「账号不存在」，自动把本地账号 + 档案迁移上云再登录，用户无感。
 */
import { getItem, setItem } from '../utils/prefs';
import { BACKEND_BASE_URL } from '../config';
import { familyStore } from './familyStore';

export type Gender = 'female' | 'male' | 'undisclosed';
export type SleepHabit = 'early' | 'late' | 'irregular';
export type ExerciseHabit = 'rare' | 'weekly12' | 'weekly3plus';
export type WorkRhythm = 'sedentary' | 'active' | 'highintensity';

export interface UserAccount {
  phone: string;
  accountName: string;
}

export interface PeriodInfo {
  /** 最近一次生理期开始日期（ISO YYYY-MM-DD） */
  lastStart?: string;
  /** 最近一次生理期结束日期（ISO YYYY-MM-DD） */
  lastEnd?: string;
  /** 周期是否规律 */
  regular?: boolean;
  /** 平均周期天数（默认 28） */
  cycleDays?: number;
}

export interface UserProfile {
  gender?: Gender;
  age?: number;
  height?: number; // cm
  weight?: number; // kg
  sleepHabit?: SleepHabit;
  exerciseHabit?: ExerciseHabit;
  workRhythm?: WorkRhythm;
  /** 女性专属：最近一次生理期与周期信息（Onboarding 选「女」后追问采集） */
  period?: PeriodInfo;
}

export interface UserSession {
  loggedIn: boolean;
  onboardingDone: boolean;
  /** ★ 2026-11-07：首次进入在「AI 对话」与「主界面」之间插入「连接戒指」引导页，
   *  本标记记录该页是否已完成（连接成功或用户选择稍后连接）。true 后不再弹该页。 */
  ringSetupDone?: boolean;
  account?: UserAccount;
  profile?: UserProfile;
}

interface AccountRecord {
  accountName: string;
  password: string;
}

const SESSION_KEY = 'mira_user_session_v1';
const ACCOUNTS_KEY = 'mira_accounts_v1';
const TOKEN_KEY = 'mira_auth_token_v1';

/** 演示验证码（无短信后端，仅 MVP 占位；真实环境由服务端下发）。 */
export const DEMO_CODE = '123456';

/** 单次云端请求超时：网络差时不等到 10s 才回退本地镜像。 */
const API_TIMEOUT_MS = 6000;

// ── 会话变更通知（供 AuthGate 在 signOut / 等操作后即时回落登录页）─────────────
type Listener = () => void;
const listeners = new Set<Listener>();
export function onSessionChange(fn: Listener): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}
function emitSessionChange() {
  listeners.forEach((l) => l());
}

/** 会话内存缓存：渲染层同步读取（getItem 异步，无法在 render 里 await）。 */
let sessionCache: UserSession = { loggedIn: false, onboardingDone: false };
let authToken = '';

/** 同步读取最近一次加载到的会话（未加载过则返回未登录态）。 */
export function getCachedSession(): UserSession {
  return sessionCache;
}

// ── 本地镜像读写 ────────────────────────────────────────────────────────────
async function loadLocalSession(): Promise<UserSession> {
  const raw = await getItem(SESSION_KEY);
  if (!raw) return { loggedIn: false, onboardingDone: false };
  try {
    const p = JSON.parse(raw);
    return {
      loggedIn: !!p.loggedIn,
      onboardingDone: !!p.onboardingDone,
      ringSetupDone: !!p.ringSetupDone,
      account: p.account,
      profile: p.profile,
    };
  } catch {
    return { loggedIn: false, onboardingDone: false };
  }
}

async function saveLocalSession(s: UserSession): Promise<void> {
  sessionCache = s;
  await setItem(SESSION_KEY, JSON.stringify(s));
}

async function loadAccounts(): Promise<Record<string, AccountRecord>> {
  const raw = await getItem(ACCOUNTS_KEY);
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch {
    return {};
  }
}

async function saveAccounts(a: Record<string, AccountRecord>): Promise<void> {
  await setItem(ACCOUNTS_KEY, JSON.stringify(a));
}

// ── 云端请求 ────────────────────────────────────────────────────────────────
interface CloudResult {
  ok?: boolean;
  error?: string;
  token?: string;
  session?: UserSession;
}

const NETWORK_ERR = '__NETWORK_UNAVAILABLE__';

async function cloud(route: string, body?: Record<string, unknown>): Promise<CloudResult> {
  const base = BACKEND_BASE_URL.replace(/\/$/, '');
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (authToken) headers.Authorization = `Bearer ${authToken}`;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), API_TIMEOUT_MS);
  try {
    const res = await fetch(`${base}/v1/account/${route}`, {
      method: 'POST',
      headers,
      body: body ? JSON.stringify(body) : undefined,
      signal: ctrl.signal,
    });
    return (await res.json()) as CloudResult;
  } catch {
    // 网络不可达 / 超时：由调用方决定是否回退本地镜像。
    return { error: NETWORK_ERR };
  } finally {
    clearTimeout(timer);
  }
}

function applyCloudSession(r: CloudResult): UserSession | null {
  if (!r.ok || !r.session) return null;
  if (r.token) {
    authToken = r.token;
    void setItem(TOKEN_KEY, authToken);
  }
  return r.session;
}

/** 把云端会话落到本地镜像（离线可用）+ 内存缓存。 */
async function commitSession(s: UserSession): Promise<void> {
  await saveLocalSession(s);
  emitSessionChange();
  // 账户页/首页头像显示的用户名来自 familyStore 的「本人」条目（历史写死 Kristina）。
  // 会话一落地就用云端 accountName 覆盖它 —— 用户注册填的名字终于显示出来。
  if (s.account?.accountName) {
    familyStore.syncSelfIdentity(s.account.accountName);
  }
}

// ── 对外 API（签名不变，调用方零改动）───────────────────────────────────────
export const userStore = {
  /**
   * 启动时加载会话：先给本地镜像（秒开），再向云端 /me 拉最新；
   * 云端成功则覆盖镜像（跨设备同步档案/进度），失败则保留镜像离线使用。
   */
  async loadSession(): Promise<UserSession> {
    const local = await loadLocalSession();
    if (!authToken) authToken = (await getItem(TOKEN_KEY)) || '';
    sessionCache = local; // 先同步可见，避免首屏空档
    if (!local.loggedIn || !authToken) return local;
    const r = await cloud('me');
    const fresh = applyCloudSession(r);
    if (fresh) {
      await commitSession(fresh);
      return fresh;
    }
    // token 过期但本地还有镜像：保留只读会话，等用户主动登录时再刷新。
    return local;
  },

  /**
   * 注册：写云端 users 表并返回 token。成功同时写本地镜像 + 账号表。
   * 返回错误文案（null = 成功）。
   */
  async register(phone: string, accountName: string, password: string): Promise<string | null> {
    const r = await cloud('register', { phone, accountName, password });
    if (r.error === NETWORK_ERR) return '网络连接不可用，请稍后重试';
    if (r.error) return r.error;
    const s = applyCloudSession(r);
    if (!s) return '注册失败，请重试';
    const accounts = await loadAccounts();
    accounts[phone] = { accountName, password };
    await saveAccounts(accounts);
    await commitSession(s);
    return null;
  },

  /**
   * 登录：云端校验密码。云端报「账号不存在」且本机有旧 mock 账号 → 自动 seed 迁移后登录。
   * 同一手机号沿用云端档案/进度；换账号回到首次流程。
   */
  async login(phone: string, password: string): Promise<string | null> {
    if (!authToken) authToken = (await getItem(TOKEN_KEY)) || '';
    let r = await cloud('login', { phone, password });

    // 老账号无缝迁移：云端没有，但本机 mock 账号表里有 → 迁移上去。
    if (r.error === '账号不存在，请先注册') {
      const accounts = await loadAccounts();
      const rec = accounts[phone];
      if (rec && rec.password === password) {
        const local = await loadLocalSession();
        const same = local.account?.phone === phone;
        r = await cloud('seed', {
          phone,
          accountName: rec.accountName,
          password,
          profile: same ? local.profile || {} : {},
          onboardingDone: same && local.onboardingDone,
          ringSetupDone: same && !!local.ringSetupDone,
        });
      }
    }

    if (r.error === NETWORK_ERR) {
      // 离线兜底：本机有该账号且密码一致时允许本地登录（镜像继续可用）。
      const accounts = await loadAccounts();
      const rec = accounts[phone];
      if (rec && rec.password === password) {
        const local = await loadLocalSession();
        const same = local.account?.phone === phone;
        await commitSession({
          ...(same ? local : { ...local, onboardingDone: false, ringSetupDone: false, profile: {} }),
          loggedIn: true,
          account: { phone, accountName: rec.accountName },
        });
        return null;
      }
      return '网络连接不可用，请稍后重试';
    }
    if (r.error) return r.error;
    const s = applyCloudSession(r);
    if (!s) return '登录失败，请重试';
    await commitSession(s);
    return null;
  },

  /** 首次资料收集完成：标记 onboardingDone 并写入 profile（云端 + 本地镜像）。 */
  async completeOnboarding(profile: UserProfile): Promise<void> {
    const prev = sessionCache.loggedIn ? sessionCache : await loadLocalSession();
    const next: UserSession = {
      ...prev,
      onboardingDone: true,
      profile: { ...(prev.profile || {}), ...profile },
    };
    await commitSession(next); // 本地先落，UI 立即响应
    if (authToken) void cloud('profile', { profile: next.profile, onboardingDone: true });
  },

  /** 「连接戒指」引导完成：标记 ringSetupDone=true，之后 AuthGate 不再弹该页。 */
  async completeRingSetup(): Promise<void> {
    const prev = sessionCache.loggedIn ? sessionCache : await loadLocalSession();
    const next: UserSession = { ...prev, ringSetupDone: true };
    await commitSession(next);
    if (authToken) void cloud('profile', { ringSetupDone: true });
  },

  /** 退出登录：撤销云端 token，清登录态但保留资料（重新登录直达主页）。 */
  async signOut(): Promise<void> {
    if (authToken) {
      void cloud('logout');
      authToken = '';
      void setItem(TOKEN_KEY, '');
    }
    const prev = sessionCache.loggedIn ? sessionCache : await loadLocalSession();
    await commitSession({ ...prev, loggedIn: false });
  },

  /** 调试用：清空全部（账号 + 会话 + token），回到首次启动。 */
  async resetAll(): Promise<void> {
    await saveAccounts({});
    authToken = '';
    await setItem(TOKEN_KEY, '');
    await commitSession({ loggedIn: false, onboardingDone: false, ringSetupDone: false });
  },
};

// 字段标签（供 UI 复用）
export const GENDER_LABEL: Record<Gender, string> = {
  female: '女',
  male: '男',
  undisclosed: '不愿透露',
};
export const SLEEP_LABEL: Record<SleepHabit, string> = {
  early: '早睡早起',
  late: '经常熬夜',
  irregular: '作息不规律',
};
export const EXERCISE_LABEL: Record<ExerciseHabit, string> = {
  rare: '很少运动',
  weekly12: '每周 1–2 次',
  weekly3plus: '每周 3 次以上',
};
export const WORK_LABEL: Record<WorkRhythm, string> = {
  sedentary: '久坐办公',
  active: '经常走动',
  highintensity: '高强度奔波',
};
