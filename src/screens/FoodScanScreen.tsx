import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  View, Text, StyleSheet, TouchableOpacity, Image, ScrollView, ActivityIndicator, Alert, Animated, BackHandler, Easing, Dimensions,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import * as ImagePicker from 'expo-image-picker';
import * as FileSystem from 'expo-file-system';
import * as ImageManipulator from 'expo-image-manipulator';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { theme } from '../theme/theme';
import { mm } from '../theme/mindmate';
import Card from '../components/Card';
import Icon from '../components/Icon';
import MiraTag from '../components/MiraTag';
import { ArcGauge } from '../components/ArcGauge';
import DateAnchorPicker from '../components/DateAnchorPicker';
import {
  recognizeMeal, getLastRecognizeFailure, loadFoodLogs, saveFoodLog, deleteFoodLog,
  FOOD_VLM,
  BUILT_IN_FOODS, PORTION_FACTORS, dateKeyOf,
  sumMacros, macroCals,
  type MealItem, type FoodLog, type Macros,
} from '../lib/foodAi';
import { analyzeElements, ELEMENT_META, type ElementKey } from '../lib/mealAnalysis';
import { logSelfReport } from '../data/selfReportLog';
import { useRingState } from '../hooks/useRingState';
import { useCompletionFeedback } from '../components/CompletionFeedbackProvider';
import { loadLastViewDate, saveLastViewDate } from '../lib/lastViewDate';
import { loadCycleLog } from '../data/cycleLog';
import { useShowCycle, GENERAL_PHASE_LABEL } from '../data/cycleScope';
import { phaseOfDay } from '../lib/hormoneTrend';
import { PHASE_LABEL, type PhaseKey } from '../lib/phaseColors';
import {
  cycleNutritionTarget,
  type PhaseNutritionTarget,
} from '../lib/cycleNutrition';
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
 *  · detail 「拍照识别」：取景框（四角角标 + AI 渐变 pill）→ 识别结果卡（大字 kcal + 占预算
 *           + 三大营养素行 + 元素提示）→ 识别明细（行元素标签）→ 确认记录 / 重拍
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
  const [scanning, setScanning] = useState(false);
  const [items, setItems] = useState<MealItem[]>([]);
  const [source, setSource] = useState<'ai' | 'manual'>('manual');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [portionIdx, setPortionIdx] = useState(1);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [logs, setLogs] = useState<FoodLog[]>([]);
  const [mode, setMode] = useState<'home' | 'detail'>('home');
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
    if (focusDate) { setSelDate(focusDate); return; }
    loadLastViewDate('food').then((k) => { if (k) setSelDate(k); }).catch(() => {});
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
  const target: PhaseNutritionTarget = cycleNutritionTarget(phase, showCycle);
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

  const pickImage = useCallback(async (useCamera: boolean) => {
    try {
      const perm = useCamera
        ? await ImagePicker.requestCameraPermissionsAsync()
        : await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!perm.granted) {
        Alert.alert('需要权限', useCamera ? '请在系统设置里允许使用相机' : '请在系统设置里允许访问相册');
        return;
      }
      const options = { quality: 0.6, base64: false, exif: false } as const;
      const res = useCamera
        ? await ImagePicker.launchCameraAsync(options)
        : await ImagePicker.launchImageLibraryAsync(options);
      if (res.canceled || !res.assets?.[0]) return;
      const a = res.assets[0];
      setPhotoUri(a.uri);
      setItems([]);
      setPicked(new Set());

      /* ★ 2026-11-03（用户：识别非常慢）：先压缩再上云。iPhone 相机原图 12MP（quality 0.6 仍 1~3MB），
       * base64 后 2~4MB 直接传 VLM —— 上传占掉大头耗时。压到 ≤1280px / q0.7（约 150~300KB），
       * 上传快 10 倍，且小图识别率更高（flash 模型对大图反而更慢更差）。 */
      let workUri = a.uri;
      try {
        const acts: ImageManipulator.Action[] = [];
        if ((a.width ?? 0) > 1280) acts.push({ resize: { width: 1280 } });
        const comp = await ImageManipulator.manipulateAsync(
          workUri,
          acts,
          { compress: 0.7, format: ImageManipulator.SaveFormat.JPEG },
        );
        workUri = comp.uri;
      } catch (me) { console.warn('[FoodScan] 压缩失败，用原图:', me); }
      setPhotoUri(workUri);

      const vlmReady = Boolean(FOOD_VLM.endpoint && FOOD_VLM.apiKey && FOOD_VLM.model);
      if (!vlmReady) {
        setSource('manual');
        setMode('detail');
        return;
      }
      setScanning(true);
      let aiItems: MealItem[] | null = null;
      try {
        const b64 = await FileSystem.readAsStringAsync(workUri, { encoding: FileSystem.EncodingType.Base64 });
        aiItems = await recognizeMeal(b64);
      } catch { aiItems = null; }
      setScanning(false);
      if (aiItems && aiItems.length > 0) {
        setItems(aiItems);
        setSource('ai');
        setMealModal(true); // ★ 拍照识别成功 → 弹出这一餐的分析与建议卡，关掉后回营养主页
      } else {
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
    } catch (e) {
      setScanning(false);
      console.warn('[FoodScan] 拍照/读图失败:', e);
      Alert.alert('出错了', '拍照或读取照片失败，请重试');
    }
  }, []);

  const togglePick = (name: string) => {
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name); else next.add(name);
      return next;
    });
  };

  const onSave = async () => {
    const finalItems = source === 'ai'
      ? items
      : [...picked].map((name) => {
          const f = BUILT_IN_FOODS.find((x) => x.name === name)!;
          return { name: `${f.emoji} ${f.name}`, portion: f.portion, kcal: Math.round(f.kcal * PORTION_FACTORS[portionIdx].factor) };
        });
    if (!finalItems.length) return;
    // 照片持久化：拷进沙盒 document 再入库。**只存文件名**——绝对路径里的容器 UUID
    // 在 iOS 重装/迁移后会变，存了必失效；读取侧（rowToLog.resolvePhotoUri）按当前容器重建。
    let persistUri: string | undefined;
    if (photoUri) {
      try {
        const name = `food_${Date.now()}.jpg`;
        await FileSystem.copyAsync({ from: photoUri, to: `${FileSystem.documentDirectory}${name}` });
        persistUri = name;
      } catch { persistUri = photoUri; }
    }
    const total = finalItems.reduce((s, it) => s + it.kcal, 0);
    setLogs(saveFoodLog({ dateKey: todayKey, source, items: finalItems, totalKcal: total, photoUri: persistUri }));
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
    setItems([]);
    setPicked(new Set());
    setPhotoUri(null);
    setMode('home');
    // ★ 2026-11-29：保存成功后撒花+反馈卡（真实指标对比，口径诚实不打分）
    fb.show({ title: '记下这一餐', subtitle: `${total} 千卡 · 吃进肚子的，身体都记得`, autoCloseMs: 3000 });
  };

  /* ★ 本轮：餐食分析卡「了解了」→ 保存这餐并关闭弹卡回主页；「重拍」→ 关弹卡重新拍照
   * ★ v168（用户：点了没反应）：了解了先关面板再后台保存 —— 原来等 copyAsync+入库
   *   完成（真机 1~2.5s）面板才消失，体感就是「点了没反应」。闭包捕获当前值，无时序问题。 */
  const onUnderstood = () => {
    setMealModal(false);
    void onSave();
  };
  const onRetake = () => {
    setMealModal(false);
    setItems([]);
    setPicked(new Set());
    void pickImage(true);
  };
  const onDismissMeal = () => {
    setMealModal(false);
    setItems([]);
    setPicked(new Set());
    setPhotoUri(null);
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

  return (
    <>
    <View style={styles.page}>
      <LinearGradient colors={[...theme.colors.bgGradStops] as unknown as string[]}
        locations={[...theme.colors.bgGradLocs] as unknown as number[]} style={StyleSheet.absoluteFill} />
      {/* 固定列结构：头部 + 内容（自己滚）+ 底栏（钉死屏幕底）。
       *  不再包 ScreenContainer——它自带外层 ScrollView，底栏会被外层滚动拖着走，永远钉不住。 */}
      <View style={[styles.col, { paddingTop: theme.space.screen + insets.top }]}>
        {/* 头部 */}
        <View style={styles.header}>
          {/* ★ 2026-11-14：去掉页面内重复的「返回」圆钮后，顶部返回在拍照态先回记录页，
              不再一点就直接退出整个饮食模块。 */}
          <TouchableOpacity activeOpacity={0.7} style={styles.back} onPress={() => (mode === 'detail' ? setMode('home') : navigation.goBack())}>
            <Icon name="back" size={theme.fontSize.h2} color={mm.colors.ink} strokeWidth={2.2} />
          </TouchableOpacity>
          <View style={styles.headText}>
            <Text style={styles.title}>{mode === 'home' ? '饮食记录' : '拍照识别'}</Text>
            <Text style={styles.subtitle}>{mode === 'home' ? '拍照记一餐 · 看懂今天的热量' : '对准食物 · 自动识别'}</Text>
          </View>
        </View>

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
                  />
                </View>
                {/* 环下行：还剩 X · N 餐（数字来自真实记录，不编） */}
                <Text style={hs.remainText}>
                  {dayLogs.length > 0 ? (
                    <>还剩 <Text style={hs.remainBold}>{Math.max(0, target.kcal - dayKcal)}</Text> · {dayLogs.length} 餐</>
                  ) : (
                    <>还没记录 · 目标 <Text style={hs.remainBold}>{target.kcal}</Text> kcal</>
                  )}
                </Text>

                {/* 三大营养素 3 格（值 = 当日真实克数，SPEC §3.3） */}
                <View style={hs.mmacros}>
                  {(['protein', 'carbs', 'fat'] as const).map((k) => {
                    const goal = k === 'protein' ? target.proteinG : k === 'carbs' ? target.carbsG : target.fatG;
                    const got = dayMacros[k];
                    const pct = goal > 0 ? Math.min(100, Math.round((got / goal) * 100)) : 0;
                    const c = MACRO_COLOR[k];
                    /* ★ 本轮（用户）：浅 tint 实底 → cardBg 磨砂玻璃（对齐首页/运动页），白字 mmLabelText/mmVal 在磨砂底上可读，彩色仅留 c.fg 圆点/进度条 */
                    return (
                      <View key={k} style={[hs.mm, { backgroundColor: theme.colors.cardBg, borderWidth: 1, borderColor: theme.colors.cardBorder }]}>
                        <View style={hs.mmLabel}>
                          <View style={[hs.mmDot, { backgroundColor: c.fg }]} />
                          <Text style={hs.mmLabelText}>{c.label}</Text>
                        </View>
                        <Text style={hs.mmVal}>{Math.round(got)}<Text style={hs.mmUnit}> g</Text></Text>
                        <View style={hs.mmBar}>
                          <View style={[hs.mmBarFill, { width: `${pct}%`, backgroundColor: c.fg }]} />
                        </View>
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
                      <Text style={hs.conclusionTitle}>今天适合稳住能量</Text>
                      <Text style={hs.conclusionSub}>均衡吃、少刺激，给下午和晚上的状态留出余地。</Text>
                    </View>
                    {/* 状态胶囊：你处于 X · 皮质醇 · 今天状态（有数据才出，不编） */}
                    <View style={hs.statusTags}>
                      <View style={hs.statusPill}>
                        <Text style={hs.statusPillText}>{phaseLabel}</Text>
                      </View>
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
                        {target.focus.map((f) => <Text key={f} style={[hs.adviceLine, hs.adviceEatLine]}>{f}</Text>)}
                      </View>
                      <View style={[hs.adviceCard, hs.adviceAvoid]}>
                        <Text style={[hs.adviceCardTitle, hs.adviceAvoidTitle]}>↓ 先少碰</Text>
                        {target.avoid.length > 0 ? target.avoid.map((f) => <Text key={f} style={[hs.adviceLine, hs.adviceAvoidLine]}>{f}</Text>) : <Text style={[hs.adviceLine, hs.adviceAvoidLine]}>减少高糖和过度刺激</Text>}
                      </View>
                    </View>
                  </View>
                ) : null}
              </Card>

              {/* ② 餐次卡「今天」：emoji 格 + 餐名 + kcal（SPEC §3.5） */}
              {dayLogs.length > 0 ? (
                <Card style={[hs.card, { borderRadius: mm.radius.card }]}>
                  <Text style={hs.mealTitle}>{dayCardTitle(selDate)}</Text>
                  {dayLogs.map((l, i) => <MealRow key={l.id} log={l} index={i} onDelete={(id) => setLogs(deleteFoodLog(id))} />)}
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
              <View style={styles.actionRow}>
                <TouchableOpacity
                  activeOpacity={0.7}
                  style={hs.sciPill}
                  onPress={() => (navigation as any).navigate('ToolTopic', { topic: 'nutrition' })}
                  accessibilityRole="button"
                  accessibilityLabel="更多科普"
                >
                  <Text style={hs.sciPillText}>科普</Text>
                </TouchableOpacity>
                <TouchableOpacity activeOpacity={0.7} style={{ flex: 1 }} onPress={() => pickImage(true)}>
                  <LinearGradient
                    colors={[mm.colors.btnGradFrom, mm.colors.btnGradTo]}
                    start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }}
                    style={styles.scanBtnGrad}
                  >
                    <Text style={styles.scanBtnIco}>📷</Text>
                    <Text style={styles.scanBtnText}>拍一餐</Text>
                  </LinearGradient>
                </TouchableOpacity>
              </View>
            </View>
          </View>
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

    {/* ★ 2026-11-03：识别中全屏浮层 —— 成功路径不进 detail 页，之前 home 模式下识别毫无反馈（用户：响应非常慢的体感来源之一） */}
    <ScanOverlay visible={scanning} />
      {/* ★ 本轮：拍照识别成功 → 餐食分析弹卡（v167 改 BottomSheetOverlay 上滑面板） */}
    <MealModal
      visible={mealModal}
      items={currentItems}
      target={target}
      dayKcal={dayKcal}
      phaseLabel={phaseLabel}
      hormoneSnap={hormoneSnap}
      photoUri={photoUri}
      onUnderstood={onUnderstood}
      onRetake={onRetake}
      onClose={onDismissMeal}
    />
    </>
  );
}

/* ══════════════════ 通用小组件 ══════════════════ */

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

/** ★ 2026-11-29（v167）：底部弹层容器 —— 页内 absoluteFill（盖满整屏含导航条 inset），
 *  背景遮罩 200ms 淡入 + 面板 320ms 从屏幕底 translateY 上滑（真正的 bottom-sheet 层次，
 *  替换 Modal animationType="slide" 的「整块 mask 一起平移」体感）。返回键关闭。
 *  挂载点在根 fragment（styles.page 外），与 v163 呼吸页 FullOverlay 同款纪律。 */
function BottomSheetOverlay({ children, onRequestClose }: { children: React.ReactNode; onRequestClose: () => void }) {
  const fade = useRef(new Animated.Value(0)).current;
  const rise = useRef(new Animated.Value(1)).current;
  const winH = useRef(Dimensions.get('window').height).current;
  useEffect(() => {
    Animated.parallel([
      Animated.timing(fade, { toValue: 1, duration: 200, useNativeDriver: true }),
      Animated.timing(rise, { toValue: 0, duration: 320, easing: Easing.out(Easing.cubic), useNativeDriver: true }),
    ]).start();
  }, [fade, rise]);
  const closeRef = useRef(onRequestClose);
  closeRef.current = onRequestClose;
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => { closeRef.current(); return true; });
    return () => sub.remove();
  }, []);
  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="box-none">
      {/* ★ box-none：容器自身不做触摸目标，顶部暗区点击才落到底部背景关闭层。
          实测（v167 真机）不加这属性时，上滑层的透明区域会拦住背景点击 → 点暗区没反应。 */}
      <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: theme.colors.ui.scrim, opacity: fade }]}>
        <TouchableOpacity style={StyleSheet.absoluteFill} activeOpacity={1} onPress={onRequestClose} accessibilityLabel="关闭餐食分析" />
      </Animated.View>
      <Animated.View pointerEvents="box-none" style={[StyleSheet.absoluteFill, { justifyContent: 'flex-end', transform: [{ translateY: Animated.multiply(rise, winH) }] }]}>
        {children}
      </Animated.View>
    </View>
  );
}

/** 卡路里弧（★ 2026-10-11 改：整圈圆环 → 宽扁大弧，样式对齐身体年龄）：弧 = 已摄入/目标，轨道 emptyFill。
 *  内容不变：中央仍是「kcal / target kcal」。 */
function CalorieRing({ kcal, pct, targetKcal }: {
  kcal: number; pct: number; targetKcal: number;
}) {
  return (
    <ArcGauge pct={pct} color={mm.colors.honeyCore}>
      <View style={{ alignItems: 'center' }}>
        <Text style={mc.ringKcal}>{kcal.toLocaleString('en-US')}</Text>
        <Text style={mc.ringTarget}>/ {targetKcal} kcal</Text>
      </View>
    </ArcGauge>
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
          <Text style={[ms2.chipText, { color: mm.colors.inkSoft }]}>{c.label} · 已补</Text>
        </View>
      ) : (
        <View key={c.label} style={ms2.chipOff}>
          <Text style={ms2.chipOffText}>{c.label} · 还差</Text>
        </View>
      )))}
    </View>
  );
}

/** 餐次行（SPEC §3.5）：tint 色 emoji 格 + 餐名 · 首菜 + 右侧 kcal + 删除 */
const MEAL_TILE_BG = [mm.colors.honeyTint, mm.colors.limeTint, mm.colors.skyTint];
/** 菜名开头的 emoji（识别/手动菜名都带前缀图标） */
function leadingEmoji(name: string): string {
  const m = name.match(/^([^\u4e00-\u9fa5A-Za-z0-9·]+)/);
  return m ? m[1] : '🍽';
}
function MealRow({ log, onDelete, index }: { log: FoodLog; onDelete: (id: string) => void; index: number }) {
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
    <View style={mr.row}>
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
    </View>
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

/* ══════════════════ 餐食分析弹卡（Modal）══════════════════ */
/**
 * ★ 本轮（用户：「拍照之后要先弹出卡片展示这一餐的分析结果……了解了之后再回到营养搭配主页」）：
 * 拍照识别成功后弹出的半屏分析卡。内容：吃了什么 / 营养含量（蛋白·碳水·脂肪 g + 占比）/
 * 矿物质（镁锌铁钙 有/无）/ 适不适合现在吃（结合剩余预算 + 皮质醇）/ 建议。
 * 底部「重拍」（重拍）与「了解了」（保存并回主页）。
 */
function MealModal({ visible, items, target, dayKcal, phaseLabel, hormoneSnap, photoUri, onUnderstood, onRetake, onClose }: {
  visible: boolean;
  items: MealItem[];
  target: PhaseNutritionTarget;
  dayKcal: number;
  phaseLabel: string;
  hormoneSnap: HormoneNutritionSnapshot | null;
  photoUri: string | null;
  onUnderstood: () => void;
  onRetake: () => void;
  onClose: () => void;
}) {
  const mealKcal = items.reduce((s, it) => s + it.kcal, 0);
  const remaining = Math.max(0, target.kcal - dayKcal);
  const overBudget = mealKcal > remaining;
  const macros = sumMacros(items);
  const c = macroCals(macros);
  const total = Math.max(1, c.total);
  const pPct = Math.round((c.protein / total) * 100);
  const cPct = Math.round((c.carbs / total) * 100);
  const fPct = Math.max(0, 100 - pPct - cPct);
  const names = items.map((it) => stripEmoji(it.name)).filter(Boolean);

  // 矿物质（镁·锌·铁·钙，有/无）
  const elRes = analyzeElements(items);
  const elems = TAG_KEYS.map((k) => {
    const r = elRes.find((x) => x.key === k);
    return { key: k, label: ELEMENT_META[k].label, on: Boolean(r?.present) };
  });

  // 适不适合现在吃（剩余预算 + 皮质醇）
  const cortisol = hormoneSnap?.cortisol;
  let verdict: string; let verdictTone: 'good' | 'warn'; let verdictSub: string;
  if (overBudget) {
    verdict = '这餐热量偏高'; verdictTone = 'warn';
    verdictSub = `约 ${mealKcal} kcal，今天还剩 ${remaining} kcal 预算，吃下去会超出一点。`;
  } else if (cortisol?.ready && cortisol?.level === 'high') {
    verdict = '适合，但少吃一点'; verdictTone = 'warn';
    verdictSub = '今天皮质醇偏高，分量轻一点、少刺激会更稳。';
  } else {
    verdict = '适合现在吃'; verdictTone = 'good';
    verdictSub = `约 ${mealKcal} kcal，今天还剩 ${remaining} kcal 预算，可以放心吃。`;
  }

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

          <ScrollView style={mm_m.scroll} contentContainerStyle={mm_m.scrollContent} showsVerticalScrollIndicator={false} bounces>
            {/* 照片 */}
            {photoUri ? (
              <Image source={{ uri: photoUri }} style={mm_m.photo} resizeMode="cover" />
            ) : null}

            {/* ★ v170（用户）：✓/✕ 紧贴图片正下方，大按钮好点 —— 重拍=✕ 重拍，确认=✓ 确认记录 */}
            <View style={mm_m.btnRow}>
              <TouchableOpacity activeOpacity={0.7} style={mm_m.retake} onPress={onRetake} accessibilityRole="button" accessibilityLabel="重拍">
                <Icon name="close" size={20} color={mm.colors.ink} strokeWidth={2.2} />
                <Text style={mm_m.retakeText}>重拍</Text>
              </TouchableOpacity>
              <TouchableOpacity activeOpacity={0.7} style={{ flex: 1.6 }} onPress={onUnderstood} accessibilityRole="button" accessibilityLabel="确认记录">
                <LinearGradient colors={[mm.colors.btnGradFrom, mm.colors.btnGradTo]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={mm_m.understoodGrad}>
                  <Icon name="check" size={20} color={mm.colors.btnTextOnGrad} strokeWidth={2.4} />
                  <Text style={mm_m.understoodText}>确认记录</Text>
                </LinearGradient>
              </TouchableOpacity>
            </View>

            {/* 吃了什么 */}
            <Text style={mm_m.sectionTitle}>吃了什么</Text>
            <View style={mm_m.nameWrap}>
              {names.map((n, i) => (
                <View key={`${n}-${i}`} style={mm_m.nameChip}>
                  <Text style={mm_m.nameText}>{n}</Text>
                </View>
              ))}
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
              <View style={mm_m.verdictPhase}>
                <Text style={mm_m.verdictPhaseText}>当前阶段 · {phaseLabel}</Text>
              </View>
            </View>

            {/* 建议 */}
            <Text style={mm_m.sectionTitle}>建议</Text>
            {advice.map((a, i) => (
              <Text key={i} style={mm_m.adviceLine}>· {a}</Text>
            ))}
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
  title: { fontSize: theme.fontSize.h2, fontWeight: theme.weight.semibold as never, color: mm.colors.ink },
  scroll: { width: '100%' },
  scrollContent: { paddingBottom: theme.sp(2) },
  photo: { width: '100%', aspectRatio: 4 / 3, borderRadius: mm.radius.card, overflow: 'hidden', marginBottom: theme.space.md },
  sectionTitle: { fontSize: theme.fontSize.card, lineHeight: theme.fontSize.orb, fontWeight: theme.weight.semibold as never, color: mm.colors.ink, marginBottom: theme.sp(2), marginTop: theme.sp(2) },
  nameWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: theme.sp(1.5) },
  nameChip: { backgroundColor: mm.colors.honeyTint, borderRadius: theme.radius.pill, paddingHorizontal: theme.sp(3), paddingVertical: theme.sp(1.5) },
  nameText: { fontSize: theme.fontSize.sm, fontWeight: theme.weight.semibold as never, color: mm.colors.honeyDeep },
  kcalBig: { flexDirection: 'row', alignItems: 'flex-end', gap: theme.sp(1.5), marginBottom: theme.sp(2) },
  kcalNum: { fontSize: theme.fs(38), fontWeight: theme.weight.medium as never, color: mm.colors.honeyDeep, lineHeight: theme.fs(40), letterSpacing: -0.5 },
  kcalUnit: { fontSize: theme.fontSize.sm, fontWeight: theme.weight.medium as never, color: mm.colors.honeyDeep, paddingBottom: theme.sp(0.75) },
  macroList: { gap: theme.sp(2.5) },
  mrow: { flexDirection: 'row', alignItems: 'center', gap: theme.sp(2.5) },
  md: { width: theme.sp(2.25), height: theme.sp(2.25), borderRadius: theme.radius.xs },
  ml: { fontSize: theme.fontSize.xs, fontWeight: theme.weight.semibold as never, color: mm.colors.inkSoft, width: theme.sp(11.5) },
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
  verdictTitle: { fontSize: theme.fontSize.card, fontWeight: theme.weight.semibold as never, color: mm.colors.ink },
  verdictSub: { marginTop: theme.sp(1), fontSize: theme.fontSize.sm, lineHeight: theme.fs(19), color: mm.colors.inkSoft },
  verdictPhase: { marginTop: theme.sp(2), paddingTop: theme.sp(2), borderTopWidth: 1, borderTopColor: theme.colors.ui.borderSoft },
  verdictPhaseText: { fontSize: theme.fontSize.xs, fontWeight: theme.weight.medium as never, color: mm.colors.inkFaint },
  adviceLine: { fontSize: theme.fontSize.sm, lineHeight: theme.fontSize.lg, color: mm.colors.inkSoft, marginTop: theme.sp(1) },
  btnRow: { flexDirection: 'row', alignItems: 'center', gap: theme.sp(2.5), marginTop: 0, marginBottom: theme.sp(1) },
  /* ★ v169（用户）：✓/✕ 加大好点 —— 重拍带 ✕ 图标、确认记录带 ✓ 图标，高度加大、字升 body/ink */
  retake: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: theme.sp(1.5),
    height: theme.sp(13), flex: 1, borderRadius: theme.radius.pill,
    backgroundColor: theme.colors.cardBg, borderWidth: 1, borderColor: theme.colors.cardBorder,
  },
  retakeText: { fontSize: theme.fontSize.body, fontWeight: theme.weight.semibold as never, color: mm.colors.ink },
  understoodGrad: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: theme.sp(1.5), height: theme.sp(13), borderRadius: theme.radius.pill },
  understoodText: { fontSize: theme.fontSize.body, fontWeight: theme.weight.semibold as never, color: mm.colors.btnTextOnGrad },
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
  /* macro 三格：surface-2 底（inline 设置），值 18/600 + 单位（SPEC §3.3） */
  mm: { flex: 1, minWidth: 0, borderRadius: theme.sp(3), paddingHorizontal: theme.sp(2), paddingVertical: theme.sp(2.25) },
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
  conclusionTitle: { fontSize: theme.fontSize.card, lineHeight: theme.fontSize.orb, fontWeight: theme.weight.semibold as never, color: mm.colors.ink },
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
  emptyTitle: { fontSize: theme.fontSize.body, fontWeight: theme.weight.semibold as never, color: mm.colors.ink },
  emptySub: { fontSize: theme.fontSize.xs, color: theme.colors.textSub, marginTop: theme.sp(1), lineHeight: theme.fs(17) },
  sciPill: {
    width: theme.sp(18.5), height: theme.sp(12), borderRadius: theme.radius.pill,
    backgroundColor: theme.colors.cardBg, borderWidth: 1, borderColor: theme.colors.cardBorder,
    alignItems: 'center', justifyContent: 'center',
  },
  sciPillText: { fontSize: theme.fontSize.xs, fontWeight: theme.weight.semibold as never, color: mm.colors.inkFaint },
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
  ml: { fontSize: theme.fontSize.xs, fontWeight: theme.weight.semibold as never, color: mm.colors.inkSoft, width: theme.sp(11.5) },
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
  thumbInitial: { fontSize: theme.fontSize.sm, fontWeight: theme.weight.semibold as never, color: mm.colors.honeyDeep },
  box: { flex: 1, minWidth: 0 },
  name: { fontSize: theme.fontSize.sm, fontWeight: theme.weight.semibold as never, color: mm.colors.ink, lineHeight: theme.fs(16) },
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
  vfScanningText: { fontSize: theme.fontSize.sm, fontWeight: theme.weight.semibold as never, color: theme.colors.textWhite },
  ctaRow: { flexDirection: 'row', alignItems: 'center', gap: theme.sp(2.5), marginTop: theme.sp(1) },
  retakePill: {
    height: theme.sp(12), paddingHorizontal: theme.sp(3.25), borderRadius: theme.radius.pill,
    backgroundColor: theme.colors.cardBg, borderWidth: 1, borderColor: theme.colors.cardBorder,
    alignItems: 'center', justifyContent: 'center',
  },
  retakeText: { fontSize: theme.fontSize.xs, fontWeight: theme.weight.semibold as never, color: mm.colors.inkFaint },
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
  resultTitle: { fontSize: theme.fontSize.card, fontWeight: theme.weight.semibold as never, color: mm.colors.ink },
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
  portionTextOn: { color: mm.colors.honeyDeep, fontWeight: theme.weight.semibold as never },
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
  scanBtnText: { fontSize: theme.fontSize.body, fontWeight: theme.weight.semibold as never, color: mm.colors.btnTextOnGrad },
  scanBtnIco: { fontSize: theme.fs(16) },
  actionRow: { flexDirection: 'row', alignItems: 'center', gap: theme.sp(2.5) },
});

/* ── 环中心文字 ── */
const mc = StyleSheet.create({
  ringKcal: { fontSize: theme.fs(30), fontWeight: '500' as never, color: mm.colors.ink, lineHeight: theme.fontSize.stat, letterSpacing: -0.3 },
  ringTarget: { fontSize: theme.fontSize.sm, fontWeight: '700' as never, color: mm.colors.inkFaint, marginTop: 3 },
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
