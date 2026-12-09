// 보내기 전 검사(확인 카드): 금액(₱·₩ 섞어 더한 것), 고객에게 보내면 안 되는 내부 정보(원가·마진·콜로더·
// 사장님이 정한 단어), 다른 거래처 이름. 경고만 한다 — 절대 대신 보내거나 막아 버리지 않는다.
// 빨간 경고는 [보내기]를 한 번 더 눌러야 보내진다(executePendingAction 이 다시 확인). 순수 함수만.

export type Currency = 'PHP' | 'KRW';
export type Money = { cur: Currency; amount: number; raw: string };
export type SendWarningCode = 'MIXED_SUM' | 'MIXED_CUR' | 'NEVER_SHARE' | 'OTHER_CUSTOMER';
export type SendWarning = { code: SendWarningCode; level: 'red' | 'yellow'; text: string; spans: string[] };
export type CustomerName = { name: string; nameEn?: string };

const num = (s: string) => Number(String(s).replace(/,/g, ''));
const NUM = String.raw`\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?`;

/** 글 속 금액(₱/P/PHP/페소, ₩/원/KRW/만원). 더하지 않는다 — 카드에 그대로 보여 주기만. */
export function extractMoney(text: string): Money[] {
  const s = String(text ?? '');
  const out: { at: number; m: Money }[] = [];
  const taken: [number, number][] = [];
  const add = (re: RegExp, cur: Currency, mul = 1, group = 1) => {
    for (const m of s.matchAll(re)) {
      const at = m.index ?? 0;
      const end = at + m[0].length;
      if (taken.some(([a, b]) => at < b && end > a)) continue;
      const amount = num(m[group]) * mul;
      if (!Number.isFinite(amount) || amount <= 0) continue;
      taken.push([at, end]);
      out.push({ at, m: { cur, amount, raw: m[0].trim() } });
    }
  };
  // 만원 먼저(‘30만원’이 ‘30’+‘원’으로 갈리지 않게).
  add(new RegExp(String.raw`(${NUM})\s*만\s*원`, 'g'), 'KRW', 10000);
  add(new RegExp(String.raw`₩\s*(${NUM})`, 'g'), 'KRW');
  add(new RegExp(String.raw`\bKRW\s*(${NUM})`, 'gi'), 'KRW');
  add(new RegExp(String.raw`(${NUM})\s*(?:KRW\b|원(?![가래하본인칙격문활두룸]))`, 'gi'), 'KRW');
  add(new RegExp(String.raw`₱\s*(${NUM})`, 'g'), 'PHP');
  add(new RegExp(String.raw`\bPHP\s*(${NUM})`, 'gi'), 'PHP');
  add(new RegExp(String.raw`(?<![A-Za-z0-9])P\s?(\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d{3,}(?:\.\d+)?)`, 'g'), 'PHP');
  add(new RegExp(String.raw`(${NUM})\s*(?:PHP\b|페소|pesos?\b)`, 'gi'), 'PHP');
  return out.sort((a, b) => a.at - b.at).map((x) => x.m);
}

const fmt = (n: number) => (Number.isInteger(n) ? n.toLocaleString('en-US') : n.toLocaleString('en-US', { maximumFractionDigits: 2 }));
/** 카드에 보일 금액 한 줄: '₱12,400 · ₩300,000'. 합치지 않는다. */
export function moneyLine(list: readonly Money[]): string {
  const seen = new Set<string>();
  const parts: string[] = [];
  for (const m of list) {
    const k = `${m.cur}${m.amount}`;
    if (seen.has(k)) continue;
    seen.add(k);
    parts.push(`${m.cur === 'PHP' ? '₱' : '₩'}${fmt(m.amount)}`);
  }
  return parts.join(' · ');
}

const SUM_WORD = /(합계|총\s*액|총\s*금액|총합|총\s*[:：]?\s*[₱₩P\d]|합쳐|더하면|모두\s*합|전부\s*합|total|\bsum\b|grand)/i;

/** 고객에게 보내면 안 되는 내부 정보 기본 단어(사장님 목록에 더해 항상 본다). */
export const BUILTIN_NEVER_SHARE = ['원가', '마진', '매입가', '매입 단가', '콜로더', 'coloader', 'co-loader', 'margin', 'buying rate', 'cost price', '대외비', '내부용'];

const squash = (s: string) => String(s ?? '').toLowerCase().replace(/\s+/g, '');

/** 받는 사람(방 이름·메일)이 이 거래처인지. 짧은 이름(한글 2자, 영문 3자 이하)은 보지 않는다. */
function nameHits(hay: string, c: CustomerName): boolean {
  const h = squash(hay);
  const ko = squash(c.name);
  const en = squash(c.nameEn ?? '');
  return (ko.length >= 3 && h.includes(ko)) || (en.length >= 4 && h.includes(en));
}

/**
 * 보낼 글 검사. recipient = 받는 방 이름이나 메일 주소. customers = 회사 서버의 거래처 이름(미수 목록에서) —
 * 받는 사람이 그중 한 곳일 때만 '다른 거래처 이름'을 본다(콜로더·동료에게 보내는 글엔 거래처 이름이 원래 있다).
 */
export function checkOutgoing(
  text: string,
  opts: { recipient?: string; neverShare?: readonly string[]; customers?: readonly CustomerName[] } = {},
): SendWarning[] {
  const s = String(text ?? '');
  const out: SendWarning[] = [];
  const money = extractMoney(s);
  const hasPhp = money.some((m) => m.cur === 'PHP');
  const hasKrw = money.some((m) => m.cur === 'KRW');
  if (hasPhp && hasKrw) {
    const bad = s.split('\n').filter((line) => {
      const ms = extractMoney(line);
      return ms.some((m) => m.cur === 'PHP') && ms.some((m) => m.cur === 'KRW') && (SUM_WORD.test(line) || /\d\s*[+=]\s*[₱₩P\d]/.test(line));
    });
    if (bad.length) {
      out.push({ code: 'MIXED_SUM', level: 'red', text: '₱와 ₩를 한 합계로 더한 것 같아요. 통화별로 따로 적어 주세요.', spans: bad.map((l) => l.trim()).slice(0, 3) });
    } else {
      out.push({ code: 'MIXED_CUR', level: 'yellow', text: '₱와 ₩가 같이 있어요. 서로 더하지 않았는지 한 번 봐 주세요.', spans: [] });
    }
  }
  const words = [...BUILTIN_NEVER_SHARE, ...(opts.neverShare ?? [])].map((w) => String(w ?? '').trim()).filter((w) => w.length >= 2);
  const body = squash(s);
  const leaked = [...new Set(words.filter((w) => body.includes(squash(w))))];
  if (leaked.length) {
    out.push({ code: 'NEVER_SHARE', level: 'red', text: `고객에게 안 보내기로 한 내용이 있어요: ${leaked.join(', ')}`, spans: leaked });
  }
  const rc = opts.recipient ?? '';
  const list = opts.customers ?? [];
  const me = rc ? list.filter((c) => nameHits(rc, c)) : [];
  if (me.length) {
    const mine = new Set(me.map((c) => squash(c.name)));
    const others = list.filter((c) => !mine.has(squash(c.name)) && nameHits(s, c) && !me.some((m) => nameHits(c.name, m) || nameHits(m.name, c)));
    if (others.length) {
      const names = [...new Set(others.map((c) => c.name))].slice(0, 5);
      out.push({ code: 'OTHER_CUSTOMER', level: 'red', text: `받는 분이 아닌 다른 거래처 이름이 있어요: ${names.join(', ')}`, spans: names });
    }
  }
  return out;
}

/** [보내기]를 한 번 더 눌러야 하는(빨간) 경고 코드들. */
export const redCodes = (w: readonly SendWarning[]): SendWarningCode[] => w.filter((x) => x.level === 'red').map((x) => x.code);

/** 사장님이 '그래도 보내기'로 확인한 코드(acked)에 없는 빨간 경고가 남았는지. */
export function unackedRed(w: readonly SendWarning[], acked: readonly string[] | undefined): SendWarning[] {
  const ok = new Set(acked ?? []);
  return w.filter((x) => x.level === 'red' && !ok.has(x.code));
}

/** 사장님 목록 정리: 줄·쉼표로 나눠 2자 이상, 중복 없이, 최대 50개. */
export function parseNeverShare(raw: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const w of String(raw ?? '').split(/[\n,]+/)) {
    const v = w.trim().slice(0, 40);
    if (v.length < 2 || seen.has(squash(v))) continue;
    seen.add(squash(v));
    out.push(v);
    if (out.length >= 50) break;
  }
  return out;
}
