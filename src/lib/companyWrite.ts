/**
 * 도로시가 회사 자료를 바꾸는 길(회사 서버 backend/api/dorothy_write.php). 언제나 두 단계다:
 *   미리보기(preview) → 사장님이 대화의 확인 카드에서 [적용]을 누름 → 적용(apply). 24시간 안에는 되돌리기(undo).
 * 모델은 미리보기까지만 부를 수 있고, 적용·되돌리기는 카드·변경 기록 화면의 버튼(사장님 손)으로만 부른다.
 * 서버는 ₱와 ₩를 절대 바꾸거나 더하지 않고, 이 파일도 그렇다(금액은 늘 통화와 함께 따로 보여 준다).
 *
 * 순수 함수(moneyText·changeLines·warningRows·writeErrorText·undoLeft·logRowText 등)는 tests/companyWrite.test.ts 에서 시험한다.
 */
import { companyCall } from './company';
import { logEvent } from './serverLog';

const FILE = 'dorothy_write.php';

export type WriteOp =
  | 'set_shipment_status'
  | 'add_memo'
  | 'record_payment'
  | 'set_voyage_dates'
  | 'create_quote'
  | 'convert_quote_to_receipt'
  | 'create_receipt'
  | 'create_txn'
  | 'edit_txn'
  | 'delete_txn';
export const WRITE_OPS: WriteOp[] = [
  'set_shipment_status',
  'add_memo',
  'record_payment',
  'set_voyage_dates',
  'create_quote',
  'convert_quote_to_receipt',
  'create_receipt',
  'create_txn',
  'edit_txn',
  'delete_txn',
];
/** 회사 장부(통장·현금) 거래 넣기·고치기·지우기(회계 > 일별 입력과 같음). 카드는 서버 details.view 의 이전·새 줄로 그린다. */
export const LEDGER_OPS: ReadonlySet<string> = new Set(['create_txn', 'edit_txn', 'delete_txn']);
/** 돈이 걸린 변경: 카드에서 금액·통화를 크게 보여 주고 한 번 더 묻는다(입금 기록, 영수증 = 미수금, 장부 거래). */
export const MONEY_OPS: ReadonlySet<string> = new Set(['record_payment', 'create_receipt', 'convert_quote_to_receipt', 'create_txn', 'edit_txn', 'delete_txn']);
/** 적용하면 견적서·영수증 문서가 생기는 변경(적용 카드에 문서번호·합계·[사이트에서 보기] 등). */
export const DOC_OPS: ReadonlySet<string> = new Set(['create_quote', 'create_receipt', 'convert_quote_to_receipt']);

/** 서버 ops 의 statuses(바꿀 수 있는 화물 상태)와 notify_statuses(고객 알림이 갈 수 있는 상태). */
export const SHIPMENT_STATUSES = ['입고', '출항', '입항', '통관', '환적입고', '환적출항', '환적입항', '하역', '배송준비중', '배송중', '배송완료'] as const;
export const NOTIFY_STATUSES = ['출항', '입항', '통관', '배송준비중', '배송중', '배송완료'] as const;

export const OP_LABEL: Record<WriteOp, string> = {
  set_shipment_status: '화물 상태 변경',
  add_memo: '메모 추가',
  record_payment: '입금 기록',
  set_voyage_dates: '항차 날짜 변경',
  create_quote: '견적서 초안 만들기',
  convert_quote_to_receipt: '견적서 → 영수증 전환',
  create_receipt: '영수증 만들기',
  create_txn: '장부 거래 넣기',
  edit_txn: '장부 거래 고치기',
  delete_txn: '장부 거래 지우기',
};

type Obj = Record<string, unknown>;

export type WriteFail = { ok: false; error: string; message_ko?: string } & Obj;
export type WritePreview = {
  ok: true;
  change_id: string;
  op: string;
  summary_ko: string;
  before: Obj;
  after: Obj;
  warnings: string[];
  customer_notify: boolean;
  expires_at: string;
  details: Obj;
};
export type WriteApplied = { ok: true; change_id: string; op: string; summary_ko: string; before: Obj; after: Obj; result: Obj; undo_until: string };
export type WriteUndone = { ok: true; change_id: string; op: string; summary_ko: string; restored: Obj; warnings: string[] };
export type WriteAccount = { id: number; name: string; currency: 'PHP' | 'KRW'; is_virtual: boolean };
export type WriteLogRow = {
  id: number;
  change_id: string;
  event: string;
  who: string;
  op: string;
  summary_ko: string;
  detail?: unknown;
  at: string;
  change: { state: string; undo_until: string | null; can_undo: boolean } | null;
};

/**
 * 대화의 확인 카드에 실리는 것(PendingAction 의 한 종류). mode=apply: 미리보기를 보여 주고 [적용]을 눌러야 바뀐다.
 * mode=undo: 이미 적용한 변경을 [되돌리기]를 눌러야 되돌린다. text = 카드 제목 한 줄(서버 summary_ko).
 */
export type CompanyWriteAction =
  | { id: string; kind: 'companyWrite'; mode: 'apply'; op: WriteOp; args: Obj; preview: WritePreview; text: string }
  | { id: string; kind: 'companyWrite'; mode: 'undo'; op: string; changeId: string; undoUntil: string | null; text: string };

/* ───────────── 순수 함수 ───────────── */

const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
const obj = (v: unknown): Obj => (isObj(v) ? v : {});
const s = (v: unknown): string => (v == null ? '' : String(v));

/** null·undefined 칸은 빼고 보낸다(모델 도구는 '없음'을 null 로 준다). 배열·객체 안도 같은 규칙. */
export function cleanArgs(v: Obj): Obj {
  const out: Obj = {};
  for (const [k, x] of Object.entries(v)) {
    if (x == null) continue;
    if (Array.isArray(x)) out[k] = x.map((y) => (isObj(y) ? cleanArgs(y) : y));
    else if (isObj(x)) out[k] = cleanArgs(x);
    else out[k] = x;
  }
  return out;
}

/** '9,000' · 9000 · '9000.5' → 9000.5. 숫자가 아니면 null. */
export function moneyNumber(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  const t = s(v).replace(/,/g, '').trim();
  if (!/^-?\d+(\.\d+)?$/.test(t)) return null;
  return Number(t);
}

/**
 * 금액 한 개를 통화 기호와 함께: PHP → '₱9,000.00', KRW → '₩90,000'(원 단위에 소수가 있으면 둘째 자리까지).
 * 통화가 PHP·KRW 가 아니면 '9,000 XXX'. 숫자가 아니면 ''. 두 통화를 더하는 함수는 일부러 없다.
 */
export function moneyText(amount: unknown, currency: unknown): string {
  const n = moneyNumber(amount);
  if (n == null) return '';
  const cur = s(currency).toUpperCase();
  const frac = cur === 'KRW' && Number.isInteger(n) ? 0 : 2;
  const body = Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: frac, maximumFractionDigits: 2 });
  const sign = n < 0 ? '-' : '';
  if (cur === 'PHP') return `${sign}₱${body}`;
  if (cur === 'KRW') return `${sign}₩${body}`;
  return `${sign}${body}${cur ? ` ${cur}` : ''}`;
}

/** 입금 기록의 두 번째 확인 질문: '₱9,000.00 입금으로 기록할까요?' */
export function paymentConfirmLine(amount: unknown, currency: unknown): string {
  return `${moneyText(amount, currency) || `${s(amount)} ${s(currency)}`.trim()} 입금으로 기록할까요?`;
}

/** 입금 기록 미리보기에서 금액·통화·받은 계좌(카드에 크게 보여 줄 것). 입금 기록이 아니면 null. */
export function paymentOf(op: string, args: Obj, preview: Pick<WritePreview, 'after' | 'details'>): { amount: string; currency: string; account: string } | null {
  if (op !== 'record_payment') return null;
  const batch = obj(obj(preview.after).batch);
  const acct = obj(obj(preview.details).account);
  const currency = s(batch.currency || args.currency).toUpperCase();
  const amount = s(batch.amount ?? args.amount);
  const account = s(acct.name) ? `${s(acct.name)}${s(acct.currency) ? ` (${s(acct.currency)})` : ''}` : s(args.account_id) ? `계좌 #${s(args.account_id)}` : '';
  return { amount, currency, account };
}

/**
 * 돈이 걸린 변경의 두 번째 확인(카드에 크게 보일 금액·통화와 물을 말). 돈 변경이 아니면 null.
 * 입금 기록 = 받은 돈, 영수증(새로 만들기·전환) = 청구 합계(입금확인 전까지 미수금).
 */
export function moneyConfirmOf(
  op: string,
  args: Obj,
  preview: Pick<WritePreview, 'after' | 'details'>,
): { amount: string; currency: string; sub: string; question: string; yes: string } | null {
  if (!MONEY_OPS.has(op)) return null;
  if (LEDGER_OPS.has(op)) return ledgerConfirmOf(op, preview);
  const pay = paymentOf(op, args, preview);
  if (pay) {
    const cur = pay.currency === 'KRW' ? '원화(₩)' : pay.currency === 'PHP' ? '페소(₱)' : pay.currency;
    return { ...pay, sub: `${cur} 입금${pay.account ? ` · 받은 계좌 ${pay.account}` : ''}`, question: paymentConfirmLine(pay.amount, pay.currency), yes: '네, 기록할게요' };
  }
  const a = obj(preview.after);
  const doc = obj(op === 'convert_quote_to_receipt' ? a.receipt : a.document);
  const d = obj(preview.details);
  const currency = s(doc.currency || d.currency || args.currency).toUpperCase();
  const amount = s(d.total ?? doc.total_amount);
  const shownAmt = moneyText(amount, currency) || `${amount} ${currency}`.trim();
  const convert = op === 'convert_quote_to_receipt';
  return {
    amount,
    currency,
    sub: `영수증 합계 · 입금확인 전까지 미수금(받을 돈)으로 잡혀요`,
    question: `${shownAmt} 영수증을 ${convert ? '전환해 만들까요' : '만들까요'}? 만들면 바로 미수금으로 잡혀요.`,
    yes: convert ? '네, 전환할게요' : '네, 만들게요',
  };
}

/**
 * 장부 거래의 두 번째 확인. 금액은 서버 details.money(그 계좌 통화 하나)로만 - 환전 짝의 받은 금액은 sub 에 따로 적고 더하지 않는다.
 */
export function ledgerConfirmOf(
  op: string,
  preview: Pick<WritePreview, 'after' | 'details'>,
): { amount: string; currency: string; sub: string; question: string; yes: string } | null {
  if (!LEDGER_OPS.has(op)) return null;
  const d = obj(preview.details);
  const m = obj(d.money);
  const amount = s(m.amount);
  const currency = s(m.currency).toUpperCase();
  const shownAmt = moneyText(amount, currency) || `${amount} ${currency}`.trim();
  const pair = s(d.kind) === 'transfer';
  const inMoney = obj(d.in_money);
  const inText = s(inMoney.amount) ? moneyText(inMoney.amount, inMoney.currency) : '';
  const dirWord = pair ? '자금이동' : s(m.direction) === 'in' ? '입금' : '출금';
  const sub = `회사 장부 · ${dirWord}${pair && inText && s(inMoney.currency).toUpperCase() !== currency ? ` · 받은 금액 ${inText}(따로)` : ''}`;
  if (op === 'delete_txn') return { amount, currency, sub, question: `${shownAmt} ${dirWord} 거래를 장부에서 지울까요?${pair ? ' (두 줄 같이)' : ''}`, yes: '네, 지울게요' };
  if (op === 'edit_txn') return { amount, currency, sub, question: `장부 거래를 이렇게 고칠까요? (고친 뒤 금액 ${shownAmt})`, yes: '네, 고칠게요' };
  return { amount, currency, sub, question: `${shownAmt} ${dirWord} 거래를 장부에 넣을까요?`, yes: '네, 넣을게요' };
}

/** 장부 거래 한 줄(서버 view row)을 짧게: '2026-11-12 Cash 출금 ₱500.00 · 지출 · 적요'. */
export function ledgerRowText(r: Obj): string {
  const bits = [`${s(r['날짜'])} ${s(r['계좌'])} ${s(r['구분'])} ${s(r['금액'])}`.trim(), s(r['유형'])];
  if (s(r['적요'])) bits.push(s(r['적요']).length > 40 ? `${s(r['적요']).slice(0, 40)}…` : s(r['적요']));
  if (s(r['거래처'])) bits.push(`거래처 ${s(r['거래처'])}`);
  if (s(r['분류'])) bits.push(`분류 ${s(r['분류'])}`);
  if (s(r['항차'])) bits.push(`항차 ${s(r['항차'])}`);
  return bits.filter(Boolean).join(' · ');
}

const LEDGER_FIELDS = ['날짜', '계좌', '구분', '유형', '금액', '적요', '거래처', '분류', '항차'];

/** 장부 거래 카드 줄: 넣기 = 새 줄, 지우기 = 지울 줄, 고치기 = 줄마다 바뀌는 칸 '칸: 이전 → 새'. */
export function ledgerLines(op: string, details: unknown): string[] {
  const d = obj(details);
  const view = obj(d.view);
  const before = (Array.isArray(view.before) ? (view.before as unknown[]) : []).map(obj);
  const after = (Array.isArray(view.after) ? (view.after as unknown[]) : []).map(obj);
  const pair = s(d.kind) === 'transfer';
  if (op === 'create_txn') return after.map((r) => `${pair ? '새 자금이동 줄' : '새 거래'}: ${ledgerRowText(r)}`);
  if (op === 'delete_txn') return before.map((r) => `지울 거래${s(r.id) ? ` #${s(r.id)}` : ''}: ${ledgerRowText(r)}`);
  const lines: string[] = [];
  before.forEach((b, i) => {
    const a = after[i] ?? {};
    const diffs = LEDGER_FIELDS.filter((k) => s(b[k]) !== s(a[k])).map((k) => `${k}: ${s(b[k]) || '(없음)'} → ${s(a[k]) || '(없음)'}`);
    if (!diffs.length) return;
    lines.push(`거래 #${s(b.id)} (${s(b['구분'])} ${s(b['금액'])})`, ...diffs.map((x) => `  ${x}`));
  });
  return lines.length ? lines : ['바뀌는 칸 없음'];
}

const VOYAGE_FIELDS: [string, string][] = [
  ['stockin_close_date', '입고마감'],
  ['work_date', '작업일'],
  ['departure_date', '출항일'],
  ['arrival_date', '입항일'],
  ['mict_arrival_date', '창고 도착일'],
];

const shown = (v: unknown): string => {
  if (v == null || v === '') return '(없음)';
  if (typeof v === 'object') return JSON.stringify(v).slice(0, 60);
  return String(v);
};
const lastLine = (v: unknown): string => {
  const lines = s(v).split('\n').filter((x) => x.trim());
  return lines.length ? lines[lines.length - 1] : '';
};

/** 객체를 'a.b.c' → 값 으로 펼친다(배열은 번호로). 비교용. */
export function flatten(v: unknown, prefix = '', out: Record<string, unknown> = {}): Record<string, unknown> {
  if (Array.isArray(v)) v.forEach((x, i) => flatten(x, prefix ? `${prefix}.${i}` : String(i), out));
  else if (isObj(v)) for (const [k, x] of Object.entries(v)) flatten(x, prefix ? `${prefix}.${k}` : k, out);
  else if (prefix) out[prefix] = v;
  return out;
}

/** 어느 op 이든: 이전·새 값이 다른 칸만 '칸: 이전 → 새'(최대 max 줄). */
export function flatDiff(before: unknown, after: unknown, max = 8): string[] {
  const a = flatten(before);
  const b = flatten(after);
  const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])];
  const lines = keys.filter((k) => s(a[k]) !== s(b[k])).map((k) => `${k}: ${shown(a[k])} → ${shown(b[k])}`);
  return lines.length > max ? [...lines.slice(0, max), `… 그 밖에 ${lines.length - max}칸`] : lines;
}

/**
 * 카드에 보일 짧은 '이전 → 새' 줄들. op 마다 사장님이 알아볼 말로, 모르는 op 는 바뀐 칸만(flatDiff).
 * 금액은 줄마다 그 줄의 통화로만 쓴다.
 */
export function changeLines(op: string, before: unknown, after: unknown, details: unknown): string[] {
  const b = obj(before);
  const a = obj(after);
  const d = obj(details);
  switch (op) {
    case 'set_shipment_status': {
      const x = obj(b.shipment);
      const y = obj(a.shipment);
      const head = [s(d.tracking_no), s(d.customer_name)].filter(Boolean).join(' · ');
      return [...(head ? [head] : []), `상태: ${shown(x.status)} → ${shown(y.status)}`];
    }
    case 'add_memo': {
      const target = isObj(a.shipment) || isObj(b.shipment) ? 'shipment' : 'customer';
      const label = s(d.label) || (target === 'shipment' ? '화물 메모' : '고객 메모');
      const appended = s(d.appended) || lastLine(obj(a[target]).note);
      const prev = lastLine(obj(b[target]).note);
      return [`${label}`, `지금 메모 끝줄: ${prev || '(비어 있음)'}`, `덧붙일 줄: ${appended}`];
    }
    case 'record_payment': {
      const allocs = Array.isArray(d.allocations) ? (d.allocations as unknown[]).map(obj) : [];
      const short = Array.isArray(d.shortfall) ? (d.shortfall as unknown[]).map(obj) : [];
      const lines = allocs.map((x) => `${s(x.label) || `${s(x.type)} #${s(x.id)}`}: ${moneyText(x.amount, x.currency)} 갚음`);
      for (const x of short) lines.push(`${s(x.label) || `#${s(x.id)}`}: 아직 ${moneyText(x.still_owed, x.currency)} 남음`);
      return lines.length ? lines : flatDiff(b.items, a.items);
    }
    case 'set_voyage_dates': {
      const x = obj(b.voyage);
      const y = obj(a.voyage);
      const head = s(d.voyage_code || y.voyage_code || x.voyage_code);
      const lines = VOYAGE_FIELDS.filter(([k]) => s(x[k]) !== s(y[k])).map(([k, label]) => `${label}: ${shown(x[k])} → ${shown(y[k])}`);
      return [...(head ? [head] : []), ...(lines.length ? lines : ['바뀌는 날짜 없음'])];
    }
    case 'create_quote': {
      const doc = obj(a.document);
      const cur = s(doc.currency);
      const items = Array.isArray(a.items) ? (a.items as unknown[]).map(obj) : [];
      const lines = items.slice(0, 10).map((it) => `${s(it.desc)} × ${s(it.qty) || '1'} @ ${moneyText(it.unit_price, cur)} = ${moneyText(it.amount, cur)}`);
      if (items.length > 10) lines.push(`… 그 밖에 ${items.length - 10}줄`);
      const total = d.total ?? doc.total_amount;
      const vat = doc.vat_inclusive ? ` (부가세 ${s(doc.vat_rate_pct)}% 포함)` : '';
      lines.push(`합계 ${moneyText(total, cur)}${vat} · 새 견적서 ${s(doc.doc_no) || ''}`.trim());
      return lines;
    }
    case 'create_receipt':
    case 'convert_quote_to_receipt': {
      const conv = op === 'convert_quote_to_receipt';
      const doc = obj(conv ? a.receipt : a.document);
      const cur = s(doc.currency);
      const items = Array.isArray(a.items) ? (a.items as unknown[]).map(obj) : [];
      const head = conv ? [`견적서 ${s(obj(d.quote).doc_no || obj(a.quote).doc_no)} → 새 영수증 (견적서는 그대로 남음)`] : [];
      const lines = items.slice(0, 10).map((it) => `${s(it.desc)} × ${s(it.qty) || '1'} @ ${moneyText(it.unit_price, cur)} = ${moneyText(it.amount, cur)}`);
      if (items.length > 10) lines.push(`… 그 밖에 ${items.length - 10}줄`);
      const total = d.total ?? doc.total_amount;
      const vat = Number(doc.vat_inclusive) ? ` (부가세 ${s(doc.vat_rate_pct)}% 포함)` : '';
      lines.push(`합계 ${moneyText(total, cur)}${vat} · 새 영수증 ${s(doc.doc_no) || ''}`.trim());
      return [...head, ...lines];
    }
    case 'create_txn':
    case 'edit_txn':
    case 'delete_txn':
      return ledgerLines(op, d);
    default:
      return flatDiff(b, a);
  }
}

/* ───────────── 적용된 견적서·영수증(문서번호·합계·사이트 주소·고객에게 보낼 글) ───────────── */

export type AppliedDoc = { documentId: number; docNo: string; docType: 'quote' | 'receipt'; adminViewPath: string; total: string; currency: string };

/** 적용 결과에서 만들어진 문서. 견적서·영수증을 만드는 변경이 아니거나 번호가 없으면 null. */
export function appliedDocOf(op: string, r: Pick<WriteApplied, 'after' | 'result'>): AppliedDoc | null {
  if (!DOC_OPS.has(op)) return null;
  const res = obj(r.result);
  const id = Number(res.document_id);
  if (!Number.isInteger(id) || id <= 0) return null;
  const a = obj(r.after);
  const doc = obj(op === 'convert_quote_to_receipt' ? a.receipt : a.document);
  const docType = s(res.doc_type || doc.doc_type) === 'receipt' || op !== 'create_quote' ? 'receipt' : 'quote';
  return {
    documentId: id,
    docNo: s(res.doc_no || doc.doc_no),
    docType,
    adminViewPath: s(res.admin_view_path) || `receipts/custom_view.php?id=${id}`,
    total: s(doc.total_amount),
    currency: s(doc.currency).toUpperCase(),
  };
}

/**
 * 회사 사이트(관리자) 화면 주소: 저장된 회사 연결 주소(…/backend/api/dorothy_report.php)에서 사이트 뿌리를 찾아
 * admin_view_path(receipts/custom_view.php?id=N)를 붙인다. http(s)가 아니거나 경로가 이상하면 null(열지 않음).
 */
export function adminViewUrl(companyUrl: string, adminPath: string): string | null {
  const path = s(adminPath).trim().replace(/^\/+/, '');
  if (!path || /^[a-z][a-z0-9+.-]*:/i.test(path) || path.includes('..') || path.startsWith('/')) return null;
  let u: URL;
  try {
    u = new URL(s(companyUrl).trim());
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
  const at = u.pathname.indexOf('/backend/');
  const base = at >= 0 ? u.pathname.slice(0, at) : u.pathname.replace(/\/[^/]*$/, '');
  return `${u.origin}${base.replace(/\/+$/, '')}/${path}`;
}

/** GET ?action=doc 의 document 를 앱에서 쓰기 좋게. 모양이 아니면 null. */
export type DocView = {
  id: number;
  docType: 'quote' | 'receipt';
  docNo: string;
  customerName: string;
  customerNameEn: string;
  currency: string;
  vatInclusive: boolean;
  vatRatePct: number | null;
  subtotal: number;
  total: number;
  note: string;
  createdAt: string;
  items: { desc: string; qty: number; unitPrice: number; amount: number }[];
};
export function parseDoc(v: unknown): DocView | null {
  const r = obj(v);
  const d = obj(r.document ?? r);
  const id = Number(d.id);
  if (!Number.isInteger(id) || id <= 0 || !s(d.doc_no)) return null;
  const cust = obj(d.customer);
  const items = (Array.isArray(d.items) ? (d.items as unknown[]) : []).filter(isObj).map((it) => ({
    desc: s(it.desc),
    qty: Number(it.qty) || 0,
    unitPrice: Number(it.unit_price) || 0,
    amount: Number(it.amount) || 0,
  }));
  return {
    id,
    docType: s(d.doc_type) === 'receipt' ? 'receipt' : 'quote',
    docNo: s(d.doc_no),
    customerName: s(cust.name),
    customerNameEn: s(cust.name_en),
    currency: s(d.currency).toUpperCase(),
    vatInclusive: d.vat_inclusive === true || Number(d.vat_inclusive) === 1,
    vatRatePct: d.vat_rate_pct == null ? null : Number(d.vat_rate_pct),
    subtotal: Number(d.subtotal) || 0,
    total: Number(d.total_amount) || 0,
    note: s(d.note),
    createdAt: s(d.created_at),
    items,
  };
}

/** 문서를 이미지로 그릴 글(표). 금액은 그 문서 통화 하나로만. */
export function docMarkdown(d: DocView): string {
  const m = (n: number) => moneyText(n, d.currency);
  const title = d.docType === 'quote' ? '견적서 QUOTATION' : '영수증 RECEIPT';
  const cust = [d.customerName, d.customerNameEn].filter(Boolean).join(' / ');
  const qty = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(2));
  const vat = d.vatInclusive && d.vatRatePct ? d.total - d.subtotal : 0;
  return [
    `**${title}**`,
    `No. ${d.docNo}${d.createdAt ? ` · ${d.createdAt.slice(0, 10)}` : ''}`,
    cust ? `To: ${cust}` : '',
    '',
    '| 품목 Description | 수량 Qty | 단가 Unit | 금액 Amount |',
    '|---|---:|---:|---:|',
    ...d.items.map((it) => `| ${it.desc.replace(/\|/g, '/')} | ${qty(it.qty)} | ${m(it.unitPrice)} | ${m(it.amount)} |`),
    '',
    ...(vat ? [`소계 Subtotal: ${m(d.subtotal)}`, `부가세 VAT ${d.vatRatePct}%: ${m(Math.round(vat * 100) / 100)}`] : []),
    `**합계 Total: ${m(d.total)}**`,
    d.note ? `비고 Note: ${d.note}` : '',
    '',
    'KF LOGISTICS',
  ]
    .filter((x, i, arr) => x !== '' || (i > 0 && arr[i - 1] !== ''))
    .join('\n');
}

/** [고객에게 보낼 글] 초안: 짧은 한국어 + 영어. 문서번호·합계만(내부 메모·다른 통화 없음). 보내기는 확인 카드에서 사장님이. */
export function customerDocMessage(d: { docType: 'quote' | 'receipt'; docNo: string; total: unknown; currency: string; customerName?: string }): string {
  const amt = moneyText(d.total, d.currency) || `${s(d.total)} ${d.currency}`.trim();
  const name = s(d.customerName).trim();
  const ko = d.docType === 'quote'
    ? `${name ? `${name}님, ` : ''}안녕하세요. KF LOGISTICS입니다.\n요청하신 견적서(${d.docNo}) 보내 드립니다. 합계 ${amt}입니다.\n확인 부탁드립니다. 감사합니다.`
    : `${name ? `${name}님, ` : ''}안녕하세요. KF LOGISTICS입니다.\n영수증(${d.docNo}) 보내 드립니다. 청구 금액은 ${amt}입니다.\n입금 후 알려 주시면 확인하겠습니다. 감사합니다.`;
  const en = d.docType === 'quote'
    ? `Hello, this is KF LOGISTICS. Please find our quotation ${d.docNo}. Total: ${amt}. Thank you.`
    : `Hello, this is KF LOGISTICS. Please find receipt ${d.docNo}. Amount due: ${amt}. Please let us know once paid. Thank you.`;
  return `${ko}\n\n${en}`;
}

/** 고객 알림 경고인가('고객에게 알림이 갑니다 …' / '고객에게 알림이 갈 수 있어요 …'). */
export const isNotifyWarning = (w: string) => /^\s*고객에게 알림이 (갑|갈)/.test(w);

/**
 * 카드의 빨간 경고 줄들. 고객 알림 줄은 맨 위로(strong). customer_notify 인데 서버 경고에 그 줄이 없으면 앱이 한 줄 넣는다.
 */
export function warningRows(warnings: unknown, customerNotify: boolean): { text: string; strong: boolean }[] {
  const list = Array.isArray(warnings) ? warnings.map(s).filter((w) => w.trim()) : [];
  const notify = list.filter(isNotifyWarning);
  const rest = list.filter((w) => !isNotifyWarning(w));
  if (customerNotify && !notify.length) notify.push('고객에게 알림이 갑니다 — 카카오톡 안내가 나갈 수 있어요.');
  return [...notify.map((text) => ({ text, strong: true })), ...rest.map((text) => ({ text, strong: false }))];
}

/** 서버 'YYYY-MM-DD HH:MM:SS'(마닐라) → epoch ms. 못 읽으면 NaN. */
export function manilaMs(v: string | null | undefined): number {
  const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}(?::\d{2})?)/.exec(s(v));
  return m ? Date.parse(`${m[1]}T${m[2].length === 5 ? `${m[2]}:00` : m[2]}+08:00`) : NaN;
}

/** 서버 시각 → '12/03 14:05'. */
export function shortManila(v: string | null | undefined): string {
  const m = /^\d{4}-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/.exec(s(v));
  return m ? `${m[1]}/${m[2]} ${m[3]}:${m[4]}` : s(v);
}

/** 되돌리기가 아직 되면 '12/03 14:05까지', 지났거나 모르면 null. */
export function undoLeft(undoUntil: string | null | undefined, now = Date.now()): string | null {
  const t = manilaMs(undoUntil);
  if (Number.isNaN(t) || t <= now) return null;
  return `${shortManila(undoUntil)}까지`;
}

/** 적용할 때 이 오류면 미리보기를 다시 받아 새 카드로 보여 준다(자동 적용은 절대 안 함). */
export const needsRepreview = (error: string) => error === 'changed_meanwhile' || error === 'expired';

/**
 * 서버 오류 → 사장님께 보일 한국어 한 줄. when = 어느 단계에서 났는지.
 * 서버 message_ko 가 있으면 대개 그대로 쓰되, 꼭 알아야 할 것(바뀐 것 없음·관리자 화면)은 앱이 붙인다.
 */
export function writeErrorText(res: { error?: unknown; message_ko?: unknown; message?: unknown } & Obj, when: 'preview' | 'apply' | 'undo'): string {
  const code = s(res.error);
  const ko = s(res.message_ko || res.message).trim();
  switch (code) {
    case 'changed_meanwhile':
      return when === 'undo'
        ? '그 사이 바뀌어서 되돌리지 않았어요(바뀐 것 없음). 관리자 화면에서 확인해 주세요.'
        : '그 사이 바뀌었어요 — 다시 확인해 주세요. (적용하지 않았어요)';
    case 'expired':
      return '확인 시간(10분)이 지났어요 — 다시 확인해 주세요. (적용하지 않았어요)';
    case 'undo_refused':
      return `되돌릴 수 없어요 — ${ko || '서버가 거절했어요'}. 관리자 화면에서 고쳐 주세요. (바뀐 것 없음)`;
    case 'undo_window_passed':
      return '적용한 지 24시간이 지나 되돌릴 수 없어요. 관리자 화면에서 고쳐 주세요.';
    case 'already_applied':
      return '이미 적용된 변경이에요(두 번 적용되지 않았어요).';
    case 'already_undone':
      return '이미 되돌린 변경이에요.';
    case 'not_applied':
      return '아직 적용되지 않은 변경이라 되돌릴 것이 없어요.';
    case 'change_not_found':
      return '그 변경을 서버에서 찾지 못했어요.';
    case 'db_error':
      return `${ko || '서버 저장 중 오류가 났어요'} (모두 취소돼 바뀐 것 없음)`;
    case 'unauthorized':
      return '회사 서버가 접근을 거부했어요(토큰 불일치). 설정의 토큰을 확인해 주세요.';
    default:
      return ko || (code ? `회사 서버 오류 (${code})` : '회사 서버가 처리하지 못했어요.');
  }
}

/** 미리보기 오류를 모델에게: 사장님께 그대로 전할 말 + 고칠 길. 카드는 띄우지 않았다는 것도. */
export function previewErrorForModel(res: WriteFail): string {
  const extra: string[] = [];
  if (res.error === 'memo_too_long') extra.push(`메모가 깁니다(남은 자리 ${s(res.room_left)}자). 사장님께 더 짧게 줄일지 물어보세요. 잘라서 넣지 않습니다.`);
  if (res.error === 'amount_exceeds_outstanding') extra.push(`미수 합계 ${moneyText(res.outstanding_total, res.currency)}보다 ${moneyText(res.excess, res.currency)} 많아요. 선수금·남는 돈은 관리자 화면에서만 됩니다.`);
  if (res.error === 'currency_mismatch') extra.push('고른 화물 중 다른 통화로 청구된 것이 있어요. ₱와 ₩는 바꾸거나 합치지 않습니다.');
  if (res.error === 'account_invalid') extra.push('계좌가 맞지 않아요(통화가 다르거나 쓰지 않는 계좌). company_accounts로 다시 확인하고 사장님께 어느 계좌인지 물어보세요.');
  if (res.error === 'already_converted') extra.push(`이 견적서는 이미 영수증으로 전환됐어요${res.receipt_id ? `(영수증 id ${s(res.receipt_id)})` : ''}. 새로 만들지 말고 company_document로 그 영수증을 보여 주세요.`);
  if (res.error === 'not_a_quote') extra.push('견적서가 아니라 이미 영수증이에요. 전환할 필요가 없어요.');
  if (res.error === 'not_found') extra.push('대상을 찾지 못했어요. 번호를 짐작하지 말고 조회 도구로 다시 찾으세요.');
  if (res.error === 'month_closed') extra.push('결산이 마감된 달이라 장부를 바꿀 수 없어요. 도로시는 마감을 풀지 않아요 — 회계 > 월별·결산에서 마감을 먼저 풀어야 한다고 전하세요.');
  if (res.error === 'linked_elsewhere') extra.push('다른 화면과 연결된 거래예요. 서버가 말한 그 화면에서 처리해야 한다고 그대로 전하세요(도로시가 우회해서 바꾸지 않음).');
  if (res.error === 'split_mismatch') extra.push('나눠 적은 거래예요. 관리자 일별 입력 화면에서 나눠 적기를 먼저 고쳐야 해요.');
  if (res.error === 'bad_request' && res.field) extra.push(`잘못된 칸: ${s(res.field)}${Array.isArray(res.allowed) ? ` (가능: ${(res.allowed as unknown[]).join(', ')})` : ''}`);
  return `미리보기 실패 — 아무것도 바뀌지 않았고 확인 카드도 띄우지 않았어요.\n${writeErrorText(res, 'preview')}${extra.length ? `\n${extra.join('\n')}` : ''}`;
}

/** 미리보기 성공을 모델에게: 아직 안 바뀌었음 + 카드 내용(사장님께 짧게 전할 것). */
export function previewForModel(p: WritePreview, lines: string[]): string {
  const warn = warningRows(p.warnings, p.customer_notify).map((w) => `- ${w.text}`);
  return [
    'awaiting_user_confirmation — 아직 회사 자료는 바뀌지 않았어요. 사장님 화면에 [적용 · 취소] 확인 카드를 띄웠고, 사장님이 [적용]을 눌러야만 바뀝니다.',
    '답에서는 "바꿨어요"라고 하지 말고, 무엇이 바뀔지 한두 줄과 "아래 카드에서 적용을 눌러야 바뀌어요"만 쓰세요. 같은 내용으로 이 도구를 다시 부르지 마세요.',
    `카드 제목: ${p.summary_ko}`,
    ...(lines.length ? ['바뀌는 것:', ...lines.map((l) => `- ${l}`)] : []),
    ...(warn.length ? ['경고(사장님께 꼭 전하기):', ...warn] : []),
    p.customer_notify ? '이 변경은 고객에게 카카오톡 알림이 갈 수 있어요 — 답에서 꼭 말하세요.' : '',
  ]
    .filter(Boolean)
    .join('\n');
}

const EVENT_LABEL: Record<string, string> = {
  apply: '적용',
  undo: '되돌림',
  apply_conflict: '적용 안 됨(그 사이 바뀜)',
  undo_refused: '되돌리기 거절',
  apply_failed: '적용 실패(바뀐 것 없음)',
  undo_failed: '되돌리기 실패(바뀐 것 없음)',
};
export const eventLabel = (e: string) => EVENT_LABEL[e] ?? e;

/** 변경 기록 한 줄(모델용·화면용 공통): '12/02 14:05 · 적용 · 요약 [되돌리기 가능 12/03 14:05까지]'. */
export function logRowText(r: WriteLogRow, now = Date.now()): string {
  const left = r.event === 'apply' && r.change?.can_undo ? undoLeft(r.change.undo_until, now) : null;
  const state = r.change?.state === 'undone' && r.event === 'apply' ? ' · (나중에 되돌림)' : '';
  return `${shortManila(r.at)} · ${eventLabel(r.event)} · ${r.summary_ko || OP_LABEL[r.op as WriteOp] || r.op}${state}${left ? ` · 되돌리기 가능(${left})` : ''}`;
}

/** 서버 log 응답의 줄들을 안전하게. */
export function parseLogRows(v: unknown): WriteLogRow[] {
  const rows = Array.isArray(obj(v).rows) ? (obj(v).rows as unknown[]) : [];
  return rows.filter(isObj).map((r) => {
    const c = isObj(r.change) ? r.change : null;
    return {
      id: Number(r.id) || 0,
      change_id: s(r.change_id),
      event: s(r.event),
      who: s(r.who),
      op: s(r.op),
      summary_ko: s(r.summary_ko),
      detail: r.detail,
      at: s(r.at),
      change: c ? { state: s(c.state), undo_until: c.undo_until == null ? null : s(c.undo_until), can_undo: c.can_undo === true } : null,
    };
  });
}

/** 되돌릴 수 있는 가장 최근 적용(‘방금 거 되돌려줘’). */
export function latestUndoable(rows: WriteLogRow[], now = Date.now()): WriteLogRow | null {
  return rows.find((r) => r.event === 'apply' && r.change?.can_undo && undoLeft(r.change.undo_until, now)) ?? null;
}

/** 서버 미리보기 응답을 모양 맞춰(빠진 배열·객체 채움). ok 가 아니면 null. */
export function normalizePreview(v: unknown): WritePreview | null {
  const r = obj(v);
  if (r.ok !== true || !s(r.change_id)) return null;
  return {
    ok: true,
    change_id: s(r.change_id),
    op: s(r.op),
    summary_ko: s(r.summary_ko),
    before: obj(r.before),
    after: obj(r.after),
    warnings: Array.isArray(r.warnings) ? r.warnings.map(s) : [],
    customer_notify: r.customer_notify === true,
    expires_at: s(r.expires_at),
    details: obj(r.details),
  };
}

/* ───────────── 서버 호출 ───────────── */

const asFail = (r: Obj): WriteFail => ({ ...r, ok: false, error: s(r.error) || 'server_error' });

/** 회사 서버 기록장: 적용·되돌리기 결과 한 줄(변경 번호·요약·오류 코드). */
function logWrite(what: 'apply' | 'undo', changeId: string, r: Obj): void {
  const ok = r.ok === true;
  const label = what === 'apply' ? '적용' : '되돌리기';
  const why = ok ? s(r.summary_ko) : s(r.message_ko) || s(r.message) || s(r.error);
  logEvent('companyWrite', ok ? 'info' : 'warn', `${label} ${ok ? '성공' : '실패'}: ${why}`.slice(0, 500), { action: what, change_id: changeId, ok, error: ok ? null : s(r.error) || null });
}

/** 미리보기(아무것도 안 바뀜, 서버에 10분짜리 대기만 생김). */
export async function writePreview(op: WriteOp, args: Obj): Promise<WritePreview | WriteFail> {
  const r = await companyCall<Obj>(FILE, { params: { action: 'preview' }, body: { op, args: cleanArgs(args) } });
  return normalizePreview(r) ?? asFail(r);
}

/** 적용. 사장님이 카드의 [적용]을 누른 그때만 부른다. */
export async function writeApply(changeId: string): Promise<WriteApplied | WriteFail> {
  const r = await companyCall<Obj>(FILE, { params: { action: 'apply' }, body: { change_id: changeId } });
  logWrite('apply', changeId, r);
  if (r.ok !== true) return asFail(r);
  return { ...(r as unknown as WriteApplied), summary_ko: s(r.summary_ko), undo_until: s(r.undo_until) };
}

/** 되돌리기. 사장님이 [되돌리기]를 누른 그때만 부른다. */
export async function writeUndo(changeId: string): Promise<WriteUndone | WriteFail> {
  const r = await companyCall<Obj>(FILE, { params: { action: 'undo' }, body: { change_id: changeId } });
  logWrite('undo', changeId, r);
  if (r.ok !== true) return asFail(r);
  return { ...(r as unknown as WriteUndone), summary_ko: s(r.summary_ko), warnings: Array.isArray(r.warnings) ? r.warnings.map(s) : [] };
}

/** 변경 기록(최신순). changeId 를 주면 그 변경의 줄만. */
export async function writeLog(limit = 30, changeId?: string): Promise<WriteLogRow[]> {
  const r = await companyCall<Obj>(FILE, { params: { action: 'log', limit: String(limit), ...(changeId ? { change_id: changeId } : {}) } });
  if (r.ok !== true) throw new Error(writeErrorText(r, 'preview'));
  return parseLogRows(r);
}

export async function writeAccounts(): Promise<WriteAccount[]> {
  const r = await companyCall<Obj>(FILE, { params: { action: 'accounts' } });
  if (r.ok !== true) throw new Error(writeErrorText(r, 'preview'));
  return (Array.isArray(r.accounts) ? (r.accounts as unknown[]) : []).filter(isObj).map((a) => ({
    id: Number(a.id),
    name: s(a.name),
    currency: s(a.currency) === 'KRW' ? 'KRW' : 'PHP',
    is_virtual: a.is_virtual === true,
  }));
}

/** 회사 장부 거래 한 건(자금이동 짝·나눈 줄·다른 화면 연결·마감·도로시가 할 수 있는 것). 응답은 그대로(모델이 읽음). */
export async function writeTxn(id: number): Promise<Obj> {
  return companyCall<Obj>(FILE, { params: { action: 'txn', id: String(id) } });
}

/** 화물무관 문서(견적서·영수증) 목록 / 한 건. 응답은 그대로(모델이 읽음). */
export async function writeDocs(customerId: number, type?: 'quote' | 'receipt', limit = 30): Promise<Obj> {
  return companyCall<Obj>(FILE, { params: { action: 'docs', customer_id: String(customerId), limit: String(limit), ...(type ? { type } : {}) } });
}
export async function writeDoc(id: number): Promise<Obj> {
  return companyCall<Obj>(FILE, { params: { action: 'doc', id: String(id) } });
}
