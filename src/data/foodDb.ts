/**
 * foodDb —— 本地菜品成分库（Mira 饮食热量校准的数据源）
 * ─────────────────────────────────────────────────────────────
 * ★ 2026-12-01（用户：「是不是有一个菜品的成分数据库？我希望还是要有吧」）：
 *   此前拍照识别的 kcal 全靠 VLM 看图直估（无数据源，单菜误差 ±20–40%）。
 *   现在建本地成分库，VLM 报出菜品名 + 克数后，用本库的每 100g 数值折算，
 *   把「拍脑袋」变成「有依据的估算」；查不到的菜仍用 VLM 估值并保持诚实。
 *
 * 数值口径（如实说明，不冒充化验值）：
 *   · 每 100g **可食部** 的热量/蛋白质/碳水/脂肪，数值综合《中国食物成品表》
 *     类公开营养资料与常见菜品烹调习惯（含中式炒菜每份 8–15g 烹调油）整理；
 *   · 是「常见做法的平均值」，不是某家店实测——家庭/餐厅做法差异客观存在；
 *   · dishes 类已把烹调油摊进每 100g，不再让 VLM 二次加油。
 *
 * 结构：name 主名；aliases 常见叫法；grams 单份默认克数（VLM 未报克数时兜底）；
 *       picker+emoji+portion 的条目进手动选菜列表（与 BUILT_IN_FOODS 同源）。
 */

export type FoodCategory =
  | 'staple'    // 主食
  | 'dish'      // 菜肴（含烹调油）
  | 'protein'   // 蛋白类（肉蛋鱼豆）
  | 'veg'       // 蔬菜
  | 'fruit'     // 水果
  | 'drink'     // 饮品酒水
  | 'snack';    // 零食甜点

export interface FoodDbEntry {
  name: string;
  aliases?: string[];
  emoji?: string;
  /** 手动选菜列表里的单份描述 */
  portion?: string;
  /** 单份默认克数（g / 饮品为 ml，VLM 未报克数时兜底） */
  grams: number;
  per100: { kcal: number; protein: number; carbs: number; fat: number };
  /** 进手动选菜列表（需同时有 emoji + portion） */
  picker?: boolean;
  category: FoodCategory;
}

export const FOOD_DB: FoodDbEntry[] = [
  // ── 主食 ──
  { name: '米饭', emoji: '🍚', portion: '1 碗', grams: 200, per100: { kcal: 116, protein: 2.6, carbs: 25.9, fat: 0.3 }, picker: true, category: 'staple' },
  { name: '杂粮饭', grams: 200, per100: { kcal: 120, protein: 3.4, carbs: 25, fat: 0.8 }, category: 'staple' },
  { name: '白粥', aliases: ['粥', '米粥', '稀饭'], emoji: '🥣', portion: '1 碗', grams: 400, per100: { kcal: 46, protein: 1.1, carbs: 10.2, fat: 0.3 }, picker: true, category: 'staple' },
  { name: '面条', aliases: ['汤面', '挂面', '阳春面'], emoji: '🍜', portion: '1 碗', grams: 350, per100: { kcal: 112, protein: 4.2, carbs: 21.5, fat: 1 }, picker: true, category: 'staple' },
  { name: '炒面', grams: 300, per100: { kcal: 180, protein: 5.5, carbs: 26, fat: 6.5 }, category: 'staple' },
  { name: '馒头', emoji: '🥠', portion: '1 个', grams: 100, per100: { kcal: 223, protein: 7, carbs: 47, fat: 1.1 }, picker: true, category: 'staple' },
  { name: '饺子', emoji: '🥟', portion: '10 个', grams: 200, per100: { kcal: 230, protein: 8.5, carbs: 26, fat: 9.5 }, picker: true, category: 'staple' },
  { name: '包子', aliases: ['肉包', '猪肉包'], grams: 120, per100: { kcal: 230, protein: 8, carbs: 31, fat: 8.5 }, category: 'staple' },
  { name: '全麦面包', aliases: ['面包'], emoji: '🍞', portion: '2 片', grams: 70, per100: { kcal: 246, protein: 9, carbs: 41, fat: 3.6 }, picker: true, category: 'staple' },
  { name: '甜面包', grams: 80, per100: { kcal: 312, protein: 8, carbs: 52, fat: 8 }, category: 'staple' },
  { name: '燕麦粥', aliases: ['燕麦'], grams: 350, per100: { kcal: 65, protein: 2.5, carbs: 11, fat: 1.3 }, category: 'staple' },
  { name: '红薯', aliases: ['地瓜'], grams: 150, per100: { kcal: 99, protein: 1.4, carbs: 23.7, fat: 0.2 }, picker: true, category: 'staple' },
  { name: '玉米', grams: 200, per100: { kcal: 112, protein: 4, carbs: 22.8, fat: 1.2 }, picker: true, category: 'staple' },
  { name: '蒸土豆', aliases: ['土豆'], grams: 150, per100: { kcal: 77, protein: 2, carbs: 16.5, fat: 0.3 }, category: 'staple' },
  { name: '蛋炒饭', aliases: ['炒饭'], grams: 250, per100: { kcal: 180, protein: 5.5, carbs: 25, fat: 6.5 }, picker: true, category: 'staple' },
  { name: '寿司', grams: 150, per100: { kcal: 143, protein: 6, carbs: 25, fat: 2.5 }, picker: true, category: 'staple' },
  { name: '粽子', grams: 120, per100: { kcal: 195, protein: 4.5, carbs: 32, fat: 5.5 }, category: 'staple' },
  { name: '煎饼果子', aliases: ['煎饼'], grams: 200, per100: { kcal: 255, protein: 8, carbs: 34, fat: 9.5 }, category: 'staple' },
  { name: '油条', grams: 80, per100: { kcal: 388, protein: 6.9, carbs: 51, fat: 17.6 }, picker: true, category: 'staple' },
  { name: '米粉', aliases: ['米线', '螺蛳粉', '桂林米粉'], grams: 400, per100: { kcal: 115, protein: 4, carbs: 20, fat: 2 }, category: 'staple' },

  // ── 菜肴（每 100g 已摊入烹调油）──
  { name: '番茄炒蛋', emoji: '🍅', portion: '1 份', grams: 300, per100: { kcal: 87, protein: 4.2, carbs: 3.5, fat: 6 }, picker: true, category: 'dish' },
  { name: '红烧肉', emoji: '🍖', portion: '1 份', grams: 110, per100: { kcal: 470, protein: 13, carbs: 9, fat: 43 }, picker: true, category: 'dish' },
  { name: '糖醋排骨', grams: 150, per100: { kcal: 300, protein: 14, carbs: 14, fat: 20 }, picker: true, category: 'dish' },
  { name: '烤鸭', aliases: ['北京烤鸭'], emoji: '🦆', portion: '1 份', grams: 120, per100: { kcal: 250, protein: 14, carbs: 2, fat: 20.5 }, picker: true, category: 'dish' },
  { name: '炸鸡', aliases: ['炸鸡腿', '炸鸡翅', '韩式炸鸡'], emoji: '🍗', portion: '1 份', grams: 150, per100: { kcal: 300, protein: 17, carbs: 12, fat: 20 }, picker: true, category: 'dish' },
  { name: '宫保鸡丁', grams: 200, per100: { kcal: 165, protein: 12, carbs: 8, fat: 10.5 }, category: 'dish' },
  { name: '鱼香肉丝', grams: 200, per100: { kcal: 150, protein: 9, carbs: 9, fat: 9 }, category: 'dish' },
  { name: '回锅肉', grams: 180, per100: { kcal: 220, protein: 10, carbs: 5, fat: 18 }, category: 'dish' },
  { name: '麻婆豆腐', grams: 250, per100: { kcal: 130, protein: 8, carbs: 5, fat: 8.5 }, picker: true, category: 'dish' },
  { name: '地三鲜', grams: 200, per100: { kcal: 150, protein: 3, carbs: 12, fat: 10 }, category: 'dish' },
  { name: '干煸四季豆', grams: 150, per100: { kcal: 130, protein: 4, carbs: 8, fat: 9 }, category: 'dish' },
  { name: '酸辣土豆丝', grams: 180, per100: { kcal: 110, protein: 2.2, carbs: 15, fat: 5 }, category: 'dish' },
  { name: '鱼香茄子', grams: 200, per100: { kcal: 140, protein: 2.8, carbs: 9, fat: 10.5 }, category: 'dish' },
  { name: '麻辣烫', grams: 400, per100: { kcal: 120, protein: 6, carbs: 9, fat: 7 }, category: 'dish' },
  { name: '火锅', grams: 450, per100: { kcal: 130, protein: 8, carbs: 6, fat: 8.5 }, category: 'dish' },
  { name: '麻辣香锅', grams: 400, per100: { kcal: 155, protein: 8, carbs: 8, fat: 11 }, category: 'dish' },
  { name: '水煮鱼', grams: 250, per100: { kcal: 140, protein: 11, carbs: 3, fat: 9.5 }, category: 'dish' },
  { name: '清蒸鱼', aliases: ['蒸鱼'], emoji: '🐟', portion: '1 份', grams: 200, per100: { kcal: 120, protein: 17, carbs: 1, fat: 5.5 }, picker: true, category: 'dish' },
  { name: '红烧鱼', grams: 180, per100: { kcal: 160, protein: 15, carbs: 4, fat: 9 }, category: 'dish' },
  { name: '白灼虾', aliases: ['虾', '基围虾'], emoji: '🦐', portion: '1 份', grams: 120, per100: { kcal: 91, protein: 18.6, carbs: 1, fat: 1.2 }, picker: true, category: 'dish' },
  { name: '三明治', emoji: '🥪', portion: '1 个', grams: 140, per100: { kcal: 250, protein: 11, carbs: 25, fat: 11.5 }, picker: true, category: 'dish' },
  { name: '汉堡', emoji: '🍔', portion: '1 个', grams: 200, per100: { kcal: 260, protein: 13, carbs: 23, fat: 12.5 }, picker: true, category: 'dish' },
  { name: '披萨', emoji: '🍕', portion: '2 块', grams: 180, per100: { kcal: 266, protein: 11, carbs: 30, fat: 10.5 }, picker: true, category: 'dish' },
  { name: '沙拉', aliases: ['蔬菜沙拉', '沙拉菜'], emoji: '🥗', portion: '1 份', grams: 250, per100: { kcal: 65, protein: 2.5, carbs: 6, fat: 3.5 }, picker: true, category: 'dish' },
  { name: '蛋饺', grams: 150, per100: { kcal: 220, protein: 11, carbs: 8, fat: 15 }, category: 'dish' },
  { name: '蒸蛋羹', aliases: ['蛋羹', '蒸蛋'], grams: 200, per100: { kcal: 68, protein: 5.5, carbs: 1.5, fat: 4.5 }, category: 'dish' },

  // ── 蛋白类 ──
  { name: '鸡蛋', aliases: ['水煮蛋', '煮鸡蛋', '荷包蛋', '煎蛋'], emoji: '🥚', portion: '1 个', grams: 55, per100: { kcal: 144, protein: 13.3, carbs: 2.8, fat: 8.8 }, picker: true, category: 'protein' },
  { name: '鸡胸肉', aliases: ['水煮鸡胸'], grams: 100, per100: { kcal: 165, protein: 31, carbs: 0, fat: 3.6 }, picker: true, category: 'protein' },
  { name: '酱牛肉', aliases: ['卤牛肉', '牛肉'], grams: 80, per100: { kcal: 210, protein: 30, carbs: 2, fat: 9 }, picker: true, category: 'protein' },
  { name: '红烧牛肉', grams: 200, per100: { kcal: 190, protein: 22, carbs: 4, fat: 10 }, category: 'protein' },
  { name: '牛排', grams: 200, per100: { kcal: 220, protein: 25, carbs: 0.5, fat: 12.5 }, category: 'protein' },
  { name: '猪蹄', grams: 100, per100: { kcal: 260, protein: 17, carbs: 0, fat: 20 }, category: 'protein' },
  { name: '培根', grams: 40, per100: { kcal: 500, protein: 22, carbs: 1.5, fat: 45 }, category: 'protein' },
  { name: '豆腐', emoji: '🧊', portion: '1 份', grams: 180, per100: { kcal: 84, protein: 8.2, carbs: 4.2, fat: 4 }, picker: true, category: 'protein' },
  { name: '豆腐干', grams: 60, per100: { kcal: 200, protein: 16, carbs: 6, fat: 11 }, category: 'protein' },

  // ── 蔬菜 ──
  { name: '炒青菜', aliases: ['清炒时蔬', '炒白菜', '炒油菜'], emoji: '🥬', portion: '1 份', grams: 180, per100: { kcal: 65, protein: 1.8, carbs: 4, fat: 4.5 }, picker: true, category: 'veg' },
  { name: '西兰花', emoji: '🥦', portion: '1 份', grams: 150, per100: { kcal: 36, protein: 4.1, carbs: 3.7, fat: 0.6 }, picker: true, category: 'veg' },
  { name: '凉拌黄瓜', aliases: ['拍黄瓜', '黄瓜'], grams: 150, per100: { kcal: 30, protein: 1, carbs: 4, fat: 1.2 }, category: 'veg' },
  { name: '番茄', aliases: ['西红柿'], grams: 150, per100: { kcal: 18, protein: 0.9, carbs: 3.5, fat: 0.2 }, picker: true, category: 'veg' },
  { name: '白灼菜心', aliases: ['白灼生菜', '烫青菜'], grams: 180, per100: { kcal: 40, protein: 2, carbs: 4, fat: 1.8 }, category: 'veg' },
  { name: '蒜蓉蒸扇贝', grams: 100, per100: { kcal: 110, protein: 12, carbs: 4, fat: 5 }, category: 'veg' },

  // ── 水果 ──
  { name: '苹果', emoji: '🍎', portion: '1 个', grams: 200, per100: { kcal: 53, protein: 0.4, carbs: 13.7, fat: 0.2 }, picker: true, category: 'fruit' },
  { name: '香蕉', emoji: '🍌', portion: '1 根', grams: 110, per100: { kcal: 93, protein: 1.4, carbs: 22, fat: 0.2 }, picker: true, category: 'fruit' },
  { name: '橙子', emoji: '🍊', portion: '1 个', grams: 180, per100: { kcal: 48, protein: 0.9, carbs: 10.5, fat: 0.2 }, picker: true, category: 'fruit' },
  { name: '西瓜', grams: 300, per100: { kcal: 31, protein: 0.6, carbs: 6.8, fat: 0.2 }, category: 'fruit' },
  { name: '葡萄', grams: 150, per100: { kcal: 45, protein: 0.5, carbs: 10, fat: 0.3 }, category: 'fruit' },
  { name: '草莓', grams: 150, per100: { kcal: 32, protein: 1, carbs: 6.5, fat: 0.3 }, category: 'fruit' },
  { name: '猕猴桃', grams: 100, per100: { kcal: 61, protein: 1.1, carbs: 13, fat: 0.5 }, category: 'fruit' },

  // ── 饮品酒水（per100 为每 100ml）──
  { name: '牛奶', emoji: '🥛', portion: '1 杯', grams: 250, per100: { kcal: 65, protein: 3.3, carbs: 4.8, fat: 3.4 }, picker: true, category: 'drink' },
  { name: '豆浆', emoji: '🥤', portion: '1 杯', grams: 250, per100: { kcal: 31, protein: 3, carbs: 1.6, fat: 1.6 }, picker: true, category: 'drink' },
  { name: '酸奶', emoji: '🍶', portion: '1 杯', grams: 150, per100: { kcal: 72, protein: 2.8, carbs: 9.5, fat: 2.8 }, picker: true, category: 'drink' },
  { name: '咖啡（无糖）', aliases: ['美式', '冰美式', '黑咖啡', '拿铁'], emoji: '☕', portion: '1 杯', grams: 350, per100: { kcal: 6, protein: 0.3, carbs: 0.8, fat: 0.2 }, picker: true, category: 'drink' },
  { name: '奶茶', aliases: ['珍珠奶茶'], emoji: '🧋', portion: '1 杯', grams: 500, per100: { kcal: 48, protein: 1, carbs: 8, fat: 1.5 }, picker: true, category: 'drink' },
  { name: '柠檬茶', aliases: ['水果茶'], grams: 500, per100: { kcal: 35, protein: 0, carbs: 8.5, fat: 0 }, category: 'drink' },
  { name: '可乐', aliases: ['雪碧', '汽水', '碳酸饮料'], grams: 330, per100: { kcal: 43, protein: 0, carbs: 10.6, fat: 0 }, category: 'drink' },
  { name: '果汁', aliases: ['橙汁', '苹果汁'], grams: 300, per100: { kcal: 45, protein: 0.4, carbs: 10.5, fat: 0.2 }, category: 'drink' },
  { name: '啤酒', grams: 500, per100: { kcal: 43, protein: 0.5, carbs: 3.5, fat: 0 }, category: 'drink' },
  { name: '红酒', aliases: ['葡萄酒'], grams: 150, per100: { kcal: 85, protein: 0.1, carbs: 2.6, fat: 0 }, category: 'drink' },
  { name: '白酒', grams: 100, per100: { kcal: 310, protein: 0, carbs: 0, fat: 0 }, category: 'drink' },

  // ── 零食甜点 ──
  { name: '蛋糕', aliases: ['奶油蛋糕', '芝士蛋糕'], emoji: '🍰', portion: '1 块', grams: 100, per100: { kcal: 320, protein: 5.5, carbs: 45, fat: 13 }, picker: true, category: 'snack' },
  { name: '饼干', grams: 50, per100: { kcal: 435, protein: 7, carbs: 68, fat: 14 }, category: 'snack' },
  { name: '薯片', grams: 50, per100: { kcal: 548, protein: 6, carbs: 52, fat: 33 }, picker: true, category: 'snack' },
  { name: '坚果', aliases: ['混合坚果', '核桃', '腰果'], emoji: '🥜', portion: '1 小把', grams: 30, per100: { kcal: 600, protein: 17, carbs: 20, fat: 52 }, picker: true, category: 'snack' },
  { name: '巧克力', grams: 30, per100: { kcal: 546, protein: 5, carbs: 58, fat: 31 }, picker: true, category: 'snack' },
  { name: '冰淇淋', aliases: ['雪糕'], grams: 100, per100: { kcal: 207, protein: 3.5, carbs: 28, fat: 8.6 }, picker: true, category: 'snack' },
  { name: '月饼', grams: 100, per100: { kcal: 420, protein: 6.5, carbs: 55, fat: 19 }, category: 'snack' },
  { name: '布丁', grams: 120, per100: { kcal: 130, protein: 3, carbs: 20, fat: 4 }, category: 'snack' },
];

// ── 匹配 ─────────────────────────────────────────────────────────────

/** 归一化：去 emoji/空白/量词单位，转小写 */
function normalizeName(s: string): string {
  return s
    .replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, '')
    .replace(/[一二两半]?\s*(份|碗|个|根|杯|块|片|只|串|盘|碟|勺|瓶|听|包|盒)/g, '')
    .replace(/[\s·、，,。（）()]/g, '')
    .replace(/\d+(\.\d+)?\s*(g|G|克|ml|毫升|kg)/g, '')
    .toLowerCase();
}

/**
 * 按菜名查成分库：精确主名 → 别名精确 → 包含匹配（取最长命中）。
 * 查不到返回 null（调用方保持 VLM 原估值，不硬凑）。
 */
export function matchFoodDb(rawName: string): FoodDbEntry | null {
  const q = normalizeName(rawName);
  if (!q) return null;
  // 1. 主名精确
  const exact = FOOD_DB.find((e) => normalizeName(e.name) === q);
  if (exact) return exact;
  // 2. 别名精确
  const alias = FOOD_DB.find((e) => (e.aliases ?? []).some((a) => normalizeName(a) === q));
  if (alias) return alias;
  // 3. 包含匹配（双向，取命中名最长者）
  let best: FoodDbEntry | null = null;
  let bestLen = 0;
  for (const e of FOOD_DB) {
    const names = [e.name, ...(e.aliases ?? [])].map(normalizeName);
    for (const n of names) {
      if (n.length < 2) continue;
      if ((q.includes(n) || n.includes(q)) && n.length > bestLen) {
        best = e;
        bestLen = n.length;
      }
    }
  }
  return best;
}

/** 从份量描述里抓克数（"150g""约200克""250ml"） */
export function parseGrams(portion?: string): number | null {
  if (!portion) return null;
  const m = portion.match(/(\d{2,4})\s*(g|G|克|ml|毫升)/);
  return m ? Number(m[1]) : null;
}
