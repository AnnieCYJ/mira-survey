import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  View, Text, StyleSheet, TouchableOpacity, Image, ScrollView, ActivityIndicator, Alert, Animated, BackHandler, Easing, Dimensions, TextInput,
} from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { LinearGradient } from 'expo-linear-gradient';
import * as ImagePicker from 'expo-image-picker';
import { CameraView, useCameraPermissions } from 'expo-camera'; // ★ 2026-12-01（用户）：应用内相机，跳过系统相机确认页
import * as FileSystem from 'expo-file-system';
import * as ImageManipulator from 'expo-image-manipulator';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { theme } from '../theme/theme';
import { mm } from '../theme/mindmate';
import Card from '../components/Card';
import Icon from '../components/Icon';
import MiraTag from '../components/MiraTag';
import ProgressRing from '../components/ProgressRing';
import { TickGauge } from '../components/FoodGauges';
import BottomSheetOverlay from '../components/BottomSheetOverlay';
import FoodLibraryView, { DrawSheet } from '../components/FoodLibraryView';
import MealDetailView from '../components/MealDetailView';
import DateAnchorPicker from '../components/DateAnchorPicker';
import {
  recognizeMeal, getLastRecognizeFailure, loadFoodLogs, saveFoodLog, deleteFoodLog,
  FOOD_VLM,
  BUILT_IN_FOODS, PORTION_FACTORS, dateKeyOf,
  sumMacros, macroCals,
  type MealItem, type FoodLog, type Macros,
} from '../lib/foodAi';
import type { LibFood, LibMeal } from '../lib/foodLibrary';
import { analyzeElements, ELEMENT_META, type ElementKey } from '../lib/mealAnalysis';
import { logSelfReport } from '../data/selfReportLog';
import CalmHero, { CALM_HERO_HEIGHT, calmPageGradient } from '../components/calm/CalmHero';
import GlassCTA, { glassText } from '../components/GlassCTA';
import { useRingState } from '../hooks/useRingState';
import { useCompletionFeedback } from '../components/CompletionFeedbackProvider';
import { loadLastViewDate, saveLastViewDate } from '../lib/lastViewDate';
import { loadCycleLog } from '../data/cycleLog';
import { useShowCycle, GENERAL_PHASE_LABEL } from '../data/cycleScope';
import { phaseOfDay } from '../lib/hormoneTrend';
import { PHASE_LABEL, type PhaseKey } from '../lib/phaseColors';
import {
  cycleNutritionTarget,
  scalePhaseTarget,
  type PhaseNutritionTarget,
} from '../lib/cycleNutrition';
import { buildDayAdvice } from '../lib/dayAdvice';
import {
  computeKcalBase, getKcalOverride, setKcalOverride, FALLBACK_BASE_KCAL,
  type KcalBaseResult,
} from '../lib/nutritionTarget';
import { getCachedSession } from '../data/userStore';
import {
  buildHormoneNutritionSnapshot,
  type HormoneNutritionSnapshot,
} from '../lib/hormoneNutrition';
import type { CycleLog } from '../lib/cycleMath';
import { releaseLlama, warmupModel, suspendModel, resumeModel } from '../ai/model';

/**
 * FoodScanScreen — 饮食（工具页「营养搭配」卡入口）
 *
 * 版式 = mira-diet-v1.html（Cal AI 框逻辑 · 2 屏）：
 *  · home   「今日记录」：日期导航 → 热量环 hero（还能吃 + 三大营养素 3 列条 + 激素矿物质已补/还缺）
 *           → Mira AI 建议/不建议 → 餐次分组卡（缩略图四角标 + 明细行 + 元素标签）→ 科普 / 拍一餐
 *  · detail 「拍照识别」：取景框（四角角标）→ 识别结果卡 → 识别明细（手动兜底路径用）
 *
 * ★ 2026-12-01（用户）：拍照流程改为 ——
 *  拍完照 → 全屏照片预览（底部 ✕ 重拍 / ✓ 记录）→ ✓ 才开始 AI 识别 →
 *  识别成功直接入库并弹「这一餐分析」卡（卡内不再放 重拍/确认记录，那对按钮属于预览步骤）；
 *  识别失败仍走手动选菜兜底。
 *
 * 色彩口径：热量/能量 = honey（蜜）；三大营养素分类编码色 蛋白=蓝 · 碳水=蜜 · 脂肪=粉；
 * AI 徽章 = 紫→蓝渐变；主 CTA = 黄绿→粉渐变。卡底一律白，颜色只上图形。
 * 拍照时绝不 base64:true（大图过桥 OOM），仅在确认调 VLM 时异步转码。
 */

/* ── 三大营养素分类编码色（蛋白=蓝 · 碳水=蜜 · 脂肪=黄绿）──
 *  v18.98 多巴胺配色：与运动页 stat3 同族 tint（skyTint/honeyTint/limeTint），
 *  格底 = 各自 tint，圆点/进度条 = core 色，明快但不刺眼。 */
const MACRO_COLOR: Record<'protein' | 'carbs' | 'fat', { fg: string; deep: string; bg: string; label: string }> = {
  protein: { fg: mm.colors.skyCore, deep: mm.colors.skyDeep, bg: mm.colors.skyTint, label: '蛋白质' },
  carbs: { fg: mm.colors.honeyCore, deep: mm.colors.honeyDeep, bg: mm.colors.honeyTint, label: '碳水' },
  fat: { fg: mm.colors.limeMid, deep: mm.colors.limeDeep, bg: mm.colors.limeTint, label: '脂肪' },
};

/* ── 元素小标签：只列激素相关四项（镁/锌/铁/钙），「有/无」不算克数 ── */
const TAG_KEYS: ElementKey[] = ['mg', 'zn', 'fe', 'ca'];
function elemTags(items: MealItem[]): Array<{ key: ElementKey; label: string; on: boolean }> {
  const res = analyzeElements(items);
  return TAG_KEYS.map((k) => {
    const r = res.find((x) => x.key === k);
    return { key: k, label: ELEMENT_META[k].label, on: Boolean(r?.present) };
  });
}

/** 去掉菜名开头的 emoji（识别/手动菜名都带前缀图标） */
function stripEmoji(name: string): string {
  return name.replace(/^[^\u4e00-\u9fa5A-Za-z0-9·]+/, '').trim();
}

/** 餐次名：按记录时间分早/午/晚/夜 */
function mealNameOf(ts: number): string {
  const h = new Date(ts).getHours();
  if (h < 10) return '早餐';
  if (h < 14) return '午餐';
  if (h < 17) return '下午加餐';
  if (h < 21) return '晚餐';
  return '夜宵';
}

/** 步进器中心文案：「10月2日 · 今天」（SPEC §1） */
function dayLabel(d: Date): string {
  const t = new Date();
  const same = d.getFullYear() === t.getFullYear() && d.getMonth() === t.getMonth() && d.getDate() === t.getDate();
  return `${d.getMonth() + 1}月${d.getDate()}日${same ? ' · 今天' : ''}`;
}
/** 餐次卡标题：「今天」/「10月1日」（SPEC §3.5） */
function dayCardTitle(dateKey: string): string {
  const t = new Date();
  const d = new Date(`${dateKey}T00:00:00`);
  const same = d.getFullYear() === t.getFullYear() && d.getMonth() === t.getMonth() && d.getDate() === t.getDate();
  return same ? '今天' : `${d.getMonth() + 1}月${d.getDate()}日`;
}
function dateKeyOfFromDate(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** ★ 2026-11-15：兜底详情里的餐食缩略图；加载失败直接隐藏，不留黑色方块。 */
function RecapThumb({ uri }: { uri: string }) {
  const [failed, setFailed] = useState(false);
  if (failed) return null;
  return (
    <Image
      source={{ uri }}
      style={{ width: theme.sp(16), height: theme.sp(16), borderRadius: theme.radius.sm, backgroundColor: mm.colors.btnBusyBg }}
      resizeMode="cover"
      onError={() => setFailed(true)}
    />
  );
}

export default function FoodScanScreen() {
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const ring = useRingState();
  const fb = useCompletionFeedback();
  useEffect(() => { fb.begin(); }, []); // ★ 2026-11-29：进入时抓快照，保存成功后弹真实指标反馈
  // ★ 本轮（用户）：从回顾·日点饮食卡进来会带 focusDate，直接定位到那一餐所在的日期
  const route = useRoute<RouteProp<{
    FoodScan: {
      autoCamera?: boolean;
      focusDate?: string;
      /** ★ 2026-11-15：回顾·日点饮食卡带过来的这一餐自报内容（food_logs 无对应行时兜底展示） */
      recap?: { time?: string; title?: string; sub?: string; analysis?: string; imageUri?: string };
    } | undefined;
  }, 'FoodScan'>>();
  const focusDate = (route.params as { focusDate?: string } | undefined)?.focusDate;
  const recap = (route.params as { recap?: { time?: string; title?: string; sub?: string; analysis?: string; imageUri?: string } } | undefined)?.recap;
  const [photoUri, setPhotoUri] = useState<string | null>(null);
  /* ★ 2026-12-03（用户「拍照不丝滑」提速）：压缩完成后即后台预读 base64，
   *   点 ✓ 时直接复用，省掉「确认 → 读文件」这段串行等待（无损提速，识别输入完全相同）。 */
  const b64CacheRef = useRef<{ uri: string; p: Promise<string> } | null>(null);
  /** 拍照代次：后台压缩完成时比对，防止重拍后旧图缓存串到新图 */
  const shotGenRef = useRef(0);
  const [scanning, setScanning] = useState(false);
  /** ★ 2026-12-01（用户）：拍完照的全屏预览态（✕ 重拍 / ✓ 记录），确认前不做任何识别 */
  const [previewing, setPreviewing] = useState(false);
  /** ★ 2026-12-01（用户「都说了不要这一页了」）：应用内相机态 —— 不再拉系统相机，
   *  系统相机自己的确认页（顶角 ✕/✓、照片缩中间）从流程里彻底移除。 */
  const [camOpen, setCamOpen] = useState(false);
  const [items, setItems] = useState<MealItem[]>([]);
  const [source, setSource] = useState<'ai' | 'manual'>('manual');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [portionIdx, setPortionIdx] = useState(1);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [logs, setLogs] = useState<FoodLog[]>([]);
  /** ★ 2026-12-04（饮食改版）：home 记录 / detail 拍照落地 / library 食物库 / meal 餐次详情 */
  const [mode, setMode] = useState<'home' | 'detail' | 'library' | 'meal'>('home');
  /** 餐次详情当前选中的一餐（mode==='meal' 时渲染 MealDetailView） */
  const [selLog, setSelLog] = useState<FoodLog | null>(null);
  /** ★ 2026-12-04：抽签弹层状态提到页面根 —— 挂在根 fragment 时遮罩相对整屏，
   *   不会再出现「顶部标题栏露在暗区外 + 直角深块」的黑框。 */
  const [drawSheet, setDrawSheet] = useState<{ pool: Array<LibFood | LibMeal>; tab: 'dish' | 'meal' } | null>(null);
  /* ★ 2026-12-04（饮食改版，D-03）：detail/library/meal 子页按系统返回 = 回记录页，不退出模块 */
  const modeRef = useRef(mode);
  modeRef.current = mode;
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (modeRef.current !== 'home') { setMode('home'); return true; }
      return false;
    });
    return () => sub.remove();
  }, []);
  /** ★ 本轮：拍照识别成功后弹出「餐食分析卡」（Modal），而非切到整页 detail */
  const [mealModal, setMealModal] = useState(false);
  /** 今日记录页选中的日期（YYYY-MM-DD，可左右切最近 14 天） */
  const [selDate, setSelDate] = useState<string>(() => dateKeyOf());

  const todayKey = dateKeyOf();

  const refreshLogs = useCallback(() => setLogs(loadFoodLogs()), []);
  useEffect(() => { refreshLogs(); }, [refreshLogs]);

  /* ★ 本轮（用户）：从回顾·日点饮食卡进来带 focusDate → 直接定位到那一餐所在日期，
     不被「上次查看日期」覆盖（否则按错天过滤、看不到这一餐）。无 focusDate 才回退历史日期。 */
  useEffect(() => {
    // ★ 2026-12-03（用户）：进来永远是今天；只有从回顾·日点卡片带 focusDate 才定位那一天。
    //   移除 loadLastViewDate 回退——上次看的日期不该把今天盖掉。
    if (focusDate) setSelDate(focusDate);
  }, [focusDate]);

  const onFoodDateChange = useCallback((d: Date) => {
    const k = dateKeyOfFromDate(d);
    setSelDate(k);
    void saveLastViewDate('food', k);
  }, []);

  // 周期阶段：用于阶段化热量/营养目标与建议
  // ★ 2026-11-14：男性用户不读取周期、不产出阶段化建议（经期补铁 / 黄体期碳水等）。
  const showCycle = useShowCycle();
  const [cycleLog, setCycleLog] = useState<CycleLog | null>(null);
  useEffect(() => {
    if (!showCycle) { setCycleLog(null); return; }
    void loadCycleLog().then((l) => setCycleLog(l));
  }, [showCycle]);
  const phase: PhaseKey = showCycle ? phaseOfDay(cycleLog, new Date(), ring) : 'unknown';

  // ★ 2026-12-01（用户：每日目标要可改）目标基准三级来源：
  //   手动覆盖 > 档案 Mifflin-St Jeor TDEE > 1800 通用参考；阶段目标按基准等比缩放。
  const [kcalOverride, setKcalOverrideState] = useState<number | null>(null);
  const [kcalBase, setKcalBase] = useState<KcalBaseResult | null>(null);
  useEffect(() => {
    void getKcalOverride().then(setKcalOverrideState);
    try {
      setKcalBase(computeKcalBase(getCachedSession()?.profile));
    } catch { setKcalBase(null); }
  }, []);
  const baseKcal = kcalOverride ?? kcalBase?.kcal ?? FALLBACK_BASE_KCAL;
  const target: PhaseNutritionTarget = scalePhaseTarget(cycleNutritionTarget(phase, showCycle), baseKcal);
  // 目标编辑卡：输入 + 来源说明（手动 > 档案推算 > 通用参考），口径如实
  const [targetModalVisible, setTargetModalVisible] = useState(false);
  const [targetInput, setTargetInput] = useState('');
  const phaseLabel = showCycle ? PHASE_LABEL[phase] : GENERAL_PHASE_LABEL;

  // 激素 × 饮食营养：把皮质醇 / 雌激素 / 孕激素的真实推算状态接到饮食建议
  const [hormoneSnap, setHormoneSnap] = useState<HormoneNutritionSnapshot | null>(null);
  useEffect(() => {
    // ★ 男性：传 null 给快照函数 → 皮质醇照常推算（男女通用），
    //   雌激素/孕激素自动落「数据不足」且 hint 为空，即使设备残留女性经期记录也不读。
    try {
      setHormoneSnap(buildHormoneNutritionSnapshot(showCycle ? cycleLog : null, ring));
    } catch {
      /* 异常时保持 null，UI 走空态 */
    }
  }, [cycleLog, ring, showCycle]);

  // ★ 内存腾挪：进页挂起端侧大模型并释放，防相机缓冲区分配失败。
  useEffect(() => {
    suspendModel();
    releaseLlama().then(
      () => console.log('[FoodScan] 端侧模型已释放，为相机腾内存'),
      () => {}
    );
    return () => {
      resumeModel();
      warmupModel();
    };
  }, []);

  /* MIRA AI 区块首行：你处于什么阶段 · 皮质醇怎么样 · 今天状态（有数据才拼，不编） */
  const todayStatusScore = (() => {
    try {
      const v = ring?.statusDaily?.[todayKey];
      return Number.isFinite(v) ? Math.round(Number(v)) : null;
    } catch { return null; }
  })();

  // ★ 从工具页卡点进来：直接拉起相机
  const autoFired = React.useRef(false);
  useEffect(() => {
    if (route.params?.autoCamera && !autoFired.current) {
      autoFired.current = true;
      pickImage(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [route.params?.autoCamera]);

  // ★ 2026-12-01 发版清理：dev/foodmock 假识别深链已摘除（TC-N-001~006 真机验收归档）。

  const mealItemsForAnalysis: MealItem[] = source === 'ai'
    ? items
    : [...picked].map((name) => {
        const f = BUILT_IN_FOODS.find((x) => x.name === name)!;
        const k = PORTION_FACTORS[portionIdx].factor;
        return {
          name: `${f.emoji} ${f.name}`,
          portion: f.portion,
          kcal: Math.round(f.kcal * k),
          protein: f.protein * k,
          carbs: f.carbs * k,
          fat: f.fat * k,
        };
      });

  /* ★ 2026-12-01（用户）：入库逻辑抽出来复用 —— 手动选菜「确认记录」和 拍照✓→识别成功 两条路都走它 */
  const saveMeal = useCallback(async (finalItems: MealItem[], src: 'ai' | 'manual', photo?: string | null) => {
    if (!finalItems.length) return;
    const photoSrc = photo ?? photoUri;
    // 照片持久化：拷进沙盒 document 再入库。**只存文件名**——绝对路径里的容器 UUID
    // 在 iOS 重装/迁移后会变，存了必失效；读取侧（rowToLog.resolvePhotoUri）按当前容器重建。
    let persistUri: string | undefined;
    if (photoSrc) {
      try {
        const name = `food_${Date.now()}.jpg`;
        await FileSystem.copyAsync({ from: photoSrc, to: `${FileSystem.documentDirectory}${name}` });
        persistUri = name;
      } catch { persistUri = photoSrc; }
    }
    const total = finalItems.reduce((s, it) => s + it.kcal, 0);
    setLogs(saveFoodLog({ dateKey: todayKey, source: src, items: finalItems, totalKcal: total, photoUri: persistUri }));
    // ★ 本轮（用户）：保存这餐时，同时写一条回顾摘要（带图 + 鼓励句），让「刚记的饮食」立刻出现在回顾·今日。
    const now = new Date();
    const hhmm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    const photoForRecap =
      persistUri && !persistUri.startsWith('file:') && !persistUri.startsWith('/')
        ? `${FileSystem.documentDirectory}${persistUri}`
        : persistUri;
    void logSelfReport({
      type: 'food',
      dk: todayKey,
      time: hhmm,
      title: '记录饮食',
      sub: `${finalItems.map((it) => it.name).join('、')} · 约 ${total} 千卡`,
      analysis: '吃进肚子里的，身体都记得。',
      imageUri: photoForRecap ?? undefined,
      emoji: '🍽️',
      color: mm.colors.honeyCore,
    });
    return total;
  }, [photoUri, todayKey]);

  /* ★ 2026-12-04（饮食改版）：食物库点格 / 抽签抽中 → 一键记一餐（标准份量，走 saveMeal 入库 + 反馈）。
   *  缺热量（待补充）的条目 kcal=0：照实记 0 会在汇总里被当没吃 → 改为不落库，提示先拍一餐或手填。 */
  /* ★ 2026-12-04（饮食改版）：食物库点格 / 抽签抽中 → 一键记一餐。
   *  两种维度（用户 13:16）：菜品（LibFood，标准份单条） / 整餐（LibMeal，历史组合整份复记，份量照抄当时）。 */
  const recordQuickFood = useCallback((f: LibFood | LibMeal) => {
    if ('cat' in f) {
      // ── 菜品 ──
      if (f.kcal <= 0) {
        // 留在食物库（用户可能还想继续挑），只提示这条缺数据
        fb.show({ title: '这条还缺热量', subtitle: '先拍一餐或到分析卡里手填克数，再记入今日', autoCloseMs: 3000 });
        return;
      }
      const item: MealItem = { name: `${f.emoji} ${f.name}`, portion: f.portion, kcal: f.kcal, protein: f.protein, carbs: f.carbs, fat: f.fat };
      void (async () => {
        const total = await saveMeal([item], 'manual');
        setSelDate(todayKey);
        setMode('home');
        fb.show({ title: '记下这一餐', subtitle: `${total ?? f.kcal} 千卡 · 吃进肚子的，身体都记得`, autoCloseMs: 3000 });
      })();
    } else {
      // ── 整餐（历史组合整份复记，不重新估算）──
      if (f.totalKcal <= 0 || f.items.length === 0) {
        fb.show({ title: '这餐还缺热量', subtitle: '当时的记录没有热量明细，先拍一餐补上吧', autoCloseMs: 3000 });
        return;
      }
      void (async () => {
        const total = await saveMeal(f.items, 'manual');
        setSelDate(todayKey);
        setMode('home');
        fb.show({ title: '照着上次吃', subtitle: `${total ?? f.totalKcal} 千卡 · ${f.title}`, autoCloseMs: 3000 });
      })();
    }
  }, [saveMeal, todayKey]);

  /* ★ 2026-12-01：识别 + 分流（从 pickImage 拆出，供全屏预览 ✓ 之后调用）。
   *  ★ v3（用户）：识别成功 → 先弹「这一餐分析」卡展示结果（不入库）——卡内可手动修改
   *  （改千卡 / 删条目），底部「记录 / 重拍」两个按钮，点「记录」才入库。
   *  失败 → 手动选菜兜底。 */
  const recognizeFromUri = useCallback(async (workUri: string) => {
    const vlmReady = Boolean(FOOD_VLM.endpoint && FOOD_VLM.apiKey && FOOD_VLM.model);
    if (!vlmReady) {
      setSource('manual');
      setMode('detail');
      return;
    }
    setScanning(true);
    let aiItems: MealItem[] | null = null;
    try {
      // ★ 2026-12-03 提速：命中后台预读缓存则直接 await（通常已完成），否则现读
      const cached = b64CacheRef.current;
      const b64 = cached && cached.uri === workUri
        ? await cached.p
        : await FileSystem.readAsStringAsync(workUri, { encoding: FileSystem.EncodingType.Base64 });
      b64CacheRef.current = null; // 一次性消费，重拍后不会用旧图
      console.log('[FoodScan] 识别 base64 长度:', b64.length, 'uri=', workUri);
      aiItems = await recognizeMeal(b64);
    } catch { aiItems = null; b64CacheRef.current = null; }
    setScanning(false);
    if (aiItems && aiItems.length > 0) {
      setItems(aiItems);
      setSource('ai');
      setPreviewing(false); // 照片预览收起 → 结果卡无缝接上（照片在卡顶继续展示）
      setMealModal(true); // 先展示，等用户在卡内确认「记录」才入库
    } else {
      setPreviewing(false);
      setSource('manual');
      setMode('detail'); // 没认出来 → 手动选菜页（不编造分析）
      // ★ 2026-11-14：按真实失败原因给提示，不再一律甩锅给「照片太暗」。
      const reason = getLastRecognizeFailure();
      const msg =
        reason === 'auth' ? '识别服务鉴权失效，请联系客服更新；这一餐可以先手动选一下。'
        : reason === 'quota' ? '识别服务繁忙，稍后再试；这一餐可以先手动选一下。'
        : reason === 'timeout' || reason === 'network' ? '网络似乎不稳定，识别没连上；检查网络后可重拍，或直接手动选你吃了什么。'
        : reason === 'config' ? '识别服务暂未启用，请手动选你吃了什么。'
        : '照片可能太暗、太远或角度太斜。可以重拍一张（离食物近一点），或直接手动选你吃了什么。';
      Alert.alert('这次没认出来', msg);
    }
  }, [saveMeal]);

  /* ★ 2026-12-01（用户「都说了不要这一页了」）：拍照改走应用内相机（FoodCamera）——
   *  不再拉系统相机，系统相机自己的确认页（顶角 ✕/✓、照片缩中间）彻底移除。
   *  流程：应用内取景 → 快门 → 直接进全屏照片预览（底部 ✕ 重拍 / ✓ 记录）→ ✓ 才识别。
   *  相册选图仍走 ImagePicker（没有确认页问题），保持立即识别。 */
  const pickImage = useCallback(async (useCamera: boolean) => {
    if (useCamera) {
      setCamOpen(true);
      return;
    }
    try {
      const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!perm.granted) {
        Alert.alert('需要权限', '请在系统设置里允许访问相册');
        return;
      }
      const res = await ImagePicker.launchImageLibraryAsync({ quality: 0.6, base64: false, exif: false });
      if (res.canceled || !res.assets?.[0]) return;
      /* ★ v6：相册选图与拍照同一条管线 —— 照片先进全屏预览、内联识别指示，结果卡无缝接上 */
      shotGenRef.current += 1; // 使拍照路径的后台压缩失效，防止串图
      b64CacheRef.current = null;
      setPhotoUri(res.assets[0].uri);
      b64CacheRef.current = {
        uri: res.assets[0].uri,
        p: FileSystem.readAsStringAsync(res.assets[0].uri, { encoding: FileSystem.EncodingType.Base64 }),
      };
      void b64CacheRef.current.p.catch(() => { b64CacheRef.current = null; });
      setPreviewing(true);
      await recognizeFromUri(res.assets[0].uri);
    } catch (e) {
      setScanning(false);
      console.warn('[FoodScan] 读图失败:', e);
      Alert.alert('出错了', '读取照片失败，请重试');
    }
  }, [recognizeFromUri]);

  /* 应用内相机快门回调 —— ★ 2026-12-03（用户：「点击拍照的这一下要很快进入对勾叉界面」）
   *  旧链路：快门 → 等 1600px 压缩 → 关相机 → 预览（用户感到"反应一下"）。
   *  新链路：快门 → 立即关相机进预览（原图先用，取景已按 quality 0.6 出片）→
   *          压缩/base64 全在后台，压完静默把预览换成压缩图。
   *  风险兜底：华为原图曾显示全黑 → 预览若失败自动回退到压缩图（见 PhotoPreview onError）。 */
  const onCameraShot = useCallback(async (shotUri: string) => {
    const gen = ++shotGenRef.current; // 本次拍照代次
    b64CacheRef.current = null;       // 先清掉上一张的缓存
    setItems([]);
    setPicked(new Set());
    setPhotoUri(shotUri);
    // ★ 立刻进 ✕/✓，不等任何压缩（用户：「点击拍照这一下要很快」）
    setCamOpen(false);
    setPreviewing(true);

    // 原图先预读（万一用户秒点 ✓，用原图也不卡）；后台压缩完成后静默换成小图
    const primeCache = (uri: string) => {
      b64CacheRef.current = {
        uri,
        p: FileSystem.readAsStringAsync(uri, { encoding: FileSystem.EncodingType.Base64 }),
      };
      void b64CacheRef.current.p.catch(() => { b64CacheRef.current = null; });
    };
    primeCache(shotUri);

    void (async () => {
      try {
        const acts: ImageManipulator.Action[] = [{ resize: { width: 1600 } }];
        const comp = await ImageManipulator.manipulateAsync(
          shotUri, acts, { compress: 0.7, format: ImageManipulator.SaveFormat.JPEG },
        );
        // 代次不符 = 用户已重拍/进入识别，丢弃这次压缩结果，防止串图
        if (gen !== shotGenRef.current || b64CacheRef.current?.uri !== shotUri) return;
        setPhotoUri(comp.uri);
        primeCache(comp.uri);
      } catch (me) { console.warn('[FoodScan] 后台压缩失败，保留原图:', me); }
    })();
  }, []);

  const togglePick = (name: string) => {
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name); else next.add(name);
      return next;
    });
  };

  /* 手动选菜兜底路径的「确认记录」（detail 模式底栏）——AI 路径的保存已在识别成功时完成 */
  const onSave = async () => {
    const finalItems = source === 'ai'
      ? items
      : [...picked].map((name) => {
          const f = BUILT_IN_FOODS.find((x) => x.name === name)!;
          return { name: `${f.emoji} ${f.name}`, portion: f.portion, kcal: Math.round(f.kcal * PORTION_FACTORS[portionIdx].factor) };
        });
    if (!finalItems.length) return;
    const total = await saveMeal(finalItems, source);
    setItems([]);
    setPicked(new Set());
    setPhotoUri(null);
    setMode('home');
    // ★ 2026-11-29：保存成功后撒花+反馈卡（真实指标对比，口径诚实不打分）
    fb.show({ title: '记下这一餐', subtitle: `${total} 千卡 · 吃进肚子的，身体都记得`, autoCloseMs: 3000 });
  };

  /* ★ 2026-12-01（用户）：全屏预览的两个动作 ——
   *  ✕ 重拍：清掉这张，重新拉起相机；
   *  ✓ 记录：关闭预览 → 开始 AI 识别（识别成功自动入库，不再二次确认）。 */
  const retakePreview = () => {
    setPreviewing(false);
    setPhotoUri(null);
    void pickImage(true);
  };
  /* ★ v6（用户「不连贯」）：✓ 确认后照片不消失 —— 预览原地变成「识别中」（内联 pill），
   *  识别完结果卡直接上滑，中间不再有独立的全屏识别弹窗。 */
  const confirmPreview = () => {
    if (photoUri) void recognizeFromUri(photoUri);
  };
  /* ★ v3（用户）：「这一餐分析」卡的两个动作 ——
   *  记录：以卡内（可能被用户手动改过）的条目入库 → 撒花反馈 → 回主页；
   *  重拍：丢弃这张，重新拉起相机。下滑关闭（onClose）等同放弃这一餐。 */
  const onSaveFromCard = async (edited: MealItem[]) => {
    const total = await saveMeal(edited, 'ai');
    setMealModal(false);
    setItems([]);
    setPicked(new Set());
    setPhotoUri(null);
    setMode('home');
    fb.show({ title: '记下这一餐', subtitle: `${total} 千卡 · 吃进肚子的，身体都记得`, autoCloseMs: 3000 });
  };
  const onRetakeFromCard = () => {
    setMealModal(false);
    setItems([]);
    setPicked(new Set());
    setPhotoUri(null);
    void pickImage(true);
  };
  /* 「这一餐分析」卡下滑关闭：未记录 → 放弃这一餐 */
  const closeMealModal = () => {
    setMealModal(false);
    setItems([]);
    setPicked(new Set());
    setPhotoUri(null);
    setMode('home');
  };

  const hasResult = source === 'ai' ? items.length > 0 : picked.size > 0;
  const currentItems: MealItem[] = source === 'ai' ? items : mealItemsForAnalysis;

  /* ── 今日记录页当日数据 ── */
  const dayLogs = useMemo(
    () => logs.filter((l) => l.dateKey === selDate).sort((a, b) => b.ts - a.ts),
    [logs, selDate]
  );
  const dayItems = useMemo(() => dayLogs.flatMap((l) => l.items), [dayLogs]);
  const dayKcal = dayLogs.reduce((s, l) => s + l.totalKcal, 0);
  const dayMacros = useMemo(() => sumMacros(dayItems), [dayItems]);
  // ★ 2026-12-03：今日建议按已摄入动态改写（结论文案/推荐多吃/先少碰）
  const dayAdvice = useMemo(() => buildDayAdvice(target, dayKcal, dayMacros), [target, dayKcal, dayMacros]);

  return (
    <>
    <View style={styles.page}>
      {/* ★ home 有大图头：根渐变在图头区间保持 bgTop（配套 calmPageGradient），避免硬切线 */}
      <LinearGradient
        {...(mode === 'home' ? calmPageGradient() : {
          colors: [...theme.colors.bgGradStops] as unknown as string[],
          locations: [...theme.colors.bgGradLocs] as unknown as number[],
        })}
        style={StyleSheet.absoluteFill}
      />
      {/* ★ 2026-12-09 五页统一：home 用大图头（与睡眠/情绪同一套 CalmHero）；detail/library/meal 保持原普通头 */}
      {mode === 'home' ? (
        <CalmHero
          source={require('../assets/tool_food.jpg')}
          kicker="NUTRITION · BALANCE"
          title="营养搭配"
          sub="拍照记一餐 · 看懂今天的热量"
          onBack={() => navigation.goBack()}
        />
      ) : null}
      {/* 固定列结构：头部 + 内容（自己滚）+ 底栏（钉死屏幕底）。
       *  不再包 ScreenContainer——它自带外层 ScrollView，底栏会被外层滚动拖着走，永远钉不住。
       *  ★ home 模式顶部让给大图头，内容从 Hero 高度往下排。 */}
      <View style={[styles.col, mode === 'home' ? { paddingTop: 0 } : { paddingTop: theme.space.screen + insets.top }]}>
        {/* 头部 —— ★ 2026-12-09：home 已被大图头取代，只在非 home 且非 meal 时渲染普通头 */}
        {mode !== 'meal' && mode !== 'home' ? (
          <View style={styles.header}>
            {/* ★ 2026-11-14：去掉页面内重复的「返回」圆钮后，顶部返回在拍照态先回记录页，
                不再一点就直接退出整个饮食模块。 */}
            {/* ★ 2026-12-04（饮食改版）：home→退出模块；detail/library→回记录页 */}
            <TouchableOpacity activeOpacity={0.7} style={styles.back} onPress={() => setMode('home')}>
              <Icon name="back" size={theme.fontSize.h2} color={mm.colors.ink} strokeWidth={2.2} />
            </TouchableOpacity>
            <View style={styles.headText}>
              <Text style={styles.title}>{mode === 'detail' ? '拍照识别' : '食物库'}</Text>
              <Text style={styles.subtitle}>
                {mode === 'detail' ? '对准食物 · 自动识别'
                  : `${dayLogs.length > 0 ? '常吃排前 · ' : ''}想吃就抽一张`}
              </Text>
            </View>
          </View>
        ) : null}

        {mode === 'home' ? (
          <View style={styles.homeStack}>
            <ScrollView style={styles.bodyScroll} contentContainerStyle={styles.bodyScrollContent} showsVerticalScrollIndicator={false} bounces>
              {/* 日期步进器（SPEC §1：复用 DateAnchorPicker，±1 天 / 点中间弹日历 / 不可选未来） */}
              <DateAnchorPicker
                value={new Date(`${selDate}T00:00:00`)}
                onChange={onFoodDateChange}
                range="day"
                formatLabel={dayLabel}
              />

              {/* ① 汇总 + AI 建议合一卡（SPEC §3.1–3.4） */}
              <Card style={[hs.card, { borderRadius: mm.radius.card }]}>
                {/* 卡路里环（居中，SPEC §3.2） */}
                <View style={hs.ringWrap}>
                  <CalorieRing
                    kcal={dayKcal}
                    pct={target.kcal > 0 ? (dayKcal / target.kcal) * 100 : 0}
                    targetKcal={target.kcal}
                    onEditTarget={async (v: number) => {
                      await setKcalOverride(v);
                      setKcalOverrideState(v);
                    }}
                  />
                </View>
                {/* ★ 2026-12-03（用户「还剩多少餐不用写」）：移除整行，热量环已表达当日与目标 */}

                {/* 三大营养素 3 格（值 = 当日真实克数，SPEC §3.3） */}
                <View style={hs.mmacros}>
                  {(['protein', 'carbs', 'fat'] as const).map((k) => {
                    const goal = k === 'protein' ? target.proteinG : k === 'carbs' ? target.carbsG : target.fatG;
                    const got = dayMacros[k];
                    const c = MACRO_COLOR[k];
                    /* ★ 本轮（用户）：浅 tint 实底 → cardBg 磨砂玻璃（对齐首页/运动页），白字 mmLabelText/mmVal 在磨砂底上可读，彩色仅留 c.fg 圆点/进度条 */
                    return (
                      <View key={k} style={[hs.mm, { backgroundColor: theme.colors.cardBg, borderWidth: 1, borderColor: theme.colors.cardBorder }]}>
                        {/* ★ 2026-12-04（饮食改版）：进度条 → 独立小圆环（ProgressRing，占比 = 已吃/目标） */}
                        <ProgressRing progress={goal > 0 ? Math.min(1, got / goal) : 0} size={theme.sp(8.5)} stroke={theme.sp(1)} color={c.fg} track="rgba(255,255,255,0.14)" />
                        <Text style={hs.mmVal}>{Math.round(got)}<Text style={hs.mmUnit}> g</Text></Text>
                        <Text style={hs.mmGoal}>{c.label} / {goal}g</Text>
                      </View>
                    );
                  })}
                </View>

                {/* 激素相关矿物质 chips：已补（粉底）/ 还差（虚线）（SPEC §3.3，数据 = analyzeElements） */}
                {dayItems.length > 0 ? <MineralChips items={dayItems} /> : null}

                {/* MIRA AI · 今日建议（仅今天）：状态句（阶段·皮质醇·今日状态）→ 推荐多吃 / 少碰。
                 *  v18.99：原来的「推荐多吃/少碰」与 AI 建议行内容重复，合并成一块。 */}
                {selDate === todayKey ? (
                  <View style={hs.aiWrap}>
                    <View style={hs.aiSep} />

                    <View style={hs.conclusion}>
                      <Text style={hs.conclusionTitle}>{dayAdvice.title}</Text>
                      <Text style={hs.conclusionSub}>{dayAdvice.subtitle}</Text>
                    </View>
                    {/* 状态胶囊：你处于 X · 皮质醇 · 今天状态（有数据才出，不编）
                     * ★ 2026-12-03（用户：「未记录是个啥未记录，未记录就别显示那个标签了呗」）：
                     *   阶段没记录时不再显示「未记录」胶囊——空标签没有信息量。 */}
                    <View style={hs.statusTags}>
                      {phaseLabel && phaseLabel !== '未记录' ? (
                        <View style={hs.statusPill}>
                          <Text style={hs.statusPillText}>{phaseLabel}</Text>
                        </View>
                      ) : null}
                      {(() => {
                        const c = hormoneSnap?.cortisol;
                        if (!c?.ready) return (
                          <View style={hs.statusPill}>
                            <Text style={hs.statusPillText} numberOfLines={1}>皮质醇待同步</Text>
                          </View>
                        );
            let t: string = '皮质醇平稳';
            if (c.level === 'high') { t = '皮质醇偏高'; }
            else if (c.level === 'dysregulated') { t = '皮质醇节律略乱'; }
            return (
              <View style={hs.statusPill}>
                <Text style={hs.statusPillText}>{t}</Text>
              </View>
            );
                      })()}
                      <View style={hs.statusPill}>
                        <Text style={hs.statusPillText} numberOfLines={1}>今天状态 {todayStatusScore ?? '待同步'}</Text>
                      </View>
                    </View>

                    <View style={hs.adviceGrid}>
                      <View style={[hs.adviceCard, hs.adviceEat]}>
                        <Text style={hs.adviceCardTitle}>✦ 推荐多吃</Text>
                        {dayAdvice.focus.map((f) => <Text key={f} style={[hs.adviceLine, hs.adviceEatLine]}>{f}</Text>)}
                      </View>
                      <View style={[hs.adviceCard, hs.adviceAvoid]}>
                        <Text style={[hs.adviceCardTitle, hs.adviceAvoidTitle]}>↓ 先少碰</Text>
                        {dayAdvice.avoid.length > 0 ? dayAdvice.avoid.map((f) => <Text key={f} style={[hs.adviceLine, hs.adviceAvoidLine]}>{f}</Text>) : <Text style={[hs.adviceLine, hs.adviceAvoidLine]}>减少高糖和过度刺激</Text>}
                      </View>
                    </View>
                  </View>
                ) : null}
              </Card>

              {/* ② 餐次卡「今天」：emoji 格 + 餐名 + kcal（SPEC §3.5） */}
              {dayLogs.length > 0 ? (
                <Card style={[hs.card, { borderRadius: mm.radius.card }]}>
                  <Text style={hs.mealTitle}>{dayCardTitle(selDate)}</Text>
                  {dayLogs.map((l, i) => (
                    <MealRow
                      key={l.id}
                      log={l}
                      index={i}
                      onDelete={(id) => setLogs(deleteFoodLog(id))}
                      onPress={() => { setSelLog(l); setMode('meal'); }}
                    />
                  ))}
                </Card>
              ) : recap ? (
                // ★ 2026-11-15（上线测试 FOOD-SRC）：回顾·日卡来自 selfReportLog，
                //   FoodScan 只查 food_logs。两套源不一致时（历史/迁移/旧数据），
                //   至少要让用户看到「这一餐」本身，而不是一句「还没有记录」。
                <Card style={[hs.card, { borderRadius: mm.radius.card }]}>
                  <Text style={hs.mealTitle}>{dayCardTitle(selDate)} · 这一餐</Text>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: theme.sp(2), marginTop: theme.sp(1) }}>
                    {!!recap.imageUri && <RecapThumb uri={recap.imageUri} />}
                    <View style={{ flex: 1 }}>
                      <Text style={hs.emptyTitle}>{recap.title || '记录饮食'}</Text>
                      {!!recap.sub && <Text style={hs.emptySub}>{recap.sub}</Text>}
                      {!!recap.time && <Text style={hs.emptySub}>{recap.time}</Text>}
                    </View>
                  </View>
                  {!!recap.analysis && <Text style={[hs.emptySub, { marginTop: theme.sp(1) }]}>{recap.analysis}</Text>}
                  <Text style={[hs.emptySub, { marginTop: theme.sp(1) }]}>
                    这条记录来自回顾·日，尚未同步到今日饮食库，暂时没有热量与营养明细。重新拍一餐即可补全。
                  </Text>
                </Card>
              ) : (
                <Card style={[hs.card, { borderRadius: mm.radius.card }]}>
                  <Text style={hs.emptyTitle}>还没有记录</Text>
                  <Text style={hs.emptySub}>点下方「拍一餐」拍下你的饭，热量和营养会自动记到这里。</Text>
                </Card>
              )}

              <View style={{ height: theme.space.lg }} />
            </ScrollView>

            {/* 底部操作栏：贴住屏幕底（外层 paddingBottom 已清 0，这里只补 Home indicator 安全区） */}
            <View style={[styles.scanBtnWrap, { paddingBottom: Math.max(theme.sp(2), Math.round(insets.bottom * 0.4)) }]}>
              {/* ★ 2026-12-09（用户）：底部只要「食物库 + 拍照」两个并排按钮，科普不在这里展示 */}
              <View style={styles.actionRow}>
                <GlassCTA
                  variant="secondary"
                  style={styles.glassBtnSide}
                  contentStyle={styles.glassBtnContent}
                  onPress={() => setMode('library')}
                  accessibilityLabel="打开食物库"
                >
                  <Text style={glassText.secondary}>食物库</Text>
                </GlassCTA>
                <GlassCTA
                  variant="primary"
                  style={styles.glassBtnSide}
                  contentStyle={[styles.glassBtnContent, styles.glassBtnContentRow]}
                  onPress={() => pickImage(true)}
                  accessibilityLabel="拍照记一餐"
                >
                  <Text style={[glassText.primary, styles.glassBtnIco]}>📷</Text>
                  <Text style={glassText.primary}>拍照记一餐</Text>
                </GlassCTA>
              </View>
            </View>
          </View>
        ) : mode === 'library' ? (
          /* ★ 2026-12-04（饮食改版）：食物库（搜索 + 分类 + 网格 + 抽签） */
          <FoodLibraryView
            logs={logs}
            onRecord={recordQuickFood}
            onOpenDraw={(pool, tab) => setDrawSheet({ pool, tab })}
          />
        ) : mode === 'meal' && selLog ? (
          /* ★ 2026-12-04（饮食改版）：餐次详情（大图 + 成分拆解，只读 + 删除） */
          <MealDetailView
            log={selLog}
            target={{ kcal: target.kcal, proteinG: target.proteinG, carbsG: target.carbsG, fatG: target.fatG }}
            onBack={() => setMode('home')}
            onDelete={(id) => { setLogs(deleteFoodLog(id)); setSelLog(null); setMode('home'); }}
          />
        ) : (
          <>
            {/* 拍照落地页（★ 2026-11-14：移除与顶部重复的灰色「返回」圆钮） */}
            <ScrollView style={dt.scroll} contentContainerStyle={dt.scrollContent} showsVerticalScrollIndicator={false} bounces>
              {/* 取景框：照片 + 四角角标 + AI pill（识别中盖遮罩） */}
              {photoUri ? (
                <View style={dt.vf}>
                  <Image source={{ uri: photoUri }} style={dt.vfPhoto} resizeMode="cover" />
                  <View style={dt.vfDim} />
                  <View style={[dt.ck, dt.ckTL]} />
                  <View style={[dt.ck, dt.ckTR]} />
                  <View style={[dt.ck, dt.ckBL]} />
                  <View style={[dt.ck, dt.ckBR]} />
                  {/* ★ 2026-11-14（用户：下面又多出一个紫色的「Mira AI 没认出来」，可以去掉）：
                      移除紫色 AI 胶囊。失败时下方「没认出来？选一下你吃了什么」已是唯一兜底入口，
                      成功时直接弹餐食分析卡，都不需要这层重复提示。 */}
                  {scanning ? (
                    <View style={dt.vfScanning}>
                      <ActivityIndicator color={theme.colors.textWhite} />
                      <Text style={dt.vfScanningText}>AI 正在识别餐食…</Text>
                    </View>
                  ) : null}
                </View>
              ) : null}

              {!scanning && hasResult ? (
                <>
                  {/* 识别结果汇总卡 */}
                  <ResultCard items={currentItems} source={source} target={target} />
                  {/* 识别明细 */}
                  <ItemList items={currentItems} photoUri={photoUri} onRemove={(i) => {
                    if (source === 'ai') setItems(items.filter((_, j) => j !== i));
                    else {
                      const name = [...picked][i];
                      const next = new Set(picked);
                      next.delete(name);
                      setPicked(next);
                    }
                  }} />
                </>
              ) : null}

              {!scanning && !hasResult ? (
                <Card style={styles.resultCard}>
                  <TouchableOpacity style={styles.pickerHead} activeOpacity={0.7} onPress={() => setPickerOpen((v) => !v)}>
                    <Text style={styles.resultTitle}>{photoUri ? '没认出来？选一下你吃了什么' : '选择菜品（可多选）'}</Text>
                    {picked.size > 0 ? <Text style={styles.pickerCount}>已选 {picked.size}</Text> : null}
                    <View style={[styles.chev, pickerOpen && styles.chevOpen]}>
                      <Icon name="chevronRight" size={16} color={theme.colors.textSub} />
                    </View>
                  </TouchableOpacity>
                  {pickerOpen ? (
                    <>
                      <View style={styles.chipWrap}>
                        {BUILT_IN_FOODS.map((f) => {
                          const on = picked.has(f.name);
                          return (
                            <TouchableOpacity
                              key={f.name}
                              onPress={() => togglePick(f.name)}
                              style={[styles.chip, on && { backgroundColor: mm.colors.honeySoft, borderColor: mm.colors.honeyDeep }]}
                            >
                              <Text style={[styles.chipText, on && { color: mm.colors.honeyDeep, fontWeight: theme.weight.semibold }]}>
                                {f.emoji} {f.name}
                              </Text>
                            </TouchableOpacity>
                          );
                        })}
                      </View>
                      <View style={styles.portionRow}>
                        {PORTION_FACTORS.map((p, i) => (
                          <TouchableOpacity
                            key={p.label}
                            onPress={() => setPortionIdx(i)}
                            style={[styles.portionChip, i === portionIdx && styles.portionChipOn]}
                          >
                            <Text style={[styles.portionText, i === portionIdx && styles.portionTextOn]}>{p.label}</Text>
                          </TouchableOpacity>
                        ))}
                      </View>
                    </>
                  ) : null}
                </Card>
              ) : null}
            </ScrollView>

            {/* 底部操作栏：确认记录（渐变）+ 重拍（ghost）——贴底 */}
            {!scanning && hasResult ? (
              <View style={[styles.scanBtnWrap, { paddingBottom: Math.max(theme.sp(2), Math.round(insets.bottom * 0.4)) }]}>
                <View style={dt.ctaRow}>
                  <TouchableOpacity activeOpacity={0.7} style={{ flex: 1 }} onPress={() => { void onSave(); }}>
                    <LinearGradient
                      colors={[mm.colors.btnGradFrom, mm.colors.btnGradTo]}
                      start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }}
                      style={styles.scanBtnGrad}
                    >
                      <Icon name="check" size={18} color={mm.colors.btnTextOnGrad} strokeWidth={2} />
                      <Text style={styles.scanBtnText}>确认记录</Text>
                    </LinearGradient>
                  </TouchableOpacity>
                  <TouchableOpacity
                    activeOpacity={0.7}
                    style={dt.retakePill}
                    onPress={() => { setItems([]); setPicked(new Set()); pickImage(true); }}
                    accessibilityRole="button" accessibilityLabel="重拍"
                  >
                    <Text style={dt.retakeText}>重拍</Text>
                  </TouchableOpacity>
                </View>
              </View>
            ) : null}
          </>
        )}
      </View>
    </View>

    {/* ★ v6（用户「不连贯」）：独立的全屏识别浮层已移除 —— 识别中照片留在全屏预览上、指示内联（见 PhotoPreview scanning） */}
      {/* ★ 2026-12-01（用户）：应用内相机 —— 快门后直接进全屏预览，跳过系统相机确认页 */}
      {camOpen ? (
        <FoodCamera onShot={(uri) => void onCameraShot(uri)} onCancel={() => setCamOpen(false)} />
      ) : null}
      {/* ★ v6：拍完照的全屏预览 —— ✕ 重拍 / ✓ 记录；确认后照片不消失，原地变成「识别中」 */}
      {previewing && photoUri ? (
        <PhotoPreview uri={photoUri} scanning={scanning} onRetake={retakePreview} onConfirm={confirmPreview} />
      ) : null}
      {/* ★ v3（用户）：识别成功 → 分析卡先展示不入库，卡内可手动改（千卡/删条目），底部「记录/重拍」 */}
    {/* ★ 2026-12-04：抽签弹层挂根层（全屏遮罩，消除直角深块） */}
    {drawSheet ? (
      <BottomSheetOverlay onRequestClose={() => setDrawSheet(null)} closeLabel="关闭抽签">
        <DrawSheet
          list={drawSheet.pool}
          tab={drawSheet.tab}
          onRecord={(f) => { setDrawSheet(null); recordQuickFood(f); }}
          onClose={() => setDrawSheet(null)}
        />
      </BottomSheetOverlay>
    ) : null}
    <MealModal
      visible={mealModal}
      items={currentItems}
      target={target}
      dayKcal={dayKcal}
      phaseLabel={phaseLabel}
      hormoneSnap={hormoneSnap}
      photoUri={photoUri}
      onSave={onSaveFromCard}
      onRetake={onRetakeFromCard}
      onClose={closeMealModal}
    />
    {/* ★ 2026-12-01（用户）：每日热量目标编辑卡（absoluteFill 覆层，不用 Modal——RN Modal 盖不住底部导航条，v6 实锤） */}
    <TargetEditCard
      visible={targetModalVisible}
      baseKcal={baseKcal}
      kcalOverride={kcalOverride}
      kcalBase={kcalBase}
      input={targetInput}
      onInputChange={setTargetInput}
      onClose={() => setTargetModalVisible(false)}
      onSave={async (v) => {
        await setKcalOverride(v);
        setKcalOverrideState(v);
        setTargetModalVisible(false);
      }}
      onReset={async () => {
        await setKcalOverride(null);
        setKcalOverrideState(null);
        setTargetModalVisible(false);
      }}
    />
    </>
  );
}

/* ══════════════════ 通用小组件 ══════════════════ */

/** ★ 2026-12-01（用户：每日目标要可改）热量目标编辑卡。
 *  三级来源如实说明：手动设置 > 档案推算（Mifflin-St Jeor TDEE）> 1800 通用参考。
 *  保存后按新基准等比缩放阶段目标；「恢复自动计算」清除手动覆盖。 */
const tet = StyleSheet.create({
  absFill: { ...StyleSheet.absoluteFillObject, zIndex: 60, backgroundColor: 'rgba(10,18,36,0.72)', alignItems: 'center', justifyContent: 'center', paddingHorizontal: theme.sp(6) },
  card: { width: '100%', backgroundColor: theme.colors.bgBottom, borderRadius: mm.radius.card, padding: theme.sp(5), borderWidth: 1, borderColor: theme.colors.cardBorder },
  title: { fontSize: theme.fontSize.lg, fontWeight: theme.weight.semibold as any, color: theme.colors.textWhite },
  source: { fontSize: theme.fontSize.sm, color: theme.colors.textSub, marginTop: theme.sp(2), lineHeight: theme.fontSize.sm * 1.5 },
  inputRow: { flexDirection: 'row', alignItems: 'center', marginTop: theme.sp(4) },
  input: { flex: 1, backgroundColor: theme.colors.cardBg, borderWidth: 1, borderColor: theme.colors.cardBorder, borderRadius: theme.radius.md, color: theme.colors.textWhite, fontSize: theme.fontSize.h2, fontWeight: theme.weight.semibold as any, paddingHorizontal: theme.sp(3), paddingVertical: theme.sp(2.5) },
  unit: { color: theme.colors.textSub, fontSize: theme.fontSize.card, marginLeft: theme.sp(2) },
  btnRow: { flexDirection: 'row', marginTop: theme.sp(5) },
  ghost: { flex: 1, alignItems: 'center', justifyContent: 'center', borderRadius: theme.radius.pill, borderWidth: 1, borderColor: theme.colors.cardBorder, paddingVertical: theme.sp(3), marginRight: theme.sp(3) },
  ghostTxt: { color: theme.colors.textSub, fontSize: theme.fontSize.card },
  primary: { flex: 1.4, alignItems: 'center', justifyContent: 'center', borderRadius: theme.radius.pill, backgroundColor: '#FFFFFF', paddingVertical: theme.sp(3) },
  primaryTxt: { color: '#1B2240', fontSize: theme.fontSize.card, fontWeight: theme.weight.semibold as any },
  err: { color: mm.colors.roseDeep, fontSize: theme.fontSize.sm, marginTop: theme.sp(2) },
});

function TargetEditCard({ visible, baseKcal, kcalOverride, kcalBase, input, onInputChange, onClose, onSave, onReset }: {
  visible: boolean;
  baseKcal: number;
  kcalOverride: number | null;
  kcalBase: KcalBaseResult | null;
  input: string;
  onInputChange: (v: string) => void;
  onClose: () => void;
  onSave: (kcal: number) => void | Promise<void>;
  onReset: () => void | Promise<void>;
}) {
  const [err, setErr] = useState('');
  if (!visible) return null;
  const sourceNote = kcalOverride != null
    ? `当前目标：手动设置 ${kcalOverride} kcal（周期阶段按此基准等比调整）`
    : kcalBase
      ? `按你的档案推算（Mifflin-St Jeor 公式）：${kcalBase.sex === 'female' ? '女' : '男'} · ${kcalBase.age} 岁 · 基础代谢约 ${kcalBase.bmr} kcal × 活动系数 ${kcalBase.activityFactor} ≈ ${kcalBase.kcal} kcal。填体重变化后可在账户页更新档案。`
      : `还没填身高体重，按通用参考 ${FALLBACK_BASE_KCAL} kcal。填写档案后可按身体数据自动计算。`;
  const save = () => {
    const n = Number(input.replace(/[^\d]/g, ''));
    if (!Number.isFinite(n) || n < 800 || n > 6000) {
      setErr('请输入 800–6000 之间的数值');
      return;
    }
    setErr('');
    void onSave(n);
  };
  return (
    <View style={tet.absFill}>
      <TouchableOpacity activeOpacity={1} style={StyleSheet.absoluteFill} onPress={onClose} />
      <View style={tet.card}>
        <Text style={tet.title}>每日热量目标</Text>
        <Text style={tet.source}>{sourceNote}</Text>
        <View style={tet.inputRow}>
          <TextInput
            style={tet.input}
            value={input}
            onChangeText={(v) => { setErr(''); onInputChange(v.replace(/[^\d]/g, '').slice(0, 4)); }}
            keyboardType="number-pad"
            maxLength={4}
          />
          <Text style={tet.unit}>kcal / 天</Text>
        </View>
        {err ? <Text style={tet.err}>{err}</Text> : null}
        <View style={tet.btnRow}>
          {kcalOverride != null ? (
            <TouchableOpacity style={tet.ghost} activeOpacity={0.7} onPress={() => void onReset()}>
              <Text style={tet.ghostTxt}>恢复自动计算</Text>
            </TouchableOpacity>
          ) : (
            <TouchableOpacity style={tet.ghost} activeOpacity={0.7} onPress={onClose}>
              <Text style={tet.ghostTxt}>取消</Text>
            </TouchableOpacity>
          )}
          <TouchableOpacity style={tet.primary} activeOpacity={0.8} onPress={save}>
            <Text style={tet.primaryTxt}>保存（当前 {baseKcal}）</Text>
          </TouchableOpacity>
        </View>
      </View>
    </View>
  );
}

const SCAN_HINTS = ['正在上传照片…', 'AI 正在看这餐吃了什么…', '正在估算热量和营养素…', '马上就好，正在整理分析…'];
/** ★ 2026-11-03：识别中全屏浮层 —— 已用秒数 + 分阶段提示，让 3~10s 的等待有明确预期
 *  ★ 2026-11-29（v167，用户：识别卡片太浅、底下文字透出来）：① Modal → 页内 absoluteFill
 *  遮罩（RN 0.74 Modal 盖不住底部导航条 inset，v161/v163 同款根因）；② 卡底从半透明
 *  cardBg 改为实底 bgBottom，底层文字不再透出来。 */
function ScanOverlay({ visible }: { visible: boolean }) {
  const [sec, setSec] = useState(0);
  useEffect(() => {
    if (!visible) { setSec(0); return; }
    const t = setInterval(() => setSec((s) => s + 1), 1000);
    return () => clearInterval(t);
  }, [visible]);
  const hint = SCAN_HINTS[Math.min(SCAN_HINTS.length - 1, Math.floor(sec / 3))];
  if (!visible) return null;
  return (
    <View style={[StyleSheet.absoluteFill, { backgroundColor: theme.colors.ui.scrimDark, alignItems: 'center', justifyContent: 'center' }]}>
      <View style={{ alignItems: 'center', paddingVertical: theme.sp(6), paddingHorizontal: theme.sp(8), borderRadius: theme.radius.card, backgroundColor: theme.colors.bgBottom, borderWidth: 1, borderColor: theme.colors.cardBorder }}>
        <ActivityIndicator size="large" color={mm.colors.btnGradFrom} />
        <Text style={{ color: theme.colors.textTitle, fontSize: theme.fontSize.body, fontWeight: '600', marginTop: theme.sp(4) }}>AI 正在识别餐食</Text>
        <Text style={{ color: theme.colors.textSub, fontSize: theme.fontSize.sm, marginTop: theme.sp(2) }}>{hint}（{sec}s）</Text>
      </View>
    </View>
  );
}

/** 卡路里弧（★ 2026-10-11 改：整圈圆环 → 宽扁大弧，样式对齐身体年龄）：弧 = 已摄入/目标，轨道 emptyFill。
 *  内容不变：中央仍是「kcal / target kcal」。
 *  ★ 2026-12-01（用户：目标要可改）：目标数字可点，弹编辑卡。 */
function CalorieRing({ kcal, pct, targetKcal, onEditTarget }: {
  kcal: number; pct: number; targetKcal: number; onEditTarget: (v: number) => void | Promise<void>;
}) {
  // ★ 2026-12-03（用户「直接在 885 右边加个箭头，直接改，不要弹窗」）：
  //   目标热量改为环内行内编辑——点箭头 → 就地输入框 → 回车/失焦即保存。
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const commit = () => {
    const n = Number(draft.replace(/[^\d]/g, ''));
    if (Number.isFinite(n) && n >= 800 && n <= 6000 && n !== targetKcal) void onEditTarget(n);
    setEditing(false);
  };
  return (
    <TickGauge pct={pct} color={mm.colors.honeyCore}>
      <View style={{ alignItems: 'center' }}>
        <View style={mc.kcalRow}>
          <Text style={mc.ringKcal}>{kcal.toLocaleString('en-US')}</Text>
          <TouchableOpacity
            activeOpacity={0.6}
            accessibilityRole="button"
            accessibilityLabel="修改每日热量目标"
            hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
            onPress={() => { setDraft(String(targetKcal)); setEditing(true); }}
          >
            <Svg width={15} height={15} viewBox="0 0 24 24" fill="none" stroke={mm.colors.inkFaint} strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round">
              <Path d="M12 20h9" /><Path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" />
            </Svg>
          </TouchableOpacity>
        </View>
        {editing ? (
          <View style={mc.targetEditRow}>
            <TextInput
              autoFocus
              selectTextOnFocus
              style={mc.targetInput}
              value={draft}
              onChangeText={(v) => setDraft(v.replace(/[^\d]/g, '').slice(0, 4))}
              keyboardType="number-pad"
              returnKeyType="done"
              onSubmitEditing={commit}
              onBlur={commit}
            />
            <Text style={mc.ringTarget}>kcal / 天 · 回车确认</Text>
          </View>
        ) : (
          <Text style={mc.ringTarget}>/ {targetKcal} kcal</Text>
        )}
      </View>
    </TickGauge>
  );
}

/** 元素小标签行（镁·有 锌·无…，8.5px 圆角小方块） */
function ElemTags({ items }: { items: MealItem[] }) {
  const tags = elemTags(items);
  return (
    <View style={et.wrap}>
      {tags.map((t) => (
        <View key={t.key} style={[et.tag, t.on ? et.tagOn : et.tagNo]}>
          <Text style={[et.tagText, { color: t.on ? mm.colors.limeDeep : mm.colors.inkFaint }]}>
            {t.label}·{t.on ? '有' : '无'}
          </Text>
        </View>
      ))}
    </View>
  );
}

/** 激素相关矿物质 chips（SPEC §3.3）：已补 = roseTint 底 roseDeep 字；还差 = 透明底虚线框。
 *  数据 = analyzeElements 逐元素判断（镁/锌/铁/钙），不写死。 */
function MineralChips({ items }: { items: MealItem[] }) {
  const res = analyzeElements(items);
  const chips = TAG_KEYS.map((k) => {
    const r = res.find((x) => x.key === k);
    return { label: ELEMENT_META[k].label, on: Boolean(r?.present) };
  });
  return (
    <View style={ms2.wrap}>
      {chips.map((c) => (c.on ? (
        <View key={c.label} style={[ms2.chip, { backgroundColor: theme.colors.cardBg, borderWidth: 1, borderColor: theme.colors.cardBorder }]}>
          <Text style={[ms2.chipText, { color: mm.colors.inkSoft }]}>{c.label}</Text>
        </View>
      ) : (
        <View key={c.label} style={ms2.chipOff}>
          <Text style={ms2.chipOffText}>{c.label}</Text>
        </View>
      )))}
    </View>
  );
}

/** 餐次行（SPEC §3.5）：tint 色 emoji 格 + 餐名 · 首菜 + 右侧 kcal + 删除
 *  ★ 2026-12-04（饮食改版）：整行可点 → 餐次详情（大图 + 成分拆解），右侧加 chevron */
const MEAL_TILE_BG = [mm.colors.honeyTint, mm.colors.limeTint, mm.colors.skyTint];
/** 菜名开头的 emoji（识别/手动菜名都带前缀图标） */
function leadingEmoji(name: string): string {
  const m = name.match(/^([^\u4e00-\u9fa5A-Za-z0-9·]+)/);
  return m ? m[1] : '🍽';
}
function MealRow({ log, onDelete, index, onPress }: { log: FoodLog; onDelete: (id: string) => void; index: number; onPress?: () => void }) {
  const first = log.items[0] ? stripEmoji(log.items[0].name).slice(0, 8) : '记录';
  const emoji = log.items[0] ? leadingEmoji(log.items[0].name) : '🍽';
  // 当餐三大营养素（克）与热量占比
  const macros = sumMacros(log.items);
  const c = macroCals(macros);
  const totalC = Math.max(1, c.total);
  const pPct = Math.round((c.protein / totalC) * 100);
  const cPct = Math.round((c.carbs / totalC) * 100);
  const fPct = Math.max(0, 100 - pPct - cPct);
  // 当餐元素（钙 / 铁 / 锌 / 硒）
  const els = analyzeElements(log.items);
  const elOn = (k: ElementKey) => Boolean(els.find((e) => e.key === k)?.present);
  return (
    <TouchableOpacity
      style={mr.row}
      activeOpacity={onPress ? 0.75 : 1}
      disabled={!onPress}
      onPress={onPress}
      accessibilityRole={onPress ? 'button' : undefined}
      accessibilityLabel={onPress ? `查看${mealNameOf(log.ts)}详情，${log.totalKcal} 千卡` : undefined}
    >
      <View style={mr.top}>
        {log.photoUri ? (
          <Image source={{ uri: log.photoUri }} style={mr.tilePhoto} resizeMode="cover" />
        ) : (
          <View style={[mr.tile, { backgroundColor: MEAL_TILE_BG[index % MEAL_TILE_BG.length] }]}>
            <Text style={mr.tileEmoji}>{emoji}</Text>
          </View>
        )}
        <View style={mr.main}>
          <Text style={mr.name} numberOfLines={1}>{mealNameOf(log.ts)} · {first}</Text>
          <Text style={mr.kcal}>{log.totalKcal} kcal</Text>
        </View>
        {onPress ? <Icon name="chevronRight" size={16} color={theme.colors.textSub} /> : null}
        <TouchableOpacity onPress={() => onDelete(log.id)} hitSlop={{ top: 8, right: 8, bottom: 8, left: 8 }}>
          <Icon name="close" size={15} color={theme.colors.textSub} />
        </TouchableOpacity>
      </View>

      {c.total > 1 ? (
        <>
          {/* 宏量比例条（按热量占比）+ 图例 */}
          <View style={mr.macroBar}>
            <View style={[mr.seg, { flex: pPct, backgroundColor: MACRO_COLOR.protein.fg }]} />
            <View style={[mr.seg, { flex: cPct, backgroundColor: MACRO_COLOR.carbs.fg }]} />
            <View style={[mr.seg, { flex: fPct, backgroundColor: MACRO_COLOR.fat.fg }]} />
          </View>
          <View style={mr.legend}>
            <View style={mr.legItem}><View style={[mr.legDot, { backgroundColor: MACRO_COLOR.protein.fg }]} /><Text style={mr.legText}>蛋白 {Math.round(macros.protein)}g · {pPct}%</Text></View>
            <View style={mr.legItem}><View style={[mr.legDot, { backgroundColor: MACRO_COLOR.carbs.fg }]} /><Text style={mr.legText}>碳水 {Math.round(macros.carbs)}g · {cPct}%</Text></View>
            <View style={mr.legItem}><View style={[mr.legDot, { backgroundColor: MACRO_COLOR.fat.fg }]} /><Text style={mr.legText}>脂肪 {Math.round(macros.fat)}g · {fPct}%</Text></View>
          </View>
        </>
      ) : null}

      {/* 元素标签：钙 / 铁 / 锌 / 硒（有 / 少） */}
      <View style={mr.elRow}>
        {(['ca', 'fe', 'zn', 'se'] as ElementKey[]).map((k) => {
          const on = elOn(k);
          return (
            <View key={k} style={[mr.elTag, on ? mr.elOn : mr.elOff]}>
              <Text style={[mr.elText, { color: on ? mm.colors.limeDeep : mm.colors.inkFaint }]}>{ELEMENT_META[k].label}·{on ? '有' : '少'}</Text>
            </View>
          );
        })}
      </View>
    </TouchableOpacity>
  );
}

/** 识别结果汇总卡（HTML ① 的 card + kcalrow + macros + ehint） */
function ResultCard({ items, source, target }: {
  items: MealItem[];
  source: 'ai' | 'manual';
  target: PhaseNutritionTarget;
}) {
  const mealKcal = items.reduce((s, it) => s + it.kcal, 0);
  const macros = sumMacros(items);
  const c = macroCals(macros);
  const pct = target.kcal > 0 ? Math.min(100, Math.round((mealKcal / target.kcal) * 100)) : 0;
  const total = Math.max(1, c.total);
  const pPct = Math.round((c.protein / total) * 100);
  const cPct = Math.round((c.carbs / total) * 100);
  const fPct = Math.max(0, 100 - pPct - cPct);
  const hasMacro = c.total > 0;

  const wordFor = (k: 'protein' | 'carbs' | 'fat', v: number) =>
    k === 'protein' ? (v >= 25 ? '充足' : v >= 15 ? '适中' : '偏少')
      : k === 'carbs' ? (v >= 50 ? '主要来源' : v >= 35 ? '适中' : '偏少')
        : (v >= 40 ? '偏重' : v >= 25 ? '适中' : '清爽');

  const res = analyzeElements(items);
  const rich = TAG_KEYS.map((k) => res.find((x) => x.key === k)).filter((r) => r && r.present).map((r) => r!.label).slice(0, 2);
  const lack = TAG_KEYS.map((k) => res.find((x) => x.key === k)).filter((r) => r && !r.present).map((r) => r!.label).slice(0, 2);

  const rows: Array<{ k: 'protein' | 'carbs' | 'fat'; pct: number }> = [
    { k: 'protein', pct: pPct },
    { k: 'carbs', pct: cPct },
    { k: 'fat', pct: fPct },
  ];

  return (
    <Card style={[rc.card, { borderRadius: mm.radius.card }]}>
      <View style={rc.head}>
        <View style={{ flex: 1 }}>
          <Text style={rc.title}>识别结果</Text>
          <Text style={rc.sub}>共 {items.length} 项菜品 · {source === 'ai' ? 'AI 按图估算' : '手动选择'}</Text>
        </View>
        <View style={rc.conf}>
          <Text style={rc.confText}>{source === 'ai' ? 'AI 识别' : '手动选择'}</Text>
        </View>
      </View>

      <View style={rc.kcalRow}>
        <Text style={rc.kcal}>{mealKcal}</Text>
        <Text style={rc.kcalUnit}>kcal</Text>
        <View style={rc.share}>
          <Text style={rc.shareLabel}>占今日预算</Text>
          <Text style={rc.shareVal}>{pct}%</Text>
        </View>
      </View>

      <View style={rc.macros}>
        {rows.map(({ k, pct: v }) => {
          const cfg = MACRO_COLOR[k];
          return (
            <View key={k} style={rc.mrow}>
              <View style={[rc.md, { backgroundColor: cfg.fg }]} />
              <Text style={rc.ml}>{cfg.label}</Text>
              <View style={rc.track}>
                <View style={[rc.fill, { width: `${hasMacro ? v : 0}%`, backgroundColor: cfg.fg }]} />
              </View>
              <Text style={[rc.mv, { color: cfg.deep }]}>
                {hasMacro ? `${wordFor(k, v)} · ${v}%` : '暂无 · 0%'}
              </Text>
            </View>
          );
        })}
      </View>

      {(rich.length > 0 || lack.length > 0) ? (
        <Text style={rc.ehint}>
          {rich.length > 0 ? `本餐已补 ${rich.join(' · ')}` : ''}
          {rich.length > 0 && lack.length > 0 ? ' ｜ ' : ''}
          {lack.length > 0 ? `还缺 ${lack.join(' · ')}` : ''}
          {' —— AI 按食材估算，无需手动输入'}
        </Text>
      ) : null}
    </Card>
  );
}

/** 识别明细列表：每行 缩略图（emoji 占位）+ 名/份量 + 元素标签 + kcal + 删除 */
function ItemList({ items, photoUri, onRemove }: {
  items: MealItem[];
  photoUri: string | null;
  onRemove: (index: number) => void;
}) {
  return (
    <View style={il.wrap}>
      {items.map((it, i) => {
        const name = stripEmoji(it.name);
        return (
          <View key={`${it.name}-${i}`} style={il.row}>
            <View style={il.thumb}>
              {photoUri ? (
                <Image source={{ uri: photoUri }} style={il.thumbImg} resizeMode="cover" />
              ) : (
                <View style={[il.thumbImg, { backgroundColor: mm.colors.honeySoft, alignItems: 'center', justifyContent: 'center' }]}>
                  <Text style={il.thumbInitial}>{name.charAt(0)}</Text>
                </View>
              )}
            </View>
            <View style={il.box}>
              <Text style={il.name} numberOfLines={1}>{name}</Text>
              <Text style={il.portion}>{it.portion}</Text>
              <ElemTags items={[it]} />
            </View>
            <Text style={il.kcal}>{it.kcal}<Text style={il.kcalUnit}> kcal</Text></Text>
            <TouchableOpacity onPress={() => onRemove(i)} hitSlop={{ top: 10, right: 10, bottom: 10, left: 10 }}>
              <Icon name="close" size={15} color={theme.colors.textSub} />
            </TouchableOpacity>
          </View>
        );
      })}
    </View>
  );
}

/** ★ 2026-12-01（用户「都说了不要这一页了」）：应用内相机。
 *  系统相机会自带一个确认页（✕/✓ 挂顶角、照片缩中间、黑边），样式不受我们控制，
 *  用户明确不要这一页。改为应用内取景：全屏相机 + 底部快门，拍完直接回调 onShot，
 *  由父级接全屏照片预览 —— 系统确认页从流程里彻底消失。
 *  顶部左 ✕ = 取消返回；右下 = 前后摄翻转。 */
function FoodCamera({ onShot, onCancel }: {
  onShot: (uri: string) => void;
  onCancel: () => void;
}) {
  const camRef = useRef<CameraView>(null);
  const [perm, requestPerm] = useCameraPermissions();
  const [facing, setFacing] = useState<'back' | 'front'>('back');
  const [busy, setBusy] = useState(false);
  const insets = useSafeAreaInsets();
  useEffect(() => {
    if (perm && !perm.granted) void requestPerm();
  }, [perm, requestPerm]);
  const shoot = async () => {
    if (busy) return;
    setBusy(true);
    try {
      // ★ 2026-12-01：去掉 skipProcessing:true —— expo 文档明确警告部分安卓机型
      //   （华为实测）会产出黑图/旋转图；走完整处理管线换稳定。
      const p = await camRef.current?.takePictureAsync({ quality: 0.6 });
      if (p?.uri) onShot(p.uri);
    } catch (e) {
      console.warn('[FoodScan] 拍照失败:', e);
    } finally {
      setBusy(false);
    }
  };
  /* 权限还没拿到：给引导 + 取消 */
  if (!perm) return null;
  if (!perm.granted) {
    return (
      <View style={fc.wrap}>
        <Text style={fc.permText}>需要相机权限才能拍一餐</Text>
        <TouchableOpacity activeOpacity={0.7} style={fc.permBtn} onPress={() => void requestPerm()}>
          <Text style={fc.permBtnText}>去授权</Text>
        </TouchableOpacity>
        <TouchableOpacity activeOpacity={0.7} onPress={onCancel} style={{ marginTop: theme.sp(3) }}>
          <Text style={fc.permCancel}>先不拍了</Text>
        </TouchableOpacity>
      </View>
    );
  }
  return (
    <View style={fc.wrap}>
      <CameraView ref={camRef} style={StyleSheet.absoluteFill} facing={facing} mode="picture" />
      {/* 左上 ✕ 取消 */}
      <TouchableOpacity
        activeOpacity={0.7}
        onPress={onCancel}
        accessibilityRole="button" accessibilityLabel="取消拍照"
        style={[fc.topBtn, { top: Math.max(theme.sp(3), insets.top + theme.sp(1)) }]}
      >
        <Icon name="close" size={22} color={theme.colors.textWhite} strokeWidth={2.2} />
      </TouchableOpacity>
      {/* 底部：翻转 · 快门 */}
      <View style={[fc.bottomBar, { paddingBottom: Math.max(theme.sp(4), insets.bottom + theme.sp(3)) }]}>
        <TouchableOpacity
          activeOpacity={0.7} style={fc.flip}
          onPress={() => setFacing((f) => (f === 'back' ? 'front' : 'back'))}
          accessibilityRole="button" accessibilityLabel="翻转摄像头"
        >
          <Icon name="sync" size={20} color={theme.colors.textWhite} strokeWidth={2} />
        </TouchableOpacity>
        <TouchableOpacity
          activeOpacity={0.8} onPress={() => void shoot()} disabled={busy}
          accessibilityRole="button" accessibilityLabel="快门"
          style={[fc.shutter, busy && { opacity: 0.5 }]}
        >
          <View style={fc.shutterCore} />
        </TouchableOpacity>
        <View style={fc.flipSpace} />
      </View>
    </View>
  );
}

/* ── 应用内相机样式 ── */
const fc = StyleSheet.create({
  wrap: { ...StyleSheet.absoluteFillObject, backgroundColor: '#000000', justifyContent: 'center', alignItems: 'center' },
  topBtn: {
    position: 'absolute', left: theme.sp(3),
    width: theme.sp(11), height: theme.sp(11), borderRadius: theme.radius.pill,
    alignItems: 'center', justifyContent: 'center',
    backgroundColor: 'rgba(0,0,0,0.35)',
  },
  bottomBar: {
    position: 'absolute', left: 0, right: 0, bottom: 0,
    flexDirection: 'row', alignItems: 'center',
  },
  /* 快门：外圈白环 + 内芯白圆（拍照通用语言），按下时内芯可用 busy 变灰 */
  shutter: {
    flex: 1, alignItems: 'center', justifyContent: 'center',
  },
  shutterCore: {
    width: theme.sp(16), height: theme.sp(16), borderRadius: theme.radius.pill,
    backgroundColor: '#FFFFFF',
    borderWidth: theme.sp(0.7), borderColor: 'rgba(255,255,255,0.9)',
  },
  flip: {
    width: theme.sp(11), height: theme.sp(11), borderRadius: theme.radius.pill,
    alignItems: 'center', justifyContent: 'center',
    backgroundColor: 'rgba(0,0,0,0.35)', marginHorizontal: theme.sp(3),
  },
  flipSpace: { width: theme.sp(17), marginHorizontal: theme.sp(3) },
  permText: { color: theme.colors.textWhite, fontSize: theme.fontSize.body, textAlign: 'center' },
  permBtn: {
    marginTop: theme.sp(4), alignSelf: 'center',
    paddingHorizontal: theme.sp(6), height: theme.sp(12), borderRadius: theme.radius.pill,
    backgroundColor: '#FFFFFF', alignItems: 'center', justifyContent: 'center',
  },
  permBtnText: { color: '#111111', fontSize: theme.fontSize.body, fontWeight: theme.weight.semibold as any },
  permCancel: { color: 'rgba(255,255,255,0.7)', fontSize: theme.fontSize.sm },
  /* perm wrap 复用 fc.wrap（居中由 justifyContent 处理不了 → 单独一行） */
});

/** ★ 2026-12-01（用户）：拍完照的全屏照片预览 —— 照片铺满全屏，底部 ✕ 重拍 / ✓ 记录。
 *  重拍/确认是「这张照片要不要用」的决策，属于拍照步骤；识别分析卡不再重复问。
 *  ★ v2：挂载时机已延迟到相机页完全关闭（见 pickImage），这里再做 240ms 淡入，
 *  杜绝「半个照片叠在相机页上」的重影。 */
/* ★ v6（用户「不连贯」）：照片确认后不再切到独立的全屏识别弹窗 —— 照片留在全屏预览上，
 *  识别中在照片中央叠一枚半透明小 pill（转圈 + 一行字），识别完结果卡直接上滑 —— Cal AI 式连贯流程。
 *  scanning=true 时隐藏 ✕/✓（已经确认过了）。 */
function PhotoPreview({ uri, scanning, onRetake, onConfirm }: {
  uri: string;
  scanning?: boolean;
  onRetake: () => void;
  onConfirm: () => void;
}) {
  const insets = useSafeAreaInsets();
  const fade = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.timing(fade, { toValue: 1, duration: 240, easing: Easing.out(Easing.quad), useNativeDriver: true }).start();
  }, [fade]);
  /* ★ 2026-12-03（用户：「拍照不丝滑，拍完要等一会儿」）：
   *   实测拍照→预览 <0.5s，真正慢的是点 ✓ 后的 VLM 识别（~17s）。
   *   v6 把分阶段提示换成了静态小转圈，等待无预期 → 显得"卡住"。
   *   这里恢复秒数 + 分阶段文案，但仍保持照片中央内联 pill（不遮挡画面）。 */
  const [scanSec, setScanSec] = useState(0);
  useEffect(() => {
    if (!scanning) { setScanSec(0); return; }
    const t = setInterval(() => setScanSec((s) => s + 1), 1000);
    return () => clearInterval(t);
  }, [scanning]);
  const scanHint = SCAN_HINTS[Math.min(SCAN_HINTS.length - 1, Math.floor(scanSec / 4))];
  return (
    <Animated.View style={[pv.wrap, { opacity: fade }]}>
      <Image
        source={{ uri }}
        style={pv.photo}
        resizeMode="contain"
        onError={(e) => console.warn('[FoodScan] 预览图加载失败:', e.nativeEvent?.error)}
        onLoad={() => console.log('[FoodScan] 预览图加载成功 uri=', uri)}
      />
      {scanning ? (
        <View style={pv.scanPill} pointerEvents="none">
          <ActivityIndicator size="small" color={theme.colors.textWhite} />
          <View style={pv.scanTextCol}>
            <Text style={pv.scanText}>{scanHint}</Text>
            <Text style={pv.scanSub}>{scanSec > 0 ? `已等待 ${scanSec} 秒 · 通常 10~20 秒` : '刚开始'}</Text>
          </View>
        </View>
      ) : (
        <View style={[pv.btnRow, { paddingBottom: Math.max(theme.sp(4), insets.bottom + theme.sp(3)) }]}>
          <TouchableOpacity activeOpacity={0.7} style={[pv.circle, pv.cross]} onPress={onRetake} accessibilityRole="button" accessibilityLabel="重拍">
            <Icon name="close" size={22} color={theme.colors.textWhite} strokeWidth={2.2} />
          </TouchableOpacity>
          <TouchableOpacity activeOpacity={0.7} style={[pv.circle, pv.check]} onPress={onConfirm} accessibilityRole="button" accessibilityLabel="确认记录">
            <Icon name="check" size={24} color="#111111" strokeWidth={2.6} />
          </TouchableOpacity>
        </View>
      )}
    </Animated.View>
  );
}

/* ── 全屏照片预览样式 ── */
const pv = StyleSheet.create({
  wrap: { ...StyleSheet.absoluteFillObject, backgroundColor: '#000000', justifyContent: 'center' },
  photo: { ...StyleSheet.absoluteFillObject, width: '100%', height: '100%' },
  btnRow: {
    position: 'absolute', left: 0, right: 0, bottom: 0,
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-evenly',
  },
  circle: { width: theme.sp(15), height: theme.sp(15), borderRadius: theme.radius.pill, alignItems: 'center', justifyContent: 'center' },
  /* ✕ = 重拍：半透明磨砂圆，白描边白叉（相机复查的通用语言） */
  cross: { backgroundColor: 'rgba(255,255,255,0.14)', borderWidth: 1.5, borderColor: 'rgba(255,255,255,0.55)' },
  /* ✓ = 记录：实心白圆 + 深色对勾，视觉权重明显高于 ✕（主操作） */
  check: { backgroundColor: '#FFFFFF' },
  /* ★ v6：识别中的内联指示 pill（照片中央，半透明，不遮挡整个画面） */
  scanPill: {
    position: 'absolute', alignSelf: 'center', top: '50%',
    flexDirection: 'row', alignItems: 'center', gap: theme.sp(2),
    backgroundColor: 'rgba(0,0,0,0.55)', borderRadius: theme.radius.pill,
    paddingHorizontal: theme.sp(4), paddingVertical: theme.sp(2.5),
  },
  scanText: { fontSize: theme.fontSize.sm, fontWeight: theme.weight.semibold as any, color: theme.colors.textWhite },
  scanTextCol: { gap: 2 },
  scanSub: { fontSize: theme.fontSize.xs, color: 'rgba(255,255,255,0.75)' },
});

/* ══════════════════ 餐食分析弹卡（Modal）══════════════════ */
/**
 * ★ 本轮（用户：「拍照之后要先弹出卡片展示这一餐的分析结果……了解了之后再回到营养搭配主页」）：
 * 拍照识别成功后弹出的半屏分析卡。内容：吃了什么 / 营养含量（蛋白·碳水·脂肪 g + 占比）/
 * 矿物质（镁锌铁钙 有/无）/ 适不适合现在吃（结合剩余预算 + 皮质醇）/ 建议。
 * ★ v3（用户）：识别成功**先不入库**。「吃了什么」每条可手动改（改千卡 / 删条目），
 * 底部「重拍 / 记录」两个按钮 —— 记录才入库，重拍丢弃重拍。
 */
function MealModal({ visible, items, target, dayKcal, phaseLabel, hormoneSnap, photoUri, onSave, onRetake, onClose }: {
  visible: boolean;
  items: MealItem[];
  target: PhaseNutritionTarget;
  dayKcal: number;
  phaseLabel: string;
  hormoneSnap: HormoneNutritionSnapshot | null;
  photoUri: string | null;
  onSave: (items: MealItem[]) => void;
  onRetake: () => void;
  onClose: () => void;
}) {
  /* 可编辑副本：卡片打开时从识别结果同步；用户改千卡 / 删条目只动这份 */
  const [editItems, setEditItems] = useState<MealItem[]>(items);
  /* ★ v5：当前正在编辑的条目下标（点 chip 弹输入框，blur 收起） */
  const [editingIdx, setEditingIdx] = useState<number | null>(null);
  useEffect(() => {
    if (visible) { setEditItems(items); setEditingIdx(null); }
  }, [visible, items]);
  /* ★ v5.1：编辑态按返回 = 只收起输入框，不丢弃整卡（BottomSheetOverlay 的返回是关卡=放弃这餐，
   *  用户改数字时按返回想收键盘会把整卡丢掉——本 handler 后订阅、先触发，编辑态拦截返回） */
  useEffect(() => {
    if (!visible || editingIdx === null) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => { setEditingIdx(null); return true; });
    return () => sub.remove();
  }, [visible, editingIdx]);

  const mealKcal = editItems.reduce((s, it) => s + it.kcal, 0);
  const remaining = Math.max(0, target.kcal - dayKcal);
  const overBudget = mealKcal > remaining;
  const macros = sumMacros(editItems);
  const c = macroCals(macros);
  const total = Math.max(1, c.total);
  const pPct = Math.round((c.protein / total) * 100);
  const cPct = Math.round((c.carbs / total) * 100);
  const fPct = Math.max(0, 100 - pPct - cPct);

  // 矿物质（镁·锌·铁·钙，有/无）—— 用 editItems，编辑后实时重算
  const elRes = analyzeElements(editItems);
  const elems = TAG_KEYS.map((k) => {
    const r = elRes.find((x) => x.key === k);
    return { key: k, label: ELEMENT_META[k].label, on: Boolean(r?.present) };
  });

  // 适不适合现在吃（剩余预算 + 皮质醇）
  const cortisol = hormoneSnap?.cortisol;
  let verdict: string; let verdictTone: 'good' | 'warn'; let verdictSub: string;
  if (overBudget) {
    verdict = '这餐热量偏高'; verdictTone = 'warn';
    verdictSub = `这一餐约 ${mealKcal} 千卡，今天还剩 ${remaining} 千卡，超了一点。`;
  } else if (cortisol?.ready && cortisol?.level === 'high') {
    verdict = '适合，但少吃一点'; verdictTone = 'warn';
    verdictSub = `这一餐约 ${mealKcal} 千卡。今天皮质醇偏高，分量轻一点、少刺激会更稳。`;
  } else {
    verdict = '适合现在吃'; verdictTone = 'good';
    verdictSub = `这一餐约 ${mealKcal} 千卡，今天还剩 ${remaining} 千卡，可以放心吃。`;
  }

  /* ★ v9（用户「别重复说千卡」）：热量只在上面 verdictSub 说一次；下面几行只讲
   *  哪样食物占大头 / 哪些吃得比较好 / 油炸·高糖等健康提醒，不再重复餐热量。 */
  const allNames = editItems.map((it) => stripEmoji(it.name));
  const friedNames = allNames.filter((n) => /炸|油|薯|肥|五花|腊|辣条|方便面/.test(n));
  const sweetNames = allNames.filter((n) => /糖|甜|蛋糕|奶茶|饮料|可乐|巧克力|冰淇淋|蜜/.test(n));
  const goodNames = allNames.filter((n) => /菜|蔬菜|沙拉|西兰花|番茄|菇|蛋|豆腐|豆|酸奶|牛奶|燕麦|鱼|虾|鸡胸|瘦肉|水果|杂粮|全麦/.test(n));
  const mealAnalysis: string[] = [];
  // 哪样食物热量占大头（只点名真正占大头的：单条 ≥55% 点一条；否则两三条并列才一起点）
  const ranked = [...editItems].sort((a, b) => b.kcal - a.kcal);
  const totalItemKcal = Math.max(1, ranked.reduce((s, x) => s + x.kcal, 0));
  if (ranked.length === 1) {
    mealAnalysis.push(`这餐基本就是${stripEmoji(ranked[0].name)}，热量都来自它。`);
  } else if (ranked.length && ranked[0].kcal / totalItemKcal >= 0.55) {
    mealAnalysis.push(`热量大头是${stripEmoji(ranked[0].name)}，约占这餐 ${Math.round((ranked[0].kcal / totalItemKcal) * 100)}%。`);
  } else if (ranked.length) {
    mealAnalysis.push(`热量比较分散，主要来自${ranked.slice(0, 3).map((x) => stripEmoji(x.name)).join('、')}。`);
  }
  // 哪些吃得比较好
  if (goodNames.length) mealAnalysis.push(`${goodNames.join('、')}吃得不错，蛋白质和膳食纤维都在。`);
  // 宏量点评：识别结果有克数才评（只有千卡没有克数时不瞎说）
  const totalGrams = macros.protein + macros.carbs + macros.fat;
  if (totalGrams > 0) {
    if (fPct >= 45) mealAnalysis.push(`脂肪占了大头（${Math.round(macros.fat)} g），下一餐吃清淡些、多配蔬菜。`);
    if (cPct >= 55) mealAnalysis.push(`碳水占比偏高（${Math.round(macros.carbs)} g），配点蛋白质更顶饱、血糖也更稳。`);
    if (pPct < 15 && mealKcal >= 200) mealAnalysis.push(`蛋白质偏少（${Math.round(macros.protein)} g），加个蛋、豆腐或酸奶会更均衡。`);
  }
  if (friedNames.length) mealAnalysis.push(`${friedNames.join('、')}偏油炸油腻，注意别天天吃。`);
  if (sweetNames.length) mealAnalysis.push(`${sweetNames.join('、')}含糖偏多，跟着正餐吃比空腹吃更稳。`);
  if (mealAnalysis.length === 0) mealAnalysis.push('搭配挺均衡，没有特别需要注意的。');

  // 建议（来自当前阶段营养目标）
  const advice: string[] = [];
  if (target.focus.length) advice.push(`更推荐：${target.focus.join('、')}`);
  if (target.avoid.length) advice.push(`暂时少碰：${target.avoid.join('、')}`);
  if (advice.length === 0) advice.push('均衡搭配、细嚼慢咽就好。');

  const macroRows: Array<{ k: 'protein' | 'carbs' | 'fat'; pct: number; grams: number }> = [
    { k: 'protein', pct: pPct, grams: Math.round(macros.protein) },
    { k: 'carbs', pct: cPct, grams: Math.round(macros.carbs) },
    { k: 'fat', pct: fPct, grams: Math.round(macros.fat) },
  ];

  // ★ 2026-11-29（v167）：Modal → BottomSheetOverlay（盖满导航条 inset + 真·上滑动效）
  if (!visible) return null;
  return (
    <BottomSheetOverlay onRequestClose={onClose}>
      <View style={mm_m.sheet}>
          <View style={mm_m.grabber} />
          {/* 头部 */}
          {/* 头部（★ v170 用户：右上角 ✕ 移除，✓/✕ 只保留图片正下方一对） */}
          <View style={mm_m.head}>
            <Text style={mm_m.title}>这餐分析</Text>
          </View>

          <ScrollView style={mm_m.scroll} contentContainerStyle={mm_m.scrollContent} showsVerticalScrollIndicator={false} bounces keyboardShouldPersistTaps="handled">
            {/* 照片 */}
            {photoUri ? (
              <Image source={{ uri: photoUri }} style={mm_m.photo} resizeMode="cover" />
            ) : null}
            {/* ★ 2026-12-01（用户）：重拍/确认记录已移到全屏照片预览，卡内不再放 ✓/✕ 对 */}

            {/* 吃了什么（★ v7 用户：紧凑 chip = 名称+千卡+书写图标；
             *  点击后 chip 原地变成编辑态（名称/千卡直接变输入框），名称千卡都能改。
             *  ★ 2026-12-01（用户）：删掉「点一下改」提示行——编辑入口保留、文案不用教；
             *  菜名加大、千卡缩小（名称 18 > 数字 15，主次反转） */}
            <View style={[mm_m.editList, { marginTop: theme.sp(3) }]}>
              {editItems.map((it, i) => (
                <View key={`${it.name}-${i}`} style={mm_m.editItem}>
                  {editingIdx === i ? (
                    /* ★ v7（用户「就在原先的框里改」）：点击后 chip 原地变成编辑态 ——
                     *  同一个 pill 里名称/千卡直接变输入框（描边高亮），不再另起一行 */
                    <View style={[mm_m.chip, mm_m.chipEditing]}>
                      <TextInput
                        style={mm_m.chipNameInput}
                        value={stripEmoji(it.name)}
                        maxLength={16}
                        autoFocus
                        onChangeText={(t) => {
                          const name = t.trim();
                          setEditItems((prev) => prev.map((x, xi) => (xi === i ? { ...x, name: name || x.name } : x)));
                        }}
                        accessibilityLabel={`${stripEmoji(it.name)} 名称输入框`}
                      />
                      <TextInput
                        style={mm_m.chipKcalInput}
                        value={String(it.kcal)}
                        keyboardType="number-pad"
                        maxLength={5}
                        onChangeText={(t) => {
                          const n = Math.max(0, Math.min(99999, parseInt(t.replace(/[^0-9]/g, ''), 10) || 0));
                          setEditItems((prev) => prev.map((x, xi) => (xi === i ? { ...x, kcal: n } : x)));
                        }}
                        accessibilityLabel={`${stripEmoji(it.name)} 千卡输入框`}
                      />
                      <Text style={mm_m.chipUnit}>千卡</Text>
                      <TouchableOpacity
                        activeOpacity={0.6}
                        style={mm_m.editDel}
                        onPress={() => { setEditItems((prev) => prev.filter((_, xi) => xi !== i)); setEditingIdx(null); }}
                        accessibilityRole="button"
                        accessibilityLabel={`删除${stripEmoji(it.name)}`}
                      >
                        <Icon name="close" size={14} color={mm.colors.inkSoft} strokeWidth={2.4} />
                      </TouchableOpacity>
                    </View>
                  ) : (
                    <TouchableOpacity
                      activeOpacity={0.7}
                      style={mm_m.chip}
                      onPress={() => setEditingIdx(editingIdx === i ? null : i)}
                      accessibilityRole="button"
                      accessibilityLabel={`${stripEmoji(it.name)} ${it.kcal} 千卡，点按修改`}
                    >
                      <Text style={mm_m.chipName} numberOfLines={1}>{stripEmoji(it.name)}</Text>
                      <Text style={mm_m.chipKcal}>{it.kcal}</Text>
                      <Text style={mm_m.chipUnit}>千卡</Text>
                      <Icon name="pen" size={13} color={mm.colors.honeyDeep} strokeWidth={2.2} />
                    </TouchableOpacity>
                  )}
                </View>
              ))}
              {editItems.length === 0 ? (
                <Text style={mm_m.editEmpty}>都删掉了 · 点「重拍」重新拍一张</Text>
              ) : null}
            </View>

            {/* 营养含量 */}
            <Text style={mm_m.sectionTitle}>营养含量</Text>
            <View style={mm_m.kcalBig}>
              <Text style={mm_m.kcalNum}>{mealKcal}</Text>
              <Text style={mm_m.kcalUnit}>kcal</Text>
            </View>
            <View style={mm_m.macroList}>
              {macroRows.map(({ k, pct, grams }) => {
                const cfg = MACRO_COLOR[k];
                return (
                  <View key={k} style={mm_m.mrow}>
                    <View style={[mm_m.md, { backgroundColor: cfg.fg }]} />
                    <Text style={mm_m.ml}>{cfg.label}</Text>
                    <View style={mm_m.track}>
                      <View style={[mm_m.fill, { width: `${pct}%`, backgroundColor: cfg.fg }]} />
                    </View>
                    <Text style={[mm_m.mv, { color: cfg.deep }]}>{grams} g · {pct}%</Text>
                  </View>
                );
              })}
            </View>

            {/* 矿物质 */}
            <View style={mm_m.elemWrap}>
              {elems.map((e) => (
                <View key={e.key} style={[mm_m.elemTag, e.on ? mm_m.elemOn : mm_m.elemOff]}>
                  <Text style={[mm_m.elemText, { color: e.on ? mm.colors.limeDeep : mm.colors.inkFaint }]}>{e.label}·{e.on ? '有' : '无'}</Text>
                </View>
              ))}
            </View>

            {/* 适不适合现在吃 */}
            <View style={[mm_m.verdict, verdictTone === 'good' ? mm_m.verdictGood : mm_m.verdictWarn]}>
              <View style={mm_m.verdictTop}>
                <View style={[mm_m.verdictDot, { backgroundColor: verdictTone === 'good' ? mm.colors.limeMid : mm.colors.honeyDeep }]} />
                <Text style={mm_m.verdictTitle}>{verdict}</Text>
              </View>
              <Text style={mm_m.verdictSub}>{verdictSub}</Text>
              {/* ★ v8（用户）：多分析几行 —— 热量占比 / 宏量点评 / 油炸·高糖提示 */}
              {mealAnalysis.map((a, i) => (
                <Text key={i} style={mm_m.verdictLine}>· {a}</Text>
              ))}
              <View style={mm_m.verdictPhase}>
                <Text style={mm_m.verdictPhaseText}>当前阶段 · {phaseLabel}</Text>
              </View>
            </View>

            {/* 建议 */}
            <Text style={mm_m.sectionTitle}>建议</Text>
            {advice.map((a, i) => (
              <Text key={i} style={mm_m.adviceLine}>· {a}</Text>
            ))}

            {/* ★ v3（用户）：底部「重拍 / 记录」——记录才入库，重拍丢弃重新拍 */}
            <View style={mm_m.btnRow}>
              <TouchableOpacity
                activeOpacity={0.7}
                style={mm_m.retakeBtn}
                onPress={onRetake}
                accessibilityRole="button"
                accessibilityLabel="重拍"
              >
                <Text style={mm_m.retakeBtnText}>重拍</Text>
              </TouchableOpacity>
              <TouchableOpacity
                activeOpacity={0.7}
                style={{ flex: 1.6 }}
                disabled={editItems.length === 0}
                onPress={() => onSave(editItems)}
                accessibilityRole="button"
                accessibilityLabel="记录"
              >
                <LinearGradient
                  colors={[mm.colors.btnGradFrom, mm.colors.btnGradTo]}
                  start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }}
                  style={[mm_m.okGrad, editItems.length === 0 && { opacity: 0.4 }]}
                >
                  <Text style={mm_m.okText}>记录</Text>
                </LinearGradient>
              </TouchableOpacity>
            </View>
          </ScrollView>
        </View>
      </BottomSheetOverlay>
  );
}

/* ── 餐食分析弹卡样式 ── */
const mm_m = StyleSheet.create({
  sheet: {
    backgroundColor: theme.colors.bgBottom, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.colors.cardBorder,
    borderTopLeftRadius: theme.radius.xl, borderTopRightRadius: theme.radius.xl,
    paddingHorizontal: theme.space.cardPad, paddingTop: theme.sp(2), paddingBottom: theme.sp(4),
    maxHeight: '88%',
  },
  grabber: { alignSelf: 'center', width: theme.sp(9), height: theme.sp(1), borderRadius: theme.radius.pill, backgroundColor: theme.colors.cardBorder, marginBottom: theme.sp(2.5) },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: theme.sp(2) },
  title: { fontSize: theme.fontSize.h2, fontWeight: theme.weight.semibold as any, color: mm.colors.ink },
  scroll: { width: '100%' },
  scrollContent: { paddingBottom: theme.sp(2) },
  photo: { width: '100%', aspectRatio: 4 / 3, borderRadius: mm.radius.card, overflow: 'hidden', marginBottom: theme.space.md },
  sectionTitle: { fontSize: theme.fontSize.card, lineHeight: theme.fontSize.orb, fontWeight: theme.weight.semibold as any, color: mm.colors.ink, marginBottom: theme.sp(2), marginTop: theme.sp(2) },
  /* ★ v5（用户）：紧凑 chip = 名称+千卡+书写图标，点一下底下才弹输入框，不用长条框。
   *  深色主题里 mm.colors.ink 是浅奶油色，白底输入框上必须用真深色（#1C1C1E） */
  editList: { gap: theme.sp(1.5) },
  editItem: { width: '100%' },
  chip: {
    alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: theme.sp(1.5),
    backgroundColor: mm.colors.honeyTint, borderRadius: theme.radius.pill,
    paddingHorizontal: theme.sp(3), paddingVertical: theme.sp(2), maxWidth: '100%',
  },
  chipName: { fontSize: theme.fontSize.card, fontWeight: theme.weight.semibold as any, color: mm.colors.honeyDeep, flexShrink: 1 },
  chipKcal: { fontSize: theme.fontSize.body, fontWeight: theme.weight.bold as never, color: '#1C1C1E' },
  chipUnit: { fontSize: theme.fontSize.xs, fontWeight: theme.weight.semibold as any, color: mm.colors.honeyDeep },
  editInputRow: { flexDirection: 'row', alignItems: 'center', gap: theme.sp(1.5), marginTop: theme.sp(1.5) },
  /* ★ v7（用户「就在原先的框里改」）：编辑态 = 同一个 chip 原地变输入（描边高亮），不另起一行 */
  chipEditing: { borderWidth: 1.5, borderColor: mm.colors.honeyDeep },
  chipNameInput: {
    flexShrink: 1, minWidth: theme.sp(8), padding: 0,
    fontSize: theme.fontSize.sm, fontWeight: theme.weight.semibold as any, color: mm.colors.honeyDeep,
  },
  chipKcalInput: {
    width: theme.sp(8), textAlign: 'center', padding: 0,
    fontSize: theme.fontSize.card, fontWeight: theme.weight.bold as never, color: '#1C1C1E',
  },
  editUnit: { fontSize: theme.fontSize.sm, fontWeight: theme.weight.semibold as any, color: mm.colors.honeyDeep },
  editDel: {
    width: theme.sp(5), height: theme.sp(5), borderRadius: theme.radius.pill,
    alignItems: 'center', justifyContent: 'center', backgroundColor: theme.colors.ui.borderSoft,
  },
  editEmpty: { fontSize: theme.fontSize.sm, color: mm.colors.inkFaint, paddingVertical: theme.sp(2) },
  /* ★ v3（用户）：底部「重拍 / 记录」按钮对 */
  btnRow: { flexDirection: 'row', alignItems: 'center', gap: theme.sp(2.5), marginTop: theme.sp(4) },
  retakeBtn: {
    flex: 1, height: theme.sp(13), borderRadius: theme.radius.pill,
    alignItems: 'center', justifyContent: 'center',
    backgroundColor: theme.colors.cardBg, borderWidth: 1, borderColor: theme.colors.cardBorder,
  },
  retakeBtnText: { fontSize: theme.fontSize.body, fontWeight: theme.weight.semibold as any, color: mm.colors.ink },
  kcalBig: { flexDirection: 'row', alignItems: 'flex-end', gap: theme.sp(1.5), marginBottom: theme.sp(2) },
  kcalNum: { fontSize: theme.fs(38), fontWeight: theme.weight.medium as never, color: mm.colors.honeyDeep, lineHeight: theme.fs(40), letterSpacing: -0.5 },
  kcalUnit: { fontSize: theme.fontSize.sm, fontWeight: theme.weight.medium as never, color: mm.colors.honeyDeep, paddingBottom: theme.sp(0.75) },
  macroList: { gap: theme.sp(2.5) },
  mrow: { flexDirection: 'row', alignItems: 'center', gap: theme.sp(2.5) },
  md: { width: theme.sp(2.25), height: theme.sp(2.25), borderRadius: theme.radius.xs },
  ml: { fontSize: theme.fontSize.xs, fontWeight: theme.weight.semibold as any, color: mm.colors.inkSoft, width: theme.sp(11.5) },
  track: { flex: 1, height: theme.sp(2), borderRadius: theme.radius.pill, backgroundColor: theme.colors.ui.borderSoft, overflow: 'hidden' },
  fill: { height: '100%', borderRadius: theme.radius.pill },
  mv: { fontSize: theme.fontSize.sm, fontWeight: theme.weight.bold as never, width: theme.sp(20), textAlign: 'right' },
  elemWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: theme.sp(1.5), marginTop: theme.sp(3) },
  elemTag: { borderRadius: theme.radius.pill, paddingHorizontal: theme.sp(2.5), paddingVertical: theme.sp(1) },
  elemOn: { backgroundColor: mm.colors.limeSoft },
  elemOff: { backgroundColor: theme.colors.ui.borderSoft },
  elemText: { fontSize: theme.fontSize.micro, fontWeight: '700' as never, lineHeight: theme.fontSize.body },
  verdict: { marginTop: theme.sp(3), borderRadius: theme.radius.card, padding: theme.space.cardPadCompact },
  /* ★ 本轮（用户）：浅 tint 实底 → cardBg 磨砂玻璃（对齐首页/运动页），白字 verdictTitle/Sub/PhaseText 在磨砂底上可读 */
  verdictGood: { backgroundColor: theme.colors.cardBg, borderWidth: 1, borderColor: theme.colors.cardBorder },
  verdictWarn: { backgroundColor: theme.colors.cardBg, borderWidth: 1, borderColor: theme.colors.cardBorder },
  verdictTop: { flexDirection: 'row', alignItems: 'center', gap: theme.sp(2) },
  verdictDot: { width: theme.sp(2.5), height: theme.sp(2.5), borderRadius: theme.radius.pill },
  verdictTitle: { fontSize: theme.fontSize.card, fontWeight: theme.weight.semibold as any, color: mm.colors.ink },
  verdictSub: { marginTop: theme.sp(1), fontSize: theme.fontSize.sm, lineHeight: theme.fs(19), color: mm.colors.inkSoft },
  /* ★ v8：评价区分析行（编辑条目后实时重算） */
  verdictLine: { marginTop: theme.sp(1.5), fontSize: theme.fontSize.sm, lineHeight: theme.fs(19), color: mm.colors.inkSoft },
  verdictPhase: { marginTop: theme.sp(2), paddingTop: theme.sp(2), borderTopWidth: 1, borderTopColor: theme.colors.ui.borderSoft },
  verdictPhaseText: { fontSize: theme.fontSize.xs, fontWeight: theme.weight.medium as never, color: mm.colors.inkFaint },
  adviceLine: { fontSize: theme.fontSize.sm, lineHeight: theme.fontSize.lg, color: mm.colors.inkSoft, marginTop: theme.sp(1) },
  /* ★ v3：记录按钮（在 btnRow 内，边距由 btnRow 管） */
  okGrad: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', height: theme.sp(13), borderRadius: theme.radius.pill },
  okText: { fontSize: theme.fontSize.body, fontWeight: theme.weight.semibold as any, color: mm.colors.btnTextOnGrad },
});

/* ══════════════════ 样式 ══════════════════ */

/* ── home（今日记录）── */
const hs = StyleSheet.create({
  card: { padding: theme.space.cardPadCompact, marginBottom: theme.space.md },
  /* 环居中（SPEC §3.2）★ 本轮：环顶与卡顶间距拉开（2→4） */
  ringWrap: { alignItems: 'center', marginTop: theme.sp(4) },
  /* 环下行「还剩 X · N 餐」★ 本轮：环与文字间距拉开（1.5→3） */
  remainText: { fontSize: theme.fontSize.xs, fontWeight: '600' as never, color: mm.colors.inkFaint, textAlign: 'center', marginTop: theme.sp(3) },
  remainBold: { fontSize: theme.fontSize.sm, fontWeight: '700' as never, color: mm.colors.inkSoft },
  mmacros: {
    flexDirection: 'row', gap: theme.sp(2), marginTop: theme.sp(6),
  },
  /* macro 三格：surface-2 底（inline 设置），★ 2026-12-04 改版：小圆环居上 + 值 + 目标行 */
  mm: { flex: 1, minWidth: 0, borderRadius: theme.sp(3), paddingHorizontal: theme.sp(2), paddingVertical: theme.sp(2.25), alignItems: 'center' },
  mmGoal: { fontSize: theme.fontSize.tiny, color: mm.colors.inkFaint, marginTop: theme.sp(0.75) },
  mmLabel: { flexDirection: 'row', alignItems: 'center', gap: theme.sp(1.25) },
  mmDot: { width: theme.sp(2), height: theme.sp(2), borderRadius: theme.sp(0.75) },
  mmLabelText: { fontSize: theme.fontSize.micro, fontWeight: '700' as never, color: mm.colors.inkSoft },
  mmVal: { fontSize: theme.fontSize.card, fontWeight: '600' as never, color: mm.colors.ink, marginTop: theme.sp(0.75) },
  mmUnit: { fontSize: theme.fontSize.micro, fontWeight: '700' as never, color: mm.colors.inkFaint },
  mmBar: { height: theme.sp(1), borderRadius: theme.radius.pill, backgroundColor: theme.colors.ui.borderSoft, marginTop: theme.sp(1), overflow: 'hidden' },
  mmBarFill: { height: '100%', borderRadius: theme.radius.pill },
  /* 推荐多吃 / 先少碰（v18.99 起并入 MIRA AI 区块；v19.1 标签按语义换色：推荐多吃=lime / 先少碰=honey） */
  focusChips: { flexDirection: 'row', flexWrap: 'wrap', gap: theme.sp(1.5) },
  focusChip: {
    backgroundColor: mm.chipBg.lime.bg, borderRadius: theme.radius.pill,
    paddingHorizontal: theme.sp(2.75), paddingVertical: theme.sp(1.25),
  },
  focusChipText: { fontSize: theme.fontSize.xs, fontWeight: '700' as never, color: mm.chipBg.lime.fg },
  avoidList: { fontSize: theme.fontSize.sm, fontWeight: '600' as never, color: mm.colors.honeyDeep, lineHeight: theme.fs(19) },
  /* MIRA AI 区块（v18.99：状态句 + 推荐多吃/少碰，合并去重；v19.0 标签化） */
  aiWrap: { marginTop: theme.sp(2) },
  aiSep: { borderTopWidth: 1, borderTopColor: theme.colors.ui.borderSoft, marginBottom: theme.sp(3) },
  aiTag: { marginBottom: theme.sp(3) },
  conclusion: { marginBottom: theme.sp(2), alignItems: 'flex-start' },
  conclusionTitle: { fontSize: theme.fontSize.card, lineHeight: theme.fontSize.orb, fontWeight: theme.weight.semibold as any, color: mm.colors.ink },
  conclusionSub: { marginTop: theme.sp(1), fontSize: theme.fontSize.xs, lineHeight: theme.fs(17), color: mm.colors.inkFaint },
  /* 状态胶囊行：你处于 X · 皮质醇 · 今天状态 */
  statusTags: { flexDirection: 'row', flexWrap: 'nowrap', gap: theme.sp(1) },
  statusPill: { flex: 1, minWidth: 0, borderRadius: theme.radius.pill, paddingHorizontal: theme.sp(1.5), paddingVertical: theme.sp(1.25), alignItems: 'center', backgroundColor: theme.colors.cardBg, borderWidth: 1, borderColor: theme.colors.cardBorder },
  statusPillText: { fontSize: theme.fontSize.xs, fontWeight: '700' as never, lineHeight: theme.fs(17), textAlign: 'center', color: mm.colors.inkSoft },
  focusTag: { marginTop: theme.sp(3), marginBottom: theme.sp(1.5) },
  avoidTag: { marginTop: theme.sp(3), marginBottom: theme.sp(1.5) },
  adviceGrid: { flexDirection: 'row', gap: theme.sp(2), marginTop: theme.sp(3) },
  adviceCard: { flex: 1, minWidth: 0, borderRadius: theme.sp(4), padding: theme.sp(3), backgroundColor: theme.colors.cardBg, borderWidth: 1, borderColor: theme.colors.cardBorder },
  adviceEat: {},
  adviceAvoid: {},
  adviceCardTitle: { fontSize: theme.fontSize.xs, fontWeight: theme.weight.bold as never, color: mm.colors.ink, marginBottom: theme.sp(1.5) },
  adviceAvoidTitle: { color: mm.colors.ink },
  adviceLine: { fontSize: theme.fontSize.xs, lineHeight: theme.fontSize.card, color: mm.colors.inkSoft, marginTop: theme.sp(1) },
  // ★ 本轮（用户）：推荐多吃/先少碰 浅 tint 实底 → cardBg 磨砂玻璃（对齐首页/运动页/状态胶囊），白字可读
  adviceEatLine: { color: mm.colors.inkSoft },
  adviceAvoidLine: { color: mm.colors.inkSoft },
  /* 餐次卡（SPEC §3.5） */
  mealTitle: { fontSize: theme.fontSize.body, fontWeight: '700' as never, color: mm.colors.ink, marginBottom: theme.sp(1) },
  emptyTitle: { fontSize: theme.fontSize.body, fontWeight: theme.weight.semibold as any, color: mm.colors.ink },
  emptySub: { fontSize: theme.fontSize.xs, color: theme.colors.textSub, marginTop: theme.sp(1), lineHeight: theme.fs(17) },
  sciPill: {
    width: theme.sp(18.5), height: theme.sp(12), borderRadius: theme.radius.pill,
    backgroundColor: theme.colors.cardBg, borderWidth: 1, borderColor: theme.colors.cardBorder,
    alignItems: 'center', justifyContent: 'center',
  },
  sciPillText: { fontSize: theme.fontSize.xs, fontWeight: theme.weight.semibold as any, color: mm.colors.inkFaint },
});

/* ── 元素小标签 ── */
const et = StyleSheet.create({
  wrap: { flexDirection: 'row', gap: theme.sp(1), marginTop: theme.sp(1) },
  tag: { borderRadius: 5, paddingHorizontal: theme.sp(1.25), paddingVertical: 1.5 },
  tagOn: { backgroundColor: mm.colors.limeSoft },
  tagNo: { backgroundColor: theme.colors.ui.borderSoft },
  tagText: { fontSize: theme.fontSize.micro, fontWeight: theme.weight.bold as never, lineHeight: theme.fontSize.body },
});

/* ── 识别结果卡 ── */
const rc = StyleSheet.create({
  card: { padding: theme.space.cardPadCompact, marginBottom: theme.space.md },
  head: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between' },
  title: { fontSize: theme.fontSize.card, fontWeight: theme.weight.bold as never, color: mm.colors.ink },
  sub: { fontSize: theme.fontSize.xs, fontWeight: theme.weight.medium as never, color: mm.colors.inkFaint, marginTop: 2 },
  conf: {
    backgroundColor: mm.colors.limeSoft, borderRadius: theme.radius.pill,
    paddingHorizontal: theme.sp(2.5), paddingVertical: theme.sp(0.875),
  },
  confText: { fontSize: theme.fontSize.xs, fontWeight: theme.weight.bold as never, color: mm.colors.limeDeep },
  kcalRow: { flexDirection: 'row', alignItems: 'flex-end', gap: theme.sp(2), marginTop: theme.sp(2) },
  kcal: { fontSize: theme.fs(38), fontWeight: theme.weight.medium as never, color: mm.colors.honeyDeep, lineHeight: theme.fs(40), letterSpacing: -0.5 },
  kcalUnit: { fontSize: theme.fontSize.sm, fontWeight: theme.weight.medium as never, color: mm.colors.honeyDeep, paddingBottom: theme.sp(0.75) },
  share: { marginLeft: 'auto', alignItems: 'flex-end', paddingBottom: theme.sp(0.5) },
  shareLabel: { fontSize: theme.fontSize.xs, color: mm.colors.inkSoft, fontWeight: theme.weight.medium as never },
  shareVal: { fontSize: theme.fontSize.body, fontWeight: theme.weight.bold as never, color: mm.colors.ink, lineHeight: theme.fs(17) },
  macros: { marginTop: theme.sp(3.5), paddingTop: theme.sp(3), borderTopWidth: 1, borderTopColor: theme.colors.ui.borderSoft, gap: theme.sp(2.5) },
  mrow: { flexDirection: 'row', alignItems: 'center', gap: theme.sp(2.5) },
  md: { width: theme.sp(2.25), height: theme.sp(2.25), borderRadius: theme.radius.xs },
  ml: { fontSize: theme.fontSize.xs, fontWeight: theme.weight.semibold as any, color: mm.colors.inkSoft, width: theme.sp(11.5) },
  track: { flex: 1, height: theme.sp(2), borderRadius: theme.radius.pill, backgroundColor: theme.colors.ui.borderSoft, overflow: 'hidden' },
  fill: { height: '100%', borderRadius: theme.radius.pill },
  mv: { fontSize: theme.fontSize.sm, fontWeight: theme.weight.bold as never, width: theme.sp(17.5), textAlign: 'right' },
  ehint: { fontSize: theme.fontSize.xs, fontWeight: theme.weight.medium as never, color: mm.colors.inkSoft, lineHeight: theme.fs(16), marginTop: theme.sp(3), paddingTop: theme.sp(2.5), borderTopWidth: 1, borderTopColor: theme.colors.ui.borderSoft },
});

/* ── 识别明细 ── */
const il = StyleSheet.create({
  wrap: {
    backgroundColor: theme.colors.cardBg, borderWidth: 1, borderColor: theme.colors.cardBorder,
    borderRadius: mm.radius.card, paddingHorizontal: theme.space.cardPadCompact, paddingVertical: theme.sp(1),
    marginBottom: theme.space.md,
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: theme.sp(2.75), paddingVertical: theme.sp(2.75), borderBottomWidth: 1, borderBottomColor: theme.colors.ui.borderSoft },
  thumb: { width: theme.sp(9.5), height: theme.sp(9.5), borderRadius: mm.radius.iconSqMd, overflow: 'hidden', borderWidth: 1, borderColor: theme.colors.ui.borderSoft },
  thumbImg: { width: '100%', height: '100%' },
  thumbInitial: { fontSize: theme.fontSize.sm, fontWeight: theme.weight.semibold as any, color: mm.colors.honeyDeep },
  box: { flex: 1, minWidth: 0 },
  name: { fontSize: theme.fontSize.sm, fontWeight: theme.weight.semibold as any, color: mm.colors.ink, lineHeight: theme.fs(16) },
  portion: { fontSize: theme.fontSize.xs, fontWeight: theme.weight.medium as never, color: mm.colors.inkFaint, marginTop: 1 },
  kcal: { fontSize: theme.fontSize.sm, fontWeight: theme.weight.bold as never, color: mm.colors.honeyDeep },
  kcalUnit: { fontSize: theme.fontSize.xs, fontWeight: theme.weight.medium as never, color: mm.colors.inkFaint },
});

/* ── detail（拍照识别）── */
const dt = StyleSheet.create({
  scroll: { flex: 1, width: '100%' },
  scrollContent: { paddingBottom: theme.sp(4) },
  vf: {
    width: '100%', aspectRatio: 1024 / 921, borderRadius: mm.radius.card, overflow: 'hidden',
    backgroundColor: mm.colors.emptyFill, marginBottom: theme.space.md,
  },
  vfPhoto: { ...StyleSheet.absoluteFillObject, width: '100%', height: '100%' },
  vfDim: { ...StyleSheet.absoluteFillObject, backgroundColor: theme.colors.ui.borderSoft },
  ck: { position: 'absolute', width: theme.sp(6), height: theme.sp(6), borderColor: theme.colors.textWhite },
  ckTL: { left: theme.sp(3), top: theme.sp(3), borderTopWidth: 2.6, borderLeftWidth: 2.6, borderTopLeftRadius: 8 },
  ckTR: { right: theme.sp(3), top: theme.sp(3), borderTopWidth: 2.6, borderRightWidth: 2.6, borderTopRightRadius: 8 },
  ckBL: { left: theme.sp(3), bottom: theme.sp(3), borderBottomWidth: 2.6, borderLeftWidth: 2.6, borderBottomLeftRadius: 8 },
  ckBR: { right: theme.sp(3), bottom: theme.sp(3), borderBottomWidth: 2.6, borderRightWidth: 2.6, borderBottomRightRadius: 8 },
  vfScanning: { ...StyleSheet.absoluteFillObject, alignItems: 'center', justifyContent: 'center', backgroundColor: theme.colors.ui.scrimSoft, gap: theme.sp(2) },
  vfScanningText: { fontSize: theme.fontSize.sm, fontWeight: theme.weight.semibold as any, color: theme.colors.textWhite },
  ctaRow: { flexDirection: 'row', alignItems: 'center', gap: theme.sp(2.5), marginTop: theme.sp(1) },
  retakePill: {
    height: theme.sp(12), paddingHorizontal: theme.sp(3.25), borderRadius: theme.radius.pill,
    backgroundColor: theme.colors.cardBg, borderWidth: 1, borderColor: theme.colors.cardBorder,
    alignItems: 'center', justifyContent: 'center',
  },
  retakeText: { fontSize: theme.fontSize.xs, fontWeight: theme.weight.semibold as any, color: mm.colors.inkFaint },
});

/* ── 页面骨架（沿用）── */
const styles = StyleSheet.create({
  page: { flex: 1 },
  /** 固定列：头部 + 内容 + 底栏，整列占满屏幕（paddingTop 运行时补 insets.top） */
  col: {
    flex: 1, width: '100%',
    paddingHorizontal: theme.space.screen,
  },
  header: { flexDirection: 'row', alignItems: 'center', gap: theme.sp(2), marginBottom: theme.space.lg },
  back: {
    width: theme.sp(9), height: theme.sp(9), borderRadius: theme.radius.pill,
    alignItems: 'center', justifyContent: 'center',
  },
  title: { fontSize: theme.fontSize.h2, fontWeight: theme.weight.medium as never, color: theme.colors.textTitle },
  headText: { flex: 1 },
  subtitle: { fontSize: theme.fontSize.body, color: theme.colors.textSub, marginTop: theme.sp(1) },
  resultCard: { padding: theme.space.cardPadCompact, marginBottom: theme.space.md },
  resultTitle: { fontSize: theme.fontSize.card, fontWeight: theme.weight.semibold as any, color: mm.colors.ink },
  pickerHead: { flexDirection: 'row', alignItems: 'center', gap: theme.sp(1.5), marginBottom: theme.sp(1) },
  pickerCount: { fontSize: theme.fontSize.xs, color: mm.colors.honeyDeep, fontWeight: theme.weight.medium as never, marginLeft: 'auto' },
  chev: { transform: [{ rotate: '0deg' }] },
  chevOpen: { transform: [{ rotate: '90deg' }] },
  chipWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: theme.sp(1.5), marginTop: theme.sp(1) },
  chip: {
    paddingHorizontal: theme.space.md, paddingVertical: theme.sp(1.5), borderRadius: theme.radius.pill,
    borderWidth: 1, borderColor: theme.colors.cardBorder, backgroundColor: theme.colors.cardBg,
  },
  chipText: { fontSize: theme.fontSize.xs, color: theme.colors.textBody },
  portionRow: { flexDirection: 'row', gap: theme.sp(1.5), marginTop: theme.space.md },
  portionChip: {
    paddingHorizontal: theme.space.md, paddingVertical: theme.sp(1), borderRadius: theme.radius.pill,
    backgroundColor: mm.colors.btnBusyBg,
  },
  portionChipOn: { backgroundColor: mm.colors.honeySoft, borderWidth: 1, borderColor: mm.colors.honeyDeep },
  portionText: { fontSize: theme.fontSize.xs, color: theme.colors.textBody },
  portionTextOn: { color: mm.colors.honeyDeep, fontWeight: theme.weight.semibold as any },
  bodyScroll: { flex: 1, width: '100%' },
  bodyScrollContent: { paddingBottom: theme.sp(4) },
  homeStack: { flex: 1, width: '100%', position: 'relative' },
  scanBtnWrap: {
    paddingHorizontal: theme.sp(2), paddingTop: theme.sp(2),
    backgroundColor: theme.colors.bgBottom,
  },
  scanBtnGrad: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: theme.sp(2),
    paddingVertical: theme.sp(3.5), borderRadius: theme.radius.pill,
  },
  /** 2026-12-09：食物库（ghost）+ 拍照（渐变）并排两按钮 */
  dualBtnGhost: {
    flex: 1, alignItems: 'center', justifyContent: 'center',
    paddingVertical: theme.sp(3.5), borderRadius: theme.radius.pill,
    backgroundColor: 'rgba(255,255,255,0.11)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.22)',
  },
  dualBtnGhostTxt: { fontSize: theme.fontSize.body, fontWeight: theme.weight.semibold as any, color: theme.colors.textWhite },
  dualBtnFill: { flex: 1, borderRadius: theme.radius.pill, overflow: 'hidden' },
  dualBtnFillGrad: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: theme.sp(1.5),
    paddingVertical: theme.sp(3.5), borderRadius: theme.radius.pill,
  },
  scanBtnText: { fontSize: theme.fontSize.body, fontWeight: theme.weight.semibold as any, color: mm.colors.btnTextOnGrad },
  scanBtnIco: { fontSize: theme.fs(20) },
  actionRow: { flexDirection: 'row', alignItems: 'center', gap: theme.sp(2.5) },
  /* ★ 2026-12-10：底部两按钮统一磨砂玻璃（食物库=副，拍照=主） */
  glassBtnSide: { flex: 1, borderRadius: theme.radius.pill },
  glassBtnContent: { width: '100%', paddingVertical: theme.sp(3.5) },
  glassBtnContentRow: { flexDirection: 'row', gap: theme.sp(1.5) },
  glassBtnIco: { fontSize: theme.fs(20) },
});

/* ── 环中心文字 ── */
const mc = StyleSheet.create({
  kcalRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  ringKcal: { fontSize: theme.fs(30), fontWeight: '500' as never, color: mm.colors.ink, lineHeight: theme.fontSize.stat, letterSpacing: -0.3 },
  ringTarget: { fontSize: theme.fontSize.sm, fontWeight: '700' as never, color: mm.colors.inkFaint, marginTop: 3 },
  targetEditRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 3 },
  targetInput: {
    minWidth: 76, textAlign: 'center', fontSize: theme.fontSize.sm, fontWeight: '700' as never,
    color: mm.colors.ink, borderBottomWidth: 1, borderBottomColor: mm.colors.inkFaint, paddingVertical: 2,
  },
});

/* ── 矿物质 chips（SPEC §3.3：已补 roseTint / 还差 虚线）── */
const ms2 = StyleSheet.create({
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: theme.sp(1.5), marginTop: theme.sp(3) },
  chip: {
    borderRadius: theme.radius.pill,
    paddingHorizontal: theme.sp(2.75), paddingVertical: theme.sp(1.25),
  },
  chipText: { fontSize: theme.fontSize.xs, fontWeight: '700' as never },
  chipOff: {
    borderRadius: theme.radius.pill,
    borderWidth: 1, borderColor: theme.colors.ui.offTrack, borderStyle: 'dashed',
    paddingHorizontal: theme.sp(2.75), paddingVertical: theme.sp(1.25),
  },
  chipOffText: { fontSize: theme.fontSize.xs, fontWeight: '600' as never, color: mm.colors.inkFaint },
});

/* ── 餐次行（SPEC §3.5：左侧拍照图/emoji 格 + 餐名 + kcal + 宏量比例 + 元素标签）── */
const mr = StyleSheet.create({
  row: {
    paddingVertical: theme.sp(2.75),
    borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: theme.colors.ui.borderSoft,
  },
  top: { flexDirection: 'row', alignItems: 'center', gap: theme.sp(2.5) },
  tile: {
    width: theme.sp(10), height: theme.sp(10), borderRadius: theme.sp(3),
    alignItems: 'center', justifyContent: 'center',
  },
  tilePhoto: {
    width: theme.sp(10), height: theme.sp(10), borderRadius: theme.sp(3),
    borderWidth: 1, borderColor: theme.colors.ui.borderSoft,
  },
  tileEmoji: { fontSize: theme.fontSize.card },
  main: { flex: 1, minWidth: 0 },
  name: { fontSize: theme.fontSize.body, fontWeight: '700' as never, color: mm.colors.ink },
  kcal: { fontSize: theme.fontSize.xs, fontWeight: '600' as never, color: mm.colors.inkFaint, marginTop: 2 },
  /* 宏量比例条（按热量占比） */
  macroBar: {
    flexDirection: 'row', gap: 2, height: theme.sp(1.5), borderRadius: theme.radius.pill,
    overflow: 'hidden', marginTop: theme.sp(2.25), backgroundColor: theme.colors.ui.borderSoft,
  },
  seg: { height: '100%' },
  legend: { flexDirection: 'row', flexWrap: 'wrap', gap: theme.sp(2), marginTop: theme.sp(1.5) },
  legItem: { flexDirection: 'row', alignItems: 'center', gap: theme.sp(1) },
  legDot: { width: theme.sp(1.75), height: theme.sp(1.75), borderRadius: theme.radius.pill },
  legText: { fontSize: theme.fontSize.micro, fontWeight: '600' as never, color: mm.colors.inkSoft },
  /* 元素标签：钙 / 铁 / 锌 / 硒（有 = 黄绿底深字，少 = 浅灰） */
  elRow: { flexDirection: 'row', flexWrap: 'wrap', gap: theme.sp(1.5), marginTop: theme.sp(2) },
  elTag: { borderRadius: theme.radius.pill, paddingHorizontal: theme.sp(2.5), paddingVertical: theme.sp(1) },
  elOn: { backgroundColor: mm.colors.limeSoft },
  elOff: { backgroundColor: theme.colors.ui.borderSoft },
  elText: { fontSize: theme.fontSize.micro, fontWeight: '700' as never, lineHeight: theme.fontSize.body },
});
