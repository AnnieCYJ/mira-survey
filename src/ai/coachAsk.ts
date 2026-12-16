/**
 * coachAsk —— 端侧调用 IronM 机制教练端点 /v1/coach/ask
 *
 * 与 /v1/ring/ask 的区别：这个端点只接「摘要 + 主动文本」，数字由服务端重算并附出处；
 * 急症/红旗在端侧先离线判一次，命中就根本不发请求。
 */
import {
  apiFetch, authHeaders, ensureDeviceToken, getLocalDeviceId, refreshDeviceToken,
} from '../data/ringIdentity';
import { assessCoachSafety, coachSafeReply, type SafetyAssessment } from '../lib/coachSafety';
import type { CoachSummary } from '../lib/coachSummary';

export interface CoachFact {
  key: string;
  value: string | number;
  unit: string;
  text: string;
  source: string;
  how: string;
}

export interface CoachDraft {
  status: 'pending' | 'confirmed' | 'undone';
  title: string;
  from: string;
  to: string;
  reason: string;
}

export interface CoachAskResult {
  answer: string;
  safety: SafetyAssessment;
  facts: CoachFact[];
  draft: CoachDraft | null;
  model: string | null;
  /** true = 端侧离线判定，未发请求、未调用模型 */
  local: boolean;
  note?: string;
  error?: string;
}

const FAIL_ANSWER = '现在没法连上教练服务。你可以照下方步骤自己练；网络恢复后再问。';

function offline(level: SafetyAssessment): CoachAskResult {
  return {
    answer: coachSafeReply(level.level) || FAIL_ANSWER,
    safety: level,
    facts: [],
    draft: null,
    model: null,
    local: true,
    note: '离线词表判定，这句话没有发送给任何人或模型。',
  };
}

/**
 * 问教练。失败不抛，返回可展示的降级答案。
 */
export async function askCoach(
  question: string,
  summary: CoachSummary,
  opts?: { scene?: string; inTraining?: boolean; timeoutMs?: number },
): Promise<CoachAskResult> {
  const q = (question || '').trim().slice(0, 500);
  if (!q) return { ...offline({ level: 'none', rule_ids: [], categories: [] }), answer: '先说说你想问什么。' };

  // ① 端侧守门：命中急症/红旗，请求根本不发
  const safety = assessCoachSafety(q, opts?.inTraining === true);
  const safe = coachSafeReply(safety.level);
  if (safe) return offline(safety);

  try {
    const deviceId = await getLocalDeviceId();
    let token = await ensureDeviceToken(deviceId);
    const send = (t: string | null) => apiFetch('/v1/coach/ask', {
      method: 'POST',
      headers: authHeaders(t),
      body: JSON.stringify({
        device_id: deviceId,
        question: q,
        scene: opts?.scene || 'today',
        in_training: opts?.inTraining === true,
        summary,
      }),
      timeoutMs: opts?.timeoutMs || 60000,
    });
    let r = await send(token);
    // 令牌被别处轮换过（云端认不出）→ 强制重签一次再试；仍失败才降级。
    if (r.status === 401) {
      token = await refreshDeviceToken(deviceId);
      r = await send(token);
    }
    if (!r.ok || !r.data || typeof r.data.answer !== 'string' || !r.data.answer.trim()) {
      const err = r.data?.error || r.data?.detail || `HTTP ${r.status}`;
      return {
        ...offline({ level: 'none', rule_ids: [], categories: [] }),
        answer: FAIL_ANSWER,
        local: false,
        note: `连接失败：${String(err).slice(0, 120)}`,
        error: String(err),
      };
    }
    const s = r.data.safety || {};
    return {
      answer: String(r.data.answer).trim(),
      safety: {
        level: s.level === 'emergency' || s.level === 'red_flag' ? s.level : 'none',
        rule_ids: Array.isArray(s.rule_ids) ? s.rule_ids : [],
        categories: Array.isArray(s.categories) ? s.categories : [],
      },
      facts: Array.isArray(r.data.facts) ? r.data.facts : [],
      draft: r.data.draft && typeof r.data.draft === 'object' ? r.data.draft : null,
      model: typeof r.data.model === 'string' ? r.data.model : null,
      local: false,
      note: r.data.note,
    };
  } catch (e: any) {
    const err = String(e?.message || e);
    return {
      ...offline({ level: 'none', rule_ids: [], categories: [] }),
      answer: FAIL_ANSWER,
      local: false,
      note: `连接失败：${err.slice(0, 120)}`,
      error: err,
    };
  }
}
