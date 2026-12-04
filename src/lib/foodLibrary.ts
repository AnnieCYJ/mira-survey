import { BUILT_IN_FOODS } from './foodAi';
import type { FoodLog } from './foodAi';

/**
 * 食物库数据层（2026-12-04 饮食改版新增）：
 *  · 数据源 = BUILT_IN_FOODS（36 种常吃）+ 用户历史记录里出现过的自定义菜（按出现频次合并）
 *  · 排序 = 常吃频次降序（参考「食小记」：常吃的排前面，少打字）
 *  · 分类 = 五类 chips（主食/蛋白/蔬果/饮品/零食），EXACT 表覆盖内置库，关键词规则兜底 VLM 菜名
 *  · pending（待补充）= 历史记录里 kcal 缺失的条目 → 网格不显示编造的热量，标「待补充」允许手填
 */

export type FoodCat = '主食' | '蛋白' | '蔬果' | '饮品' | '零食';
export type FoodCatFilter = '全部' | FoodCat;
export const FOOD_CATS: FoodCatFilter[] = ['全部', '主食', '蛋白', '蔬果', '饮品', '零食'];

export interface LibFood {
  name: string;
  emoji: string;
  kcal: number;
  portion: string;
  protein: number;
  carbs: number;
  fat: number;
  cat: FoodCat;
  /** 历史记录中出现次数（0 = 内置库还没吃过） */
  freq: number;
  /** 热量/宏量素缺数据 → UI 标「待补充」，不编数 */
  pending: boolean;
}

/** BUILT_IN_FOODS 的元素类型（foodAi 未导出，这里结构化复用） */
type BuiltInFood = { name: string; kcal: number; portion: string; emoji: string; protein: number; carbs: number; fat: number };

const EXACT: Record<string, FoodCat> = {
  // 主食
  米饭: '主食', 面条: '主食', 饺子: '主食', 馒头: '主食', 全麦面包: '主食', 油条: '主食',
  红薯: '主食', 玉米: '主食', 蛋炒饭: '主食', 寿司: '主食', 三明治: '主食', 汉堡: '主食', 披萨: '主食',
  // 蛋白
  鸡蛋: '蛋白', 鸡胸肉: '蛋白', 清蒸鱼: '蛋白', 红烧肉: '蛋白', 白灼虾: '蛋白', 豆腐: '蛋白',
  烤鸭: '蛋白', 炸鸡: '蛋白', 糖醋排骨: '蛋白', 麻婆豆腐: '蛋白',
  // 蔬果
  炒青菜: '蔬果', 西兰花: '蔬果', 沙拉: '蔬果', 番茄炒蛋: '蔬果', 苹果: '蔬果', 香蕉: '蔬果',
  // 饮品
  牛奶: '饮品', 豆浆: '饮品', '咖啡（无糖）': '饮品', 奶茶: '饮品', 酸奶: '饮品',
  // 零食
  坚果: '零食', 薯片: '零食', 巧克力: '零食', 冰淇淋: '零食', 蛋糕: '零食',
};

/** 去掉菜名开头的 emoji（识别/手动菜名都带前缀图标；与 FoodScanScreen.stripEmoji 同规则） */
export function stripLeadingEmoji(name: string): string {
  return name.replace(/^[^\u4e00-\u9fa5A-Za-z0-9·]+/, '').trim();
}

/** 取菜名开头的 emoji；没有则给餐盘兜底 */
export function leadingEmojiOf(name: string): string {
  const m = name.match(/^([^\u4e00-\u9fa5A-Za-z0-9·]+)/);
  return m ? m[1] : '🍽';
}

/** 分类判定：EXACT 精确表 → 关键词规则（顺序 = 蔬果 → 饮品 → 零食甜 → 主食 → 蛋白）→ 兜底零食 */
export function catOfFood(rawName: string): FoodCat {
  const n = stripLeadingEmoji(rawName);
  if (EXACT[n]) return EXACT[n];
  if (/(菜|茄|瓜|果|蕉|沙拉|青菜|西兰|椒|菇|豆芽|藕)/.test(n)) return '蔬果';
  if (/(奶|咖|茶|浆|饮|汁|可乐|酒|汤)/.test(n)) return '饮品';
  if (/(糕|甜品|冰淇淋|巧克力|薯片|雪糕|布丁|饼干|软糖)/.test(n)) return '零食';
  if (/(饭|面|包|粥|粉|饺|馒头|司|堡|萨|薯|玉米|麦|米线|年糕|卷饼|饼)/.test(n)) return '主食';
  if (/(肉|鱼|虾|蛋|豆腐|鸡|鸭|排|羊|牛|贝|蟹)/.test(n)) return '蛋白';
  return '零食';
}

/** 记录时间 → 餐次名（与 FoodScanScreen.mealNameOf 同规则，供餐次详情独立使用） */
export function mealNameOfTs(ts: number): string {
  const h = new Date(ts).getHours();
  if (h < 10) return '早餐';
  if (h < 14) return '午餐';
  if (h < 17) return '下午加餐';
  if (h < 21) return '晚餐';
  return '夜宵';
}

const avg = (a: number[]) => (a.length ? a.reduce((s, v) => s + v, 0) / a.length : 0);

/** 合并内置库 + 用户历史自定义菜，按常吃频次降序 */
export function buildFoodLibrary(logs: FoodLog[]): LibFood[] {
  const freq = new Map<string, number>();
  const custom = new Map<string, {
    kcal: number[]; protein: number[]; carbs: number[]; fat: number[]; portion: string; emoji: string;
  }>();
  for (const log of logs) {
    for (const it of log.items) {
      const n = stripLeadingEmoji(it.name);
      if (!n) continue;
      freq.set(n, (freq.get(n) ?? 0) + 1);
      if (!(BUILT_IN_FOODS as BuiltInFood[]).some((f) => f.name === n)) {
        const rec = custom.get(n) ?? {
          kcal: [], protein: [], carbs: [], fat: [],
          portion: it.portion || '1 份', emoji: leadingEmojiOf(it.name),
        };
        if (it.kcal > 0) rec.kcal.push(it.kcal);
        rec.protein.push(it.protein ?? 0);
        rec.carbs.push(it.carbs ?? 0);
        rec.fat.push(it.fat ?? 0);
        custom.set(n, rec);
      }
    }
  }
  const list: LibFood[] = (BUILT_IN_FOODS as BuiltInFood[]).map((f) => ({
    name: f.name, emoji: f.emoji, kcal: f.kcal, portion: f.portion,
    protein: f.protein, carbs: f.carbs, fat: f.fat,
    cat: catOfFood(f.name), freq: freq.get(f.name) ?? 0, pending: false,
  }));
  for (const [n, rec] of custom) {
    const kcal = Math.round(avg(rec.kcal));
    list.push({
      name: n, emoji: rec.emoji, kcal, portion: rec.portion,
      protein: Math.round(avg(rec.protein) * 10) / 10,
      carbs: Math.round(avg(rec.carbs) * 10) / 10,
      fat: Math.round(avg(rec.fat) * 10) / 10,
      cat: catOfFood(n), freq: freq.get(n) ?? 0,
      pending: kcal <= 0,
    });
  }
  list.sort((a, b) => b.freq - a.freq || a.name.localeCompare(b.name, 'zh-Hans-CN'));
  return list;
}

/* ── 整餐维度（2026-12-04 用户）：从历史记录里挑「之前吃过的整餐」一键复记 ── */

export interface LibMeal {
  /** 组合去重 key（菜名排序后 join） */
  key: string;
  title: string;
  emoji: string;
  /** 完整条目（复记时整份入库，份量/克数照抄当时记录） */
  items: MealItemLite[];
  totalKcal: number;
  /** 这个组合吃过几次 */
  freq: number;
}

/** 复记用的轻量条目（与 foodAi.MealItem 字段对齐，避免循环依赖直接引类型） */
export interface MealItemLite {
  name: string;
  portion: string;
  kcal: number;
  protein?: number;
  carbs?: number;
  fat?: number;
}

/**
 * 从历史记录提取「整餐组合」预设：同组合（菜名集合相同，忽略顺序/份量浮动）合并计数。
 * 单菜餐（只有一项）不进整餐池——那和「菜品」维度重复。
 */
export function buildMealPresets(logs: FoodLog[]): LibMeal[] {
  const map = new Map<string, { items: MealItemLite[]; kcal: number[]; freq: number }>();
  for (const log of logs) {
    if (log.items.length < 2) continue;
    const names = log.items.map((it) => stripLeadingEmoji(it.name)).sort().join('|');
    if (!names) continue;
    const rec = map.get(names) ?? { items: log.items, kcal: [], freq: 0 };
    rec.freq += 1;
    rec.kcal.push(log.totalKcal);
    map.set(names, rec);
  }
  const list: LibMeal[] = [];
  for (const [key, rec] of map) {
    const totalKcal = Math.round(avg(rec.kcal));
    const first = stripLeadingEmoji(rec.items[0].name);
    list.push({
      key,
      title: rec.items.length === 2 ? `${first} + ${stripLeadingEmoji(rec.items[1].name)}` : `${first} 等 ${rec.items.length} 项`,
      emoji: leadingEmojiOf(rec.items[0].name),
      items: rec.items,
      totalKcal,
      freq: rec.freq,
    });
  }
  list.sort((a, b) => b.freq - a.freq || b.totalKcal - a.totalKcal || a.key.localeCompare(b.key, 'zh-Hans-CN'));
  return list;
}
