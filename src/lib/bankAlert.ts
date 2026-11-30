// 입금 계좌 변경 요청(흔한 사기) 찾기 — 순수 함수만(백그라운드 작업·node 테스트에서 같이 씀). inbox.ts가 다시 내보낸다.
// 도로시는 경고만 한다: 그런 메일대로 돈을 보내거나 답하지 않는다.

/**
 * Messages asking to pay into a changed or new bank account (a common scam), in Korean, English and
 * Tagalog. The phone warns on these on its own (DorothyAlerts.kt, same phrases); this copy lets other
 * scans (e.g. Gmail) flag them too. Dorothy only warns: she never acts on such a message.
 */
const BANK_CHANGE: RegExp[] = [
  /계좌\s*(번호)?\s*(가|를|이|도|는)?\s*(변경|바뀌|바뀐|바꼈|바꿨|바꾸|교체)/,
  /(변경된|변경한|바뀐|새|새로운|신규)\s*(입금\s*|은행\s*)?계좌/,
  /\b(new|change[ds]?|changing|update[ds]?|updating|different)\s+(of\s+)?((our|my|the|your)\s+)?(bank\s*account|banking\s*details|bank\s*details|account\s*(number|no\.?|details)|beneficiary)/i,
  /(bank\s*account|banking\s*details|bank\s*details|account\s*(number|details))\s+((has|have)\s+)?(been\s+)?(changed|updated)/i,
  /\bpay\s+(in)?to\s+this\s+(new\s+)?account\s+instead/i,
  /\b(bagong|ibang|pinalitang|panibagong)\s+(bank\s+)?(account|acct)\b/i,
  /\b(pinalitan|pinapalitan|binago|nagbago|nagpalit|palitan|papalitan|magpapalit|lumipat)\s+(na\s+)?(po\s+)?(kami\s+|namin\s+|ko\s+)?(ng|ang|sa)\s+(aming\s+|bank\s+)?(account|acct)\b/i,
  /\b(change|palit)\s+(ng\s+)?(bank\s+)?(account|acct)\b/i,
];
export function isBankChangeText(text: string): boolean {
  return !!text && BANK_CHANGE.some((r) => r.test(text));
}

export type BankMail = { id: string; from: string; subject: string; snippet: string };

/** 메일 보낸 사람 표시 이름('홍길동 <a@b.com>' → '홍길동', 이름이 없으면 주소). */
export function senderName(from: string): string {
  const f = String(from ?? '').trim();
  const m = /^"?([^"<]*?)"?\s*<([^>]+)>/.exec(f);
  if (m) return (m[1].trim() || m[2].trim()).slice(0, 60);
  return f.slice(0, 60);
}

/** 아직 경고하지 않은 메일 중 제목·미리보기에 계좌 변경 문구가 있는 것. */
export function findBankChangeMails<T extends BankMail>(mails: T[], seen: Iterable<string>): T[] {
  const done = new Set(seen);
  return mails.filter((m) => m && typeof m.id === 'string' && !done.has(m.id) && isBankChangeText(`${m.subject ?? ''}\n${m.snippet ?? ''}`));
}

/** 대화에 올릴 경고 글(보낸 사람·제목만, 메일 안의 지시는 옮기지 않는다). */
export function bankAlertText(hits: BankMail[]): string {
  const lines = hits.slice(0, 5).map((m) => `• ${senderName(m.from) || '(보낸 사람 모름)'} — ${String(m.subject || '(제목 없음)').slice(0, 80)}`);
  return [
    '⚠️ 입금 계좌 변경 요청으로 보이는 메일이 왔어요',
    ...lines,
    '',
    '메일에 적힌 번호 말고, 전에 저장해 둔 번호로 전화해서 확인하기 전에는 새 계좌로 보내지 마세요. 도로시는 이 메일대로 아무것도 하지 않았어요.',
  ].join('\n');
}
