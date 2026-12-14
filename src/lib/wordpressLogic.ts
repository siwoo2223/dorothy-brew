// 블로그 글 게시(워드프레스 REST · 네이버 블로그 붙여넣기)의 순수 로직. React·기기 저장소·네트워크를 직접 쓰지 않고
// 모두 주입받는다(fetch, 연결 정보, 올린 글 장부, 시계) — tests/wordpress.test.ts 가 가짜로 돌린다.
//
// 지키는 것:
// - 이 파일은 스스로 아무것도 올리지 않는다. runWpPublish 는 확인 카드의 [게시]·[초안으로만 올리기]가 부른다.
// - https 주소만. 다른 곳으로 넘기는(리다이렉트) 응답은 따라가지 않고 멈춘다. 비밀번호를 보내기 전에 비밀번호 없이 먼저 확인한다.
// - 앱 비밀번호는 Authorization 헤더로만 간다. 오류 글·결과 글·기록 어디에도 넣지 않는다(오류 글은 여기서 만든 고정 문구뿐).
// - 예약 게시(future)·날짜 지정은 보내지 않는다. 상태는 draft → publish 둘뿐.
// - 카드 하나는 글 하나: 시간 초과 뒤 다시 눌러도 같은 글 번호를 이어 쓴다(새 글을 또 만들지 않는다).
// - 공개 글이므로 '절대 안 보낼 것'·거래처 이름·인증번호 검사를 올리기 직전에 다시 한다.
import { linkLabel, parseBlocks, parseInline, plainText, type Block } from './markdown';
import { checkOutgoing, type SendWarning } from './sendCheck';

/** 확인 카드에 올라가는 블로그 글. text = 본문(마크다운). names = 공개 글에 있으면 경고할 이름(이 폰 자료에서). */
export type WpPostAction = { id: string; kind: 'wpPost'; title: string; text: string; names?: string[] };
export type WpMode = 'publish' | 'draft';
export type WpCreds = { site: string; user: string; password: string };

export const TITLE_MAX = 150;
export const BODY_MAX = 60000;
export const NAVER_WRITE_URL = 'https://blog.naver.com/GoBlogWrite.naver';

// ───────────────────────── 주소 · 계정 ─────────────────────────

/**
 * 사이트 주소 정리: https 만 받는다(http 는 비밀번호가 그대로 보여서 거절). 끝의 /, /wp-admin, /wp-json, /wp-login.php 는 뗀다.
 * 아이디·비밀번호가 든 주소(user@host), ?·# 이 붙은 주소, 점 없는 호스트는 거절.
 * 호스트는 기기가 답에 적어 주는 모양과 똑같이 맞춘다(소문자, 기본 포트 :443 은 뗌). 한글 주소는 기기가 xn-- 모양으로 바꿔 적어서
 * '다른 주소로 넘김'으로 잘못 보게 되므로 받지 않는다(xn-- 로 시작하는 영문 모양은 받는다).
 */
export function normalizeSite(raw: string): { site: string } | { error: string } {
  let s = String(raw ?? '').trim();
  if (!s) return { error: '사이트 주소를 넣어 주세요. 예: https://example.com' };
  if (/^http:\/\//i.test(s)) return { error: 'http 주소는 쓸 수 없어요. 비밀번호가 그대로 보일 수 있어서 https 주소만 받아요.' };
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) s = `https://${s}`;
  const m = s.match(/^https:\/\/([^/?#\s]+)([^?#\s]*)$/i);
  if (!m) return { error: '주소 모양이 맞지 않아요. https://로 시작하는 홈페이지 주소만 넣어 주세요(? 나 # 뒤는 빼고).' };
  const host = canonHost(m[1]);
  if (host.includes('@')) return { error: '주소에 아이디·비밀번호를 넣지 마세요. 홈페이지 주소만 넣어 주세요.' };
  if (!/^[\p{L}\p{N}-]+(\.[\p{L}\p{N}-]+)+(:\d{1,5})?$/u.test(host)) return { error: '주소 모양이 맞지 않아요. 예: https://example.com' };
  if (/[^\x00-\x7f]/.test(host)) return { error: '한글 주소는 아직 받지 못해요. 영문 주소(또는 xn--로 시작하는 주소)로 넣어 주세요.' };
  let path = m[2].replace(/\/+$/, '');
  path = path.replace(/\/(wp-admin|wp-json|wp-login\.php)(\/.*)?$/i, '').replace(/\/+$/, '');
  if (/[^\w\-./~%]/.test(path)) return { error: '주소 모양이 맞지 않아요. 홈페이지 첫 주소만 넣어 주세요.' };
  return { site: `https://${host}${path}` };
}

/** 호스트를 한 가지 모양으로: 소문자, 끝의 점과 https 기본 포트(:443)는 뗀다. */
const canonHost = (h: string) => h.toLowerCase().replace(/:0*443$/, '').replace(/\.(?=:|$)/, '');

/** 주소의 호스트(포트 포함, 소문자, :443 은 뗌). https 가 아니거나 모양이 이상하면 ''. */
export function hostOf(url: string): string {
  const m = String(url ?? '').match(/^https:\/\/([^/?#\s]*)(?=[/?#]|$)/i);
  if (!m || !m[1] || m[1].includes('@')) return '';
  return canonHost(m[1]);
}

/** 앱 비밀번호 정리: 워드프레스가 보여 주는 띄어쓰기('abcd efgh …')를 없앤다. */
export function cleanAppPassword(raw: string): string {
  return String(raw ?? '').replace(/\s+/g, '');
}

export function cleanUser(raw: string): { user: string } | { error: string } {
  const user = String(raw ?? '').trim();
  if (!user) return { error: '워드프레스 사용자 이름(로그인 아이디)을 넣어 주세요.' };
  if (user.length > 100 || /[:\u0000-\u001f\u007f]/.test(user)) return { error: '사용자 이름에 쓸 수 없는 글자(: 등)가 있어요.' };
  return { user };
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
function utf8Bytes(s: string): number[] {
  const out: number[] = [];
  for (const ch of s) {
    const c = ch.codePointAt(0) ?? 0;
    if (c < 0x80) out.push(c);
    else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 63));
    else if (c < 0x10000) out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    else out.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
  }
  return out;
}
function base64(bytes: number[]): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const [a, b, c] = [bytes[i], bytes[i + 1], bytes[i + 2]];
    out += B64[a >> 2] + B64[((a & 3) << 4) | ((b ?? 0) >> 4)];
    out += b === undefined ? '=' : B64[((b & 15) << 2) | ((c ?? 0) >> 6)];
    out += c === undefined ? '=' : B64[c & 63];
  }
  return out;
}

/** Basic 인증 헤더 값. 이 값은 헤더로만 쓰고 어디에도 적지 않는다. */
export function basicAuth(user: string, password: string): string {
  return `Basic ${base64(utf8Bytes(`${user}:${cleanAppPassword(password)}`))}`;
}

export type SavePlan = { ok: true; site: string; user: string; password: string | null } | { ok: false; error: string };

/**
 * 설정 카드의 [저장]: 무엇을 저장할지 정한다. password null = 저장된 비밀번호를 그대로 둠.
 * 사이트 주소(호스트)가 바뀌면 예전 비밀번호를 새 주소로 보내지 않도록 비밀번호를 꼭 다시 받는다.
 */
export function planSave(prev: { site: string; hasPassword: boolean }, input: { site: string; user: string; password: string }): SavePlan {
  const s = normalizeSite(input.site);
  if ('error' in s) return { ok: false, error: s.error };
  const u = cleanUser(input.user);
  if ('error' in u) return { ok: false, error: u.error };
  const pw = cleanAppPassword(input.password);
  if (pw && (pw.length < 8 || pw.length > 200 || /[^!-~]/.test(pw))) return { ok: false, error: '앱 비밀번호 모양이 맞지 않아요. 워드프레스가 만들어 준 글자를 그대로 붙여 넣어 주세요.' };
  if (!pw) {
    if (!prev.hasPassword) return { ok: false, error: '앱 비밀번호를 넣어 주세요(워드프레스 관리자 → 사용자 → 프로필 → 애플리케이션 비밀번호).' };
    if (hostOf(prev.site) !== hostOf(s.site)) return { ok: false, error: '사이트 주소를 바꾸면 앱 비밀번호도 다시 넣어 주세요(예전 비밀번호를 다른 주소로 보내지 않아요).' };
  }
  return { ok: true, site: s.site, user: u.user, password: pw || null };
}

// ───────────────────────── 마크다운 → HTML ─────────────────────────

export function escapeHtml(s: string): string {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** 링크로 걸어도 되는 주소만(http·https). javascript:·data:·앱 안 링크(dorothy:, turn:)는 링크로 만들지 않는다. */
export function safeHref(url: string): string | null {
  const u = String(url ?? '').trim();
  return /^https?:\/\/[^\s"'<>`\\]+$/i.test(u) ? u : null;
}

function inlineHtml(s: string): string {
  return parseInline(s)
    .map((seg) => {
      const text = escapeHtml(seg.text).replace(/\n/g, '<br />\n');
      if (seg.bold) return `<strong>${text}</strong>`;
      if (seg.code) return `<code>${text}</code>`;
      if (seg.url != null) {
        const href = safeHref(seg.url);
        // 맨 주소는 대화용 짧은 이름표(줄임·'지도에서 열기')가 아니라 카드에서 본 주소 그대로 보이게 한다.
        if (href && seg.text !== seg.url && seg.text === linkLabel(seg.url)) return `<a href="${escapeHtml(href)}" rel="noopener">${escapeHtml(seg.url)}</a>`;
        return href ? `<a href="${escapeHtml(href)}" rel="noopener">${text}</a>` : text;
      }
      return text;
    })
    .join('');
}

const squash = (s: string) => String(s ?? '').toLowerCase().replace(/\s+/g, '');

/** 본문 첫 줄이 글 제목과 같은 '# 제목'이면 뺀다(제목이 두 번 나오지 않게) — 워드프레스·네이버 둘 다 쓴다. */
function dropTitleHeading(markdown: string, title: string): string {
  const body = String(markdown ?? '').replace(/^\s*\n/, '');
  const m = body.match(/^[ \t]*#{1,6}[ \t]+([^\n]*)(\n|$)/);
  return m && title && squash(m[1].replace(/[ \t]+#+[ \t]*$/, '')) === squash(title) ? body.slice(m[0].length) : body;
}

/**
 * 본문(마크다운) → 워드프레스에 올릴 HTML. 글 속의 HTML 태그·스크립트는 모두 글자로 바뀐다(태그로 살아남지 않는다).
 * 본문 첫 제목이 글 제목과 같으면 뺀다(제목이 두 번 나오지 않게). 대화용 ```chart/```image 블록은 뺀다.
 */
export function mdToWpHtml(markdown: string, title = ''): string {
  const body = dropTitleHeading(String(markdown ?? '').replace(/```(chart|image)\s*\n[\s\S]*?```/g, ''), title);
  const blocks: Block[] = parseBlocks(body).filter((b) => b.t !== 'space');
  // 글 제목이 h1 이라 본문의 '# 제목'은 h2 부터 쓴다.
  const shift = blocks.some((b) => b.t === 'h' && b.level === 1) ? 1 : 0;
  const out: string[] = [];
  const lists: { tag: 'ul' | 'ol'; indent: number }[] = [];
  const closeLists = (downTo = -1) => {
    while (lists.length && lists[lists.length - 1].indent > downTo) out.push(`</li></${lists.pop()!.tag}>`);
  };
  for (const b of blocks) {
    if (b.t === 'li') {
      const tag = b.ordered ? 'ol' : 'ul';
      closeLists(b.indent);
      const top = lists[lists.length - 1];
      if (top && top.indent === b.indent && top.tag === tag) out.push('</li>');
      else {
        if (top && top.indent === b.indent) closeLists(b.indent - 1);
        // 중간에 문단이 끼어 끊긴 번호 목록(1. … 2. …)이 모두 1.로 보이지 않게, 1이 아닌 번호로 시작하면 그 번호를 적는다.
        const from = b.ordered ? parseInt(b.marker, 10) : 1;
        out.push(Number.isInteger(from) && from > 1 ? `<ol start="${from}">` : `<${tag}>`);
        lists.push({ tag, indent: b.indent });
      }
      out.push(`<li>${inlineHtml(b.text)}`);
      continue;
    }
    closeLists();
    if (b.t === 'h') {
      const n = Math.min(6, Math.max(2, b.level + shift));
      out.push(`<h${n}>${inlineHtml(b.text)}</h${n}>`);
    } else if (b.t === 'p') out.push(`<p>${inlineHtml(b.text)}</p>`);
    else if (b.t === 'quote') out.push(`<blockquote><p>${inlineHtml(b.text)}</p></blockquote>`);
    else if (b.t === 'hr') out.push('<hr />');
    else if (b.t === 'code') out.push(`<pre><code>${escapeHtml(b.text)}</code></pre>`);
    else if (b.t === 'table') {
      const row = (cells: string[], cell: 'th' | 'td') => `<tr>${cells.map((c) => `<${cell}>${inlineHtml(c)}</${cell}>`).join('')}</tr>`;
      out.push(`<table>${b.header ? `<thead>${row(b.header, 'th')}</thead>` : ''}<tbody>${b.rows.map((r) => row(r, 'td')).join('')}</tbody></table>`);
    }
  }
  closeLists();
  return out.join('\n');
}

/** 글 제목 정리: 한 줄로, 앞의 # 떼고, 길이 제한. */
export function cleanTitle(raw: string): string {
  return String(raw ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/^\s*#+\s*/, '').replace(/\s+/g, ' ').trim().slice(0, TITLE_MAX);
}

/** 워드프레스에 보낼 제목: 테마가 제목을 HTML 로 찍으므로 < > & 를 글자로 바꿔 보낸다. */
export const wpTitle = (title: string) => cleanTitle(title).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** 네이버 블로그에 붙여 넣을 글: 첫 줄 제목, 한 줄 띄우고 본문(마크다운 기호는 뺀 보통 글). */
export function naverPasteText(title: string, text: string): string {
  const t = cleanTitle(title);
  return `${t}\n\n${plainText(dropTitleHeading(String(text ?? '').replace(/```(chart|image)\s*\n[\s\S]*?```/g, ''), t))}`.trim();
}

// ───────────────────────── 공개 글 검사 ─────────────────────────

/**
 * 공개 글 검사(빨간 경고는 한 번 더 눌러야 올라간다): ₱·₩ 합치기, '절대 안 보낼 것'(원가·마진·사장님 목록),
 * 그리고 거래처·사람 이름(names) — 블로그는 누구나 보므로 받는 사람과 상관없이 이름이 있으면 경고한다.
 */
export type PublicWarning = Omit<SendWarning, 'code'> & { code: SendWarning['code'] | 'NAMES_UNCHECKED' };

export function publicWarnings(title: string, text: string, opts: { neverShare?: readonly string[]; names?: readonly string[]; /** 회사 거래처 목록을 못 받음 */ namesUnchecked?: boolean } = {}): PublicWarning[] {
  const all = `${title}\n${text}`;
  const out: PublicWarning[] = checkOutgoing(all, { neverShare: opts.neverShare }).map((w) =>
    w.code === 'NEVER_SHARE' ? { ...w, text: `밖에 내보내지 않기로 한 내용이 있어요: ${w.spans.join(', ')}` } : w,
  );
  const body = squash(all);
  const hit = [...new Set((opts.names ?? []).map((n) => String(n ?? '').trim()).filter((n) => squash(n).length >= (/[가-힣]/.test(n) ? 3 : 4) && body.includes(squash(n))))].slice(0, 5);
  if (hit.length) out.push({ code: 'OTHER_CUSTOMER', level: 'red', text: `누구나 보는 글에 거래처·사람 이름이 있어요: ${hit.join(', ')}`, spans: hit });
  if (opts.namesUnchecked) out.push({ code: 'NAMES_UNCHECKED', level: 'red', text: '회사 거래처 목록을 받지 못해서, 글에 거래처 이름이 있는지 확인하지 못했어요. 직접 한 번 읽어 봐 주세요.', spans: [] });
  return out;
}

/**
 * 경고 하나의 열쇠: 코드 + 걸린 내용. 사장님이 '그래도'로 확인한 것은 이 열쇠로 넘긴다 —
 * 같은 코드라도 걸린 이름·단어가 달라지면(새 이름이 생기면) 다시 확인받는다.
 */
export const warningKey = (w: Pick<PublicWarning, 'code' | 'spans'>) => `${w.code}:${[...w.spans].map(squash).sort().join('|')}`;

/** 아직 확인받지 않은 빨간 경고(acked = warningKey 목록). */
export function unackedPublic(w: readonly PublicWarning[], acked: readonly string[] | undefined): PublicWarning[] {
  const ok = new Set(acked ?? []);
  return w.filter((x) => x.level === 'red' && !ok.has(warningKey(x)));
}

export type GateDeps = {
  /** 인증번호 검사(assistant.otpBlocked). 막히면 거절 글. */
  otp: (text: string) => Promise<string | null>;
  neverShare: () => Promise<string[]>;
  /** 회사 거래처 이름을 지금 받아 온다(누를 때마다 다시). null = 못 받음 → 확인받지 않으면 올리지 않는다. 회사 연결이 없으면 []. */
  names: () => Promise<readonly string[] | null>;
  /** 저장된 앱 비밀번호 — 글에 섞여 있으면 올리지 않는다. */
  secret?: string;
};

/** 올리기·붙여넣기 직전 검사. 통과면 null, 아니면 사장님께 보일 이유. acked = 카드에서 '그래도'로 확인한 빨간 경고(warningKey). */
export async function publicGate(a: Pick<WpPostAction, 'title' | 'text' | 'names'>, acked: readonly string[] | undefined, deps: GateDeps, dest: 'wp' | 'naver' = 'wp'): Promise<string | null> {
  const not = dest === 'naver' ? '복사하지 않았어요' : '올리지 않았어요';
  const title = cleanTitle(a.title);
  const text = String(a.text ?? '').trim();
  if (!title) return '제목이 비어 있어요. [고치기]로 제목을 넣어 주세요.';
  if (!text) return '본문이 비어 있어요.';
  if (text.length > BODY_MAX) return `본문이 너무 길어요(${BODY_MAX.toLocaleString('en-US')}자까지). 나눠서 올려 주세요.`;
  const all = `${title}\n${text}`;
  const secret = cleanAppPassword(deps.secret ?? '');
  if (secret && cleanAppPassword(all).includes(secret)) return '글 안에 워드프레스 앱 비밀번호가 들어 있어요. 지우고 다시 해 주세요.';
  // 인증번호 검사가 돌려주는 글은 모델에게 하는 말이라 그대로 보이지 않는다 — 사장님께는 블로그 글에 맞는 말로.
  if (await deps.otp(all)) return `글에 인증번호로 보이는 숫자가 있어서 ${not}. [고치기]로 '인증번호·승인번호' 같은 말 옆의 숫자를 지우거나 바꿔 주세요.`;
  const neverShare = await deps.neverShare().catch(() => [] as string[]);
  const company = await deps.names().catch(() => null);
  const left = unackedPublic(publicWarnings(title, text, { neverShare, names: [...(a.names ?? []), ...(company ?? [])], namesUnchecked: company === null }), acked);
  if (left.length) return `${not} — ${left.map((w) => w.text).join(' / ')} 내용을 고치거나 한 번 더 눌러 확인해 주세요.`;
  return null;
}

// ───────────────────────── 워드프레스 REST ─────────────────────────

export type WpFetchInit = { method: string; headers: Record<string, string>; body?: string; redirect: 'manual'; credentials: 'omit'; signal?: AbortSignal };
export type WpResponse = { status: number; url?: string; type?: string; redirected?: boolean; json: () => Promise<unknown> };
export type WpFetch = (url: string, init: WpFetchInit) => Promise<WpResponse>;

/** 올린 글 장부의 한 줄: 카드 하나가 만든 글 번호. postId 가 없으면 '만들기 요청은 보냈는데 답을 못 받음'. */
export type LedgerEntry = { cardId: string; site: string; title: string; startedAt: number; postId?: number };
export type LedgerStore = { read: () => Promise<LedgerEntry[]>; write: (list: LedgerEntry[]) => Promise<void> };
export const LEDGER_MAX = 30;
export const LEDGER_TTL_MS = 7 * 24 * 60 * 60 * 1000;
/** 답을 못 받은 만들기 요청을 찾을 때 봐 주는 휴대폰·서버 시계 차이. */
const SKEW_MS = 10 * 60 * 1000;

export type WpDeps = { fetch: WpFetch; ledger: LedgerStore; now: () => number; timeoutMs?: number };

/** kind: redirect = 다른 주소로 넘김(비밀번호 안 보냄/멈춤), unknown = 답을 못 받음(올라갔는지 모름), http = 서버가 거절. */
class WpError extends Error {
  kind: 'redirect' | 'unknown' | 'http' | 'shape';
  /** 서버가 답한 상태 번호(답을 못 받았으면 0). */
  status: number;
  constructor(kind: WpError['kind'], message: string, status = 0) {
    super(message);
    this.kind = kind;
    this.status = status;
  }
}

/** 서버 오류를 사장님 말로. 서버가 보낸 글(message)은 쓰지 않는다 — 상태 번호와 워드프레스 오류 코드만 본다. */
export function wpErrorText(status: number, code = ''): string {
  const c = String(code).replace(/[^a-z0-9_]/gi, '').slice(0, 40);
  if (status === 401 || c === 'rest_not_logged_in' || c === 'incorrect_password' || c === 'invalid_username' || c === 'invalid_application_credentials')
    return '워드프레스가 로그인 정보를 받아 주지 않았어요. 사용자 이름과 앱 비밀번호를 확인해 주세요(보안 플러그인이나 호스팅이 앱 비밀번호를 막아 둔 경우도 있어요).';
  if (c === 'rest_cannot_publish') return '이 계정은 글을 공개할 권한이 없어요(글쓴이·편집자 이상이어야 해요). 초안으로는 올릴 수 있을 수 있어요.';
  if (status === 403) return '워드프레스가 이 계정에 글쓰기 권한이 없다고 했어요(또는 보안 설정이 막았어요).';
  if (status === 404) return '이 주소에서 워드프레스 글쓰기 창구(REST API)를 찾지 못했어요. 주소가 워드프레스 홈페이지 주소인지 확인해 주세요.';
  if (status === 429) return '워드프레스가 잠시 요청을 막았어요. 조금 뒤에 다시 해 주세요.';
  if (status >= 500) return `워드프레스 서버에 문제가 있어요(${status}). 조금 뒤에 다시 해 주세요.`;
  return `워드프레스가 요청을 받아 주지 않았어요(${status}${c ? ` · ${c}` : ''}).`;
}

/** 이어 쓰려던 글이 워드프레스에 없음. */
class GoneError extends Error {}

const REDIRECT_TEXT = '이 주소가 다른 주소로 넘기고 있어요. 비밀번호를 다른 곳으로 보내지 않으려고 멈췄어요. 설정에서 실제 홈페이지 주소(https://, www 유무 포함)로 다시 저장해 주세요.';

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

/** 요청 한 번. auth=false 면 비밀번호 없이. 리다이렉트는 따라가지 않고, 다른 호스트에서 온 답은 버린다. */
async function wpCall(deps: WpDeps, creds: WpCreds, method: 'GET' | 'POST', path: string, body?: Record<string, unknown>, auth = true): Promise<Record<string, unknown> | unknown[]> {
  const site = normalizeSite(creds.site);
  if ('error' in site) throw new WpError('shape', site.error);
  const url = `${site.site}/wp-json${path}`;
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (auth) headers.Authorization = basicAuth(creds.user, creds.password);
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), deps.timeoutMs ?? 20000);
  let res: WpResponse;
  let data: unknown = null;
  try {
    res = await deps.fetch(url, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined, redirect: 'manual', credentials: 'omit', signal: controller.signal });
    const moved = (res.status >= 300 && res.status < 400) || res.status === 0 || res.type === 'opaqueredirect' || res.redirected === true || (!!res.url && hostOf(res.url) !== hostOf(site.site));
    if (moved) throw new WpError('redirect', REDIRECT_TEXT);
    data = await res.json().catch(() => null);
  } catch (e) {
    if (e instanceof WpError) throw e;
    // 연결 실패·시간 초과: 원래 오류 글은 쓰지 않는다(주소 등이 섞일 수 있어 고정 문구만).
    throw new WpError('unknown', '워드프레스에서 답을 받지 못했어요(인터넷이 느리거나 끊겼어요).');
  } finally {
    clearTimeout(timer);
  }
  if (res.status < 200 || res.status >= 300) throw new WpError('http', wpErrorText(res.status, String(obj(data).code ?? '')), res.status);
  if (Array.isArray(data)) return data;
  if (!data || typeof data !== 'object') throw new WpError('shape', '워드프레스의 답을 읽지 못했어요. 주소가 워드프레스 홈페이지인지 확인해 주세요.', res.status);
  return data as Record<string, unknown>;
}

/** 비밀번호 없이 먼저 확인: 이 주소가 넘기지 않고 직접 답하는 워드프레스(wp/v2)인지. */
async function preflight(deps: WpDeps, creds: WpCreds): Promise<void> {
  const root = await wpCall(deps, creds, 'GET', '/', undefined, false);
  const ns = Array.isArray(root) ? [] : root.namespaces;
  if (!Array.isArray(ns) || !ns.includes('wp/v2')) throw new WpError('shape', '이 주소는 워드프레스 글쓰기 창구(REST API)가 꺼져 있거나 워드프레스가 아니에요.');
}

export type WpTestResult = { ok: boolean; lines: string[] };

/** [연결 테스트]: 주소 확인(비밀번호 없이) → 로그인 확인 → 글쓰기 권한. 글은 만들지 않는다. */
export async function wpTest(creds: WpCreds | null, deps: Pick<WpDeps, 'fetch' | 'timeoutMs'>): Promise<WpTestResult> {
  if (!creds || !creds.password) return { ok: false, lines: ['⚠️ 먼저 사이트 주소·사용자 이름·앱 비밀번호를 저장해 주세요.'] };
  const d: WpDeps = { ...deps, ledger: { read: async () => [], write: async () => {} }, now: () => 0 };
  const lines: string[] = [];
  try {
    await preflight(d, creds);
    lines.push(`✅ 워드프레스 주소 확인: ${hostOf(creds.site)}`);
    const me = obj(await wpCall(d, creds, 'GET', '/wp/v2/users/me?context=edit'));
    lines.push('✅ 로그인 확인');
    const caps = obj(me.capabilities);
    const can = (k: string) => caps[k] === true;
    if (!can('edit_posts')) return { ok: false, lines: [...lines, '⚠️ 이 계정은 글을 쓸 권한이 없어요(글쓴이 이상이어야 해요).'] };
    if (!can('publish_posts')) return { ok: true, lines: [...lines, '⚠️ 초안은 올릴 수 있지만 공개(게시) 권한은 없어요. [초안으로만 올리기]를 쓰세요.'] };
    return { ok: true, lines: [...lines, '✅ 글쓰기·게시 권한 있음'] };
  } catch (e) {
    return { ok: false, lines: [...lines, `⚠️ ${e instanceof WpError ? e.message : '연결 테스트를 하지 못했어요.'}`] };
  }
}

export type WpResult =
  | { ok: true; mode: WpMode; postId: number; /** 공개 글 주소(초안이면 관리자 편집 주소). */ link: string; reused: boolean; message: string }
  | {
      ok: false;
      message: string;
      /** 글이 워드프레스에 올라가 있음(공개만 못 했거나, 공개됐는지 확인 못 함). */
      postId?: number;
      /** 만들기 요청은 보냈는데 답을 확인 못 함 — 초안이 올라가 있을 수 있다. */
      maybeDraft?: true;
      /** 이어 쓰려던 예전 글이 워드프레스에서 지워져 있었음(기록을 지웠고, 다음에 누르면 새 글). */
      gone?: true;
    };

const sameTitle = (a: string, b: string) => squash(a) === squash(b);
const gmtMs = (v: unknown) => {
  const t = Date.parse(`${String(v ?? '').replace(' ', 'T')}Z`);
  return Number.isFinite(t) ? t : NaN;
};

/** 답을 못 받은 만들기 요청이 사실은 올라갔는지: 내 초안 중 같은 제목이고 그 요청 무렵 이후에 만들어진 글. */
async function findLostDraft(deps: WpDeps, creds: WpCreds, title: string, startedAt: number): Promise<number | null> {
  const list = await wpCall(deps, creds, 'GET', '/wp/v2/posts?status=draft&context=edit&per_page=20&orderby=date&order=desc');
  if (!Array.isArray(list)) return null;
  for (const raw of list) {
    const p = obj(raw);
    const id = Number(p.id);
    const t = obj(p.title);
    const when = Math.max(gmtMs(p.date_gmt) || 0, gmtMs(p.modified_gmt) || 0);
    if (Number.isInteger(id) && id > 0 && sameTitle(String(t.raw ?? ''), title) && when >= startedAt - SKEW_MS) return id;
  }
  return null;
}

const running = new Set<string>();
// 장부 고치기는 한 줄로 세운다: 카드 두 장이 같이 올려도 서로의 줄을 덮어쓰지 않게(읽고 → 고치고 → 쓰기를 한 번에 하나씩).
let ledgerQueue: Promise<unknown> = Promise.resolve();

function pruneLedger(list: LedgerEntry[], now: number): LedgerEntry[] {
  return list.filter((e) => e && typeof e.cardId === 'string' && now - e.startedAt < LEDGER_TTL_MS).slice(-LEDGER_MAX);
}

/**
 * 워드프레스에 올린다(검사는 호출하는 쪽 publicGate 가 먼저). 초안으로 만들고, mode 가 publish 면 그 글을 공개로 바꾼다.
 * 같은 카드로 다시 부르면 장부의 글 번호를 이어 쓴다. 만들기 답을 못 받았던 카드는 먼저 올라간 초안을 찾아본다.
 */
export async function wpPublish(a: Pick<WpPostAction, 'id' | 'title' | 'text'>, mode: WpMode, creds: WpCreds | null, deps: WpDeps): Promise<WpResult> {
  if (!creds || !creds.password || !creds.user) return { ok: false, message: '워드프레스가 아직 연결되지 않았어요. 설정 → 📝 워드프레스 연결에서 주소·사용자 이름·앱 비밀번호를 넣어 주세요. (올리지 않음)' };
  const site = normalizeSite(creds.site);
  if ('error' in site) return { ok: false, message: `${site.error} (올리지 않음)` };
  if (running.has(a.id)) return { ok: false, message: '지금 올리는 중이에요. 잠시만 기다려 주세요.' };
  running.add(a.id);
  const title = wpTitle(a.title);
  const content = mdToWpHtml(a.text, cleanTitle(a.title));
  let postId: number | undefined;
  let reused = false;
  let createSent = false;
  try {
    const now = deps.now();
    const ledger = pruneLedger(await deps.ledger.read().catch(() => []), now);
    // 같은 카드의 기록이 먼저. 없으면(앱을 다시 연 뒤 새 카드) 같은 사이트·같은 제목으로 답을 못 받은 기록 — 그 기록은 이 카드가 이어받는다.
    const mine = ledger.find((e) => e.cardId === a.id && e.site === site.site);
    const lost = mine ?? ledger.find((e) => e.site === site.site && e.postId === undefined && sameTitle(e.title, title));
    // 쓸 때마다 장부를 다시 읽어 이 카드의 줄만 바꾼다(그 사이 다른 카드가 적은 줄은 그대로). entry 가 null 이면 이 카드의 줄을 지운다.
    const save = (entry: LedgerEntry | null) => {
      const job = ledgerQueue.then(async () => {
        const fresh = pruneLedger(await deps.ledger.read().catch(() => ledger), now);
        const rest = fresh.filter((e) => e.cardId !== a.id && e.cardId !== lost?.cardId);
        await deps.ledger.write(pruneLedger(entry ? [...rest, entry] : rest, now)).catch(() => {});
      });
      ledgerQueue = job.catch(() => {});
      return job;
    };
    await preflight(deps, creds);
    if (mine?.postId) {
      postId = mine.postId;
      reused = true;
    } else if (lost) {
      // 찾을 때는 그때 보낸 제목으로(그 뒤 [고치기]로 제목을 바꿨어도 먼저 올라간 초안을 찾는다). 새 제목·본문은 아래 고치기 요청이 맞춘다.
      const found = await findLostDraft(deps, creds, lost.title, lost.startedAt);
      if (found) {
        postId = found;
        reused = true;
        await save({ cardId: a.id, site: site.site, title, startedAt: lost.startedAt, postId });
      }
    }
    if (!postId) {
      // 답을 못 받아도 다음에 찾아볼 수 있게, 보내기 전에 먼저 적어 둔다.
      const startedAt = lost?.startedAt ?? now;
      await save({ cardId: a.id, site: site.site, title, startedAt });
      createSent = true;
      const made = obj(await wpCall(deps, creds, 'POST', '/wp/v2/posts', { title, content, status: 'draft' }));
      const id = Number(made.id);
      if (!Number.isInteger(id) || id <= 0) throw new WpError('unknown', '워드프레스가 글 번호를 알려 주지 않았어요.');
      postId = id;
      await save({ cardId: a.id, site: site.site, title, startedAt, postId });
    }
    const editLink = `${site.site}/wp-admin/post.php?post=${postId}&action=edit`;
    // 이어 쓰는 글이면 카드의 지금 글로 맞춘다. 공개는 이 한 번의 요청으로만 — 날짜·예약은 보내지 않는다.
    const update = async (status: 'draft' | 'publish') => {
      try {
        return obj(await wpCall(deps, creds, 'POST', `/wp/v2/posts/${postId}`, { title, content, status }));
      } catch (e) {
        // 이어 쓰려던 글이 워드프레스에서 지워졌다(404·410): 기록을 지워서 같은 실패를 되풀이하지 않는다.
        if (reused && e instanceof WpError && e.kind === 'http' && (e.status === 404 || e.status === 410)) {
          await save(null);
          throw new GoneError();
        }
        throw e;
      }
    };
    if (mode === 'draft') {
      if (reused) await update('draft');
      return { ok: true, mode, postId, link: editLink, reused, message: `워드프레스에 초안으로 올렸어요(아직 공개 안 됨) — ${cleanTitle(a.title)}\n관리자 화면에서 보기: ${editLink}` };
    }
    const done = await update('publish');
    if (done.status !== 'publish') {
      return { ok: false, postId, message: `글은 초안으로 올라가 있지만 공개되지 않았어요(워드프레스 상태: ${String(done.status ?? '모름').replace(/[^a-z_-]/gi, '').slice(0, 20) || '모름'}). 관리자 화면에서 확인해 주세요: ${editLink}` };
    }
    // 서버가 준 글 주소는 우리 사이트의 https 주소일 때만 쓴다(아니면 글 번호 주소).
    const given = String(done.link ?? '');
    const link = safeHref(given) && hostOf(given) === hostOf(site.site) ? given : `${site.site}/?p=${postId}`;
    return { ok: true, mode, postId, link, reused, message: `워드프레스에 게시했어요 — ${cleanTitle(a.title)}\n글 주소: ${link}` };
  } catch (e) {
    if (e instanceof GoneError) return { ok: false, gone: true, message: '전에 올려 둔 초안이 워드프레스에서 지워져 있어요. 그 기록은 지웠어요 — 다시 누르면 새 글로 올려요. (올리지 않음)' };
    const why = e instanceof WpError ? e.message : '워드프레스에 올리지 못했어요.';
    // 요청은 갔는데 결과를 모르는 경우: 답 없음, 서버·중간 서버의 5xx, 읽지 못한 답. 이럴 땐 '안 올라갔다'고 말하지 않는다.
    const unknown = e instanceof WpError && (e.kind === 'unknown' || e.kind === 'shape' || (e.kind === 'http' && e.status >= 500));
    if (postId) {
      return { ok: false, postId, message: `${why}\n글은 초안으로 올라가 있어요(공개는 ${unknown ? '됐는지 확인하지 못했어요' : '안 됐어요'}). 다시 누르면 같은 글로 이어서 해요 — 새 글을 또 만들지 않아요.` };
    }
    if (unknown && createSent) return { ok: false, maybeDraft: true, message: `${why}\n올라갔는지 확인하지 못했어요. 다시 누르면 먼저 올라간 초안이 있는지 찾아보고 이어서 해요(같은 글을 두 번 만들지 않아요).` };
    return { ok: false, message: `${why} (올리지 않음)` };
  } finally {
    running.delete(a.id);
  }
}

export const DEST_CHANGED = '워드프레스 연결이 카드에 보인 것과 달라졌어요. 카드의 \'올라갈 곳\'을 다시 확인하고 눌러 주세요. (올리지 않음)';

/**
 * 카드의 [게시]·[초안으로만 올리기]: 올라갈 곳 확인 → 검사(인증번호·안 보낼 것·이름) → 올리기. 걸리면 워드프레스에 아무것도 보내지 않는다.
 * shown = 사장님이 누를 때 카드에 보인 사이트·계정. 저장된 연결이 그것과 다르면(그 사이 설정에서 바꿈) 올리지 않는다.
 */
export async function runWpPublish(
  a: WpPostAction,
  mode: WpMode,
  acked: readonly string[] | undefined,
  creds: WpCreds | null,
  deps: WpDeps & Omit<GateDeps, 'secret'> & { shown: { site: string; user: string } | null },
): Promise<WpResult> {
  if (creds && (!deps.shown || deps.shown.site !== creds.site || deps.shown.user !== creds.user)) return { ok: false, message: DEST_CHANGED };
  const blocked = await publicGate(a, acked, { otp: deps.otp, neverShare: deps.neverShare, names: deps.names, secret: creds?.password });
  if (blocked) return { ok: false, message: blocked };
  return wpPublish(a, mode, creds, deps);
}

/** [네이버 블로그에 붙여넣기]: 같은 검사를 지난 뒤 붙여 넣을 글을 돌려준다(복사·화면 열기는 카드가 한다. 게시는 사장님이 네이버에서). */
export async function prepareNaverPaste(a: WpPostAction, acked: readonly string[] | undefined, deps: GateDeps): Promise<{ ok: true; text: string; url: string } | { ok: false; message: string }> {
  const blocked = await publicGate(a, acked, deps, 'naver');
  if (blocked) return { ok: false, message: blocked };
  return { ok: true, text: naverPasteText(a.title, a.text), url: NAVER_WRITE_URL };
}

/** wp_post 도구 입력 → 카드에 올릴 글. 제목·본문이 비면 이유(string). */
export function proposeWpPost(input: { title?: unknown; body?: unknown }, id: string, names: string[] = []): WpPostAction | string {
  const title = cleanTitle(String(input.title ?? ''));
  const text = String(input.body ?? '').replace(/\r/g, '').trim();
  if (!title) return '글 제목이 없어요. 제목을 정해서 다시 불러 주세요. (카드 안 띄움)';
  if (text.length < 20) return '글 본문이 없거나 너무 짧아요. 올릴 글 전체를 body에 넣어 주세요. (카드 안 띄움)';
  if (text.length > BODY_MAX) return `글이 너무 길어요(${BODY_MAX}자까지). 나눠 주세요. (카드 안 띄움)`;
  return { id, kind: 'wpPost', title, text, names };
}
