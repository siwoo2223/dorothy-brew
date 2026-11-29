/**
 * 텔레그램으로 도로시 부르기 — the app side. The company server (dorothy_telegram_setup.php, next to
 * dorothy_report.php, same X-Dorothy-Token) keeps the bot token and the owner's Claude key in a
 * server-only file and answers Telegram messages itself (read-only company tools). The app only
 * connects, shows the pairing code, reads the status and disconnects. Nothing is stored on the phone.
 *
 * No React Native imports: the pure helpers are checked with node --experimental-strip-types.
 */

export type TelegramConn = { url: string; token: string };

export type TelegramStatus = {
  configured: boolean;
  botUsername: string;
  paired: boolean;
  pairPending: boolean;
  /** Seconds left on the pairing code (0 = none). */
  pairExpiresIn: number;
  /** Last 4 characters of the Claude key the server holds ('' = none). */
  keyHint: string;
  /** Only when asked with check: is Telegram's webhook pointing at the server? null = not checked. */
  webhookOk: boolean | null;
  webhookError: string;
};

export type TelegramConnectResult = TelegramStatus & { pairCode: string | null };

/** The setup endpoint sits next to the report endpoint. Any query (e.g. an old ?key=) is dropped. */
export function telegramSetupUrl(companyUrl: string): string {
  const u = (companyUrl || '').trim().replace(/[?#].*$/, '');
  // 봇 토큰·Claude 키를 보내므로 암호화된 https 주소일 때만 쓴다(http면 연결 안 함).
  if (!/^https:\/\//i.test(u)) return '';
  if (u.includes('dorothy_report.php')) return u.replace('dorothy_report.php', 'dorothy_telegram_setup.php');
  return u.replace(/[^/]*$/, 'dorothy_telegram_setup.php');
}

/**
 * BotFather's message is "Use this token to access the HTTP API: 123456:ABC…" — Leo may paste the whole
 * message, so pick the token out of whatever was pasted. '' when there is none.
 */
export function extractBotToken(pasted: string): string {
  const m = (pasted || '').match(/\d{5,16}:[A-Za-z0-9_-]{30,64}/);
  return m ? m[0] : '';
}

/** https://t.me/<bot>?start=<code> opens the bot and sends "/start <code>" when Start is tapped. */
export function telegramBotLink(username: string, code?: string | null): string {
  if (!/^[A-Za-z0-9_]{3,64}$/.test(username || '')) return '';
  return `https://t.me/${username}${code && /^\d{6}$/.test(code) ? `?start=${code}` : ''}`;
}

/** Server error codes → plain Korean. */
export function telegramErrorText(code: string, detail = ''): string {
  switch (code) {
    case 'bad_bot_token':
      return '봇 토큰 모양이 아니에요. BotFather가 준 토큰(숫자:영문)을 그대로 붙여 넣어 주세요.';
    case 'bot_token_rejected':
      return '텔레그램이 이 봇 토큰을 받지 않았어요. BotFather에서 토큰을 다시 확인해 주세요.';
    case 'telegram_unreachable':
      return '회사 서버가 텔레그램에 연결하지 못했어요. 잠시 뒤 다시 해 주세요.';
    case 'bad_api_key':
      return 'Claude API 키 모양이 아니에요. 설정 → 도로시 두뇌의 키를 확인해 주세요.';
    case 'bad_workspace_id':
      return '워크스페이스 ID 모양이 아니에요(wrkspc_로 시작). 설정 → 도로시 두뇌에서 확인해 주세요.';
    case 'bad_host':
      return '회사 서버 주소로는 텔레그램을 연결할 수 없어요(https 도메인 주소가 필요해요).';
    case 'set_webhook_failed':
      return `텔레그램에 연결 주소를 등록하지 못했어요.${detail ? ` (${detail})` : ''}`;
    case 'config_write_failed':
      return '회사 서버에 설정을 저장하지 못했어요(서버 폴더 권한 확인이 필요해요).';
    case 'not_configured':
      return '아직 연결 전이에요. 먼저 [연결]을 눌러 주세요.';
    case 'unauthorized':
      return '회사 서버가 접근을 거부했어요(토큰 불일치). 회사 현황 연결의 토큰을 확인해 주세요.';
    default:
      return `연결 중 문제가 생겼어요${code ? ` (${code})` : ''}.`;
  }
}

export function parseTelegramStatus(j: Record<string, unknown>): TelegramStatus {
  const hook = j.webhook && typeof j.webhook === 'object' ? (j.webhook as Record<string, unknown>) : null;
  return {
    configured: j.configured === true,
    botUsername: typeof j.bot_username === 'string' ? j.bot_username : '',
    paired: j.paired === true,
    pairPending: j.pair_pending === true,
    pairExpiresIn: Math.max(0, Number(j.pair_expires_in) || 0),
    keyHint: typeof j.key_hint === 'string' ? j.key_hint : '',
    webhookOk: hook ? hook.set === true : null,
    webhookError: hook && typeof hook.last_error === 'string' ? hook.last_error : '',
  };
}

async function call(
  conn: TelegramConn,
  method: 'GET' | 'POST' | 'DELETE',
  body?: Record<string, unknown>,
  query = '',
): Promise<Record<string, unknown>> {
  const url = telegramSetupUrl(conn.url);
  if (!url || !conn.token) throw new Error('회사 서버 연결이 먼저 필요해요. 설정 → 회사 현황 연결을 해 주세요.');
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 40000);
  let res: Response;
  try {
    res = await fetch(url + query, {
      method,
      headers: {
        'X-Dorothy-Token': conn.token,
        Accept: 'application/json',
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: ctrl.signal,
    });
  } catch {
    throw new Error('회사 서버에 연결할 수 없어요. 인터넷을 확인하고 다시 해 주세요.');
  } finally {
    clearTimeout(timer);
  }
  const text = await res.text();
  if (res.status === 401 || res.status === 403) throw new Error(telegramErrorText('unauthorized'));
  if (res.status === 404) throw new Error('회사 서버에 텔레그램 기능이 아직 없어요(서버 업데이트가 필요해요).');
  let j: Record<string, unknown> | null = null;
  try {
    const v = JSON.parse(text) as unknown;
    j = v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    j = null;
  }
  if (!j) throw new Error(`회사 서버 응답을 읽지 못했어요 (${res.status}).`);
  if (j.ok === false) throw new Error(telegramErrorText(String(j.error ?? ''), typeof j.detail === 'string' ? j.detail : ''));
  return j;
}

/** Status without secrets. check=true also asks Telegram whether the webhook is set (slower). */
export async function telegramStatus(conn: TelegramConn, check = false): Promise<TelegramStatus> {
  return parseTelegramStatus(await call(conn, 'GET', undefined, check ? '?check=1' : ''));
}

/**
 * Sends the bot token (or '' to keep the one the server has) and the owner's Claude key to the company
 * server, which registers the webhook. Returns a pairing code while no Telegram chat is linked yet.
 */
export async function telegramConnect(
  conn: TelegramConn,
  opts: { botToken: string; apiKey: string; workspaceId: string },
): Promise<TelegramConnectResult> {
  const j = await call(conn, 'POST', {
    action: 'connect',
    bot_token: opts.botToken,
    anthropic_key: opts.apiKey,
    workspace_id: opts.workspaceId,
  });
  const s = parseTelegramStatus(j);
  // A server address that redirects turns the POST into a GET (plain status): say so instead of "done".
  if (!s.configured) throw new Error('연결이 저장되지 않았어요. 회사 현황 연결의 주소가 정확한지(다른 주소로 넘어가지 않는지) 확인해 주세요.');
  return { ...s, pairCode: typeof j.pair_code === 'string' ? j.pair_code : null };
}

/** A fresh 6-digit pairing code (10 minutes). The first chat that sends /start <code> becomes Dorothy's. */
export async function telegramNewCode(conn: TelegramConn): Promise<TelegramConnectResult> {
  const j = await call(conn, 'POST', { action: 'pair' });
  return { ...parseTelegramStatus(j), pairCode: typeof j.pair_code === 'string' ? j.pair_code : null };
}

/** Removes the webhook and the server-side settings (bot token, key, chat history). */
export async function telegramDisconnect(conn: TelegramConn): Promise<void> {
  await call(conn, 'DELETE');
}
