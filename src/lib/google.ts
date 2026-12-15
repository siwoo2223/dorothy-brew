import AsyncStorage from '@react-native-async-storage/async-storage';
import * as AuthSession from 'expo-auth-session';
import * as FileSystem from 'expo-file-system/legacy';
import * as SecureStore from 'expo-secure-store';
import * as WebBrowser from 'expo-web-browser';
import { Platform } from 'react-native';

import {
  emailForToken,
  parseAccounts,
  pickWebClientId,
  requestGisToken,
  revokeWebToken,
  tokenFresh,
  tokenFromGis,
  userJustActed,
  WEB_CLIENT_ID_KEY,
} from './googleWeb';
import { buildRawMail, toBase64Url } from './mailCompose';
import { planMail, sendPlannedMail, type MailDeps, type MailPlan, type MailSent } from './mailSend';

WebBrowser.maybeCompleteAuthSession();

/**
 * OAuth client IDs come from Google Cloud Console (APIs & Services → Credentials) and are set in `.env`.
 * They are public identifiers, not secrets; installed apps use PKCE instead of a client secret.
 */
const CLIENT_IDS = {
  ios: process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID ?? '',
  android: process.env.EXPO_PUBLIC_GOOGLE_ANDROID_CLIENT_ID ?? '',
  // 컴퓨터용(웹): '웹 애플리케이션' OAuth 클라이언트. 설정 카드에서 붙여 넣은 값이 있으면 그게 우선(googleWeb.ts).
  web: process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID ?? '',
};

export const SCOPES = [
  'openid',
  'email',
  'profile',
  'https://www.googleapis.com/auth/calendar.events',
  'https://www.googleapis.com/auth/gmail.readonly',
  'https://www.googleapis.com/auth/gmail.compose',
  // Lets Dorothy upload call recordings to Drive. drive.file only grants access to files the app
  // itself creates (not the user's other Drive files), so it is the least-privilege choice.
  'https://www.googleapis.com/auth/drive.file',
  // Read-only access to Google Sheets the user points Dorothy at (by pasting the link in Settings),
  // so she can read tables like the owner's '2026 리스트' / '지출' sheets.
  'https://www.googleapis.com/auth/spreadsheets.readonly',
  // Leo-Brain(사장님이 PC에서 만든 옵시디언 위키 폴더)을 읽고 교훈·작업 기록을 쓰려고. drive.file은 이 앱이 만든
  // 파일만 보여서 PC에서 만든 위키가 안 보인다. 도로시는 'Leo-Brain' 폴더 안만 읽고 쓴다(brain.ts).
  'https://www.googleapis.com/auth/drive',
];

export const discovery: AuthSession.DiscoveryDocument = {
  authorizationEndpoint: 'https://accounts.google.com/o/oauth2/v2/auth',
  tokenEndpoint: 'https://oauth2.googleapis.com/token',
  revocationEndpoint: 'https://oauth2.googleapis.com/revoke',
  userInfoEndpoint: 'https://openidconnect.googleapis.com/v1/userinfo',
};

export function googleClientId(): string {
  // The AppAuth browser flow redirects to the reversed-client-ID custom scheme, which Google only
  // accepts for iOS-type OAuth clients — even on Android (an Android client returns 400
  // invalid_request here). So prefer the iOS client; the Android client is a fallback.
  if (Platform.OS === 'web') return pickWebClientId(webClientOverride, CLIENT_IDS.web);
  return CLIENT_IDS.ios || CLIENT_IDS.android;
}

// ---------- 웹(컴퓨터용) 클라이언트 ID ----------
let webClientOverride = '';

/** 빌드할 때 넣은 웹 클라이언트 ID(없으면 ''). */
export function builtWebClientId(): string {
  return pickWebClientId('', CLIENT_IDS.web);
}

/** 웹 설정 카드에서 붙여 넣은 클라이언트 ID를 읽어 둔다(googleClientId 가 동기라 미리 한 번 불러야 한다). */
export async function loadWebClientId(): Promise<string> {
  if (Platform.OS !== 'web') return googleClientId();
  webClientOverride = (await AsyncStorage.getItem(WEB_CLIENT_ID_KEY).catch(() => null)) ?? '';
  return googleClientId();
}

/** 붙여 넣은 클라이언트 ID를 저장한다('' = 지우고 빌드 값으로). 모양이 틀리면 throw. */
export async function setWebClientId(raw: string): Promise<string> {
  const v = pickWebClientId(raw, '');
  if (raw.trim() && !v) throw new Error('클라이언트 ID 모양이 아니에요. "숫자-글자.apps.googleusercontent.com" 형태를 통째로 붙여 넣어 주세요.');
  if (v) await AsyncStorage.setItem(WEB_CLIENT_ID_KEY, v);
  else await AsyncStorage.removeItem(WEB_CLIENT_ID_KEY);
  webClientOverride = v;
  return googleClientId();
}

/** Google redirects native clients to the reversed client ID scheme, which app.config.ts registers. */
export function googleRedirectUri(): string {
  const id = googleClientId();
  const reversed = id.split('.').reverse().join('.');
  return `${reversed}:/oauthredirect`;
}

/** scope: 구글이 실제로 허락한 권한(공백으로 구분). 옛 연결은 없을 수 있다(그땐 한 번 물어서 채움). */
type StoredToken = { accessToken: string; refreshToken?: string; expiresIn?: number; issuedAt: number; email: string; scope?: string };
const ACCOUNTS_KEY = 'dorothy.googleAccounts';
const LEGACY_KEY = 'dorothy.googleToken';
// Separates an account's email from a Gmail/Calendar id so an id handed to the assistant routes
// back to the account it came from. Chosen never to appear inside an email or a Google id.
const SEP = '|~|';

let cache: StoredToken[] | undefined;

async function loadAccounts(): Promise<StoredToken[]> {
  if (cache !== undefined) return cache;
  // 웹: 브라우저 저장소(AsyncStorage = localStorage)에 계정별 액세스 토큰만 둔다(새로 고침 토큰 없음).
  if (Platform.OS === 'web') return (cache = parseAccounts(await AsyncStorage.getItem(ACCOUNTS_KEY).catch(() => null)));
  const raw = await SecureStore.getItemAsync(ACCOUNTS_KEY);
  if (raw) return (cache = JSON.parse(raw));
  // Migrate the old single-account token, if any.
  const legacy = await SecureStore.getItemAsync(LEGACY_KEY);
  if (legacy) {
    const t = JSON.parse(legacy) as Partial<StoredToken>;
    cache = t.accessToken ? [{ ...(t as StoredToken), email: t.email || '연결됨' }] : [];
    await SecureStore.setItemAsync(ACCOUNTS_KEY, JSON.stringify(cache));
    await SecureStore.deleteItemAsync(LEGACY_KEY);
    return cache;
  }
  return (cache = []);
}

async function saveAccounts(list: StoredToken[]) {
  cache = list;
  if (Platform.OS === 'web') {
    if (list.length) await AsyncStorage.setItem(ACCOUNTS_KEY, JSON.stringify(list));
    else await AsyncStorage.removeItem(ACCOUNTS_KEY);
    return;
  }
  if (list.length) await SecureStore.setItemAsync(ACCOUNTS_KEY, JSON.stringify(list));
  else await SecureStore.deleteItemAsync(ACCOUNTS_KEY);
}

async function upsert(token: StoredToken) {
  const list = (await loadAccounts()).filter((a) => a.email !== token.email);
  await saveAccounts([...list, token]);
}

export async function connectedEmails(): Promise<string[]> {
  return (await loadAccounts()).map((a) => a.email);
}

// ---------- 권한(scope) 확인 ----------
export const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
export const SHEETS_SCOPE = 'https://www.googleapis.com/auth/spreadsheets.readonly';
/** 드라이브 전체(Leo-Brain 위키 읽기·쓰기). drive.file 을 포함한다. */
export const BRAIN_SCOPE = 'https://www.googleapis.com/auth/drive';
const SCOPE_LABEL: Record<string, string> = {
  'https://www.googleapis.com/auth/calendar.events': '캘린더',
  'https://www.googleapis.com/auth/gmail.readonly': 'Gmail 읽기',
  'https://www.googleapis.com/auth/gmail.compose': 'Gmail 초안',
  [DRIVE_SCOPE]: '드라이브',
  [SHEETS_SCOPE]: '시트',
  [BRAIN_SCOPE]: 'Leo-Brain(드라이브 전체)',
};

/** 받은 권한에 want 가 들어 있는지. 드라이브 전체(BRAIN_SCOPE)를 받았으면 drive.file 도 있는 것으로 본다. */
const hasScopeIn = (scope: string, want: string) => {
  const got = scope.split(/\s+/);
  return got.includes(want) || (want === DRIVE_SCOPE && got.includes(BRAIN_SCOPE));
};

/** 이 계정이 실제로 받은 권한. 옛 연결이라 모르면 구글에 한 번 물어 저장해 둔다. 끝내 모르면 undefined. */
async function scopesOf(a: StoredToken): Promise<string | undefined> {
  if (typeof a.scope === 'string') return a.scope;
  try {
    const token = await accessTokenFor(a);
    const res = await fetch(`https://oauth2.googleapis.com/tokeninfo?access_token=${encodeURIComponent(token)}`);
    if (!res.ok) return undefined;
    const j = (await res.json()) as { scope?: string };
    if (typeof j.scope !== 'string') return undefined;
    const cur = (await loadAccounts()).find((x) => x.email === a.email);
    if (cur) await upsert({ ...cur, scope: j.scope });
    return j.scope;
  } catch {
    return undefined;
  }
}

/** 연결할 때 빠뜨린 권한(구글 화면에서 체크를 안 한 것)의 한국어 이름들. 모르면 빈 목록. */
export async function missingScopes(email: string): Promise<string[]> {
  const a = (await loadAccounts()).find((x) => x.email === email);
  if (!a) return [];
  const scope = await scopesOf(a);
  if (scope === undefined) return [];
  return Object.keys(SCOPE_LABEL).filter((s) => !hasScopeIn(scope, s)).map((s) => SCOPE_LABEL[s]);
}

// ---------- 끊긴 계정 알림 ----------
const DROPPED_KEY = 'dorothy.googleDropped';

/** 새로 고침이 확실히 거절돼 계정 연결을 지웠다는 사실을 남긴다(다음에 대화창에 한 번 알리려고). */
async function noteDropped(email: string) {
  try {
    const raw = await AsyncStorage.getItem(DROPPED_KEY);
    const list: { email: string; at: string }[] = raw ? JSON.parse(raw) : [];
    if (!list.some((x) => x.email === email)) list.push({ email, at: new Date().toISOString() });
    await AsyncStorage.setItem(DROPPED_KEY, JSON.stringify(list.slice(-5)));
  } catch {
    // 알림용이라 실패해도 그만
  }
}

/** 연결이 끊긴 계정 목록을 꺼내고 비운다(대화창에 한 번만 알리기 위해). */
export async function takeDroppedAccounts(): Promise<string[]> {
  try {
    const raw = await AsyncStorage.getItem(DROPPED_KEY);
    if (!raw) return [];
    await AsyncStorage.removeItem(DROPPED_KEY);
    const list = JSON.parse(raw) as { email: string }[];
    return Array.isArray(list) ? list.map((x) => x.email).filter(Boolean) : [];
  } catch {
    return [];
  }
}

/** Finishes sign-in after the auth prompt returns a code. Adds or refreshes the account; returns its email. */
export async function completeSignIn(request: AuthSession.AuthRequest, code: string): Promise<string> {
  const response = await AuthSession.exchangeCodeAsync(
    { clientId: googleClientId(), code, redirectUri: googleRedirectUri(), extraParams: { code_verifier: request.codeVerifier ?? '' } },
    discovery,
  );
  const info = await AuthSession.fetchUserInfoAsync({ accessToken: response.accessToken }, discovery);
  const email = info.email ?? '연결됨';
  await upsert({
    accessToken: response.accessToken,
    refreshToken: response.refreshToken,
    expiresIn: response.expiresIn,
    issuedAt: response.issuedAt,
    email,
    // 구글이 실제로 허락한 권한. 사용자가 구글 화면에서 '드라이브' 등 체크를 빼면 여기서 빠진다.
    scope: typeof response.scope === 'string' ? response.scope : undefined,
  });
  return email;
}

/** Disconnects one account by email, or every account when called with no argument. */
export async function disconnect(email?: string): Promise<void> {
  const list = await loadAccounts();
  const removing = email ? list.filter((a) => a.email === email) : list;
  for (const t of removing) {
    if (Platform.OS === 'web') {
      await revokeWebToken(t.accessToken).catch(() => {});
      continue;
    }
    await AuthSession.revokeAsync({ token: t.refreshToken ?? t.accessToken, clientId: googleClientId() }, discovery).catch(() => {});
  }
  await saveAccounts(email ? list.filter((a) => a.email !== email) : []);
}

async function accessTokenFor(account: StoredToken, force = false): Promise<string> {
  // Refresh ~5 min before expiry so a long batch never carries a token that dies mid-run; `force`
  // skips the cache entirely, used to recover from a 401 (a token Google rejects though not yet expired).
  if (!force && AuthSession.TokenResponse.isTokenFresh(account, 300)) return account.accessToken;
  if (Platform.OS === 'web') return webTokenFor(account);
  if (!account.refreshToken) {
    await disconnect(account.email);
    await noteDropped(account.email);
    throw new Error(`Google 로그인이 만료됐어요 (${account.email}). 설정에서 다시 연결해 주세요.`);
  }
  let refreshed: AuthSession.TokenResponse;
  try {
    refreshed = await AuthSession.refreshAsync({ clientId: googleClientId(), refreshToken: account.refreshToken }, discovery);
  } catch (e) {
    // 구글이 확실히 거절한 경우(invalid_grant: 취소·만료된 연결, 다른 클라이언트의 토큰)에만 연결을 지운다.
    // 인터넷이 잠깐 끊긴 것 같은 일시 오류로는 지우지 않는다(예전엔 이것 때문에 멀쩡한 계정이 사라졌다).
    const code = String((e as { code?: string })?.code ?? '');
    if (code === 'invalid_grant' || code === 'invalid_client' || code === 'unauthorized_client') {
      await disconnect(account.email);
      await noteDropped(account.email);
      throw new Error(`Google 연결이 만료됐어요 (${account.email}). 설정 → 구글 연결에서 "연결 해제" 후 다시 연결해 주세요.`);
    }
    throw new Error(`구글에 연결하지 못했어요 (${account.email}). 인터넷을 확인하고 잠시 후 다시 해 주세요.`);
  }
  const updated: StoredToken = {
    ...account,
    accessToken: refreshed.accessToken,
    refreshToken: refreshed.refreshToken ?? account.refreshToken,
    expiresIn: refreshed.expiresIn,
    issuedAt: refreshed.issuedAt,
    scope: typeof refreshed.scope === 'string' && refreshed.scope ? refreshed.scope : account.scope,
  };
  await upsert(updated);
  return refreshed.accessToken;
}

// ---------- 웹(컴퓨터용) 연결: GIS 토큰 모델 ----------
const nowSec = () => Math.floor(Date.now() / 1000);
const WEB_EXPIRED = (email: string) =>
  `구글 연결 시간이 지났어요 (${email}). 설정 → 구글 연결에서 "구글 다시 연결"을 눌러 주세요.`;

/**
 * 웹: 토큰이 만료됐으면 같은 계정으로 조용히(prompt '') 새로 받는다. 팝업은 사용자가 막 누른 직후에만 열리므로
 * 그때만 시도하고, 아니면(또는 실패하면) 계정은 지우지 않고 '다시 연결' 안내로 끝낸다(카드에 버튼이 뜬다).
 */
const webRenewing = new Map<string, Promise<string>>();

async function webTokenFor(account: StoredToken): Promise<string> {
  // 여러 기능이 한꺼번에 토큰을 찾아도 구글 창은 계정당 하나만 연다.
  const running = webRenewing.get(account.email);
  if (running) return running;
  const job = (async () => {
    // 방금 다른 기능이 새로 받아 둔 토큰이 있으면 그걸 쓴다(부르는 쪽이 옛 계정 정보를 들고 있을 수 있다).
    const latest = (await loadAccounts()).find((a) => a.email === account.email);
    if (latest && latest.accessToken !== account.accessToken && tokenFresh(latest, nowSec())) return latest.accessToken;
    const clientId = googleClientId();
    if (!clientId || !userJustActed()) throw new Error(WEB_EXPIRED(account.email));
    return renewWebToken(account, clientId);
  })().finally(() => webRenewing.delete(account.email));
  webRenewing.set(account.email, job);
  return job;
}

async function renewWebToken(account: StoredToken, clientId: string): Promise<string> {
  try {
    const r = await requestGisToken({ clientId, scopes: SCOPES, prompt: '', email: account.email, timeoutMs: 20_000 });
    const t = tokenFromGis(r, account.email, nowSec());
    await upsert({ ...t, scope: t.scope ?? account.scope });
    return t.accessToken;
  } catch {
    throw new Error(WEB_EXPIRED(account.email));
  }
}

/**
 * 웹: 구글 계정 연결(또는 email 을 주면 그 계정 다시 연결). 버튼을 누른 그 순간 불러야 팝업이 막히지 않는다.
 * 연결된 이메일을 돌려준다.
 */
export async function connectWeb(email?: string): Promise<string> {
  const clientId = googleClientId();
  if (!clientId) throw new Error('구글 웹 클라이언트 ID가 없어요. 먼저 붙여 넣어 주세요.');
  const r = await requestGisToken({ clientId, scopes: SCOPES, prompt: email ? '' : 'select_account consent', email });
  const t = tokenFromGis(r, '', nowSec());
  // 다시 연결하려던 계정과 다른 계정을 골랐으면 그 계정이 새로 추가된다.
  const mail = await emailForToken(t.accessToken);
  const prev = (await loadAccounts()).find((a) => a.email === mail);
  await upsert({ ...t, email: mail, scope: t.scope ?? prev?.scope });
  return mail;
}

/** 웹: 계정별로 지금 토큰이 살아 있는지(카드의 '다시 연결' 버튼용). */
export async function webAccountStatus(): Promise<{ email: string; expired: boolean }[]> {
  return (await loadAccounts()).map((a) => ({ email: a.email, expired: !tokenFresh(a, nowSec(), 60) }));
}

/** 구글 API 오류: 상태 코드와 이유(reason)를 함께 들고 다녀, 부르는 쪽이 계정을 바꿔 다시 시도할지 정할 수 있게. */
export class GoogleApiError extends Error {
  status: number;
  reasons: string[];
  constructor(message: string, status: number, reasons: string[]) {
    super(message);
    this.name = 'GoogleApiError';
    this.status = status;
    this.reasons = reasons;
  }
}

/** 주소로 어느 구글 기능인지(오류 문구용). */
function serviceOf(url: string): string {
  if (url.includes('/calendar/')) return '캘린더';
  if (url.includes('gmail.googleapis.com')) return 'Gmail';
  if (url.includes('sheets.googleapis.com')) return '시트';
  if (url.includes('/drive/')) return '드라이브';
  return '구글';
}

/**
 * 구글 오류 응답을 사장님이 바로 알아듣는 한 문장으로. 403이라도 이유가 다르면 고치는 법이 다르다:
 * 권한 체크 빠짐 → 다시 연결, 드라이브 꽉 참 → 파일 정리, 너무 잦은 요청 → 잠시 후.
 */
export function describeGoogleError(status: number, body: string, email: string, service: string): GoogleApiError {
  let message = '';
  const reasons: string[] = [];
  try {
    const j = JSON.parse(body) as {
      error?: { message?: string; status?: string; errors?: { reason?: string }[]; details?: { reason?: string }[] } | string;
      error_description?: string;
    };
    if (typeof j.error === 'string') {
      reasons.push(j.error);
      message = j.error_description ?? '';
    } else if (j.error) {
      message = j.error.message ?? '';
      for (const e of j.error.errors ?? []) if (e.reason) reasons.push(e.reason);
      for (const d of j.error.details ?? []) if (d.reason) reasons.push(d.reason);
      if (j.error.status) reasons.push(j.error.status);
    }
  } catch {
    message = body.slice(0, 160);
  }
  const has = (...r: string[]) => reasons.some((x) => r.includes(x.toLowerCase()));
  const who = email ? `${email} 계정` : '구글 계정';
  const err = (m: string) => new GoogleApiError(m, status, reasons);
  if (has('insufficientpermissions', 'access_token_scope_insufficient') || /insufficient authentication scopes/i.test(message)) {
    if (!has('insufficientpermissions', 'access_token_scope_insufficient')) reasons.push('insufficientPermissions');
    return err(`${who}에 ${service} 권한이 없어요. 설정 → 구글 연결에서 이 계정을 "해제"하고 다시 연결할 때, 구글 화면의 '${service}' 항목에 꼭 체크해 주세요.`);
  }
  if (has('storagequotaexceeded')) return err('구글 드라이브 용량이 가득 찼어요. 드라이브에서 필요 없는 파일(오래된 통화 녹음 등)을 지우거나 용량을 늘린 뒤 다시 해 주세요.');
  if (status === 429 || has('userratelimitexceeded', 'ratelimitexceeded', 'rate_limit_exceeded', 'resource_exhausted')) {
    return err(`구글이 잠깐 요청을 막았어요(너무 자주 요청). 몇 분 뒤 다시 해 주세요.`);
  }
  if (has('dailylimitexceeded', 'quotaexceeded')) return err(`오늘 구글 ${service} 사용 한도를 다 썼어요. 내일 다시 해 주세요.`);
  if (has('accessnotconfigured', 'service_disabled')) {
    // 구글 클라우드 프로젝트에서 그 API가 '사용 안 함'. 계정 권한·연결 문제가 아니다(다시 연결해도 안 고쳐짐).
    const link = /https:\/\/console\.(?:developers|cloud)\.google\.com\/apis\/[^\s"']+/.exec(message)?.[0];
    return err(
      `구글 클라우드에서 ${service} API가 '사용 안 함'으로 되어 있어서 못 읽었어요(계정 연결·체크 문제가 아니라 다시 연결해도 안 돼요). ` +
        `도로시 앱이 쓰는 구글 클라우드 프로젝트에서 ${service} API를 [사용]으로 켜면 몇 분 뒤 바로 돼요` +
        (link ? `: ${link}` : ': console.cloud.google.com → API 및 서비스 → 라이브러리에서 찾아 [사용].'),
    );
  }
  if (has('invalid_grant')) return err(`${who} 연결이 만료됐어요. 설정 → 구글 연결에서 다시 연결해 주세요.`);
  if (status === 401) return err(`${who} 로그인이 풀렸어요. 설정 → 구글 연결에서 다시 연결해 주세요.`);
  if (status === 403) return err(`${email ? `${email} 계정으로는` : '이 구글 계정으로는'} 이 ${service} 항목을 볼 권한이 없어요. 그 파일 주인 계정이 연결돼 있는지 확인해 주세요.`);
  if (status === 404) return err(`${service}에서 찾는 항목이 없어요(지워졌거나 다른 계정 것일 수 있어요).`);
  if (status >= 500) return err(`구글 ${service} 서버가 잠깐 불안정해요(${status}). 잠시 후 다시 해 주세요.`);
  return err(`구글 ${service} 오류 ${status}${message ? `: ${message.slice(0, 160)}` : ''}`);
}

async function api<T>(token: string, url: string, init: RequestInit = {}, reauthEmail = ''): Promise<T> {
  const call = (t: string) =>
    fetch(url, { ...init, headers: { Authorization: `Bearer ${t}`, 'Content-Type': 'application/json', ...init.headers } });
  let res = await call(token);
  // A token Google rejects (401) though our clock thinks it is fresh — force a new one and retry once.
  // (토큰을 쓴 그 계정을 새로 고친다 — 예전엔 늘 첫 계정을 새로 고쳐, 두 번째 계정은 계속 401이었다.)
  // 새 토큰을 못 받으면 구글의 답은 여전히 401(거절)이다 — 그 코드를 붙여 둔다(메일 보내기가 '안 나감'으로 읽게, #230).
  if (res.status === 401) {
    res = await call(
      await freshToken(reauthEmail, true).catch((e: unknown) => {
        throw Object.assign(e instanceof Error ? e : new Error(String(e)), { status: 401 });
      }),
    );
  }
  if (!res.ok) throw describeGoogleError(res.status, await res.text().catch(() => ''), reauthEmail, serviceOf(url));
  return res.json() as Promise<T>;
}

/** The token for an account email (blank = first account), optionally forcing a refresh (401 recovery). */
async function freshToken(email: string, force = false): Promise<string> {
  const accounts = await loadAccounts();
  const account = accounts.find((a) => a.email === email) ?? accounts[0];
  if (!account) throw new Error('Google 계정이 연결되어 있지 않아요. 설정에서 연결해 주세요.');
  return accessTokenFor(account, force);
}

export type AccountFailure = { email: string; error: string };

/**
 * 연결된 모든 계정에서 `fn`을 돌려 결과를 합친다. 실패한 계정은 failed에 따로 적는다(예전처럼 '없음'으로
 * 삼키지 않는다 — 그러면 도로시가 "오늘 일정 없어요"라고 잘못 말한다). 모든 계정이 실패하면 throw.
 */
async function perAccount<T>(fn: (account: StoredToken, token: string) => Promise<T[]>): Promise<{ data: T[]; failed: AccountFailure[] }> {
  const accounts = await loadAccounts();
  const results = await Promise.all(
    accounts.map(async (a) => {
      try {
        return { data: await fn(a, await accessTokenFor(a)) };
      } catch (e) {
        return { data: [] as T[], failed: { email: a.email, error: e instanceof Error ? e.message : String(e) } };
      }
    }),
  );
  const failed = results.map((r) => r.failed).filter((f): f is AccountFailure => !!f);
  if (accounts.length && failed.length === accounts.length) {
    throw new Error(failed.length === 1 ? failed[0].error : failed.map((f) => `${f.email}: ${f.error}`).join(' / '));
  }
  return { data: results.flatMap((r) => r.data), failed };
}

/** 일부 계정만 실패했을 때 도구 결과 끝에 붙일 경고(없으면 ''). */
export function failureNote(failed: AccountFailure[]): string {
  return failed.map((f) => `⚠️ ${f.email} 불러오기 실패: ${f.error}`).join('\n');
}

/** Splits an id tagged as `email|~|realId` back into the account and the raw Google id. */
function routeId(id: string): { email: string; realId: string } {
  const i = id.indexOf(SEP);
  return i === -1 ? { email: '', realId: id } : { email: id.slice(0, i), realId: id.slice(i + SEP.length) };
}

/** The token for a specific account email, falling back to the first connected account. */
async function tokenForEmail(email: string): Promise<string> {
  return freshToken(email);
}

// ---------- Calendar ----------

// The owner lives/works on Philippine time; his Google calendar's own default is Europe/London,
// which made event times read wrong. Pin all calendar reads/writes to Manila so times are
// consistent regardless of the calendar's or the phone's timezone setting.
export const BIZ_TIMEZONE = 'Asia/Manila';

export type CalendarEvent = {
  id: string;
  title: string;
  start: string;
  end: string;
  allDay: boolean;
  location?: string;
  description?: string;
  /** Which connected Google account this event belongs to. */
  account?: string;
};

type RawEvent = {
  id: string;
  summary?: string;
  location?: string;
  description?: string;
  start: { dateTime?: string; date?: string };
  end: { dateTime?: string; date?: string };
};

const CAL = 'https://www.googleapis.com/calendar/v3/calendars/primary/events';

/** Events from every connected account, merged and sorted by start time. 모든 계정이 실패하면 throw. */
export async function listEvents(timeMin: Date, timeMax: Date, max = 50): Promise<CalendarEvent[]> {
  return (await listEventsDetailed(timeMin, timeMax, max)).events;
}

/** listEvents와 같되, 일부 계정이 실패했으면 failed로 함께 알려 준다. */
export async function listEventsDetailed(timeMin: Date, timeMax: Date, max = 50): Promise<{ events: CalendarEvent[]; failed: AccountFailure[] }> {
  const params = new URLSearchParams({
    timeMin: timeMin.toISOString(),
    timeMax: timeMax.toISOString(),
    singleEvents: 'true',
    orderBy: 'startTime',
    maxResults: String(max),
    timeZone: BIZ_TIMEZONE,
  });
  const { data: events, failed } = await perAccount(async (a, token) => {
    const data = await api<{ items?: RawEvent[] }>(token, `${CAL}?${params}`, {}, a.email);
    return (data.items ?? []).map((e) => ({
      id: `${a.email}${SEP}${e.id}`,
      title: e.summary ?? '(제목 없음)',
      start: e.start.dateTime ?? e.start.date ?? '',
      end: e.end.dateTime ?? e.end.date ?? '',
      allDay: !e.start.dateTime,
      location: e.location,
      description: e.description?.slice(0, 500),
      account: a.email,
    }));
  });
  return { events: events.sort((x, y) => x.start.localeCompare(y.start)).slice(0, max), failed };
}

/** Creates an event. `account` picks the calendar; without it, the first connected account is used. */
export async function createEvent(input: { title: string; start: string; end: string; location?: string; description?: string; account?: string }) {
  const timeZone = BIZ_TIMEZONE;
  const token = await tokenForEmail(input.account ?? '');
  const e = await api<RawEvent & { htmlLink: string }>(token, CAL, {
    method: 'POST',
    body: JSON.stringify({
      summary: input.title,
      location: input.location,
      description: input.description,
      start: { dateTime: input.start, timeZone },
      end: { dateTime: input.end, timeZone },
    }),
  });
  return { id: e.id, link: e.htmlLink };
}

// ---------- Gmail ----------

const GMAIL = 'https://gmail.googleapis.com/gmail/v1/users/me';

export type MailSummary = { id: string; threadId: string; from: string; subject: string; date: string; snippet: string; unread: boolean; account?: string; /** 받는 사람(보낸 메일함에서 '받을 것' 찾기용). */ to?: string };

type RawPart = { mimeType: string; filename?: string; body?: { data?: string; attachmentId?: string; size?: number }; parts?: RawPart[]; headers?: { name: string; value: string }[] };

export type MailAttachment = { attachment_id: string; name: string; mimeType: string; size: number };

/** 메일 속 첨부(파일 이름이 있는 부분). */
export function listAttachments(part: RawPart, out: MailAttachment[] = []): MailAttachment[] {
  if (part.filename && part.body?.attachmentId) out.push({ attachment_id: part.body.attachmentId, name: part.filename, mimeType: part.mimeType, size: part.body.size ?? 0 });
  for (const p of part.parts ?? []) listAttachments(p, out);
  return out;
}
type RawMessage = { id: string; threadId: string; snippet: string; labelIds?: string[]; payload: RawPart };

const header = (m: RawMessage, name: string) => m.payload.headers?.find((h) => h.name.toLowerCase() === name.toLowerCase())?.value ?? '';

function decodeEntities(s: string) {
  return s.replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
}

/** Searches every connected account, newest first. Ids are tagged with the account so readMail/createDraft can route back. 모든 계정이 실패하면 throw. */
export async function searchMail(query: string, max = 10): Promise<MailSummary[]> {
  return (await searchMailDetailed(query, max)).mails;
}

/** searchMail과 같되, 일부 계정이 실패했으면 failed로 함께 알려 준다. */
export async function searchMailDetailed(query: string, max = 10): Promise<{ mails: MailSummary[]; failed: AccountFailure[] }> {
  const fields = new URLSearchParams({ format: 'metadata' });
  for (const h of ['From', 'To', 'Subject', 'Date']) fields.append('metadataHeaders', h);
  const { data: mails, failed } = await perAccount(async (a, token) => {
    const list = await api<{ messages?: { id: string }[] }>(token, `${GMAIL}/messages?${new URLSearchParams({ q: query, maxResults: String(max) })}`, {}, a.email);
    return Promise.all(
      (list.messages ?? []).map(async ({ id }) => {
        const m = await api<RawMessage>(token, `${GMAIL}/messages/${id}?${fields}`, {}, a.email);
        return {
          id: `${a.email}${SEP}${m.id}`,
          threadId: `${a.email}${SEP}${m.threadId}`,
          from: header(m, 'From'),
          to: header(m, 'To'),
          subject: header(m, 'Subject'),
          date: header(m, 'Date'),
          snippet: decodeEntities(m.snippet),
          unread: m.labelIds?.includes('UNREAD') ?? false,
          account: a.email,
        };
      }),
    );
  });
  return { mails: mails.sort((x, y) => (Date.parse(y.date) || 0) - (Date.parse(x.date) || 0)), failed };
}

function base64UrlToBytes(data: string): Uint8Array {
  const bin = atob(data.replace(/-/g, '+').replace(/_/g, '/'));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

function utf8Decode(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; ) {
    const b = bytes[i];
    const len = b < 0x80 ? 1 : b < 0xe0 ? 2 : b < 0xf0 ? 3 : 4;
    let cp = len === 1 ? b : b & (0xff >> (len + 1));
    for (let k = 1; k < len; k++) cp = (cp << 6) | (bytes[i + k] & 0x3f);
    out += String.fromCodePoint(cp);
    i += len;
  }
  return out;
}

function findBody(part: RawPart, mime: string): string | undefined {
  if (part.mimeType === mime && part.body?.data) return utf8Decode(base64UrlToBytes(part.body.data));
  for (const p of part.parts ?? []) {
    const found = findBody(p, mime);
    if (found) return found;
  }
  return undefined;
}

export async function readMail(id: string): Promise<MailSummary & { body: string; attachments: MailAttachment[] }> {
  const { email, realId } = routeId(id);
  const token = await tokenForEmail(email);
  const m = await api<RawMessage>(token, `${GMAIL}/messages/${realId}?format=full`, {}, email);
  const html = findBody(m.payload, 'text/html');
  const text =
    findBody(m.payload, 'text/plain') ??
    (html ? decodeEntities(html.replace(/<style[\s\S]*?<\/style>/gi, '').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ') : m.snippet);
  return {
    id: `${email}${SEP}${m.id}`,
    threadId: `${email}${SEP}${m.threadId}`,
    from: header(m, 'From'),
    subject: header(m, 'Subject'),
    date: header(m, 'Date'),
    snippet: decodeEntities(m.snippet),
    unread: m.labelIds?.includes('UNREAD') ?? false,
    account: email || undefined,
    body: text.slice(0, 8000),
    attachments: listAttachments(m.payload),
  };
}

/** 메일 첨부 하나를 받아 base64(표준)로. 메일 id는 readMail의 id 그대로. */
export async function readAttachment(messageId: string, attachmentId: string): Promise<string> {
  const { email, realId } = routeId(messageId);
  const token = await tokenForEmail(email);
  const a = await api<{ data?: string; size?: number }>(token, `${GMAIL}/messages/${realId}/attachments/${encodeURIComponent(attachmentId)}`, {}, email);
  if (!a.data) throw new Error('첨부 파일 내용을 받지 못했어요.');
  const b64 = a.data.replace(/-/g, '+').replace(/_/g, '/');
  return b64 + '='.repeat((4 - (b64.length % 4)) % 4);
}

/**
 * 메일 보내기 규칙(mailSend.ts)이 쓰는 실제 통신: 계정 목록, 원래 대화의 머리글 읽기, 한 통 보내기.
 * 토큰은 늘 그 계정 것만 쓴다(계정이 없으면 첫 계정으로 돌리는 freshToken 의 기본 동작을 여기서는 쓰지 않는다).
 */
async function tokenForExactly(email: string): Promise<string> {
  const account = (await loadAccounts()).find((a) => a.email === email);
  if (!account) throw new Error(`${email} 계정이 연결되어 있지 않아요. 설정 → 구글 연결에서 연결해 주세요.`);
  return accessTokenFor(account);
}
const gmailDeps: MailDeps = {
  accounts: connectedEmails,
  thread: async (email, threadId) => {
    const q = new URLSearchParams({ format: 'metadata' });
    for (const h of ['Message-ID', 'References', 'Subject', 'From', 'To', 'Cc', 'Reply-To']) q.append('metadataHeaders', h);
    const t = await api<{ messages?: { id: string; labelIds?: string[]; payload?: RawPart }[] }>(await tokenForExactly(email), `${GMAIL}/threads/${encodeURIComponent(threadId)}?${q}`, {}, email);
    return (t.messages ?? []).map((m) => ({ id: m.id, labelIds: m.labelIds, headers: m.payload?.headers }));
  },
  token: tokenForExactly,
  post: async (email, token, payload) =>
    api<{ id?: string; threadId?: string }>(token, `${GMAIL}/messages/send`, { method: 'POST', body: JSON.stringify(payload) }, email),
};

/** 카드를 띄우기 전에: 어느 계정으로, 새 메일인지 답장인지(답장이면 원래 제목·낯선 받는 사람). 보내지 않는다. */
export function planMailSend(input: { to: string; subject: string; threadId?: string; from?: string }): Promise<MailPlan> {
  return planMail(input, gmailDeps);
}

/**
 * Saves a draft in Gmail; Dorothy never sends mail on her own, so the user reviews and sends it.
 * A reply (thread_id from searchMail/readMail) is drafted in that message's account; a brand-new
 * mail uses the first connected account.
 */
export async function createDraft(input: { to: string; subject: string; body: string; threadId?: string }) {
  const plan = await planMail(input, gmailDeps);
  const raw = buildRawMail({ to: input.to, subject: plan.subject, body: input.body, inReplyTo: plan.inReplyTo, references: plan.references });
  const draft = await api<{ id: string }>(await tokenForExactly(plan.from), `${GMAIL}/drafts`, {
    method: 'POST',
    body: JSON.stringify({ message: { raw: toBase64Url(raw), threadId: plan.threadId } }),
  }, plan.from);
  return { id: draft.id };
}

/**
 * Actually sends an email. Only call after the user has clearly confirmed sending.
 * 답장(threadId)은 그 메일의 계정에서 답장 머리글을 붙여 보내고, 어디로 갔는지(where)를 Gmail 답에서 읽어 돌려준다.
 * 못 보냈으면 MailSendError(sent: 'no' = 안 나감 · 'unknown' = 나갔는지 모름). 한 번만 요청하고 다시 시도하지 않는다.
 */
export async function sendMail(input: { to: string; subject: string; body: string; threadId?: string; from?: string }): Promise<MailSent> {
  return sendPlannedMail(input, gmailDeps);
}

/** Deletes an event Dorothy just created (the chat's ↩ 되돌리기). Same account as createEvent's default. */
export async function deleteEvent(id: string, account = ''): Promise<void> {
  // createEvent와 같은 계정(account가 비면 첫 계정). 'email|~|id' 꼴이면 그 계정으로.
  const routed = routeId(id);
  const email = routed.email || account;
  const del = async (force: boolean) =>
    fetch(`${CAL}/${encodeURIComponent(routed.realId)}`, { method: 'DELETE', headers: { Authorization: `Bearer ${await freshToken(email, force)}` } });
  let res = await del(false);
  if (res.status === 401) res = await del(true); // 시계로는 안 지났는데 구글이 거절한 토큰: 새로 받아 한 번 더
  // 404/410: already gone, which is what was wanted.
  if (!res.ok && res.status !== 404 && res.status !== 410) throw describeGoogleError(res.status, await res.text().catch(() => ''), email, '캘린더');
}

// ---------- Drive (통화 녹음·백업) ----------
const DRIVE = 'https://www.googleapis.com/drive/v3';
const DRIVE_UPLOAD = 'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,size,name';
const DRIVE_ACCOUNT_KEY = 'dorothy.driveAccount';

/** 사장님이 백업 카드에서 고른 드라이브 계정('' = 자동). */
export async function chosenDriveAccount(): Promise<string> {
  return (await AsyncStorage.getItem(DRIVE_ACCOUNT_KEY).catch(() => null)) ?? '';
}

/** 백업·녹음에 쓸 드라이브 계정을 고른다('' = 자동: 드라이브 권한이 있는 첫 계정). */
export async function setDriveAccount(email: string): Promise<void> {
  if (email) await AsyncStorage.setItem(DRIVE_ACCOUNT_KEY, email);
  else await AsyncStorage.removeItem(DRIVE_ACCOUNT_KEY);
}

/**
 * 드라이브에 쓸 계정: 고른 계정이 있고 드라이브 권한이 있으면 그것, 아니면 드라이브 권한(drive.file)이 있는
 * 첫 계정. 예전엔 무조건 첫 계정을 써서, 첫 계정이 드라이브 권한 없는 계정이면 다시 연결해도 계속 403이었다.
 * 권한 정보를 끝내 모르는 옛 계정은 마지막 후보로 쓴다. 쓸 계정이 없으면 이유를 담아 throw.
 */
export async function driveAccountEmail(): Promise<string> {
  const accounts = await loadAccounts();
  if (!accounts.length) throw new Error('구글 계정이 연결되어 있지 않아요. 설정 → 구글 연결에서 연결해 주세요.');
  const chosen = await chosenDriveAccount();
  const order = [...accounts.filter((a) => a.email === chosen), ...accounts.filter((a) => a.email !== chosen)];
  let unknown = '';
  for (const a of order) {
    const scope = await scopesOf(a);
    if (scope === undefined) {
      unknown = unknown || a.email;
      continue;
    }
    if (hasScopeIn(scope, DRIVE_SCOPE)) return a.email;
  }
  if (unknown) return unknown;
  throw new Error("드라이브 권한이 있는 구글 계정이 없어요. 설정 → 구글 연결에서 계정을 \"해제\" 후 다시 연결하고, 구글 화면의 '드라이브' 항목에 꼭 체크해 주세요.");
}

/** 드라이브 권한이 있는(또는 있을 수 있는) 계정들 — 복구할 때 백업을 찾아볼 순서. */
async function driveCandidates(): Promise<string[]> {
  const out: string[] = [];
  const first = await driveAccountEmail().catch(() => '');
  if (first) out.push(first);
  for (const a of await loadAccounts()) {
    if (out.includes(a.email)) continue;
    const scope = await scopesOf(a);
    if (scope === undefined || hasScopeIn(scope, DRIVE_SCOPE)) out.push(a.email);
  }
  return out;
}

/** 드라이브를 쓸 수 있는 계정이 있는지. */
export async function driveReady(): Promise<boolean> {
  return !!(await driveAccountEmail().catch(() => ''));
}

const folderCache: Record<string, string> = {};

/** 이 앱이 만든 폴더를 이름으로 찾는다(없으면 ''). 만들지는 않는다. */
export async function findDriveFolder(name: string, email?: string): Promise<string> {
  const who = email ?? (await driveAccountEmail());
  const key = `${who}|${name}`;
  if (folderCache[key]) return folderCache[key];
  const token = await tokenForEmail(who);
  const q = encodeURIComponent(`name='${name.replace(/'/g, "\\'")}' and mimeType='application/vnd.google-apps.folder' and trashed=false`);
  const found = await api<{ files: { id: string }[] }>(token, `${DRIVE}/files?q=${q}&spaces=drive&fields=files(id)&orderBy=createdTime`, {}, who);
  const id = found.files?.[0]?.id ?? '';
  if (id) folderCache[key] = id;
  return id;
}

/** Finds (or creates) a Drive folder of the given name that this app owns, returning its id. */
export async function ensureDriveFolder(name: string, email?: string): Promise<string> {
  const who = email ?? (await driveAccountEmail());
  const existing = await findDriveFolder(name, who);
  if (existing) return existing;
  const token = await tokenForEmail(who);
  const created = await api<{ id: string }>(token, `${DRIVE}/files?fields=id`, {
    method: 'POST',
    body: JSON.stringify({ name, mimeType: 'application/vnd.google-apps.folder' }),
  }, who);
  return (folderCache[`${who}|${name}`] = created.id);
}

/**
 * Uploads one file (given as base64) into a Drive folder via a multipart/related request.
 * Returns the new file's id and the byte size Drive stored, so the caller can verify before
 * deleting the local original.
 */
export async function uploadToDrive(input: {
  folderId: string;
  name: string;
  mimeType: string;
  base64: string;
  /** 어느 계정 드라이브에(없으면 드라이브 계정). */
  email?: string;
}): Promise<{ id: string; size: number; name: string }> {
  const who = input.email ?? (await driveAccountEmail());
  const boundary = 'dorothy-' + Math.random().toString(36).slice(2);
  const metadata = { name: input.name, parents: [input.folderId] };
  const body =
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n` +
    `--${boundary}\r\nContent-Type: ${input.mimeType}\r\nContent-Transfer-Encoding: base64\r\n\r\n${input.base64}\r\n` +
    `--${boundary}--`;
  const send = (t: string) =>
    fetch(DRIVE_UPLOAD, {
      method: 'POST',
      headers: { Authorization: `Bearer ${t}`, 'Content-Type': `multipart/related; boundary=${boundary}` },
      body,
    });
  let res = await send(await tokenForEmail(who));
  // Token rejected mid-backup (e.g. expired after an earlier file) → refresh once and retry.
  if (res.status === 401) res = await send(await freshToken(who, true));
  const text = await res.text();
  if (!res.ok) throw describeGoogleError(res.status, text, who, '드라이브');
  const json = JSON.parse(text) as { id: string; size?: string; name: string };
  return { id: json.id, size: Number(json.size ?? 0), name: json.name };
}

/**
 * 휴대폰 안 파일을 드라이브에 그대로 올린다(내용을 JS 메모리에 올리지 않고 파일에서 바로 보냄 — 큰 파일용).
 * existingId가 있으면 그 파일 내용을 바꾸고, 없으면 폴더에 새로 만든다. 구글 '재개 가능 업로드' 방식.
 */
export async function uploadFileUriToDrive(input: { folderId: string; name: string; mimeType: string; uri: string; existingId?: string; email?: string }): Promise<{ id: string; size: number }> {
  const who = input.email ?? (await driveAccountEmail());
  const start = (t: string) =>
    fetch(
      input.existingId
        ? `https://www.googleapis.com/upload/drive/v3/files/${input.existingId}?uploadType=resumable&fields=id,size`
        : 'https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id,size',
      {
        method: input.existingId ? 'PATCH' : 'POST',
        headers: { Authorization: `Bearer ${t}`, 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Type': input.mimeType },
        body: JSON.stringify(input.existingId ? {} : { name: input.name, parents: [input.folderId] }),
      },
    );
  let res = await start(await tokenForEmail(who));
  if (res.status === 401) res = await start(await freshToken(who, true));
  if (!res.ok) throw describeGoogleError(res.status, await res.text().catch(() => ''), who, '드라이브');
  const session = res.headers.get('location') || res.headers.get('Location');
  if (!session) throw new Error('드라이브 업로드를 시작하지 못했어요. 잠시 후 다시 해 주세요.');
  const up = await FileSystem.uploadAsync(session, input.uri, {
    httpMethod: 'PUT',
    uploadType: FileSystem.FileSystemUploadType.BINARY_CONTENT,
    headers: { 'Content-Type': input.mimeType },
  });
  if (up.status < 200 || up.status >= 300) throw describeGoogleError(up.status, up.body ?? '', who, '드라이브');
  const json = JSON.parse(up.body || '{}') as { id?: string; size?: string };
  return { id: json.id ?? input.existingId ?? '', size: Number(json.size ?? 0) };
}

export type DriveFile = { id: string; name: string; size: number; mimeType: string; createdTime?: string };

/**
 * 폴더 안 파일 목록(이 앱이 만든 것만 보임). 이름 일부·형식으로 거르고, 정렬·개수를 정할 수 있다.
 * 백업 찾기: nameContains 'dorothy-backup-', mimeType 'application/json', orderBy 'name desc', max 1.
 */
export async function listDriveFiles(
  folderId: string,
  opts: { nameContains?: string; mimeType?: string; orderBy?: string; max?: number; email?: string } = {},
): Promise<DriveFile[]> {
  const who = opts.email ?? (await driveAccountEmail());
  const token = await tokenForEmail(who);
  const esc = (v: string) => v.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
  const parts = [`'${esc(folderId)}' in parents`, 'trashed=false'];
  if (opts.nameContains) parts.push(`name contains '${esc(opts.nameContains)}'`);
  if (opts.mimeType) parts.push(`mimeType='${esc(opts.mimeType)}'`);
  const max = opts.max ?? 1000;
  const out: DriveFile[] = [];
  let pageToken = '';
  do {
    const params = new URLSearchParams({
      q: parts.join(' and '),
      spaces: 'drive',
      fields: 'nextPageToken,files(id,name,size,mimeType,createdTime)',
      pageSize: String(Math.min(Math.max(max - out.length, 1), 200)),
    });
    if (opts.orderBy) params.set('orderBy', opts.orderBy);
    if (pageToken) params.set('pageToken', pageToken);
    const data = await api<{ nextPageToken?: string; files?: { id: string; name: string; size?: string; mimeType: string; createdTime?: string }[] }>(
      token,
      `${DRIVE}/files?${params}`,
      {},
      who,
    );
    for (const f of data.files ?? []) out.push({ id: f.id, name: f.name, size: Number(f.size ?? 0), mimeType: f.mimeType, createdTime: f.createdTime });
    pageToken = data.nextPageToken ?? '';
  } while (pageToken && out.length < max);
  return out.slice(0, max);
}

/**
 * Lists audio files inside a Drive folder the app owns (drive.file sees files the app created), 최근에 올린 것부터.
 * isSeen·stopAfterUnseen을 주면, 아직 처리 안 한 파일이 그만큼 모이는 대로 목록 받기를 멈춘다
 * (녹음이 수천 개여도 매번 전부 훑지 않게).
 */
export async function listDriveFolderAudio(
  folderId: string,
  opts: { isSeen?: (f: DriveFile) => boolean; stopAfterUnseen?: number; email?: string } = {},
): Promise<DriveFile[]> {
  const who = opts.email ?? (await driveAccountEmail());
  const token = await tokenForEmail(who);
  const q = encodeURIComponent(`'${folderId}' in parents and trashed=false and mimeType contains 'audio/'`);
  const out: DriveFile[] = [];
  let unseen = 0;
  let pageToken = '';
  do {
    const url = `${DRIVE}/files?q=${q}&spaces=drive&orderBy=createdTime%20desc&fields=nextPageToken,files(id,name,size,mimeType,createdTime)&pageSize=200${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ''}`;
    const data = await api<{ nextPageToken?: string; files?: { id: string; name: string; size?: string; mimeType: string; createdTime?: string }[] }>(token, url, {}, who);
    for (const f of data.files ?? []) {
      const file: DriveFile = { id: f.id, name: f.name, size: Number(f.size ?? 0), mimeType: f.mimeType, createdTime: f.createdTime };
      out.push(file);
      if (opts.isSeen && !opts.isSeen(file)) unseen++;
    }
    pageToken = data.nextPageToken ?? '';
    if (opts.stopAfterUnseen && unseen >= opts.stopAfterUnseen) break;
  } while (pageToken);
  return out;
}

/** 백업 복구용: 드라이브 권한이 있는 계정마다 폴더에서 이름이 가장 '최근'인 파일을 찾아, 그중 가장 최근 것. */
export async function newestDriveFileAcrossAccounts(
  folderName: string,
  opts: { nameContains: string; mimeType: string },
): Promise<{ id: string; name: string; email: string } | null> {
  let best: { id: string; name: string; email: string } | null = null;
  let lastErr: unknown = null;
  for (const email of await driveCandidates()) {
    try {
      const folderId = await findDriveFolder(folderName, email);
      if (!folderId) continue;
      const [f] = await listDriveFiles(folderId, { ...opts, orderBy: 'name desc', max: 1, email });
      if (f && (!best || f.name.localeCompare(best.name) > 0)) best = { id: f.id, name: f.name, email };
    } catch (e) {
      lastErr = e;
    }
  }
  if (!best && lastErr) throw lastErr;
  return best;
}

async function downloadTo(fileId: string, dest: string, email?: string): Promise<void> {
  const who = email ?? (await driveAccountEmail());
  const dl = (t: string) =>
    FileSystem.downloadAsync(`${DRIVE}/files/${fileId}?alt=media`, dest, { headers: { Authorization: `Bearer ${t}` } });
  let r = await dl(await tokenForEmail(who));
  if (r.status === 401) r = await dl(await freshToken(who, true)); // refresh once and retry
  if (r.status !== 200) {
    const body = await FileSystem.readAsStringAsync(dest).catch(() => '');
    await FileSystem.deleteAsync(dest, { idempotent: true }).catch(() => {});
    throw describeGoogleError(r.status, body.slice(0, 2000), who, '드라이브');
  }
}

/** Downloads a Drive file to a temp path and returns its base64 (used to feed audio to Gemini). */
export async function downloadDriveFileBase64(fileId: string, email?: string): Promise<string> {
  const dest = `${FileSystem.cacheDirectory}drive-dl.tmp`;
  await downloadTo(fileId, dest, email);
  const b64 = await FileSystem.readAsStringAsync(dest, { encoding: FileSystem.EncodingType.Base64 });
  await FileSystem.deleteAsync(dest, { idempotent: true }).catch(() => {});
  return b64;
}

/** 드라이브 파일 하나를 base64로(Leo-Brain의 엑셀 읽기). 받는 자리를 파일마다 따로 둬 동시에 받아도 섞이지 않는다. */
export async function driveReadBase64(email: string, fileId: string): Promise<string> {
  const dest = `${FileSystem.cacheDirectory}drive-read-${fileId.replace(/[^\w-]/g, '')}-${Date.now()}.tmp`;
  await downloadTo(fileId, dest, email);
  try {
    return await FileSystem.readAsStringAsync(dest, { encoding: FileSystem.EncodingType.Base64 });
  } finally {
    await FileSystem.deleteAsync(dest, { idempotent: true }).catch(() => {});
  }
}

/**
 * Downloads a Drive file to a temp path and returns its local URI (caller deletes it when done).
 * Used to transcribe a Drive recording on-device without keeping it on the phone.
 */
export async function downloadDriveFileToTemp(fileId: string, ext = 'm4a', email?: string): Promise<string> {
  const dest = `${FileSystem.cacheDirectory}drive-rec.${ext}`;
  await downloadTo(fileId, dest, email);
  return dest;
}

// ---------- Drive: Leo-Brain(사장님 위키) 읽기·쓰기 ----------

/** 드라이브 전체 권한(BRAIN_SCOPE)이 있는 계정들. 고른 드라이브 계정이 먼저. 권한을 모르는 옛 계정은 뺀다. */
export async function brainAccountEmails(): Promise<string[]> {
  const accounts = await loadAccounts();
  const chosen = await chosenDriveAccount();
  const order = [...accounts.filter((a) => a.email === chosen), ...accounts.filter((a) => a.email !== chosen)];
  const out: string[] = [];
  for (const a of order) {
    const scope = await scopesOf(a);
    // 권한을 못 읽었을 때(tokeninfo 일시 실패)도 일단 켠다: 실제로 없으면 brain 도구가 켜는 법을 말해 준다.
    if (scope === undefined || scope.split(/\s+/).includes(BRAIN_SCOPE)) out.push(a.email);
  }
  return out;
}

export type DriveEntry = { id: string; name: string; mimeType: string; modifiedTime?: string; parents?: string[] };
export const FOLDER_MIME = 'application/vnd.google-apps.folder';

/** 드라이브 파일 검색(q = Drive 검색식). 휴지통 것은 뺀다. 최대 max개. */
export async function driveQuery(email: string, q: string, max = 200): Promise<DriveEntry[]> {
  const token = await tokenForEmail(email);
  const out: DriveEntry[] = [];
  let pageToken = '';
  do {
    const params = new URLSearchParams({
      q: `(${q}) and trashed=false`,
      spaces: 'drive',
      fields: 'nextPageToken,files(id,name,mimeType,modifiedTime,parents)',
      pageSize: String(Math.min(Math.max(max - out.length, 1), 200)),
      supportsAllDrives: 'true',
      includeItemsFromAllDrives: 'true',
    });
    if (pageToken) params.set('pageToken', pageToken);
    const data = await api<{ nextPageToken?: string; files?: DriveEntry[] }>(token, `${DRIVE}/files?${params}`, {}, email);
    out.push(...(data.files ?? []));
    pageToken = data.nextPageToken ?? '';
  } while (pageToken && out.length < max);
  return out.slice(0, max);
}

/** 드라이브 글 파일(.md) 내용을 글자로. */
export async function driveReadText(email: string, fileId: string): Promise<string> {
  const get = (t: string) => fetch(`${DRIVE}/files/${encodeURIComponent(fileId)}?alt=media&supportsAllDrives=true`, { headers: { Authorization: `Bearer ${t}` } });
  let res = await get(await tokenForEmail(email));
  if (res.status === 401) res = await get(await freshToken(email, true));
  const text = await res.text();
  if (!res.ok) throw describeGoogleError(res.status, text.slice(0, 2000), email, '드라이브');
  return text;
}

/** 드라이브 글 파일 내용을 통째로 바꾼다(같은 파일 id, 버전 기록은 드라이브가 남긴다). */
export async function driveWriteText(email: string, fileId: string, text: string): Promise<void> {
  const put = (t: string) =>
    fetch(`https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(fileId)}?uploadType=media&supportsAllDrives=true&fields=id`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${t}`, 'Content-Type': 'text/markdown; charset=UTF-8' },
      body: text,
    });
  let res = await put(await tokenForEmail(email));
  if (res.status === 401) res = await put(await freshToken(email, true));
  if (!res.ok) throw describeGoogleError(res.status, (await res.text().catch(() => '')).slice(0, 2000), email, '드라이브');
}

/** 폴더 안에 새 폴더를 만든다. 새 폴더 id를 돌려준다. */
export async function driveCreateFolder(email: string, parentId: string, name: string): Promise<string> {
  const send = (t: string) =>
    fetch('https://www.googleapis.com/drive/v3/files?supportsAllDrives=true&fields=id', {
      method: 'POST',
      headers: { Authorization: `Bearer ${t}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, parents: [parentId], mimeType: FOLDER_MIME }),
    });
  let res = await send(await tokenForEmail(email));
  if (res.status === 401) res = await send(await freshToken(email, true));
  const out = await res.text();
  if (!res.ok) throw describeGoogleError(res.status, out.slice(0, 2000), email, '드라이브');
  return (JSON.parse(out) as { id: string }).id;
}

/** 폴더 안에 새 글 파일(.md)을 만든다. 새 파일 id를 돌려준다. */
export async function driveCreateText(email: string, parentId: string, name: string, text: string): Promise<string> {
  const boundary = 'dorothy-' + Math.random().toString(36).slice(2);
  const metadata = { name, parents: [parentId], mimeType: 'text/markdown' };
  const body =
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n` +
    `--${boundary}\r\nContent-Type: text/markdown; charset=UTF-8\r\n\r\n${text}\r\n` +
    `--${boundary}--`;
  const send = (t: string) =>
    fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&supportsAllDrives=true&fields=id', {
      method: 'POST',
      headers: { Authorization: `Bearer ${t}`, 'Content-Type': `multipart/related; boundary=${boundary}` },
      body,
    });
  let res = await send(await tokenForEmail(email));
  if (res.status === 401) res = await send(await freshToken(email, true));
  const out = await res.text();
  if (!res.ok) throw describeGoogleError(res.status, out.slice(0, 2000), email, '드라이브');
  return (JSON.parse(out) as { id: string }).id;
}

const DOC_MIME = 'application/vnd.google-apps.document';
const SHEET_MIME = 'application/vnd.google-apps.spreadsheet';
/** 구글 문서로 바꿔(사본) 글을 뽑는 파일 형식: PDF·워드. */
const TO_DOC = new Set(['application/pdf', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'application/msword']);
/** 구글 시트로 바꿔(사본) CSV를 뽑는 형식: 엑셀. */
const TO_SHEET = new Set(['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'application/vnd.ms-excel']);

/** 드라이브 요청 하나(401이면 토큰을 새로 받아 한 번 더). 실패면 오류를 던진다. */
async function driveFetch(email: string, url: string, init: RequestInit = {}): Promise<Response> {
  const send = (t: string) => fetch(url, { ...init, headers: { Authorization: `Bearer ${t}`, ...init.headers } });
  let res = await send(await tokenForEmail(email));
  if (res.status === 401) res = await send(await freshToken(email, true));
  if (!res.ok) throw describeGoogleError(res.status, (await res.text().catch(() => '')).slice(0, 2000), email, '드라이브');
  return res;
}

/** 구글 문서·시트 내보내기. 문서는 표가 살아 있는 마크다운을 먼저, 안 되면 일반 글. */
async function exportGoogleFile(email: string, fileId: string, mimeType: string): Promise<string> {
  const url = (as: string) => `${DRIVE}/files/${encodeURIComponent(fileId)}/export?mimeType=${encodeURIComponent(as)}&supportsAllDrives=true`;
  if (mimeType === SHEET_MIME) return (await driveFetch(email, url('text/csv'))).text();
  try {
    return await (await driveFetch(email, url('text/markdown'))).text();
  } catch (e) {
    if (!(e instanceof GoogleApiError) || e.status !== 400) throw e;
    return (await driveFetch(email, url('text/plain'))).text();
  }
}

/**
 * 드라이브 파일을 글로 읽는다(kf-project 자동 위키용). 구글 문서 → 마크다운(안 되면 일반 글), 구글 시트 → 첫 시트 CSV,
 * PDF·워드·엑셀 → 잠깐 구글 문서·시트 사본으로 바꿔 읽고 사본은 휴지통에, 글 파일(.md·.txt·.csv) → 그대로.
 */
export async function driveExportText(email: string, fileId: string, mimeType: string, name = ''): Promise<string> {
  if (mimeType === DOC_MIME || mimeType === SHEET_MIME) return exportGoogleFile(email, fileId, mimeType);
  const toDoc = TO_DOC.has(mimeType);
  if (toDoc || TO_SHEET.has(mimeType)) {
    const target = toDoc ? DOC_MIME : SHEET_MIME;
    const res = await driveFetch(email, `${DRIVE}/files/${encodeURIComponent(fileId)}/copy?supportsAllDrives=true&fields=id`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: '_dorothy_tmp_변환', mimeType: target, parents: ['root'] }),
    });
    const tmp = ((await res.json()) as { id: string }).id;
    try {
      return await exportGoogleFile(email, tmp, target);
    } finally {
      await driveFetch(email, `${DRIVE}/files/${encodeURIComponent(tmp)}?supportsAllDrives=true&fields=id`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ trashed: true }),
      }).catch(() => {});
    }
  }
  if (mimeType.startsWith('text/') || /\.(md|markdown|txt|csv)$/i.test(name)) return driveReadText(email, fileId);
  throw new Error(`이 파일 형식은 글로 읽을 수 없어요(${name || fileId}, ${mimeType}). 구글 문서·시트, PDF, 워드, 엑셀, .md·.txt·.csv 파일만 읽어요.`);
}

// ---------- Sheets (read-only) ----------
const SHEETS = 'https://sheets.googleapis.com/v4/spreadsheets';

/** Pulls the spreadsheet id out of a full Google Sheets link (or returns the input if it is already an id). */
export function parseSpreadsheetId(link: string): string {
  const m = /\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/.exec(link || '');
  return (m ? m[1] : (link || '').trim());
}

/** 시트 id → 그 시트를 읽을 수 있었던 계정(다음엔 그 계정부터). */
const sheetAccount: Record<string, string> = {};

/**
 * 시트를 읽을 수 있는 계정으로 `fn`을 부른다: 지난번에 됐던 계정 → 시트 권한이 있는 계정들 순서로 시도하고,
 * 권한 없음(403)·없음(404)이면 다음 계정으로. 예전엔 첫 계정만 써서, 시트 주인이 둘째 계정이면 못 읽었다.
 */
async function withSheetsAccount<T>(id: string, fn: (token: string, email: string) => Promise<T>): Promise<T> {
  const accounts = await loadAccounts();
  if (!accounts.length) throw new Error('구글 계정이 연결되어 있지 않아요. 설정에서 연결해 주세요.');
  const pref = sheetAccount[id];
  const ordered = [...accounts.filter((a) => a.email === pref), ...accounts.filter((a) => a.email !== pref)];
  const usable: StoredToken[] = [];
  for (const a of ordered) {
    const scope = await scopesOf(a);
    if (scope === undefined || hasScopeIn(scope, SHEETS_SCOPE)) usable.push(a);
  }
  if (!usable.length) {
    throw new Error("시트 권한이 있는 구글 계정이 없어요. 설정 → 구글 연결에서 계정을 \"해제\" 후 다시 연결하고, 구글 화면의 '시트' 항목에 꼭 체크해 주세요.");
  }
  let lastErr: unknown = null;
  for (const a of usable) {
    try {
      const out = await fn(await accessTokenFor(a), a.email);
      sheetAccount[id] = a.email;
      return out;
    } catch (e) {
      lastErr = e;
      if (!(e instanceof GoogleApiError && (e.status === 403 || e.status === 404))) throw e;
    }
  }
  throw lastErr;
}

/** Spreadsheet title and the names of its tabs (sheets). */
export async function getSpreadsheetMeta(id: string): Promise<{ title: string; tabs: string[] }> {
  return withSheetsAccount(id, async (token, email) => {
    const data = await api<{ properties?: { title?: string }; sheets?: { properties?: { title?: string } }[] }>(
      token,
      `${SHEETS}/${encodeURIComponent(id)}?fields=${encodeURIComponent('properties.title,sheets.properties.title')}`,
      {},
      email,
    );
    return {
      title: data.properties?.title ?? '(제목 없음)',
      tabs: (data.sheets ?? []).map((s) => s.properties?.title ?? '').filter(Boolean),
    };
  });
}

/**
 * 한 탭(또는 범위)의 셀 값을 모두 읽는다. range는 탭 이름 그대로('2026 리스트') 또는 A1 범위
 * ("'2026 리스트'!A1:H50"). 자르기(최근 몇 줄·검색)는 sheets.ts가 한다 — 여기서 자르면 새 줄이 안 보인다.
 */
export async function readSheetValues(id: string, range: string): Promise<string[][]> {
  return withSheetsAccount(id, async (token, email) => {
    const data = await api<{ values?: string[][] }>(
      token,
      `${SHEETS}/${encodeURIComponent(id)}/values/${encodeURIComponent(range)}?majorDimension=ROWS`,
      {},
      email,
    );
    return (data.values ?? []).map((r) => (Array.isArray(r) ? r.map((c) => (c == null ? '' : String(c))) : []));
  });
}
