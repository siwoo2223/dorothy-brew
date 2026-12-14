// 입금 확인 → 미수 정리(순수 계산). 은행 문자·은행 앱 알림에서 '들어온 돈'을 읽고, 회사 미수와 맞춰 본다.
// 맞추는 규칙: 글에 거래처 이름이 있으면 그 거래처(하나일 때만), 이름이 없으면 미수 합계와 금액이 딱 같은 거래처가
// 하나일 때만. 확실하지 않으면 '누가 보냈는지 모름'으로 남기고 사장님께 묻는다 — 짐작으로 받을 것을 닫지 않는다.
// 회사 장부(서버)는 절대 고치지 않는다: 수금 처리는 사장님이.
import type { CustomerReceivable } from './homeSummary';
import { extractMoney, type Currency } from './sendCheck';
import { normName, shortHash } from './waiting';

export type Deposit = { key: string; time: number; cur: Currency; amount: number; text: string; source: string };
export type RawNote = { time: number; source: string; text: string };
export type DepositHow = 'both' | 'name' | 'amount';
export type DepositHit = { deposit: Deposit; customer: CustomerReceivable; owed: number; full: boolean; how: DepositHow };
export type DepositPick = { hits: DepositHit[]; unknown: Deposit[] };

const IN = /(입금|deposit(?:ed)?|credited|you(?:'ve| have)? received|received\s+(?:PHP|P|₱)|cash[\s-]?in|incoming (?:fund|transfer))/i;
const OUT = /(출금|이체\s*완료|송금\s*완료|결제|승인|withdraw|debited|you(?:'ve| have)? sent|sent to|payment to|purchase|인증|OTP|verification)/i;
/** 은행에서 온 글 표시(가린 계좌번호·Web발신·은행 이름). 거래처가 '입금했어요' 하고 보낸 글은 잡지 않으려고. */
const BANK = /(\[Web발신\]|\d+-\*+|\*{2,}\d{2,}|\b(?:acct|account|a\/c)\b|은행|뱅크|농협|신한|국민|KB|우리|하나|기업|IBK|새마을|우체국|카카오뱅크|토스|BDO|BPI|Metrobank|Security\s*Bank|UnionBank|RCBC|PNB|Landbank|GCash|Maya|PayMaya|EastWest|Chinabank)/i;
/** 은행 앱 알림으로 볼 앱 이름(메신저 대화는 빼려고). */
export const BANK_APP = /(bank|뱅크|은행|gcash|maya|bdo|bpi|metrobank|toss|토스|농협|신한|국민|kb|우리|하나|ibk)/i;
/** 잔액 숫자는 들어온 돈이 아니다 — 먼저 지운다. */
const BALANCE = /(잔액|잔고|available\s+balance|avail\.?\s*bal\.?|balance|bal\.)\s*(?:is)?\s*[:：]?\s*(?:PHP|KRW|₱|₩|P)?\s*[\d,]+(?:\.\d+)?\s*(?:원|PHP|KRW)?/gi;

/** 은행 글 하나 → 들어온 돈(없거나 확실하지 않으면 null). */
export function parseDeposit(n: RawNote): Deposit | null {
  const text = String(n.text ?? '').replace(/\s+/g, ' ').trim();
  if (!text || !IN.test(text) || !BANK.test(text)) return null;
  // '입금' 앞뒤로 출금·결제가 같이 있으면(이체 완료 안내 등) 헷갈리니 건너뛴다.
  if (OUT.test(text)) return null;
  const body = text.replace(BALANCE, ' ');
  let money = extractMoney(body)[0];
  if (!money) {
    // 한국 은행 문자: '입금 300,000 잔액 …'처럼 '원' 없이 오는 일이 많다.
    const m = /입금\s*[:：]?\s*(\d{1,3}(?:,\d{3})+|\d{4,})/.exec(body);
    if (m) money = { cur: 'KRW', amount: Number(m[1].replace(/,/g, '')), raw: m[0] };
  }
  if (!money || !(money.amount > 0)) return null;
  return { key: shortHash(`${n.source}|${Math.round(n.time / 60_000)}|${money.cur}${money.amount}`), time: n.time, cur: money.cur, amount: money.amount, text: text.slice(0, 300), source: n.source };
}

const tolerance = (cur: string) => (cur === 'KRW' ? 10 : 1);
const owedIn = (c: CustomerReceivable, cur: string) => c.byCurrency.find((b) => b.currency === cur)?.aging.total ?? 0;

/** 글 속에 거래처 이름(한/영)이 들어 있는지. */
export function nameIn(text: string, c: Pick<CustomerReceivable, 'name' | 'nameEn'>): boolean {
  const t = normName(text);
  return [c.name, c.nameEn].some((s) => {
    const k = normName(String(s ?? ''));
    // 한글은 2자부터, 영문은 4자부터(‘KF’ 같은 짧은 영문은 아무 글에나 걸려서).
    return k.length >= (/[가-힣]/.test(k) ? 2 : 4) && t.includes(k);
  });
}

/**
 * 들어온 돈 ↔ 미수 거래처. seen(이미 본 입금 key)은 건너뛴다. 같은 거래처가 두 번 걸리면 둘 다 보여 준다.
 */
export function matchDeposits(deposits: readonly Deposit[], customers: readonly CustomerReceivable[], seen: Iterable<string> = []): DepositPick {
  const skip = new Set(seen);
  const hits: DepositHit[] = [];
  const unknown: Deposit[] = [];
  const done = new Set<string>();
  for (const d of deposits) {
    if (skip.has(d.key) || done.has(d.key)) continue;
    done.add(d.key);
    const cands = customers.filter((c) => owedIn(c, d.cur) > 0);
    const tol = tolerance(d.cur);
    const byName = cands.filter((c) => nameIn(d.text, c));
    const byAmount = cands.filter((c) => Math.abs(owedIn(c, d.cur) - d.amount) <= tol);
    let customer: CustomerReceivable | null = null;
    let how: DepositHow = 'amount';
    if (byName.length === 1) {
      customer = byName[0];
      how = byAmount.includes(customer) ? 'both' : 'name';
    } else if (byName.length === 0 && byAmount.length === 1) {
      customer = byAmount[0];
    }
    if (!customer) {
      unknown.push(d);
      continue;
    }
    const owed = owedIn(customer, d.cur);
    hits.push({ deposit: d, customer, owed, full: d.amount >= owed - tol, how });
  }
  return { hits, unknown };
}

/** 받을 것(미수 입금 받기)을 도로시가 닫아도 되는지: 이름이 확인되고 다 받았을 때만. 금액만 같은 건 사장님이. */
export const canClose = (h: DepositHit) => h.full && h.how !== 'amount';

const fmt = (cur: string, n: number) => {
  const sym = cur === 'PHP' ? '₱' : cur === 'KRW' ? '₩' : `${cur} `;
  return `${sym}${(Number.isInteger(n) ? n : Number(n.toFixed(2))).toLocaleString('en-US')}`;
};
export const depositMoney = (d: Pick<Deposit, 'cur' | 'amount'>) => fmt(d.cur, d.amount);

/** 대화 글 한 줄. */
export function hitLine(h: DepositHit, closed: boolean): string {
  const why = h.how === 'amount' ? '금액이 미수와 같음 — 이름은 글에 없음' : h.how === 'both' ? '이름·금액 맞음' : '이름 맞음';
  const state = h.full ? (closed ? '다 받음 → 받을 것 닫음' : '다 받은 것 같음(확인 후 받았어요를 눌러 주세요)') : `일부(미수 ${fmt(h.deposit.cur, h.owed)})`;
  return `- ${h.customer.name} ${depositMoney(h.deposit)} · ${state} · ${why}`;
}

/** 감사 인사 초안(금액은 들어온 돈 그대로, 남은 금액 이야기는 하지 않는다 — 장부 정리 뒤 사장님이). */
export function thanksText(h: DepositHit): string {
  return `안녕하세요, ${h.customer.name}님. 보내주신 ${depositMoney(h.deposit)} 입금 확인했습니다. 감사합니다 🙏`;
}

/** 본 입금 key 기억(14일 지나면 버림). */
export function mergeSeen(prev: Record<string, number>, keys: readonly string[], now: number): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [k, t] of Object.entries(prev && typeof prev === 'object' ? prev : {})) if (Number(t) > now - 14 * 86_400_000) out[k] = Number(t);
  for (const k of keys) out[k] = now;
  return out;
}
