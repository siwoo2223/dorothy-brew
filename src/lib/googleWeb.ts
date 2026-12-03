/**
 * 컴퓨터용(웹) 도로시의 구글 로그인 — Google Identity Services(GIS) '토큰 모델'.
 *
 * 웹 애플리케이션 OAuth 클라이언트는 비밀키(client secret) 없이는 인증 코드를 토큰으로 바꿀 수 없고, 공개 저장소·웹
 * 번들에는 비밀키를 넣을 수 없다. 그래서 웹에서는 GIS 팝업으로 액세스 토큰(약 1시간)만 받아 쓴다. 새로 고침 토큰이
 * 없으므로, 만료되면 같은 계정으로 조용히(prompt: '') 다시 받고, 그게 안 되면 설정 카드에 '구글 다시 연결'을 띄운다.
 *
 * 이 파일의 위쪽은 순수 함수(테스트 가능), 아래쪽은 브라우저에서만 도는 GIS 스크립트 로딩·토큰 요청이다.
 * react-native 를 들여오지 않는다(폰 빌드에선 아무것도 부르지 않는다).
 */

/** google.ts 와 같은 모양(웹 토큰엔 refreshToken 이 없다). issuedAt·expiresIn 은 초 단위. */
export type WebStoredToken = { accessToken: string; refreshToken?: string; expiresIn?: number; issuedAt: number; email: string; scope?: string };

/** GIS 토큰 응답(필요한 칸만). expires_in 은 문자열로 올 때가 있다. */
export type GisTokenResponse = {
  access_token?: string;
  expires_in?: number | string;
  scope?: string;
  token_type?: string;
  error?: string;
  error_description?: string;
};

/** 사장님이 웹 설정 카드에 붙여 넣은 웹 클라이언트 ID(빌드에 넣은 값보다 우선). */
export const WEB_CLIENT_ID_KEY = 'dorothy.googleWebClientId';

const CLIENT_ID_RE = /^[0-9]+-[a-z0-9]+\.apps\.googleusercontent\.com$/;

/** 붙여 넣은 클라이언트 ID를 다듬는다(앞뒤 공백·따옴표 제거). 모양이 아니면 ''. */
export function normalizeClientId(raw: string | null | undefined): string {
  const v = (raw ?? '').trim().replace(/^["'`]+|["'`]+$/g, '').trim();
  return CLIENT_ID_RE.test(v) ? v : '';
}

/** 붙여 넣은 값 > 빌드에 넣은 값. 둘 다 없으면 ''. */
export function pickWebClientId(override: string | null | undefined, built: string | null | undefined): string {
  return normalizeClientId(override) || normalizeClientId(built);
}

/** 아직 margin 초 이상 남은 토큰인지(웹·폰 공통 규칙: 만료 5분 전이면 새로 받는다). expiresIn 을 모르면 1시간으로 본다. */
export function tokenFresh(t: Pick<WebStoredToken, 'accessToken' | 'issuedAt' | 'expiresIn'>, nowSec: number, margin = 300): boolean {
  if (!t.accessToken || !Number.isFinite(t.issuedAt)) return false;
  const life = typeof t.expiresIn === 'number' && t.expiresIn > 0 ? t.expiresIn : 3600;
  return nowSec < t.issuedAt + life - margin;
}

/** GIS 응답 → 저장할 토큰. 오류 응답이거나 토큰이 없으면 throw. */
export function tokenFromGis(resp: GisTokenResponse, email: string, nowSec: number): WebStoredToken {
  if (!resp || resp.error || !resp.access_token) {
    throw new Error(resp?.error_description || resp?.error || '구글이 토큰을 주지 않았어요.');
  }
  const exp = Number(resp.expires_in);
  return {
    accessToken: resp.access_token,
    expiresIn: Number.isFinite(exp) && exp > 0 ? exp : 3600,
    issuedAt: nowSec,
    email,
    scope: typeof resp.scope === 'string' && resp.scope ? resp.scope : undefined,
  };
}

/** 저장된 계정 목록(JSON)을 안전하게 읽는다. 깨졌거나 모양이 아니면 빈 목록. */
export function parseAccounts(raw: string | null | undefined): WebStoredToken[] {
  if (!raw) return [];
  try {
    const v = JSON.parse(raw) as unknown;
    if (!Array.isArray(v)) return [];
    return v.filter(
      (a): a is WebStoredToken =>
        !!a && typeof a === 'object' && typeof (a as WebStoredToken).email === 'string' && typeof (a as WebStoredToken).accessToken === 'string',
    );
  } catch {
    return [];
  }
}

/** GIS 오류 종류 → 한국어 한 줄. */
export function gisErrorText(type: string): string {
  if (type === 'popup_failed_to_open') return '구글 창이 막혔어요. 브라우저 주소창 오른쪽의 팝업 차단을 풀고 다시 눌러 주세요.';
  if (type === 'popup_closed') return '구글 창이 닫혔어요. 다시 눌러 주세요.';
  if (type === 'access_denied') return '구글에서 허락하지 않았어요.';
  if (type === 'timeout') return '구글 응답이 없어요. 다시 눌러 주세요.';
  if (/origin|redirect_uri_mismatch|idpiframe_initialization_failed/i.test(type)) {
    return '이 주소가 구글 클라이언트의 "승인된 JavaScript 원본"에 없어요. 구글 클라우드 콘솔에서 추가해 주세요.';
  }
  return `구글 연결에 실패했어요(${type}).`;
}

// ───────────── 브라우저 전용: GIS ─────────────

const GIS_SRC = 'https://accounts.google.com/gsi/client';

type TokenClient = { requestAccessToken: (o?: { prompt?: string; login_hint?: string; hint?: string }) => void };
type GisOAuth2 = {
  initTokenClient: (cfg: {
    client_id: string;
    scope: string;
    include_granted_scopes?: boolean;
    login_hint?: string;
    callback: (r: GisTokenResponse) => void;
    error_callback?: (e: { type?: string; message?: string }) => void;
  }) => TokenClient;
  revoke?: (token: string, done?: () => void) => void;
};
type GisWindow = { google?: { accounts?: { oauth2?: GisOAuth2 } } };

const gis = (): GisOAuth2 | undefined => (globalThis as unknown as GisWindow).google?.accounts?.oauth2;

let loading: Promise<void> | undefined;

/** GIS 스크립트를 한 번만 불러온다(설정 카드가 미리 불러 두면, 버튼을 누른 순간 팝업이 바로 열린다). */
export function loadGis(): Promise<void> {
  if (gis()) return Promise.resolve();
  if (loading) return loading;
  const doc = (globalThis as { document?: Document }).document;
  if (!doc) return Promise.reject(new Error('브라우저에서만 쓸 수 있어요.'));
  loading = new Promise<void>((resolve, reject) => {
    const s = doc.createElement('script');
    s.src = GIS_SRC;
    s.async = true;
    s.defer = true;
    s.onload = () => (gis() ? resolve() : reject(new Error('구글 로그인 스크립트를 읽지 못했어요.')));
    s.onerror = () => {
      loading = undefined;
      s.remove();
      reject(new Error('구글 로그인 스크립트를 불러오지 못했어요. 인터넷을 확인해 주세요.'));
    };
    doc.head.appendChild(s);
  });
  return loading;
}

export function gisReady(): boolean {
  return !!gis();
}

/**
 * 지금 사용자가 막 누른 직후인지(팝업은 그때만 열린다). 그 API가 없는 브라우저면 true 로 보고 시도한다.
 * 백그라운드 작업이 팝업을 띄우려다 차단 표시만 남기는 일을 막는다.
 */
export function userJustActed(): boolean {
  const ua = (globalThis as { navigator?: { userActivation?: { isActive?: boolean } } }).navigator?.userActivation;
  return ua && typeof ua.isActive === 'boolean' ? ua.isActive : true;
}

/**
 * GIS 팝업으로 액세스 토큰을 받는다. prompt '' + login_hint = 이미 허락한 계정이면 창이 잠깐 떴다 바로 닫힌다.
 * 계정 추가는 prompt 'select_account consent'.
 */
export async function requestGisToken(opts: { clientId: string; scopes: string[]; prompt: string; email?: string; timeoutMs?: number }): Promise<GisTokenResponse> {
  await loadGis();
  const oauth2 = gis();
  if (!oauth2) throw new Error('구글 로그인 스크립트를 읽지 못했어요.');
  return new Promise<GisTokenResponse>((resolve, reject) => {
    let done = false;
    const finish = (fn: () => void) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      fn();
    };
    const timer = setTimeout(() => finish(() => reject(new Error(gisErrorText('timeout')))), opts.timeoutMs ?? 120_000);
    try {
      const client = oauth2.initTokenClient({
        client_id: opts.clientId,
        scope: opts.scopes.join(' '),
        include_granted_scopes: true,
        login_hint: opts.email || undefined,
        callback: (r) => finish(() => (r?.error ? reject(new Error(gisErrorText(r.error))) : resolve(r))),
        error_callback: (e) => finish(() => reject(new Error(gisErrorText(e?.type || e?.message || 'unknown')))),
      });
      client.requestAccessToken({ prompt: opts.prompt, ...(opts.email ? { login_hint: opts.email } : {}) });
    } catch (e) {
      finish(() => reject(e instanceof Error ? e : new Error(String(e))));
    }
  });
}

/** 액세스 토큰으로 이메일을 알아낸다(userinfo). */
export async function emailForToken(accessToken: string): Promise<string> {
  const res = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', { headers: { Authorization: `Bearer ${accessToken}` } });
  if (!res.ok) throw new Error(`구글 계정 정보를 읽지 못했어요(${res.status}).`);
  const j = (await res.json()) as { email?: string };
  return j.email || '연결됨';
}

/** 연결 해제 때 구글 쪽 허락도 거둔다(실패해도 그만). */
export function revokeWebToken(token: string): Promise<void> {
  const oauth2 = gis();
  if (oauth2?.revoke) return new Promise((resolve) => oauth2.revoke!(token, () => resolve()));
  return fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(token)}`, { method: 'POST' }).then(
    () => undefined,
    () => undefined,
  );
}
