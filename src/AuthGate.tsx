/**
 * AuthGate —— 应用入口的登录门禁（在 SafeAreaProvider 内、RootStackNavigator 之前）
 * ---------------------------------------------------------------------------
 * 路由规则：
 *   · 未就绪（读取本地会话中）→ 启动页 Splash
 *   · 未登录 → LoginScreen
 *   · 已登录但未完成首次资料 → OnboardingScreen（AI 问答）
 *   · 已登录且资料完成 → RootStackNavigator（主页）
 *
 * 登录 / 资料收集由本地 userStore 驱动；接入云端账号体系后，仅 userStore 内部变化，
 * 本文件与两个 Screen 的调用方式不变。
 */
import React, { useEffect, useState } from 'react';
import { View, Text, StyleSheet, Animated, Easing, Linking } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { useFonts } from 'expo-font';
import { theme } from './theme/theme';
import { userStore, onSessionChange } from './data/userStore';
import type { UserProfile } from './data/userStore';
import LoginScreen from './screens/LoginScreen';
import OnboardingScreen from './screens/OnboardingScreen';
import RingConnectScreen from './screens/RingConnectScreen';
import RootStackNavigator from './navigation/RootStackNavigator';
import { navRef } from './navigation/navRef'; // ★ 2026-11-30：dev 深链自测导航
import { useCompletionFeedback } from './components/CompletionFeedbackProvider'; // ★ 2026-12-03 QA：反馈卡深链验证
import LowBatteryAlert from './components/LowBatteryAlert'; // ★ 2026-12-03：低电量 10%/5% 全局提醒

export default function AuthGate() {
  const qaFb = useCompletionFeedback(); // ★ 2026-12-03 QA：dev/emotion?qa=feedback 弹完成反馈卡
  const [ready, setReady] = useState(false);
  const [splashMinDone, setSplashMinDone] = useState(false);
  const [session, setSession] = useState({ loggedIn: false, onboardingDone: false, ringSetupDone: false });
  // ★ 2026-11-07（用户「Luna Mira 要手写体」）：内嵌 Caveat 手写字体。
  //   之前 fontFamily:'Bradley Hand' 是 iOS 独有字体，Android 上回落默认字体 → 手写体不生效。
  const [fontsLoaded] = useFonts({
    Caveat: require('../assets/fonts/Caveat_400Regular.ttf'),
  });

  // ★ 2026-11-04：保证手写 "Luna Mira" 启动动画每次冷启动都看得清，最短展示 2400ms
  useEffect(() => {
    const t = setTimeout(() => setSplashMinDone(true), 2400);
    return () => clearTimeout(t);
  }, []);

  useEffect(() => {
    let alive = true;
    userStore.loadSession().then((s) => {
      if (!alive) return;
      setSession({ loggedIn: s.loggedIn, onboardingDone: s.onboardingDone, ringSetupDone: !!s.ringSetupDone });
      setReady(true);
    });
    return () => {
      alive = false;
    };
  }, []);

  /* ★ 2026-12-07 临时 QA 自测开关（已验证完成翻回 false）：
     深链通道失灵期间无法从外部触发 dev/memberdetail，把「种妈妈 → 直跳详情页」
     用例直接内嵌到启动流程：冷启 5s 后自动执行一次。用于真机验证 MemberDetail
     渲染是否崩溃（用户报「点妈妈卡片没反应」的隔离用例）。
     ★ 2026-12-07 11:15 验证通过：详情页正常渲染（标准骨架/行式数据/7天色块），
     首页四项改动同包验证 OK → 关闭自动跳转，恢复正式包。 */
  const QA_AUTO_MEMBERDETAIL = false;
  useEffect(() => {
    if (!QA_AUTO_MEMBERDETAIL) return;
    const t = setTimeout(() => {
      void (async () => {
        try {
          const { familyStore } = await import('./data/familyStore');
          let memberId = familyStore.getBoundMembers().find((m) => m.name === '妈妈')?.id;
          if (!memberId) {
            memberId = familyStore.bindMember('mother', '妈妈', {
              statusTone: 'fair', statusLabel: '恢复略慢', statusEmoji: '🌙', lastSyncLabel: '今天 23:00',
              qaOnly: true,
              boundAt: Date.now() - 90 * 86400000,
              recoveryScore: 68, recoveryDelta: -6,
              sleepHours: 6.8, sleepNote: '入睡偏晚 · 23:40',
              stressLabel: '偏高', stressNote: '日间压力比昨天高',
              steps: 3200, stepsNote: '静多动少，饭后走走不错',
              todayNote: '恢复指数 68 分，比昨天低 6 分——睡眠少了一些，日间压力也偏高。结论来自她分享的数据。',
              mood: 'calm', menstrualPhase: '黄体期',
              week: [
                { recovery: 'good', sleep: 'good', stress: 'good', mood: 'good' },
                { recovery: 'good', sleep: 'good', stress: 'fair', mood: 'good' },
                { recovery: 'good', sleep: 'fair', stress: 'good', mood: 'none' },
                { recovery: 'fair', sleep: 'good', stress: 'good', mood: 'good' },
                { recovery: 'fair', sleep: 'good', stress: 'fair', mood: 'fair' },
                { recovery: 'good', sleep: 'fair', stress: 'fair', mood: 'good' },
                { recovery: 'fair', sleep: 'fair', stress: 'fair', mood: 'good' },
              ],
              weekInsight: '睡眠和压力最近两天一起收得紧——恢复慢大概率是没睡好叠上日间紧绷，不是运动量大。过两天再看看。',
            });
          }
          const doNav = (tries: number) => {
            if (navRef.isReady()) (navRef.navigate as (n: any, p?: any) => void)('MemberDetail', { memberId });
            else if (tries < 30) setTimeout(() => doNav(tries + 1), 200);
          };
          doNav(0);
          console.log('[QA-AUTO] memberdetail test case fired, memberId=', memberId);
        } catch (e) { console.log('[QA-AUTO] failed', String(e)); }
      })();
    }, 5000);
    return () => clearTimeout(t);
  }, []);

  /* ★ 2026-12-07 QA 全模块巡检（临时开关，验证完翻回 false 重建）：
     深链通道坏了 + 无 WDA runner，无法从外部逐页点击。内嵌巡游：冷启 8s 后按序
     自动 navigate 所有无需参数的页面，每页停 6s，外部用截图 + accessibility 清单
     逐屏核对渲染/按钮/数据，并抓崩溃日志。QA_TOUR_STEP 可指定从第几步开始。 */
  const QA_TOUR = false; // 2026-12-07 全模块巡检完成（31 页），关闭自动巡游
  const QA_TOUR_STEP = 0;
  useEffect(() => {
    if (!QA_TOUR) return;
    const routes: Array<[string, any]> = [
      ['Main', undefined],
      ['CycleCalendar', undefined],
      ['StatusTrendDetail', undefined],
      ['SleepDetail', undefined],
      ['BpDetail', undefined],
      ['EcgDetail', undefined],
      ['EnergyDetail', { type: 'activity' }],
      ['EnergyDetail', { type: 'emotion' }],
      ['EnergyDetail', { type: 'cognitive' }],
      ['EmotionCognitiveDetail', undefined],
      ['StressRecoveryDetail', undefined],
      ['SleepRegularityDetail', undefined],
      ['HealthAgeDetail', undefined],
      ['CardioDetail', undefined],
      ['BodyCompositionHistory', undefined],
      ['EmotionLog', undefined],
      ['EmotionIntervene', undefined],
      ['Breathing', undefined],
      ['AIMeditate', undefined],
      ['SoundMix', undefined],
      ['ToolTopic', { topic: 'glow' }],
      ['ToolTopic', { topic: 'sport' }],
      ['ToolTopic', { topic: 'learn' }],
      ['ToolTopic', { topic: 'nutrition' }],
      ['ToolTopic', { topic: 'sportArticles' }],
      ['WalkBox', undefined],
      ['WalkCheckInCalendar', undefined],
      ['QuickCheckHistory', undefined],
      ['Settings', undefined],
      ['AccountHub', undefined],
      ['PrivacyPolicy', undefined],
    ];
    let idx = QA_TOUR_STEP;
    const go = () => {
      if (navRef.isReady() && idx < routes.length) {
        const [name, params] = routes[idx];
        try {
          (navRef.navigate as (n: any, p?: any) => void)(name as never, params);
          console.log('[QA-TOUR]', idx, name, JSON.stringify(params ?? {}));
        } catch (e) {
          console.log('[QA-TOUR-ERR]', idx, name, String(e));
        }
        idx++;
      }
      if (idx < routes.length) setTimeout(go, 6000);
      else console.log('[QA-TOUR] DONE');
    };
    const t = setTimeout(go, 8000);
    return () => clearTimeout(t);
  }, []);

  // 响应 signOut / resetAll 等会话变更，即时回落到对应页面
  useEffect(() => {
    return onSessionChange(() => {
      userStore.loadSession().then((s) =>
        setSession({ loggedIn: s.loggedIn, onboardingDone: s.onboardingDone, ringSetupDone: !!s.ringSetupDone }),
      );
    });
  }, []);

  // ★ 2026-11-26 本地真机验证用隐藏深链：miraringfashion://dev/login
  //   仅重建一个已登录+已完成引导的本地会话，跳过登录页，方便验证首页背景。
  //   不影响正常用户（需手动 adb 发深链才会触发）。
  useEffect(() => {
    const handle = (url: string | null) => {
      if (!url) return;
      try {
        // miraringfashion://dev/login → host='dev', pathname='/login'
        const u = new URL(url);
        const path = u.pathname.replace(/^\/+/, '').toLowerCase();
        // ★ 2026-11-30 真机自测深链：华为机上部分 RN 卡片对 adb input tap 不响应，
        //   深链是可靠的自动化测试入口（仅手动 adb 触发，不影响正常用户）。
        if (u.host.toLowerCase() === 'dev' && (path === 'meditation' || path === 'aimeditate' || path === 'emotion')) {
          if (navRef.isReady()) {
            if (path === 'meditation') navRef.navigate('Breathing' as never);
            else if (path === 'emotion') {
              navRef.navigate('EmotionIntervene' as never);
              // ★ 2026-12-03 QA：?qa=feedback 直接弹完成反馈卡，验证指标对比文案（华为机 tap 对列表卡不响应）
              if (u.searchParams.get('qa') === 'feedback') {
                setTimeout(() => {
                  try {
                    qaFb.begin();
                    // QA：间隔 12s 让戒指实时数据产生自然波动；传 response 且 ai 永不 resolve → 卡片不自动消失，便于截图取证
                    setTimeout(() => qaFb.show({
                      title: '品味小事',
                      subtitle: '舒服的一刻被你留住了。',
                      response: { fallback: '想看多久看多久。', ai: new Promise(() => {}) },
                    }), 12000);
                  } catch (e) { console.log('[FB-QA] failed', String(e)); }
                }, 600);
              }
            }
            else navRef.navigate('AIMeditate' as never);
          }
          // ★ 2026-12-01 QA：?action=start 用手动触发播放（摇一摇已不再启动），供自动化验收造场景
          if (path === 'aimeditate' && u.searchParams.get('action') === 'start') {
            setTimeout(() => {
              try {
                // eslint-disable-next-line @typescript-eslint/no-var-requires
                const { AIMeditate } = require('./meditation/AIMeditateEngine');
                void AIMeditate.start(undefined, 'manual');
              } catch (e) { console.log('[GESTURESIM] start failed', e); }
            }, 400);
          }
          return;
        }
        // ★ 2026-12-03 QA 深链：miraringfashion://dev/food-kcal?h=165&w=55&a=30&g=female&e=weekly12
        //   可控注入档案 + 清除热量目标手动覆盖，用于验证三级来源切换；无参数时档案为空 → 回退 1800。
        //   仅在手动 adb 发深链时触发，不影响正常用户入口。
        if (u.host.toLowerCase() === 'dev' && path === 'food-kcal') {
          void (async () => {
            try {
              const { setKcalOverride } = await import('./lib/nutritionTarget');
              const q = u.searchParams;
              const num = (k: string): number | undefined => {
                const v = Number(q.get(k));
                return Number.isFinite(v) && v > 0 ? v : undefined;
              };
              const genderRaw = q.get('g');
              const exerciseRaw = q.get('e');
              const profile = {
                height: num('h'),
                weight: num('w'),
                age: num('a'),
                gender: (genderRaw === 'male' || genderRaw === 'female' ? genderRaw : undefined) as UserProfile['gender'],
                exerciseHabit: (exerciseRaw === 'rare' || exerciseRaw === 'weekly12' || exerciseRaw === 'weekly3plus' ? exerciseRaw : undefined) as UserProfile['exerciseHabit'],
              };
              const s0 = await userStore.loadSession();
              if (!s0.loggedIn) await userStore.register('13900000000', '本地验证', 'devonly');
              await userStore.completeOnboarding(profile);
              await userStore.completeRingSetup();
              await setKcalOverride(null);
              const s = await userStore.loadSession();
              setSession({ loggedIn: s.loggedIn, onboardingDone: s.onboardingDone, ringSetupDone: !!s.ringSetupDone });
              console.log('[FOODKCAL-QA] injected', JSON.stringify(profile));
              // 冷启动时导航容器可能还没挂载，轮询等待 ready 再跳，避免丢跳转
              let tries = 0;
              const navTimer = setInterval(() => {
                tries += 1;
                if (navRef.isReady()) {
                  clearInterval(navTimer);
                  navRef.navigate('FoodScan' as never);
                } else if (tries >= 30) {
                  clearInterval(navTimer);
                }
              }, 200);
            } catch (e) { console.log('[FOODKCAL-QA] failed', String(e)); }
          })();
          return;
        }
        // ★ 2026-12-03 QA 深链：miraringfashion://dev/food-log?k=400&p=5&c=60&f=10
        //   往今天插入一条测试餐记录（仅 QA），用于验证饮食页建议随已摄入动态改写。
        if (u.host.toLowerCase() === 'dev' && path === 'food-log') {
          void (async () => {
            try {
              const { saveFoodLog, dateKeyOf } = await import('./lib/foodAi');
              const q = u.searchParams;
              const n = (k: string) => { const v = Number(q.get(k)); return Number.isFinite(v) && v > 0 ? v : 0; };
              const kcal = n('k'), p = n('p'), c = n('c'), f = n('f');
              saveFoodLog({
                dateKey: dateKeyOf(Date.now()),
                source: 'manual',
                items: [{ name: 'QA测试餐', portion: '1份', kcal, protein: p, carbs: c, fat: f }],
                totalKcal: kcal,
              });
              console.log('[FOODLOG-QA] inserted', kcal, p, c, f);
              const s = await userStore.loadSession();
              setSession({ loggedIn: s.loggedIn, onboardingDone: s.onboardingDone, ringSetupDone: !!s.ringSetupDone });
              let tries = 0;
              const navTimer = setInterval(() => {
                tries += 1;
                if (navRef.isReady()) { clearInterval(navTimer); navRef.navigate('FoodScan' as never); }
                else if (tries >= 30) clearInterval(navTimer);
              }, 200);
            } catch (e) { console.log('[FOODLOG-QA] failed', String(e)); }
          })();
          return;
        }
        // ★ 2026-12-03 QA 深链：miraringfashion://dev/food-clear
        //   清掉 name='QA测试餐' 的记录（仅 QA），避免华为机 touch 偶发不响应时残留测试数据。
        if (u.host.toLowerCase() === 'dev' && path === 'food-clear') {
          void (async () => {
            try {
              const { loadFoodLogs, deleteFoodLog } = await import('./lib/foodAi');
              const qa = loadFoodLogs().filter((x) => x.items.some((it) => it.name === 'QA测试餐'));
              for (const log of qa) deleteFoodLog(log.id);
              console.log('[FOODCLEAR-QA] deleted', qa.length);
              const s = await userStore.loadSession();
              setSession({ loggedIn: s.loggedIn, onboardingDone: s.onboardingDone, ringSetupDone: !!s.ringSetupDone });
              let tries = 0;
              const navTimer = setInterval(() => {
                tries += 1;
                if (navRef.isReady()) { clearInterval(navTimer); navRef.navigate('FoodScan' as never); }
                else if (tries >= 30) clearInterval(navTimer);
              }, 200);
            } catch (e) { console.log('[FOODCLEAR-QA] failed', String(e)); }
          })();
          return;
        }
        // ★ 2026-12-03 QA 深链：miraringfashion://dev/battery-alert?pct=X
        //   注入电量状态验证低电量弹窗 UI（10%/5% 档）。仅 QA，不写库。
        if (u.host.toLowerCase() === 'dev' && path === 'battery-alert') {
          const pct = Number(u.searchParams.get('pct'));
          if (Number.isFinite(pct)) {
            void (async () => {
              const { RingBle } = await import('./ble/RingBleManager');
              RingBle.qaSetBattery(pct);
            })();
          }
          return;
        }
        // ★ 2026-12-03 QA 深链：miraringfashion://dev/walkmap
        //   种子假会话直接开「这一程地图」页，真机自验终点地图渲染（WebGL 兜底）不用真走。
        // ★ 2026-12-04 QA 深链：miraringfashion://dev/walkresult
        //   同一条种子会话，直接开「一页式结果页」（地图 + 目的地 + 8 项运动数据卡）。
        // ★ 2026-12-06 QA 深链：miraringfashion://dev/periodhome
        //   注入「经期第 2 天 + 今日自报（量少/轻微/腰酸）」→ 回首页验证经期显示。
        if (u.host.toLowerCase() === 'dev' && path === 'periodhome') {
          void (async () => {
            try {
              const { dayKey } = await import('./data/healthStore');
              const { saveCycleLog, savePeriodDay } = await import('./data/cycleLog');
              const today = new Date();
              const todayKey = dayKey(today.getTime());
              const start = new Date(today.getTime() - 1 * 86400000);
              const startKey = dayKey(start.getTime());
              await saveCycleLog({
                lastPeriodStart: startKey, cycleLength: 28, lutealLength: 14,
                periodLength: 5, cycleLengthCustom: true,
              });
              await savePeriodDay({
                date: todayKey, flow: 'light', pain: 'mild',
                tags: ['backache'], note: 'QA 种子：经期第二天', updatedAt: Date.now(),
              });
              const s0 = await userStore.loadSession();
              setSession({ loggedIn: s0.loggedIn, onboardingDone: s0.onboardingDone, ringSetupDone: !!s0.ringSetupDone });
            } catch (e) { console.log('[PERIODHOME-QA] failed', String(e)); }
          })();
          return;
        }
        // ★ 2026-12-06 QA 深链：miraringfashion://dev/familyhome —— 方案四验证：
        //   注入一位带状态结论的家人（妈妈 fair 恢复略慢 🌙），回首页看「左上角叠圈 +
        //   头像下一小句提醒」。familyStore 仅存内存、不落盘，重启即清、无残留假数据。
        //   ★ 2026-12-07：扩展详情页 A+C 合并稿演示字段（7 天热力/一周解读/瓦片副文，
        //     同样仅内存，重启即清）。
        if (u.host.toLowerCase() === 'dev' && path === 'familyhome') {
          void (async () => {
            try {
              const { familyStore } = await import('./data/familyStore');
              if (!familyStore.getBoundMembers().some((m) => m.name === '妈妈')) {
                familyStore.bindMember('mother', '妈妈', {
                  statusTone: 'fair', statusLabel: '恢复略慢', statusEmoji: '🌙', lastSyncLabel: '今天 23:00',
                  qaOnly: true,
                  boundAt: Date.now() - 90 * 86400000,
                  recoveryScore: 68, recoveryDelta: -6,
                  sleepHours: 6.8, sleepNote: '入睡偏晚 · 23:40',
                  stressLabel: '偏高', stressNote: '日间压力比昨天高',
                  steps: 3200, stepsNote: '静多动少，饭后走走不错',
                  todayNote: '恢复指数 68 分，比昨天低 6 分——睡眠少了一些，日间压力也偏高。结论来自她分享的数据。',
                  mood: 'calm', menstrualPhase: '黄体期',
                  week: [
                    { recovery: 'good', sleep: 'good', stress: 'good', mood: 'good' },
                    { recovery: 'good', sleep: 'good', stress: 'fair', mood: 'good' },
                    { recovery: 'good', sleep: 'fair', stress: 'good', mood: 'none' },
                    { recovery: 'fair', sleep: 'good', stress: 'good', mood: 'good' },
                    { recovery: 'fair', sleep: 'good', stress: 'fair', mood: 'fair' },
                    { recovery: 'good', sleep: 'fair', stress: 'fair', mood: 'good' },
                    { recovery: 'fair', sleep: 'fair', stress: 'fair', mood: 'good' },
                  ],
                  weekInsight: '睡眠和压力最近两天一起收得紧——恢复慢大概率是没睡好叠上日间紧绷，不是运动量大。过两天再看看。',
                });
              }
              const s0 = await userStore.loadSession();
              setSession({ loggedIn: s0.loggedIn, onboardingDone: s0.onboardingDone, ringSetupDone: !!s0.ringSetupDone });
            } catch (e) { console.log('[FAMILYHOME-QA] failed', String(e)); }
          })();
          return;
        }
        // ★ 2026-12-07 QA 深链：miraringfashion://dev/memberdetail —— 详情页直跳用例：
        //   种入带完整周数据的妈妈 → 直接 navigate('MemberDetail')。用来隔离
        //   「点妈妈卡片没反应」：若本深链能渲染详情页，则屏幕本身无崩溃，
        //   问题在导航触发链路；若崩（闪退），堆栈会指向渲染层。
        if (u.host.toLowerCase() === 'dev' && path === 'memberdetail') {
          void (async () => {
            try {
              const { familyStore } = await import('./data/familyStore');
              let memberId = familyStore.getBoundMembers().find((m) => m.name === '妈妈')?.id;
              if (!memberId) {
                memberId = familyStore.bindMember('mother', '妈妈', {
                  statusTone: 'fair', statusLabel: '恢复略慢', statusEmoji: '🌙', lastSyncLabel: '今天 23:00',
                  qaOnly: true,
                  boundAt: Date.now() - 90 * 86400000,
                  recoveryScore: 68, recoveryDelta: -6,
                  sleepHours: 6.8, sleepNote: '入睡偏晚 · 23:40',
                  stressLabel: '偏高', stressNote: '日间压力比昨天高',
                  steps: 3200, stepsNote: '静多动少，饭后走走不错',
                  todayNote: '恢复指数 68 分，比昨天低 6 分——睡眠少了一些，日间压力也偏高。结论来自她分享的数据。',
                  mood: 'calm', menstrualPhase: '黄体期',
                  week: [
                    { recovery: 'good', sleep: 'good', stress: 'good', mood: 'good' },
                    { recovery: 'good', sleep: 'good', stress: 'fair', mood: 'good' },
                    { recovery: 'good', sleep: 'fair', stress: 'good', mood: 'none' },
                    { recovery: 'fair', sleep: 'good', stress: 'good', mood: 'good' },
                    { recovery: 'fair', sleep: 'good', stress: 'fair', mood: 'fair' },
                    { recovery: 'good', sleep: 'fair', stress: 'fair', mood: 'good' },
                    { recovery: 'fair', sleep: 'fair', stress: 'fair', mood: 'good' },
                  ],
                  weekInsight: '睡眠和压力最近两天一起收得紧——恢复慢大概率是没睡好叠上日间紧绷，不是运动量大。过两天再看看。',
                });
              }
              const s0 = await userStore.loadSession();
              setSession({ loggedIn: s0.loggedIn, onboardingDone: s0.onboardingDone, ringSetupDone: !!s0.ringSetupDone });
              let tries0 = 0;
              const navTimer0 = setInterval(() => {
                tries0 += 1;
                if (navRef.isReady()) {
                  clearInterval(navTimer0);
                  (navRef.navigate as (name: any, params?: any) => void)('MemberDetail', { memberId });
                } else if (tries0 >= 30) clearInterval(navTimer0);
              }, 200);
            } catch (e) { console.log('[MEMBERDETAIL-QA] failed', String(e)); }
          })();
          return;
        }
        // ★ 2026-12-06 QA 深链：miraringfashion://dev/walkcheckin 直达打卡日历
        if (u.host.toLowerCase() === 'dev' && path === 'walkcheckin') {
          void (async () => {
            const s0 = await userStore.loadSession();
            setSession({ loggedIn: s0.loggedIn, onboardingDone: s0.onboardingDone, ringSetupDone: !!s0.ringSetupDone });
            let tries0 = 0;
            const navTimer0 = setInterval(() => {
              tries0 += 1;
              if (navRef.isReady()) { clearInterval(navTimer0); navRef.navigate('WalkCheckInCalendar' as never); }
              else if (tries0 >= 30) clearInterval(navTimer0);
            }, 200);
          })();
          return;
        }
        if (u.host.toLowerCase() === 'dev' && (path === 'walkmap' || path === 'walkresult' || path === 'walkresultquit' || path === 'walklive' || path === 'walksetup')) {
          void (async () => {
            try {
              const { walkboxQa } = await import('./screens/WalkBoxScreen');
              if (path === 'walkresult') walkboxQa.openResultWithSeed = true;
              else if (path === 'walkresultquit') walkboxQa.openResultQuitWithSeed = true;
              else if (path === 'walklive') {
                walkboxQa.openLive = true; // ★ 真实落盒链路（免费源全链路）
                const km = Number(u.searchParams.get('km'));
                walkboxQa.qaKm = km > 0 ? km : 0; // ★ 2026-12-06 QA：?km=1 验证 1km 档落盒误差
              }
              else if (path === 'walksetup') { /* ★ 2026-12-06：只看开盒页 UI（环线开关），不种会话 */ }
              else walkboxQa.openMapWithSeed = true;
              const s = await userStore.loadSession();
              setSession({ loggedIn: s.loggedIn, onboardingDone: s.onboardingDone, ringSetupDone: !!s.ringSetupDone });
              let tries = 0;
              const navTimer = setInterval(() => {
                tries += 1;
                if (navRef.isReady()) { clearInterval(navTimer); navRef.navigate('WalkBox' as never); }
                else if (tries >= 30) clearInterval(navTimer);
              }, 200);
            } catch (e) { console.log('[WALKMAP-QA] failed', String(e)); }
          })();
          return;
        }

        // ★ 2026-12-04 QA 深链：miraringfashion://dev/breathing / dev/emotioncalm / dev/soundmix
        //   直达 Calm 式结构改版后的稳定睡眠页 / 情绪调节页 / 圆形声场混音页。
        if (u.host.toLowerCase() === 'dev' && (path === 'breathing' || path === 'emotioncalm' || path === 'soundmix')) {
          void (async () => {
            try {
              const s = await userStore.loadSession();
              setSession({ loggedIn: s.loggedIn, onboardingDone: s.onboardingDone, ringSetupDone: !!s.ringSetupDone });
              let tries = 0;
              const navTimer = setInterval(() => {
                tries += 1;
                if (navRef.isReady()) {
                  clearInterval(navTimer);
                  const route = path === 'breathing' ? 'Breathing' : path === 'soundmix' ? 'SoundMix' : 'EmotionIntervene';
                  navRef.navigate(route as never);
                } else if (tries >= 30) clearInterval(navTimer);
              }, 200);
            } catch (e) { console.log('[CALM-QA] failed', String(e)); }
          })();
          return;
        }

        // ★ 2026-12-03 发版清理：dev/gesturesim QA 深链已摘除（摇一摇扩展验收完成：白噪声冥想包真机暂停 E2E 通过；TC-A-004/A-005 口径不变）
        //   （手势用例 TC-A-004/A-005 已真机验收归档；生产重连重开通道逻辑在 RingBleManager，保留）。
        if (u.host.toLowerCase() !== 'dev' || path !== 'login') return;
        void (async () => {
          await userStore.register('13900000000', '本地验证', 'devonly');
          await userStore.completeOnboarding({});
          await userStore.completeRingSetup();
          const s = await userStore.loadSession();
          setSession({ loggedIn: s.loggedIn, onboardingDone: s.onboardingDone, ringSetupDone: !!s.ringSetupDone });
        })();
      } catch { /* 非法 URL 忽略 */ }
    };
    let sub: { remove: () => void } | null = null;
    try {
      Linking.getInitialURL().then(handle).catch(() => {});
      sub = Linking.addEventListener('url', (e) => handle(e.url));
    } catch { /* 不支持深链时静默 */ }
    return () => { try { sub?.remove(); } catch { /* noop */ } };
  }, []);

  const refresh = () => {
    userStore.loadSession().then((s) =>
      setSession({ loggedIn: s.loggedIn, onboardingDone: s.onboardingDone, ringSetupDone: !!s.ringSetupDone }),
    );
  };

  if (!ready || !splashMinDone) return <Splash fontsLoaded={fontsLoaded} />;
  if (!session.loggedIn) return <LoginScreen onAuthenticated={refresh} />;
  if (!session.onboardingDone) return <OnboardingScreen onDone={refresh} />;
  // ★ 2026-11-07（用户）：资料收集完成后、进主页前，先过「连接戒指」引导页
  // ★ 2026-12-03：引导页之后所有阶段挂全局低电量提醒（电量 10%/5% 弹窗，BLE 层零改动）
  if (!session.ringSetupDone) return <RingConnectScreen onDone={refresh} />;
  return (
    <>
      <RootStackNavigator />
      <LowBatteryAlert />
    </>
  );
}

function Splash({ fontsLoaded }: { fontsLoaded: boolean }) {
  return (
    <View style={s.root}>
      <LinearGradient
        colors={[...theme.colors.bgGradStops]}
        locations={theme.colors.bgGradLocs as unknown as number[]}
        style={StyleSheet.absoluteFill}
        pointerEvents="none"
      />
      <View style={s.center}>
        {/* ★ 2026-11-04：去掉紫色圆点 + "Mira"，改为手写体 "Luna Mira" 逐字显现动画
            ★ 2026-11-07：真手写字体 Caveat（Android/iOS 通用），字体加载完成后才开始逐字动画 */}
        {fontsLoaded ? <Handwritten text="Luna Mira" style={s.word} /> : null}
      </View>
    </View>
  );
}

/** ★ 手写体逐字显现：每个字母依次淡入 + 上移 + 轻微放大，像被手写出来。 */
function Handwritten({ text, style }: { text: string; style?: any }) {
  const letters = Array.from(text);
  const anims = React.useRef(letters.map(() => new Animated.Value(0))).current;
  React.useEffect(() => {
    Animated.stagger(
      85,
      anims.map((a) =>
        Animated.timing(a, {
          toValue: 1,
          duration: 430,
          useNativeDriver: true,
          easing: Easing.out(Easing.cubic),
        }),
      ),
    ).start();
  }, [anims]);
  return (
    <View style={{ flexDirection: 'row' }}>
      {letters.map((ch, i) => (
        <Animated.Text
          key={i}
          style={[
            style,
            {
              opacity: anims[i],
              transform: [
                { translateY: anims[i].interpolate({ inputRange: [0, 1], outputRange: [12, 0] }) },
                { scale: anims[i].interpolate({ inputRange: [0, 1], outputRange: [0.8, 1] }) },
              ],
            },
          ]}
        >
          {ch === ' ' ? ' ' : ch}
        </Animated.Text>
      ))}
    </View>
  );
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: theme.colors.bgBottom },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  word: {
    // ★ 2026-11-07（用户「要手写体」）：Caveat = Google Fonts 手写体，iOS/Android 双端内嵌生效。
    //   Caveat x-height 偏小，字号放大 ~1.6 倍才与原视觉等高；不用 fontWeight（合成粗体会糊）。
    fontSize: theme.fontSize.h1 * 1.6,
    color: theme.colors.textTitle,
    letterSpacing: 1,
    marginTop: theme.space.sm,
    fontFamily: 'Caveat',
  },
});
