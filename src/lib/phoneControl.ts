/**
 * 휴대폰 화면 대신 조작(GitHub #252 ①) — 안드로이드 접근성 서비스(modules/dorothy-inbox 의 DorothyPhoneControl).
 *
 * 흐름: phone_screen 도구가 다른 앱 화면을 읽어(칸 목록) 모델에게 준다 → phone_action 은 한 동작의 확인 카드만 만든다
 * (proposePhoneAction, 아무것도 실행하지 않음) → 사장님이 카드(PhoneActionCard)의 [실행]을 눌러야만
 * runApprovedPhoneAction 이 네이티브로 그 한 동작을 한다. 네이티브는 그 앱을 앞으로 가져와 하고, 결과 화면을 다시 읽고,
 * 도로시로 돌아온다.
 *
 * 지키는 것(네이티브에도 같은 목록):
 *   - 은행·결제·지갑·OTP·인증 앱과 도로시 자신은 읽지도 누르지도 않는다. 휴대폰 설정·설치·권한 화면은 읽기만.
 *   - 비밀번호 칸은 글을 읽지 않고("(비밀번호 칸)") 거기에 입력하지 않는다. 비밀번호·인증번호·카드번호 칸으로 보이는 곳,
 *     인증번호·카드번호로 보이는 글은 카드조차 만들지 않는다.
 *   - 칸 번호는 가장 최근에 읽은 화면(seq) 기준. 더 새로 읽었거나 화면이 바뀌었으면 실패로 끝난다(짐작해서 누르지 않음).
 *
 * 순수 함수는 tests/phoneControl.test.ts.
 */
import { requireOptionalNativeModule } from 'expo';
import { Platform } from 'react-native';

import { OTP_WORDS } from './otp';

export type PhoneNode = {
  id: number;
  text: string;
  desc: string;
  viewId: string;
  cls: string;
  clickable: boolean;
  editable: boolean;
  scrollable: boolean;
  checked: boolean | null;
  password: boolean;
  /** [left, top, right, bottom] 화면 픽셀. */
  bounds: number[];
};

/** 읽은 화면 하나. seq = 네이티브가 매긴 번호(행동은 이 번호의 화면 기준). */
export type PhoneScreen = { seq: number; package: string; nodes: PhoneNode[]; truncated: boolean };

export type PhoneKind = 'open_app' | 'click' | 'type' | 'scroll' | 'back' | 'home';
export const PHONE_KINDS: PhoneKind[] = ['open_app', 'click', 'type', 'scroll', 'back', 'home'];

export type PhoneArgs = { seq?: number; nodeId?: number; text?: string; packageName?: string; direction?: 'up' | 'down' };

/** 대화의 확인 카드에 실리는 것(PendingAction 의 한 종류). text = 도로시가 쓴 한 줄 설명, target = 누를 칸·열 앱 이름. */
export type PhoneAction = { id: string; kind: 'phoneAction'; cmd: PhoneKind; args: PhoneArgs; text: string; target: string; app: string };

export type PhoneResult = { ok: boolean; message: string; error?: string; screen: PhoneScreen | null };

/* ───────────── 순수 함수 ───────────── */

/** 네이티브 DorothyPhoneControl.BLOCKED 와 같은 목록(패키지 이름에 들어 있으면 막음). */
export const BLOCKED_PATTERNS: RegExp[] = [
  /bank/, /pay/, /wallet/, /otp/, /authenticator/, /auth\b/, /gcash/, /maya/, /toss/, /kakaobank/, /coin/, /crypto/,
  /binance/, /upbit/, /bithumb/, /bitget/, /metamask/, /trustwallet/, /securities/, /invest/, /vault/, /password/, /1password/,
  /lastpass/, /bitwarden/, /com\.dorothybrew/,
];
/** 보기만 되는 곳(누르기·입력 안 함). */
export const READ_ONLY_PACKAGES = new Set([
  'com.android.settings', 'com.samsung.android.settings', 'com.android.packageinstaller',
  'com.google.android.packageinstaller', 'com.android.permissioncontroller', 'com.google.android.permissioncontroller',
]);

/** 이 앱을 읽으면(read) / 조작하면 안 되는 이유. 괜찮으면 null. */
export function blockedReason(pkg: string, read: boolean): string | null {
  const p = String(pkg ?? '').trim().toLowerCase();
  if (!p) return null;
  if (BLOCKED_PATTERNS.some((r) => r.test(p))) return `은행·결제·지갑·인증(OTP) 앱이나 도로시 자신은 도로시가 보거나 조작하지 않아요(${pkg}). 사장님이 직접 해 주세요.`;
  if (!read && READ_ONLY_PACKAGES.has(p)) return '휴대폰 설정·앱 설치·권한 화면은 도로시가 누르거나 바꾸지 않아요(보기만). 사장님이 직접 해 주세요.';
  return null;
}

/** 자주 쓰는 앱 이름 → 패키지(모델이 이름만 줄 때). 모르는 이름은 그대로(패키지 모양이면 그 값). */
export const APP_PACKAGES: Record<string, string> = {
  쿠팡: 'com.coupang.mobile',
  coupang: 'com.coupang.mobile',
  카카오톡: 'com.kakao.talk',
  카톡: 'com.kakao.talk',
  라자다: 'com.lazada.android',
  lazada: 'com.lazada.android',
  쇼피: 'com.shopee.ph',
  shopee: 'com.shopee.ph',
  그랩: 'com.grabtaxi.passenger',
  grab: 'com.grabtaxi.passenger',
  지메일: 'com.google.android.gm',
  gmail: 'com.google.android.gm',
  크롬: 'com.android.chrome',
  chrome: 'com.android.chrome',
  네이버: 'com.nhn.android.search',
  바이버: 'com.viber.voip',
  viber: 'com.viber.voip',
};

const PKG_RE = /^[a-zA-Z][\w]*(\.[a-zA-Z_][\w]*)+$/;

/** '쿠팡' · 'com.coupang.mobile' → 패키지 이름. 모르면 ''. */
export function appPackage(nameOrPkg: unknown): string {
  const s = String(nameOrPkg ?? '').trim();
  if (!s) return '';
  const known = APP_PACKAGES[s.toLowerCase()] ?? APP_PACKAGES[s];
  if (known) return known;
  return PKG_RE.test(s) ? s : '';
}

/** 비밀번호·인증번호·카드번호 칸으로 보이는가(칸의 글·설명·id 기준). */
export function sensitiveField(n: Pick<PhoneNode, 'password' | 'text' | 'desc' | 'viewId'>): boolean {
  if (n.password) return true;
  return /비밀\s*번호|password|passcode|passwd|\bpin\b|otp|인증\s*번호|인증\s*코드|verification|cvv|cvc|card\s*(number|no)|카드\s*번호|security\s*code|보안\s*코드/i.test(
    `${n.text} ${n.desc} ${n.viewId}`,
  );
}

/** 카드번호로 보이는 글(숫자 13~19자리, 띄어쓰기·하이픈 허용, Luhn 검사 통과). */
export function looksLikeCardNumber(text: string): boolean {
  for (const m of String(text ?? '').matchAll(/\d[\d -]{11,}\d/g)) {
    const d = m[0].replace(/\D/g, '');
    if (d.length < 13 || d.length > 19) continue;
    let sum = 0;
    for (let i = 0; i < d.length; i++) {
      let x = Number(d[d.length - 1 - i]);
      if (i % 2 === 1) {
        x *= 2;
        if (x > 9) x -= 9;
      }
      sum += x;
    }
    if (sum % 10 === 0) return true;
  }
  return false;
}

const oneLine = (s: string, max: number) => {
  const t = String(s ?? '').replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max)}…` : t;
};

/** 칸 하나를 사람이 알아볼 이름으로(글 → 설명 → id → 종류). */
export function nodeLabel(n: Pick<PhoneNode, 'text' | 'desc' | 'viewId' | 'cls'>): string {
  return oneLine(n.text, 40) || oneLine(n.desc, 40) || n.viewId || n.cls || '(이름 없는 칸)';
}

/** 네이티브 dump 결과 → PhoneScreen(모양이 다르면 빈 목록). */
export function parseScreen(raw: unknown): PhoneScreen | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (r.ok === false) return null;
  const nodes = Array.isArray(r.nodes) ? (r.nodes as Record<string, unknown>[]) : [];
  return {
    seq: Number(r.seq) || 0,
    package: String(r.package ?? ''),
    truncated: r.truncated === true,
    nodes: nodes.map((n, i) => ({
      id: Number.isFinite(Number(n.id)) ? Number(n.id) : i,
      text: String(n.text ?? ''),
      desc: String(n.desc ?? ''),
      viewId: String(n.viewId ?? ''),
      cls: String(n.cls ?? ''),
      clickable: n.clickable === true,
      editable: n.editable === true,
      scrollable: n.scrollable === true,
      checked: typeof n.checked === 'boolean' ? n.checked : null,
      password: n.password === true,
      bounds: Array.isArray(n.bounds) ? (n.bounds as unknown[]).map((v) => Number(v) || 0) : [],
    })),
  };
}

/**
 * 모델에게 줄 짧은 화면 글. 한 줄에 칸 하나: `[번호] 종류 "글" (설명) {누름}{입력}{넘김} @위치`.
 * 비밀번호 칸은 네이티브가 이미 "(비밀번호 칸)"으로 바꿔 준다.
 */
export function screenText(s: PhoneScreen, max = 150): string {
  const lines = s.nodes.slice(0, max).map((n) => {
    const flags = [n.clickable ? '누름' : '', n.editable ? '입력' : '', n.scrollable ? '넘김' : '', n.checked === true ? '켜짐' : n.checked === false ? '꺼짐' : '']
      .filter(Boolean)
      .map((f) => `{${f}}`)
      .join('');
    const text = n.text ? ` "${oneLine(n.text, 80)}"` : '';
    const desc = n.desc && n.desc !== n.text ? ` (${oneLine(n.desc, 60)})` : '';
    const id = n.viewId ? ` #${n.viewId}` : '';
    const at = n.bounds.length === 4 ? ` @${Math.round((n.bounds[0] + n.bounds[2]) / 2)},${Math.round((n.bounds[1] + n.bounds[3]) / 2)}` : '';
    return `[${n.id}] ${n.cls || '칸'}${text}${desc}${id}${flags ? ` ${flags}` : ''}${at}`;
  });
  const more = s.truncated || s.nodes.length > max ? `\n(칸이 많아 앞의 ${Math.min(max, s.nodes.length)}개만 — 더 보려면 넘긴 뒤 다시 보기)` : '';
  return `앱: ${s.package} · 화면 번호 ${s.seq} · 칸 ${s.nodes.length}개\n${lines.join('\n') || '(읽을 칸이 없어요)'}${more}`;
}

/** 확인 카드·기록에 보일 한 줄 동작 설명. */
export function describePhoneAction(cmd: PhoneKind, args: PhoneArgs, target = ''): string {
  const what = target ? `‘${target}’` : args.nodeId != null ? `${args.nodeId}번 칸` : '';
  switch (cmd) {
    case 'open_app':
      return `앱 열기: ${target || args.packageName || ''}`;
    case 'click':
      return `누르기: ${what}`;
    case 'type': {
      const t = oneLine(args.text ?? '', 30);
      return `글 넣기: ${what}에 "${t}" (보내기는 안 누름)`;
    }
    case 'scroll':
      return `${args.direction === 'up' ? '위로' : '아래로'} 넘기기${what ? `: ${what}` : ''}`;
    case 'back':
      return '뒤로 가기';
    case 'home':
      return '홈 화면으로';
    default:
      return String(cmd);
  }
}

export const TYPE_MAX = 1000;

/**
 * 모델의 phone_action 입력 → 확인 카드(PhoneAction) 또는 { error }. 아무것도 실행하지 않는다.
 * 칸 번호는 last(가장 최근에 읽은 화면) 기준이며, 그 화면이 없거나 번호가 없으면 거절.
 */
export function proposePhoneAction(input: Record<string, unknown>, last: PhoneScreen | null, id: string): { action: PhoneAction } | { error: string } {
  const kind = String(input.kind ?? '') as PhoneKind;
  if (!PHONE_KINDS.includes(kind)) return { error: `모르는 동작이에요: ${String(input.kind)} (카드 안 띄움)` };
  const description = oneLine(String(input.description ?? ''), 120);
  const mk = (args: PhoneArgs, target: string, app: string): { action: PhoneAction } => ({
    action: { id, kind: 'phoneAction', cmd: kind, args, text: description || describePhoneAction(kind, args, target), target, app },
  });

  if (kind === 'open_app') {
    const pkg = appPackage(input.package ?? input.text);
    if (!pkg) return { error: '열 앱의 패키지 이름(예: com.coupang.mobile)이 없어요. (카드 안 띄움)' };
    const why = blockedReason(pkg, false);
    if (why) return { error: `${why} (카드 안 띄움)` };
    return mk({ packageName: pkg }, pkg, pkg);
  }
  if (kind === 'back' || kind === 'home') return mk({}, '', last?.package ?? '');

  if (!last) return { error: '아직 읽은 화면이 없어요. 먼저 phone_screen으로 화면을 보세요. (카드 안 띄움)' };
  const why = blockedReason(last.package, false);
  if (why) return { error: `${why} (카드 안 띄움)` };

  const rawId = input.node_id;
  const nodeId = rawId == null || rawId === '' ? null : Number(rawId);
  const node = nodeId == null || !Number.isInteger(nodeId) ? null : last.nodes.find((n) => n.id === nodeId) ?? null;

  if (kind === 'scroll') {
    const direction = String(input.direction ?? 'down') === 'up' ? 'up' : 'down';
    if (nodeId != null && !node) return { error: `${nodeId}번 칸이 방금 본 화면에 없어요. 화면을 다시 보세요. (카드 안 띄움)` };
    return mk({ seq: last.seq, nodeId: node ? node.id : -1, direction }, node ? nodeLabel(node) : '', last.package);
  }

  if (!node) return { error: `${nodeId == null ? '칸 번호(node_id)가 없어요' : `${nodeId}번 칸이 방금 본 화면에 없어요`}. phone_screen으로 다시 보고 번호를 고르세요. (카드 안 띄움)` };
  if (kind === 'click') return mk({ seq: last.seq, nodeId: node.id }, nodeLabel(node), last.package);

  // type
  const text = String(input.text ?? '');
  if (!text) return { error: '넣을 글이 비었어요. (카드 안 띄움)' };
  if (text.length > TYPE_MAX) return { error: `글이 너무 길어요(${TYPE_MAX}자까지). (카드 안 띄움)` };
  if (!node.editable) return { error: `${node.id}번 칸은 글을 넣는 칸이 아니에요. (카드 안 띄움)` };
  if (sensitiveField(node)) return { error: '비밀번호·인증번호·카드번호 칸에는 도로시가 입력하지 않아요. 사장님이 직접 넣어 주세요. (카드 안 띄움)' };
  if (looksLikeCardNumber(text)) return { error: '카드번호로 보이는 숫자는 도로시가 입력하지 않아요. 사장님이 직접 넣어 주세요. (카드 안 띄움)' };
  if (OTP_WORDS.test(text)) return { error: '인증번호(OTP)로 보이는 글은 도로시가 입력하지 않아요. (카드 안 띄움)' };
  return mk({ seq: last.seq, nodeId: node.id, text }, nodeLabel(node), last.package);
}

/* ───────────── 네이티브 ───────────── */

type Raw = Record<string, unknown>;
type NativePhone = {
  isPhoneControlEnabled?(): boolean;
  isPhoneControlRunning?(): boolean;
  openPhoneControlSettings?(): void;
  phoneDumpScreen?(pkg: string | null): Promise<Raw>;
  phoneClick?(seq: number, nodeId: number): Promise<Raw>;
  phoneSetText?(seq: number, nodeId: number, text: string): Promise<Raw>;
  phoneScroll?(seq: number, nodeId: number, direction: string): Promise<Raw>;
  phoneBack?(): Promise<Raw>;
  phoneHome?(): Promise<Raw>;
  phoneLaunchApp?(pkg: string): Promise<Raw>;
};

const native = Platform.OS === 'android' ? requireOptionalNativeModule<NativePhone>('DorothyInbox') : null;

/** 이 빌드에 기능이 있는가(옛 빌드·PC는 false). */
export const phoneControlSupported = () => !!native && typeof native.phoneDumpScreen === 'function';
/** 접근성 설정에서 켜져 있는가. */
export function phoneControlEnabled(): boolean {
  try {
    return phoneControlSupported() && native?.isPhoneControlEnabled?.() === true;
  } catch {
    return false;
  }
}
export const openPhoneControlSettings = () => native?.openPhoneControlSettings?.();

let lastScreen: PhoneScreen | null = null;
export const getLastPhoneScreen = () => lastScreen;
export const setLastPhoneScreen = (s: PhoneScreen | null) => {
  lastScreen = s;
};

const failText = (r: Raw | null | undefined, fallback: string) => String(r?.message ?? '') || fallback;

/** phone_screen: 그 앱(없으면 사장님이 마지막에 쓴 앱) 화면을 읽는다. 읽기만. */
export async function readPhoneScreen(pkg: string | null): Promise<{ screen: PhoneScreen } | { error: string }> {
  if (!native?.phoneDumpScreen) return { error: '이 기기(빌드)에서는 휴대폰 화면 대신 조작을 쓸 수 없어요.' };
  if (pkg) {
    const why = blockedReason(pkg, true);
    if (why) return { error: why };
  }
  try {
    const r = await native.phoneDumpScreen(pkg || null);
    const s = parseScreen(r);
    if (!s) return { error: failText(r, '화면을 읽지 못했어요.') };
    lastScreen = s;
    return { screen: s };
  } catch (e) {
    return { error: `화면을 읽지 못했어요: ${e instanceof Error ? e.message : String(e)}` };
  }
}

/** 카드의 [실행] 뒤에만. 실행 직전에 막을 앱·글을 한 번 더 본다. */
export async function runApprovedPhoneAction(a: PhoneAction): Promise<PhoneResult> {
  if (!native?.phoneDumpScreen) return { ok: false, message: '이 기기(빌드)에서는 휴대폰 화면 대신 조작을 쓸 수 없어요.', screen: null };
  const pkg = a.cmd === 'open_app' ? (a.args.packageName ?? '') : a.app;
  if (a.cmd !== 'back' && a.cmd !== 'home') {
    const why = blockedReason(pkg, false);
    if (why) return { ok: false, error: 'blocked', message: why, screen: null };
  }
  if (a.cmd === 'type' && (looksLikeCardNumber(a.args.text ?? '') || OTP_WORDS.test(a.args.text ?? ''))) {
    return { ok: false, error: 'blocked', message: '인증번호·카드번호로 보이는 글은 입력하지 않아요.', screen: null };
  }
  const seq = a.args.seq ?? -1;
  const nodeId = a.args.nodeId ?? -1;
  let r: Raw | null = null;
  try {
    switch (a.cmd) {
      case 'open_app':
        r = (await native.phoneLaunchApp?.(pkg)) ?? null;
        break;
      case 'click':
        r = (await native.phoneClick?.(seq, nodeId)) ?? null;
        break;
      case 'type':
        r = (await native.phoneSetText?.(seq, nodeId, a.args.text ?? '')) ?? null;
        break;
      case 'scroll':
        r = (await native.phoneScroll?.(seq, nodeId, a.args.direction ?? 'down')) ?? null;
        break;
      case 'back':
        r = (await native.phoneBack?.()) ?? null;
        break;
      case 'home':
        r = (await native.phoneHome?.()) ?? null;
        break;
    }
  } catch (e) {
    return { ok: false, message: `하지 못했어요: ${e instanceof Error ? e.message : String(e)}`, screen: null };
  }
  if (!r) return { ok: false, message: '이 빌드에는 그 동작이 없어요.', screen: null };
  const screen = parseScreen(r.screen);
  if (screen) lastScreen = screen;
  return { ok: r.ok === true, error: r.error ? String(r.error) : undefined, message: failText(r, r.ok === true ? '했어요.' : '하지 못했어요.'), screen };
}
