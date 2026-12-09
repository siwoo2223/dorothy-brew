// 카드번호·비밀번호·CVV·인증번호 가리기: AI(Claude)·대화 기록·드라이브 백업에 들어가기 전에 쓴다. 순수 함수만.
// 계좌번호는 가리지 않는다(사장님이 계좌 안내를 해야 하고, 계좌 바뀜 경고는 따로 있다).

export type SecretKind = 'card' | 'password' | 'cvv' | 'otp';
export type MaskResult = { text: string; kinds: SecretKind[] };

/** Luhn 검사(카드번호 끝자리 검증). */
export function luhnOk(digits: string): boolean {
  if (!/^\d{12,19}$/.test(digits)) return false;
  let sum = 0;
  let dbl = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let d = digits.charCodeAt(i) - 48;
    if (dbl) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    dbl = !dbl;
  }
  return sum % 10 === 0;
}

/**
 * 카드 회사 앞자리와 길이가 맞는지: Visa 4(13·16·19), Master 51–55·2221–2720(16), Amex 34·37(15),
 * JCB 3528–3589(16–19), Discover 6011·65(16–19). Luhn만으로는 아무 16자리의 약 1/10이 통과해서 같이 본다.
 */
export function cardNetwork(digits: string): boolean {
  const n = digits.length;
  const p2 = Number(digits.slice(0, 2));
  const p4 = Number(digits.slice(0, 4));
  if (digits[0] === '4') return n === 13 || n === 16 || n === 19;
  if ((p2 >= 51 && p2 <= 55) || (p4 >= 2221 && p4 <= 2720)) return n === 16;
  if (p2 === 34 || p2 === 37) return n === 15;
  if (p4 >= 3528 && p4 <= 3589) return n >= 16 && n <= 19;
  if (p4 === 6011 || p2 === 65) return n >= 16 && n <= 19;
  return false;
}

/** 숫자 바로 앞(같은 줄 24자 안)에 계좌·B/L·송장 같은 이름표가 있으면 카드번호로 보지 않는다. */
const NOT_CARD_LABEL = /(계좌|통장|account|acct|a\/c|b\/l|bl\s*no|bill\s*of\s*lading|tracking|송장|운송장|조회\s*번호|컨테이너|container|booking|부킹|invoice|인보이스|전화|phone|tel|mobile|주문\s*번호|order)/i;

/** 13–19자리(공백·하이픈으로 4자리씩 끊어 써도) 숫자 묶음. */
const CARD_RUN = /(?<![\d-])(?:\d[ -]?){12,18}\d(?![\d])/g;

function maskCards(s: string, hit: Set<SecretKind>): string {
  return s.replace(CARD_RUN, (run, offset: number) => {
    const digits = run.replace(/[ -]/g, '');
    if (digits.length < 13 || digits.length > 19) return run;
    if (!cardNetwork(digits) || !luhnOk(digits)) return run;
    const lineStart = s.lastIndexOf('\n', offset - 1) + 1;
    const before = s.slice(Math.max(lineStart, offset - 24), offset);
    if (NOT_CARD_LABEL.test(before)) return run;
    hit.add('card');
    return `카드 ****${digits.slice(-4)}`;
  });
}

/**
 * 비밀번호: 'pw/비번/비밀번호/password/암호' 뒤의 값. ':'·'='가 있으면 그 뒤 한 덩어리를 가리고,
 * 없으면 숫자나 기호가 섞인 영문·숫자 덩어리만 가린다('비밀번호 바꿨어', 'password reset'은 그대로).
 */
const PW_KEY = String.raw`(?:p\/?w|pwd|passwd|password|pass\s*code|비번|비밀\s*번호|암호|핀\s*번호|pin)`;
const PW_WITH_SEP = new RegExp(String.raw`(${PW_KEY})(\s*(?:은|는|이|가)?\s*[:=：]\s*)(\S+)`, 'gi');
const PW_BARE = new RegExp(String.raw`(${PW_KEY})(\s*(?:은|는|이|가)?\s+)([A-Za-z0-9!@#$%^&*._\-+~?]{4,})(?=$|[\s,.)]|[가-힣])`, 'gi');

function maskPasswords(s: string, hit: Set<SecretKind>): string {
  let out = s.replace(PW_WITH_SEP, (_m, k: string, sep: string, v: string) => {
    if (v === '****') return `${k}${sep}${v}`;
    hit.add('password');
    return `${k}${sep}****`;
  });
  out = out.replace(PW_BARE, (m, k: string, sep: string, v: string) => {
    if (v === '****' || !/[\d!@#$%^&*._\-+~?]/.test(v)) return m;
    hit.add('password');
    return `${k}${sep}****`;
  });
  return out;
}

const CVV = /\b(cvv2?|cvc2?|csc|cid)(\s*(?:번호|코드|code)?\s*(?:는|은|:|=)?\s*)(\d{3,4})(?!\d)/gi;
const CVV_KO = /(보안\s*코드|카드\s*뒷\s*번호|뒷\s*3\s*자리)(\s*(?:는|은|:|=)?\s*)(\d{3,4})(?!\d)/g;

const OTP = /(인증\s*번호|인증\s*코드|OTP|verification\s*code|승인\s*번호|본인\s*확인\s*번호)(\s*(?:는|은|:|=|\]|\[|\()?\s*[[(]?\s*)(\d{4,8})(?!\d)/gi;

/**
 * 글 속 비밀을 가린다. otp=true면 '인증번호 123456' 같은 일회용 번호도 가린다(사장님이 쓴 말·최근 받은 문자·백업).
 * kinds = 무엇을 가렸는지(안내 한 줄에 쓴다). 가린 곳이 없으면 글은 그대로.
 */
export function maskSecrets(input: string, opts: { otp?: boolean } = {}): MaskResult {
  const s = String(input ?? '');
  if (!s) return { text: s, kinds: [] };
  const hit = new Set<SecretKind>();
  let out = maskCards(s, hit);
  out = maskPasswords(out, hit);
  const cvv = (_m: string, k: string, sep: string) => {
    hit.add('cvv');
    return `${k}${sep}***`;
  };
  out = out.replace(CVV, cvv).replace(CVV_KO, cvv);
  if (opts.otp) {
    out = out.replace(OTP, (_m, k: string, sep: string) => {
      hit.add('otp');
      return `${k}${sep}******`;
    });
  }
  return { text: out, kinds: [...hit] };
}

/** maskSecrets 의 글만. */
export const maskText = (s: string, opts: { otp?: boolean } = {}): string => maskSecrets(s, opts).text;

/** 가린 것 안내 한 줄(대화 화면). 가린 게 없으면 ''. */
export function maskNote(kinds: readonly SecretKind[]): string {
  if (!kinds.length) return '';
  const parts: string[] = [];
  if (kinds.includes('card')) parts.push('카드번호는 끝 4자리만 남겼어요');
  if (kinds.includes('password')) parts.push('비밀번호는 가렸어요');
  if (kinds.includes('cvv')) parts.push('카드 보안코드는 가렸어요');
  if (kinds.includes('otp')) parts.push('인증번호는 가렸어요');
  return `🔒 ${parts.join(' · ')} (도로시·기록·백업에 안 남아요)`;
}
