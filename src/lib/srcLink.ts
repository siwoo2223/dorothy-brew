// '🔎 도로시가 확인했어요' 줄을 누르면 원래 앱의 그 대화·메일·부재중으로 가게 하는 순수 함수들(테스트에서 바로 부른다).
//
// 1) 챙김(triage)에 넘기는 재료마다 짧은 표시([m1] 방, [e1] 메일, [c1] 부재중)를 붙이고 표시 → 원본 지도를 둔다.
// 2) 모델은 [{"text":"…","ref":"m1"}]로 답한다(옛 문자열 배열도 받음). 지도에 없는 표시는 믿지 않고 버린다.
// 3) 줄마다 앱 안 링크 dorothy:/src?k=msg&app=…&room=… 를 단다. 링크엔 여는 데 필요한 것만(앱·방 이름, 메일 id,
//    전화번호) — 메시지 본문은 절대 넣지 않는다.

/** 원본 하나: 메신저 방, 지메일 한 통, 부재중 전화 한 통. */
export type SrcRef =
  | { kind: 'msg'; app: string; room: string }
  | { kind: 'mail'; id: string; account?: string }
  | { kind: 'call'; number: string };

/** 챙김 한 줄. href가 있으면 그 줄을 누르면 원본이 열린다. */
export type TriageAlert = { text: string; href?: string };

/** formatMessages가 방을 묶는 열쇠와 같아야 한다(inbox.formatMessages가 이걸 쓴다). */
export const roomGroupKey = (m: { app: string; conversation?: string; sender?: string }) => `${m.app} · ${m.conversation || m.sender}`;

type MsgLike = { app: string; conversation?: string; sender?: string };
type MailLike = { id: string; account?: string };
type CallLike = { number: string };

export type TriageRefs = {
  /** 방 묶음 열쇠(roomGroupKey) → 'm1' … */
  rooms: Record<string, string>;
  /** 메일 순서대로 'e1' … */
  mails: string[];
  /** 부재중 순서대로 'c1' … (번호가 없으면 '') */
  calls: string[];
  /** 표시 → 원본. 여기 없는 표시는 버린다. */
  map: Record<string, SrcRef>;
};

const ID_SEP = '|~|';

/** 'email|~|realId'(google.searchMail이 붙이는 꼬리표)를 계정·실제 id로 나눈다. */
export function splitMailId(id: string): { account: string; id: string } {
  const s = String(id ?? '');
  const i = s.indexOf(ID_SEP);
  return i === -1 ? { account: '', id: s } : { account: s.slice(0, i), id: s.slice(i + ID_SEP.length) };
}

/**
 * 재료마다 표시를 붙인다. 메일 계정은 구글 계정이 둘 이상 연결돼 있을 때만 적는다(multiAccount).
 * 방 이름이 비었거나, 메일 id·전화번호가 없으면 표시를 붙이지 않는다(누를 곳이 없음).
 */
export function buildTriageRefs(input: { messages: MsgLike[]; mails: MailLike[]; calls: CallLike[]; multiAccount?: boolean }): TriageRefs {
  const out: TriageRefs = { rooms: {}, mails: [], calls: [], map: {} };
  let n = 0;
  for (const m of input.messages ?? []) {
    const key = roomGroupKey(m);
    if (out.rooms[key]) continue;
    const room = String(m.conversation || m.sender || '').trim();
    const app = String(m.app ?? '').trim();
    if (!room || !app) continue;
    const ref = `m${++n}`;
    out.rooms[key] = ref;
    out.map[ref] = { kind: 'msg', app, room };
  }
  let e = 0;
  for (const m of input.mails ?? []) {
    const { account, id } = splitMailId(m.id);
    if (!/^[\w-]{6,64}$/.test(id)) {
      out.mails.push('');
      continue;
    }
    const ref = `e${++e}`;
    out.mails.push(ref);
    const acct = (m.account || account || '').trim();
    out.map[ref] = input.multiAccount && acct ? { kind: 'mail', id, account: acct } : { kind: 'mail', id };
  }
  let c = 0;
  for (const call of input.calls ?? []) {
    const number = cleanNumber(call.number);
    if (!number) {
      out.calls.push('');
      continue;
    }
    const ref = `c${++c}`;
    out.calls.push(ref);
    out.map[ref] = { kind: 'call', number };
  }
  return out;
}

/** 전화번호에서 다이얼에 쓸 글자만(+, 숫자, *, #). 숫자가 3개도 안 되면 ''. */
export function cleanNumber(v: unknown): string {
  const s = String(v ?? '').replace(/[^\d+*#]/g, '');
  return (s.match(/\d/g) ?? []).length >= 3 ? s.slice(0, 32) : '';
}

/**
 * 챙김 모델의 답을 읽는다: [{"text":"…","ref":"m1"}] 또는 옛 ["…"]. 빈 줄은 버리고 최대 `max`개.
 * ref는 `known`에 있을 때만 남긴다(모델이 지어낸 표시는 버림 — 줄은 링크 없이 남는다).
 */
export function parseTriage(text: string, known: Record<string, unknown> = {}, max = 4): { text: string; ref?: string }[] {
  const s = String(text ?? '');
  const open = s.indexOf('[');
  const close = s.lastIndexOf(']');
  if (open < 0 || close < open) return [];
  let arr: unknown;
  try {
    arr = JSON.parse(s.slice(open, close + 1));
  } catch {
    return [];
  }
  if (!Array.isArray(arr)) return [];
  const out: { text: string; ref?: string }[] = [];
  for (const x of arr) {
    let t = '';
    let ref = '';
    if (typeof x === 'string') t = x;
    else if (x && typeof x === 'object') {
      const o = x as Record<string, unknown>;
      t = typeof o.text === 'string' ? o.text : '';
      ref = typeof o.ref === 'string' ? o.ref.trim().replace(/^\[|\]$/g, '').toLowerCase() : '';
    }
    t = t.replace(/\s+/g, ' ').trim();
    if (!t) continue;
    const ok = !!ref && Object.prototype.hasOwnProperty.call(known, ref);
    out.push(ok ? { text: t, ref } : { text: t });
    if (out.length >= max) break;
  }
  return out;
}

// encodeURIComponent는 ( ) ! ' * 를 그대로 둔다 — ')'는 마크다운 링크를 끊으니 모두 바꾼다.
const enc = (v: string) => encodeURIComponent(v).replace(/[()!'*]/g, (ch) => '%' + ch.charCodeAt(0).toString(16).toUpperCase());

/** 원본 → 앱 안 링크(dorothy:/src?…). 여는 데 필요한 것만 담는다. */
export function srcHref(ref: SrcRef): string {
  if (ref.kind === 'msg') return `dorothy:/src?k=msg&app=${enc(ref.app.slice(0, 60))}&room=${enc(ref.room.slice(0, 120))}`;
  if (ref.kind === 'mail') return `dorothy:/src?k=mail&id=${enc(ref.id)}${ref.account ? `&acct=${enc(ref.account)}` : ''}`;
  return `dorothy:/src?k=call&n=${enc(ref.number)}`;
}

/** dorothy:/src?… → 원본. 다른 링크거나 값이 이상하면 null. */
export function parseSrcLink(url: string): SrcRef | null {
  const m = /^dorothy(?:v2)?:\/{1,2}src\/?\?(.*)$/i.exec(String(url ?? '').trim());
  if (!m) return null;
  const q: Record<string, string> = {};
  for (const part of m[1].split('&')) {
    const i = part.indexOf('=');
    if (i <= 0) continue;
    try {
      q[part.slice(0, i)] = decodeURIComponent(part.slice(i + 1).replace(/\+/g, ' '));
    } catch {
      return null;
    }
  }
  if (q.k === 'msg') {
    const app = (q.app ?? '').trim();
    const room = (q.room ?? '').trim();
    return app && room ? { kind: 'msg', app: app.slice(0, 60), room: room.slice(0, 120) } : null;
  }
  if (q.k === 'mail') {
    const id = (q.id ?? '').trim();
    if (!/^[\w-]{6,64}$/.test(id)) return null;
    const account = (q.acct ?? '').trim();
    return account && /^[^\s@]+@[^\s@]+$/.test(account) ? { kind: 'mail', id, account } : { kind: 'mail', id };
  }
  if (q.k === 'call') {
    const number = cleanNumber(q.n);
    return number ? { kind: 'call', number } : null;
  }
  return null;
}

/** 지메일 웹 주소(안드로이드에선 지메일 앱이 있으면 앱으로 열린다). 계정이 있으면 그 계정으로. */
export function mailWebUrl(id: string, account?: string): string {
  return `https://mail.google.com/mail/${account ? `?authuser=${enc(account)}` : 'u/0/'}#all/${enc(id)}`;
}

/** 링크 글자: 마크다운 링크를 깨는 [ ] 와 줄바꿈을 바꾼다. */
const label = (s: string) => String(s ?? '').replace(/\s+/g, ' ').replace(/\[/g, '(').replace(/\]/g, ')').trim();

/** 챙김 한 줄 → 마크다운(링크가 있으면 [글](dorothy:/src?…), 없으면 글 그대로). */
export function alertLine(a: TriageAlert | string): string {
  const al = typeof a === 'string' ? { text: a } : a;
  const t = label(al.text);
  return al.href && t ? `[${t}](${al.href})` : al.text;
}

/** 링크로 감싼 글(href가 없으면 그대로). */
export function linkText(text: string, href?: string): string {
  const t = label(text);
  return href && t ? `[${t}](${href})` : text;
}

/** 문자열이든 객체든 챙김 한 줄의 글만. */
export const alertText = (a: TriageAlert | string): string => (typeof a === 'string' ? a : a.text);

/** 모델 답 + 표시 지도 → 챙김 줄(링크 포함). */
export function toAlerts(items: { text: string; ref?: string }[], map: Record<string, SrcRef>): TriageAlert[] {
  return items.map((it) => {
    const ref = it.ref && Object.prototype.hasOwnProperty.call(map, it.ref) ? map[it.ref] : undefined;
    return ref ? { text: it.text, href: srcHref(ref) } : { text: it.text };
  });
}
