/**
 * 메일 한 통을 Gmail에 넘길 글(RFC 5322)로 만든다 — 순수 함수만(#230).
 *
 * - 답장이면 In-Reply-To / References 를 넣어 상대 메일함에서도 원래 메일 아래에 붙게 한다.
 * - 제목·받는 사람에 줄바꿈이 끼어 숨은 받는 사람(Bcc:)이 붙는 일을 막는다. 원래 메일에서 읽은 값(Message-ID)도
 *   남이 쓴 글이라 <…> 꼴인 것만 골라 쓴다.
 * - 한글 제목·이름은 RFC 2047(B 인코딩, 한 토막 75자 이하)로, 본문은 base64(UTF-8)로.
 */

/** 머리글 한 줄 값: 줄바꿈·제어 문자를 빈칸으로(머리글 끼워 넣기 방지). */
export function headerSafe(v: unknown): string {
  let out = '';
  for (const ch of String(v ?? '')) {
    const c = ch.charCodeAt(0);
    out += c < 0x20 || c === 0x7f || c === 0x85 || c === 0x2028 || c === 0x2029 ? ' ' : ch;
  }
  return out.replace(/\s+/g, ' ').trim();
}

/** UTF-8 바이트(짝 없는 대리 문자는 U+FFFD로 — encodeURIComponent처럼 터지지 않게). */
export function utf8Bytes(text: string): number[] {
  const out: number[] = [];
  for (let i = 0; i < text.length; i++) {
    let cp = text.charCodeAt(i);
    if (cp >= 0xd800 && cp <= 0xdbff) {
      const lo = text.charCodeAt(i + 1);
      if (lo >= 0xdc00 && lo <= 0xdfff) {
        cp = 0x10000 + ((cp - 0xd800) << 10) + (lo - 0xdc00);
        i++;
      } else cp = 0xfffd;
    } else if (cp >= 0xdc00 && cp <= 0xdfff) cp = 0xfffd;
    if (cp < 0x80) out.push(cp);
    else if (cp < 0x800) out.push(0xc0 | (cp >> 6), 0x80 | (cp & 0x3f));
    else if (cp < 0x10000) out.push(0xe0 | (cp >> 12), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
    else out.push(0xf0 | (cp >> 18), 0x80 | ((cp >> 12) & 0x3f), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
  }
  return out;
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/** 바이트 → base64(표준, = 채움). btoa 없이(휴대폰·node 어디서나 같은 결과). */
export function bytesToBase64(bytes: readonly number[]): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const [a, b, c] = [bytes[i], bytes[i + 1], bytes[i + 2]];
    out += B64[a >> 2] + B64[((a & 3) << 4) | ((b ?? 0) >> 4)];
    out += b === undefined ? '=' : B64[((b & 15) << 2) | ((c ?? 0) >> 6)];
    out += c === undefined ? '=' : B64[c & 63];
  }
  return out;
}

/** Gmail의 raw 칸 꼴: UTF-8 → base64url(=, +, / 없음). */
export function toBase64Url(text: string): string {
  return bytesToBase64(utf8Bytes(text)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

const ASCII_ONLY = /^[\x20-\x7e]*$/;

/**
 * 머리글에 넣을 글. 영문·숫자뿐이면 그대로, 한글이 있으면 =?UTF-8?B?…?= 토막들로(글자 중간에서 자르지 않고,
 * 한 줄이 76자를 넘지 않게, 토막 사이는 줄 접기).
 */
export function encodeHeaderText(value: string): string {
  const text = headerSafe(value);
  if (ASCII_ONLY.test(text)) return text;
  const words: string[] = [];
  let chunk: number[] = [];
  for (const ch of text) {
    const bytes = utf8Bytes(ch);
    if (chunk.length + bytes.length > 39) {
      words.push(chunk.length ? `=?UTF-8?B?${bytesToBase64(chunk)}?=` : '');
      chunk = [];
    }
    chunk.push(...bytes);
  }
  if (chunk.length) words.push(`=?UTF-8?B?${bytesToBase64(chunk)}?=`);
  return words.filter(Boolean).join('\r\n ');
}

const ADDRESS = /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)+$/;

export type MailAddress = { name: string; address: string };

/**
 * "이름 <a@b.com>, c@d.com" → 주소 목록. 주소 꼴이 아닌 것이 하나라도 있으면 null
 * (잘못된 주소로는 아예 보내지 않는다 — Gmail이 거절하기 전에 카드에서 알린다).
 */
export function parseAddressList(value: string): MailAddress[] | null {
  const text = headerSafe(value);
  if (!text) return null;
  const parts: string[] = [];
  let cur = '';
  let quoted = false;
  let angle = false;
  for (const ch of text) {
    if (ch === '"') quoted = !quoted;
    else if (!quoted && ch === '<') angle = true;
    else if (!quoted && ch === '>') angle = false;
    if ((ch === ',' || ch === ';') && !quoted && !angle) {
      parts.push(cur);
      cur = '';
    } else cur += ch;
  }
  parts.push(cur);
  const out: MailAddress[] = [];
  for (const raw of parts) {
    const p = raw.trim();
    if (!p) continue;
    const m = /^(.*)<([^<>]*)>$/.exec(p);
    const address = (m ? m[2] : p).trim();
    const name = m ? m[1].trim().replace(/^"(.*)"$/, '$1').replace(/["\\]/g, '').trim() : '';
    if (!ADDRESS.test(address)) return null;
    out.push({ name, address });
  }
  return out.length ? out : null;
}

/** 주소만 소문자로(같은 사람인지 견줄 때). 머리글 값 여러 개에서 한꺼번에 뽑는다. */
export function addressesIn(...values: (string | undefined)[]): string[] {
  const found = new Set<string>();
  for (const v of values) {
    for (const m of headerSafe(v).matchAll(/[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9.-]+\.[A-Za-z0-9-]+/g)) found.add(m[0].toLowerCase());
  }
  return [...found];
}

function formatAddress(a: MailAddress): string {
  if (!a.name) return a.address;
  const name = ASCII_ONLY.test(a.name) ? (/^[A-Za-z0-9 !#$%&'*+/=?^_`{|}~-]+$/.test(a.name) ? a.name : `"${a.name}"`) : encodeHeaderText(a.name);
  return `${name} <${a.address}>`;
}

/** 머리글에서 <…> 꼴 Message-ID만(그 밖의 글은 버린다 — 남이 보낸 메일에서 읽은 값이라). */
export function messageIds(value: unknown): string[] {
  return [...headerSafe(value).matchAll(/<[^<>\s"]{1,250}>/g)].map((m) => m[0]);
}

/** 원래 대화의 한 통(Gmail threads.get 의 metadata). */
export type ThreadMessage = { id?: string; labelIds?: string[]; headers?: { name: string; value: string }[] };

export type ReplyHeaders = {
  /** 답장할 그 메일의 Message-ID. 없으면(아주 드묾) 머리글 없이 보낸다. */
  inReplyTo?: string;
  references: string[];
  /** 답장할 그 메일의 제목. */
  subject: string;
  /** 이 대화에 나온 모든 주소(보낸 사람·받는 사람·참조·회신 주소), 소문자. */
  addresses: string[];
};

const headerOf = (m: ThreadMessage, name: string) => m.headers?.find((h) => String(h?.name ?? '').toLowerCase() === name)?.value ?? '';

/**
 * 답장 머리글 고르기: 대화의 마지막 메일(임시 보관 중인 것은 빼고)에 답한다.
 * References = 그 메일의 References + 그 메일의 Message-ID (너무 길면 처음 하나와 최근 것들만).
 */
export function pickReplyHeaders(messages: readonly ThreadMessage[]): ReplyHeaders | null {
  const real = (Array.isArray(messages) ? messages : []).filter((m) => m && !m.labelIds?.includes('DRAFT'));
  const last = real[real.length - 1];
  if (!last) return null;
  const inReplyTo = messageIds(headerOf(last, 'message-id'))[0];
  const chain = [...messageIds(headerOf(last, 'references')), ...(inReplyTo ? [inReplyTo] : [])].filter((id, i, all) => all.indexOf(id) === i);
  const references = chain.length > 12 ? [chain[0], ...chain.slice(-11)] : chain;
  const addresses = addressesIn(...real.flatMap((m) => ['from', 'to', 'cc', 'reply-to'].map((h) => headerOf(m, h))));
  return { inReplyTo, references: inReplyTo ? references : [], subject: headerSafe(headerOf(last, 'subject')), addresses };
}

const REPLY_PREFIX = /^\s*(re|답장|회신)\s*[:：]/i;

/**
 * 답장 제목: 원래 메일 제목을 그대로 쓰고 앞에 'Re:' 하나만(이미 있으면 그대로). Gmail은 제목이 맞아야 같은 대화로 묶는다.
 * 원래 제목을 모르면 주어진 제목을 쓴다.
 */
export function replySubject(threadSubject: string, given: string): string {
  const original = headerSafe(threadSubject);
  if (!original) return headerSafe(given);
  return REPLY_PREFIX.test(original) ? original : `Re: ${original}`;
}

export type RawMailInput = { to: string; subject: string; body: string; inReplyTo?: string; references?: readonly string[] };

/** 받는 사람 주소가 올바르지 않을 때(아무것도 보내지 않았다). */
export class MailAddressError extends Error {
  constructor(to: string) {
    super(`받는 사람 주소가 올바르지 않아요: "${headerSafe(to).slice(0, 80)}". 메일 주소(예: name@company.com)로 다시 정해 주세요.`);
    this.name = 'MailAddressError';
  }
}

/** 보낼 메일 한 통의 글(CRLF). 받는 사람 주소가 올바르지 않으면 MailAddressError. */
export function buildRawMail(input: RawMailInput): string {
  const to = parseAddressList(input.to);
  if (!to) throw new MailAddressError(input.to);
  const inReplyTo = messageIds(input.inReplyTo)[0];
  const references = (input.references ?? []).flatMap((r) => messageIds(r));
  const body = bytesToBase64(utf8Bytes(String(input.body ?? '').replace(/\r\n?/g, '\n').replace(/\n/g, '\r\n')));
  return [
    `To: ${to.map(formatAddress).join(',\r\n ')}`,
    `Subject: ${encodeHeaderText(input.subject)}`,
    ...(inReplyTo ? [`In-Reply-To: ${inReplyTo}`, `References: ${(references.length ? references : [inReplyTo]).join('\r\n ')}`] : []),
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    body.replace(/(.{76})/g, '$1\r\n').replace(/\r\n$/, ''),
  ].join('\r\n');
}
