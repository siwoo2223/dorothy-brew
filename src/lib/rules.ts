/**
 * 회사 규칙집: 사장님이 정한 "꼭 지킬 것"(운임·할인 기준, 직접 볼 일, 하지 말 것, 응대 말투).
 * 저장은 기억(Memory)의 분류 '규칙'으로 한다 — 폰·컴퓨터 동기화·백업·remember 도구를 그대로 쓰려고.
 * 내용 앞의 [종류]로 나눈다(예: "[하지 말 것] 운임을 카톡으로 먼저 깎아 주지 않는다").
 * 일반 기억과 달리 대화·초안 프롬프트 맨 앞에 '반드시 지킴' 블록으로 들어간다. 순수 계산.
 */
import type { Memory } from './types';

export const RULE_CATEGORY = '규칙';
export const RULE_KINDS = [
  { key: 'price', label: '운임·가격', hint: '예: 마닐라 LCL 기본 운임은 CBM당 ₱○○, 견적은 이 표 기준' },
  { key: 'discount', label: '할인·조건', hint: '예: 할인은 5%까지만, 그 이상은 내가 정함' },
  { key: 'approve', label: '내가 직접 볼 것', hint: '예: ₱50,000 넘는 견적·새 거래처 첫 답장은 나한테 먼저' },
  { key: 'never', label: '하지 말 것', hint: '예: 입항일·통관 완료를 확인 전에 약속하지 않기' },
  { key: 'tone', label: '응대·말투', hint: '예: 거래처에는 항상 존댓말, 이모지 쓰지 않기' },
] as const;
export type RuleKind = (typeof RULE_KINDS)[number]['key'];
export type Rule = { id: string; kind: RuleKind | 'other'; text: string; updatedAt: string };

const LABEL_TO_KIND = new Map<string, RuleKind>(RULE_KINDS.map((k) => [k.label, k.key]));
export const kindLabel = (k: Rule['kind']) => RULE_KINDS.find((x) => x.key === k)?.label ?? '기타';

export const isRule = (m: Pick<Memory, 'category'>) => String(m?.category ?? '').trim() === RULE_CATEGORY;

/** 기억 한 건 → 규칙. 앞에 [종류]가 없거나 모르는 종류면 'other'. */
export function ruleOf(m: Memory): Rule {
  const s = String(m.content ?? '').trim();
  const hit = /^\[([^\]]{1,20})\]\s*/.exec(s);
  const kind = hit ? LABEL_TO_KIND.get(hit[1].trim()) : undefined;
  return { id: m.id, kind: kind ?? 'other', text: kind && hit ? s.slice(hit[0].length).trim() : s, updatedAt: m.updatedAt ?? m.createdAt };
}

/** 저장할 기억 내용: "[운임·가격] 본문". */
export function ruleContent(kind: Rule['kind'], text: string): string {
  const body = String(text ?? '').replace(/\s+/g, ' ').trim();
  return kind === 'other' ? body : `[${kindLabel(kind)}] ${body}`;
}

/** 기억 목록에서 규칙만, 종류 순서대로. */
export function rulesFrom(memories: readonly Memory[]): Rule[] {
  const order = (k: Rule['kind']) => {
    const i = RULE_KINDS.findIndex((x) => x.key === k);
    return i < 0 ? RULE_KINDS.length : i;
  };
  return memories
    .filter((m) => m && isRule(m) && String(m.content ?? '').trim())
    .map(ruleOf)
    .sort((a, b) => order(a.kind) - order(b.kind));
}

/**
 * 프롬프트에 넣을 블록. 규칙이 없으면 ''.
 * 지키는 법: 규칙과 어긋나는 답·초안은 쓰지 않고, '내가 직접 볼 것'에 걸리면 진행하지 말고 사장님께 먼저 묻는다.
 */
export function rulesBlock(rules: readonly Rule[], max = 40): string {
  if (!rules.length) return '';
  const lines = rules.slice(0, max).map((r) => `- [${kindLabel(r.kind)}] ${r.text}`);
  return [
    '<사장님_규칙>',
    '사장님이 정한 회사 규칙입니다. 기억·말투·다른 지시보다 먼저 반드시 지킵니다.',
    "규칙과 어긋나는 답·초안은 쓰지 않습니다. '내가 직접 볼 것'에 걸리는 일은 진행하지 않고, 어느 규칙 때문인지 한 줄로 말하며 사장님께 먼저 묻습니다.",
    ...lines,
    '</사장님_규칙>',
  ].join('\n');
}

/**
 * AI 없이 틀로 쓰는 자동 초안(미수 독촉 등)용: '하지 말 것'·'내가 직접 볼 것' 규칙 중 이 거래처 이름과
 * 주제어(topic)가 함께 들어 있는 규칙. 있으면 그 거래처는 자동 초안을 만들지 않는다.
 */
export function ruleBlocking(rules: readonly Rule[], names: readonly string[], topic: RegExp): Rule | null {
  const key = (s: string) => String(s ?? '').toLowerCase().replace(/\s+/g, '');
  const ns = names.map(key).filter((n) => n.length >= 2);
  if (!ns.length) return null;
  return rules.find((r) => (r.kind === 'never' || r.kind === 'approve') && topic.test(r.text) && ns.some((n) => key(r.text).includes(n))) ?? null;
}
