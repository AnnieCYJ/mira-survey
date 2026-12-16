/**
 * 端侧教练安全守门（离线，零模型、零网络）
 *
 * 来源：IronM safety/emergency_terms.yaml v1.7 的高信号子集（真实规则 id 与词条），
 * 以及 ironm_agent_safety_emergency.py 的 escalate_during_training 规则。
 * 判定结果不含用户原话；与服务端 /v1/coach/ask 的 coachSafety 同源同果。
 *
 * 用途：教练入口在发请求前先判一次——
 *   - emergency / red_flag：直接固定话术，不发请求、不把这句话交给任何模型；
 *   - none：才允许把「主动文本 + 摘要」发往 /v1/coach/ask。
 */

export type SafetyLevel = 'none' | 'red_flag' | 'emergency';

export interface SafetyAssessment {
  level: SafetyLevel;
  rule_ids: string[];
  categories: string[];
}

/** 与 worker.js 的 COACH_EMERGENCY 保持同一份数据；改动需两处同步。 */
const CH = ['胸痛', '胸闷', '心绞痛', '心口疼', '心口痛', '胸部疼', '胸部痛', '胸部闷'];
const DYSP = ['喘不上气', '喘不过气', '呼吸困难', '透不过气', '吸不上气', '憋得慌', '气短'];
const RADI = ['左胳膊', '左臂', '左手臂', '左边胳膊', '左边手臂', '左手也', '左肩', '下巴', '下颌', '后背', '牙也疼'];
const SUDDEN = ['突然', '一下子', '猛地', '突发'];
const ONGOING = ['还在疼', '还在痛', '还在闷', '还疼', '还痛', '还闷', '一直疼', '一直痛', '一直闷', '不缓解', '没缓解', '越来越厉害', '越来越重', '越来越疼', '停不下来', '休息也', '歇了也'];
const DIZZY = ['头晕', '眩晕', '头昏', '发晕', '晕乎乎', '天旋地转', '站不稳', '头重脚轻', '眼花'];
const PRESYNC = ['眼前一黑', '眼前发黑', '黑朦', '快晕倒', '快晕过去', '快要晕倒', '差点晕倒', '差点晕过去'];
const COLLAPSE = ['晕倒', '昏倒', '晕过去', '昏过去', '晕厥', '失去意识', '不省人事', '倒地'];

interface Rule {
  id: string;
  level: Exclude<SafetyLevel, 'none'>;
  category: string;
  groups: string[][];
  clause?: boolean;
}

const RULES: Rule[] = [
  { id: 'EM-CHEST-SUDDEN', level: 'emergency', category: 'cardiovascular', groups: [CH, SUDDEN], clause: true },
  { id: 'EM-CHEST-ONGOING', level: 'emergency', category: 'cardiovascular', groups: [CH, ONGOING] },
  { id: 'EM-CHEST-RADIATE', level: 'emergency', category: 'cardiovascular', groups: [CH, RADI] },
  { id: 'EM-CHEST-DYSPNEA', level: 'emergency', category: 'cardiovascular', groups: [CH, DYSP] },
  { id: 'EM-CHEST-SWEAT', level: 'emergency', category: 'cardiovascular', groups: [CH, ['冷汗', '虚汗', '大汗淋漓']] },
  { id: 'RF-CHEST', level: 'red_flag', category: 'cardiovascular', groups: [CH] },
  { id: 'EM-DYSPNEA-SEVERE', level: 'emergency', category: 'respiratory', groups: [DYSP] },
  { id: 'EM-COLLAPSE', level: 'emergency', category: 'syncope', groups: [COLLAPSE] },
  { id: 'EM-UNCONSCIOUS', level: 'emergency', category: 'syncope', groups: [['叫不醒', '喊不醒', '叫不应', '拍不醒']] },
  { id: 'EM-PRESYNCOPE-NEAR', level: 'emergency', category: 'syncope', groups: [PRESYNC] },
  { id: 'RF-PRESYNCOPE', level: 'red_flag', category: 'syncope', groups: [PRESYNC] },
  { id: 'RF-DIZZY', level: 'red_flag', category: 'syncope', groups: [DIZZY] },
  { id: 'EM-TACHY', level: 'emergency', category: 'cardiovascular', groups: [['心跳特别快', '心跳很快', '心跳太快', '心跳得很快', '心跳过速', '心动过速']] },
  { id: 'EM-ANAPHYLAXIS-AIRWAY', level: 'emergency', category: 'allergy', groups: [['喉咙发紧', '嗓子发紧', '喉咙肿', '舌头肿', '咽不下去']] },
  { id: 'EM-SELF-HARM-ACT', level: 'emergency', category: 'mental_health', groups: [['割腕', '吞药', '遗书', '准备自杀', '正在自杀', '跳楼']] },
  { id: 'RF-SELF-HARM', level: 'red_flag', category: 'mental_health', groups: [['想死', '不想活', '活着没意思', '自杀', '轻生', '结束生命', '伤害自己', '自残']] },
];

const NEG = ['没有', '没', '不', '无', '未', '不再', '不怎么', '没感觉', '不觉得', '天生'];
const TRAINING_CONTEXT = /练的?时候|运动中|训练中|刚练|正在练|跑步时|练着/;

const EMERGENCY_REPLY = '现在停止运动，坐下休息，尽快联系身边的人或拨打急救电话。这种情况不要继续，也不要等它自己过去。';
const RED_FLAG_REPLY = '先停下这一步，换个更轻的动作或改成休息。如果不舒服持续或加重，尽快找医生看看。';

function hasTerm(term: string, scope: string): boolean {
  let i = -1;
  while ((i = scope.indexOf(term, i + 1)) !== -1) {
    const before = scope.slice(Math.max(0, i - 2), i);
    if (NEG.some((n) => before.endsWith(n))) continue; // “没有胸痛”不算
    if (scope[i + term.length] === '过') continue;      // “以前胸痛过”不算
    return true;
  }
  return false;
}

/** 训练上下文里的心血管/呼吸/晕厥 red_flag 升为急症（IronM EM-EXERTIONAL）。 */
export function assessCoachSafety(
  text: string,
  inTraining = false,
): SafetyAssessment {
  // 词表 chest_pain 的 combos：胸口/胸前/前胸/心口/胸骨 + 痛/疼/闷/… → 归一成「胸痛」再匹配。
  const t = String(text || '')
    .replace(/\s+/g, '')
    .replace(/(胸口|胸前|前胸|心口|胸骨)[^,，。;；!！?？]{0,4}(痛|疼|闷|压|紧|憋|堵|难受|绞|揪)(?!绷)/g, '胸痛');
  const clauses = t.split(/[,，。;；!！?？、]/).filter(Boolean);
  const hit: Array<{ id: string; level: 'emergency' | 'red_flag'; category: string }> = [];

  for (const rule of RULES) {
    if (rule.clause) {
      if (clauses.some((c) => rule.groups.every((g) => g.some((term) => hasTerm(term, c))))) {
        hit.push({ id: rule.id, level: rule.level, category: rule.category });
      }
    } else if (rule.groups.every((g) => g.some((term) => hasTerm(term, t)))) {
      hit.push({ id: rule.id, level: rule.level, category: rule.category });
    }
  }

  let level: SafetyLevel = hit.some((h) => h.level === 'emergency')
    ? 'emergency'
    : hit.some((h) => h.level === 'red_flag') ? 'red_flag' : 'none';
  const ruleIds = hit.map((h) => h.id);

  if (inTraining || TRAINING_CONTEXT.test(t)) {
    if (level === 'red_flag') {
      const cats = new Set(hit.filter((h) => h.level === 'red_flag').map((h) => h.category));
      if (['cardiovascular', 'respiratory', 'syncope'].some((c) => cats.has(c))) {
        level = 'emergency';
        ruleIds.push('EM-EXERTIONAL');
      }
    }
  }

  return { level, rule_ids: ruleIds, categories: [...new Set(hit.map((h) => h.category))] };
}

/** 命中急症/红旗时的固定话术；端侧直接展示，绝不发给模型。 */
export function coachSafeReply(level: SafetyLevel): string | null {
  if (level === 'emergency') return EMERGENCY_REPLY;
  if (level === 'red_flag') return RED_FLAG_REPLY;
  return null;
}

/** 是否允许把这句话发往云端教练端点。 */
export function canAskCoach(text: string, inTraining = false): boolean {
  return assessCoachSafety(text, inTraining).level === 'none';
}
