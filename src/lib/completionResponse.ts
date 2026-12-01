/**
 * completionResponse —— 情绪练习完成后的「基于所写内容」的温和回应
 *
 * 设计（2026-11-30 用户拍板）：
 *   · 用户在练习里写下的原话（一句话/5样东西/感恩的事…）→ 生成一句共情 + 温和重构的回应；
 *   · 端侧 Qwen2.5-1.5B 生成（复用 runOnModel 串行队列，不撞聊天/洞察的 busy）；
 *   · **模板先在位、AI 到货无声替换**：模板秒出，AI 通常 10–15s，超时 18s 放弃；
 *   · 失败/无模型/无网 → 模板兜底，永不出空窗。
 *
 * 口径铁律（用户 2026-11-30 确认 + 品牌铁律）：
 *   · 共情 + 温和重构，不评分、不给结论、不下诊断、不贴标签；
 *   · 不说「你应该」「你要改变」，不评价想法对错；
 *   · 只使用用户写下的内容本身，不编造事实、不推测身体状况；
 *   · 短句 18–52 字，一段话，不要分点/不要 JSON 残留。
 */
import { runOnModel } from '../ai/model';
import type { InterventionKind } from '../data/interventionLog';

const GEN_TIMEOUT_MS = 18_000;

const SYSTEM = [
  '你是 Mira，陪用户做完一个情绪小练习。',
  '用户刚写下自己的一句话/几件小事。你要回一句温和的话：先接住她的感受，再轻轻把视角放宽一点。',
  '铁律：不评分、不诊断、不下结论、不贴标签、不说教、不劝她「应该」怎样；不评价她的想法对错。',
  '只用她写下的内容，不编造事实，不提身体指标，不提医疗。',
  '一句话，18–52 字，像朋友轻声说出来的，不要分点，不要引号，不要 JSON。',
].join('\n');

/** 把练习内容和类型拼成 user prompt */
function buildUserPrompt(kind: string, content: string): string {
  const label: Record<string, string> = {
    grounding: '说出看见的 5 样东西',
    reframe: '把心里那句最难听的话换个说法',
    gratitude: '写下今天顺的两件事 + 自己起的作用',
    compliment: '写给一个最近觉得还好的人',
    savoring: '记录今天舒服的一刻',
    future: '写给三个月后的自己',
    activate: '动一动',
    outdoor: '到户外待一会儿',
  };
  return `刚做完「${label[kind] ?? '情绪小练习'}」。\n她写的是：「${content.slice(0, 180)}」\n请回一句话。`;
}

/** 清洗模型输出：单行、去引号/JSON 残留、限长 */
function clean(text: string): string {
  let s = (text || '').trim();
  s = s.replace(/^["'「『\s]+|["'」』\s]+$/g, '');
  s = s.replace(/^(Mira|助手|回复)[:：]\s*/, '');
  s = s.split('\n')[0].trim();
  s = s.replace(/[{}[\]<>]/g, '').trim();
  if (s.length < 8 || s.length > 90) return '';
  // 明显说教/诊断/评价 → 丢弃，回落模板
  if (/你应该|你必须|建议你|诊断|抑郁症|焦虑症|治疗|病人|评分|打分/.test(s)) return '';
  return s;
}

/** 模板兜底：按练习类型 + 内容关键词，秒出、永远非空 */
function template(kind: string, content: string): string {
  const c = (content || '').slice(0, 60);
  // 内容里带明显自责语气 → 轻轻接住，不纠正
  if (/做不好|不够好|失败|都怪我|我不行|没用|糟糕|讨厌自己|差劲/.test(c)) {
    return '能把这句话写下来，已经不容易了。先陪它待一会儿，不用急着改。';
  }
  if (/烦|累|压力|紧张|焦虑|撑不住/.test(c)) {
    return '听起来今天有点沉。你愿意停下来写这几笔，就是在照顾自己。';
  }
  switch (kind) {
    case 'grounding':
      return '看见了、也说出来了。把注意力放回眼前这一刻，慢慢来。';
    case 'reframe':
      return '同一件事，可以不止一种说法。你能写出另一种，已经在给自己留余地。';
    case 'gratitude':
      return '这些细小的顺，被你记住了。你也看见了自己做的那一部分。';
    case 'compliment':
      return '你记得的细节这么具体，这份心意已经很珍贵了。';
    case 'savoring':
      return '舒服的一刻被你留住了。不用分析它，感受过就够了。';
    case 'future':
      return '写给未来的自己，是给现在留了一个温柔的落点。';
    default:
      return '写下来了，就是照顾自己一小步。慢慢来，不急。';
  }
}

export interface CompletionResponse {
  /** 立即展示的模板回应 */
  fallback: string;
  /** AI 生成结果 Promise：成功返回句子，失败返回 null（模板继续） */
  ai: Promise<string | null>;
}

/**
 * 生成完成回应。调用方立即用 fallback 展示，再 await ai 做无声替换。
 */
export function completionResponse(kind: InterventionKind | string, content?: string): CompletionResponse {
  const text = (content || '').trim();
  const fallback = template(String(kind), text);
  if (!text || text.length < 2) {
    return { fallback, ai: Promise.resolve(null) };
  }
  const key = `completion@${kind}@${text.slice(0, 24)}`;
  const ai: Promise<string | null> = Promise.race([
    runOnModel(
      (mctx) =>
        mctx.completion(
          {
            messages: [
              { role: 'system', content: SYSTEM },
              { role: 'user', content: buildUserPrompt(String(kind), text) },
            ],
            n_predict: 90,
            temperature: 0.6,
            top_p: 0.9,
            stop: ['<|im_end|>', 'User:', '用户：'],
          },
          () => {},
        ) as Promise<any>,
      key,
    )
      .then((res: any) => clean(String(res?.text ?? '')) || null)
      .catch(() => null),
    new Promise<null>((resolve) => setTimeout(() => resolve(null), GEN_TIMEOUT_MS)),
  ]);
  return { fallback, ai };
}
