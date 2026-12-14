/**
 * Reads a read-only "company status" summary from the user's own server
 * (e.g. kflogistics-group.com/backend/api/dorothy_report.php). The endpoint is
 * protected by a secret token; the URL and token live only on this device
 * (the token in SecureStore, like the API key) and are set in Settings.
 *
 * Config is kept in module scope and refreshed by the store (same pattern as
 * the TTS voice), so the assistant's tool loop can reach it without threading
 * state through every call.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

let endpointUrl = '';
let token = '';

export function setCompanyConfig(url: string, secret: string) {
  endpointUrl = (url || '').trim();
  token = (secret || '').trim();
}

/** 저장된 회사 연결 주소(…/backend/api/dorothy_report.php). 관리자 화면 주소를 만들 때 쓴다(토큰은 주지 않음). */
export function companyEndpointUrl(): string {
  return endpointUrl;
}

export function companyConfigured(): boolean {
  return !!endpointUrl && !!token;
}

/**
 * Loads the saved URL + token straight from storage and sets the module config. The background
 * check runs in a fresh JS context where the store never mounted, so it can't rely on
 * setCompanyConfig having been called; it calls this first. Returns whether a config is present.
 */
export async function loadCompanyConfig(): Promise<boolean> {
  try {
    const url = await AsyncStorage.getItem('dorothy.companyUrl');
    const secret = Platform.OS === 'web' ? await AsyncStorage.getItem('dorothy.companyToken') : await SecureStore.getItemAsync('dorothy.companyToken');
    setCompanyConfig(url ? JSON.parse(url) : '', secret ?? '');
  } catch {
    // leave whatever is already set
  }
  return companyConfigured();
}

/** Builds the endpoint URL with the given query params and fetches the response as text. */
async function get(params: Record<string, string>): Promise<string> {
  if (!endpointUrl || !token) {
    throw new Error('회사 현황이 아직 연결되지 않았어요. 설정 → "회사 현황 연결"에서 주소와 토큰을 넣어 주세요.');
  }
  const qs = Object.entries(params)
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .join('&');
  const sep = endpointUrl.includes('?') ? '&' : '?';
  let res: Response;
  try {
    res = await fetch(`${endpointUrl}${sep}${qs}`, {
      method: 'GET',
      headers: { 'X-Dorothy-Token': token, Accept: 'application/json' },
    });
  } catch {
    throw new Error('회사 서버에 연결할 수 없어요. 주소가 맞는지, 인터넷이 되는지 확인해 주세요.');
  }
  const text = await res.text();
  // Every dorothy_*.php answers a wrong token with 401; older relays used 403.
  if (res.status === 401 || res.status === 403) throw new Error('회사 서버가 접근을 거부했어요(토큰 불일치). 설정의 토큰을 확인해 주세요.');
  if (!res.ok) throw new Error(`회사 서버 오류 (${res.status}): ${text.slice(0, 300)}`);
  return text;
}

/**
 * 비공개 레포 업데이트: GitHub 토큰은 회사 서버(dorothy_update.php)에만 두고, 앱은 서버에 물어본다.
 * 그래서 폰(APK)에는 열쇠가 없다. dorothy_report.php 자리를 dorothy_update.php로 바꿔 쓴다.
 */
function updateEndpoint(): string {
  return endpointUrl.includes('dorothy_report.php')
    ? endpointUrl.replace('dorothy_report.php', 'dorothy_update.php')
    : endpointUrl.replace(/[^/]*$/, 'dorothy_update.php');
}

// The relay (dorothy_update.php) is not on every company server. When it answers 404 (not deployed) or
// 503, every update check would hit it again and again before falling back to GitHub — so the failure is
// remembered for 24 hours (in memory and in AsyncStorage, so the background check sees it too) and the
// relay is skipped until then. Any 200 from it clears the mark.
const RELAY_SKIP_KEY = 'dorothy.updateRelaySkipAt';
const RELAY_SKIP_MS = 24 * 60 * 60_000;
let relaySkipAt: number | null = null; // null = not read from storage yet

async function relaySkipped(): Promise<boolean> {
  if (relaySkipAt === null) {
    try {
      relaySkipAt = Number(await AsyncStorage.getItem(RELAY_SKIP_KEY)) || 0;
    } catch {
      relaySkipAt = 0;
    }
  }
  return relaySkipAt > 0 && Date.now() - relaySkipAt < RELAY_SKIP_MS;
}

async function markRelay(status: number): Promise<void> {
  try {
    if (status === 404 || status === 503) {
      relaySkipAt = Date.now();
      await AsyncStorage.setItem(RELAY_SKIP_KEY, String(relaySkipAt));
    } else if (status === 200 && relaySkipAt !== 0) {
      relaySkipAt = 0;
      await AsyncStorage.removeItem(RELAY_SKIP_KEY);
    }
  } catch {
    // the in-memory mark still holds for this run
  }
}

/** Tests only: forget the remembered relay state. */
export function _resetRelaySkipForTests(): void {
  relaySkipAt = null;
}

/** The relay URL for one action; channel 'v2' asks for the separate 도로시 v2 app's prerelease. */
function relayUrl(action: string, channel?: 'v2'): string {
  const base = updateEndpoint();
  return `${base}${base.includes('?') ? '&' : '?'}action=${action}${channel ? `&channel=${channel}` : ''}`;
}

/**
 * 회사 서버를 통해 최신 빌드 정보를 받는다(비공개 레포 지원). 미연결이거나 중계기가 없다고 기억된
 * 24시간 동안은 null(그러면 호출하는 쪽이 GitHub로 바로 간다).
 */
export async function checkUpdateViaCompany(channel?: 'v2'): Promise<{ build: number; tag: string; name: string; notes: string } | null> {
  if (!endpointUrl || !token) return null;
  if (await relaySkipped()) return null;
  const res = await fetch(relayUrl('check', channel), {
    headers: { 'X-Dorothy-Token': token, Accept: 'application/json' },
  });
  await markRelay(res.status);
  if (res.status === 401 || res.status === 403) throw new Error('회사 서버가 접근을 거부했어요(토큰 불일치).');
  if (!res.ok) throw new Error(`업데이트 확인 실패 (${res.status})`);
  const j = JSON.parse(await res.text());
  return { build: Number(j.build) || 0, tag: String(j.tag ?? ''), name: String(j.name ?? ''), notes: String(j.notes ?? '') };
}

/** 회사 서버에서 '지금만 쓸 수 있는' 설치파일(APK) 다운로드 주소를 받아 온다(짧게 유효한 서명 URL). */
export async function resolveUpdateUrlViaCompany(channel?: 'v2'): Promise<string> {
  if (!endpointUrl || !token) throw new Error('회사 서버가 연결되어 있지 않아요.');
  if (await relaySkipped()) throw new Error('회사 서버에 업데이트 중계기(dorothy_update.php)가 없어요. 잠시 뒤 다시 확인해 주세요.');
  const res = await fetch(relayUrl('download', channel), {
    headers: { 'X-Dorothy-Token': token, Accept: 'application/json' },
  });
  await markRelay(res.status);
  if (!res.ok) throw new Error(`설치 파일 주소를 받지 못했어요 (${res.status}).`);
  const j = JSON.parse(await res.text());
  const url = String(j.url ?? '');
  if (!url) throw new Error('설치 파일 주소가 비어 있어요.');
  return url;
}

/**
 * 받아쓰기 정확도용 용어 힌트: 사장님이 자주 쓰는 물류·업무 고유명사. Gemini에 함께 넘겨
 * 비슷하게 들리는 말(예: '출항'을 '차량'으로)을 맞는 단어로 인식하게 한다.
 */
export const VOICE_VOCAB =
  '출항, 입항, 입고, 통관, 통관사, 냉동, 냉장, 드라이, 항공, 항차, 선적, 부킹, 반입마감, 서류마감, CBM, 중량, 박스, 미수금, 견적, 정산, 송장, 송장번호, 조회번호, 노스포트, 마닐라, 세부, 클락, 앙헬레스, 보라카이, 다바오, 보홀, 컨테이너, 콘사이니, 리퍼, 페소, 환율, 테더, 한국지사, 면장, 수출신고필증, 기적신고, FROZEN, DRY, KF 로지스틱스';

/** 회사 서버 Gemini로 음성(오디오 파일)을 정확히 받아쓴다. 실패하면 '' 반환(호출측이 폰 인식으로 대체). vocab은 자주 쓰는 용어 힌트. */
/**
 * hint: 폰이 실시간으로 받아쓴 초안. 서버가 '오디오에 실제로 있는 말'만 고치도록 기준으로 쓴다
 * (소리가 거의 없을 때 용어 목록으로 문장을 지어내던 문제 방지). 앱 쪽 voiceGuard도 한 번 더 거른다.
 * opts: 회의 녹음처럼 긴 녹음은 형식(mime)과 더 긴 기다림(timeoutMs)을 준다(기본은 받아쓰기용 wav·7초).
 */
export async function transcribeAudio(audioUri: string, vocab?: string, hint?: string, opts?: { mime?: string; timeoutMs?: number }): Promise<string> {
  if (!endpointUrl || !token || !audioUri) return '';
  const url = endpointUrl.includes('dorothy_report.php')
    ? endpointUrl.replace('dorothy_report.php', 'dorothy_transcribe.php')
    : endpointUrl.replace(/[^/]*$/, 'dorothy_transcribe.php');
  try {
    const FileSystem = await import('expo-file-system/legacy');
    const base64 = await FileSystem.readAsStringAsync(audioUri, { encoding: FileSystem.EncodingType.Base64 });
    if (!base64) return '';
    // 너무 오래 매달리지 않도록 타임아웃(초과하면 ''로 → 호출측이 폰 인식 결과로 보냄).
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), opts?.timeoutMs ?? 7000);
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'X-Dorothy-Token': token, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        audio_base64: base64,
        mime: opts?.mime ?? 'audio/wav',
        ...(vocab ? { vocab: vocab.slice(0, 2000) } : {}),
        ...(hint ? { hint: hint.slice(0, 1000) } : {}),
      }),
      signal: ctrl.signal,
    }).finally(() => clearTimeout(timer));
    if (!res.ok) return '';
    const data = JSON.parse(await res.text());
    const text = typeof data?.text === 'string' ? data.text.trim() : '';
    return text;
  } catch {
    return '';
  }
}

/**
 * AI 이미지 생성: 프롬프트를 회사 서버(Gemini 이미지 모델)로 보내 그림을 받아, 그 base64 PNG를
 * 돌려준다. 실패하면 null. 회사 서버가 연결돼 있어야 한다.
 */
export async function generateImage(prompt: string): Promise<{ base64: string; mime: string } | null> {
  if (!endpointUrl || !token || !prompt.trim()) return null;
  const url = endpointUrl.includes('dorothy_report.php')
    ? endpointUrl.replace('dorothy_report.php', 'dorothy_image.php')
    : endpointUrl.replace(/[^/]*(\?.*)?$/, 'dorothy_image.php');
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 60000); // 이미지 생성은 느릴 수 있음
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'X-Dorothy-Token': token, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ prompt: prompt.slice(0, 2000) }),
      signal: ctrl.signal,
    }).finally(() => clearTimeout(timer));
    if (!res.ok) return null;
    const data = JSON.parse(await res.text());
    if (data?.ok && typeof data.image_base64 === 'string' && data.image_base64) {
      return { base64: data.image_base64, mime: typeof data.mime === 'string' ? data.mime : 'image/png' };
    }
    return null;
  } catch {
    return null;
  }
}

/** Fetches the JSON summary (or the schema dump) as text, to hand straight to Claude. */
export async function fetchCompanyReport(mode: 'report' | 'schema' = 'report'): Promise<string> {
  const text = await get({ mode });
  return mode === 'report' ? stripMixedMoney(text) : text;
}

/**
 * The report payload carries two money blocks that must never be quoted: accounting_this_month adds
 * ₱ and ₩ accounts together, and invoices is the US$ customs commercial-invoice value (not sales).
 * Every caller (chat tool, briefing, weekly report, background check) gets the report through here, so
 * those blocks are dropped once, for old and new servers alike. Money always comes from
 * dorothy_finance.php instead (fetchCompanyFinance), split by currency.
 */
export function stripMixedMoney(text: string): string {
  try {
    const d = JSON.parse(text) as unknown;
    if (!d || typeof d !== 'object' || Array.isArray(d)) return text;
    const o = { ...(d as Record<string, unknown>) };
    delete o.accounting_this_month;
    delete o.accounting_this_month_by_currency;
    delete o.invoices;
    o.money_note = '돈(매출·지출·손익·자금·미수금)은 이 자료에 없음. company_finance / company_receivables 로 통화별(₱·₩)로 확인.';
    return JSON.stringify(o);
  } catch {
    return text;
  }
}

/** "Needs attention today": this week's departing/arriving voyages, long-stuck shipments, unpaid hint. */
export async function fetchCompanyAttention(): Promise<string> {
  return get({ mode: 'attention' });
}

/** KF 자체 출항 스케줄(항차 목록): 항차코드·선사(mode)·차수·루트·출항일·도착일 등. 서버가 실시간으로 갱신. */
export async function fetchCompanyVoyages(): Promise<string> {
  return get({ mode: 'voyages' });
}

/**
 * Looks up one entity:
 *  - voyage:   query = voyage code (AIR/FROZEN/DRY + number, e.g. 'FROZEN17')
 *  - customer: query = name or code to search
 *  - tracking: query = tracking number (조회번호)
 */
export async function fetchCompanyLookup(type: 'voyage' | 'customer' | 'tracking', query: string): Promise<string> {
  const q = (query || '').trim();
  if (!q) throw new Error('무엇을 조회할지 값이 비어 있어요.');
  if (type === 'voyage') return get({ mode: 'voyage', code: q.toUpperCase() });
  if (type === 'customer') return get({ mode: 'customer', q });
  return get({ mode: 'track', no: q });
}

/**
 * The full shipment list (조회번호·항차·고객·품목·부피·중량·상태·날짜), with optional filters and
 * pagination (50 per page). All fields optional; empty returns the most recent page.
 */
export async function fetchCompanyShipments(opts: {
  status?: string;
  code?: string;
  q?: string;
  from?: string;
  to?: string;
  page?: number;
  /** 배송완료인데 입금 0/빈 값만 (서버 필터, total 도 그 기준). 예전 서버는 무시한다. */
  unpaid?: boolean;
  /** 지금 상태로 N일 이상 머문 화물만 (서버 필터). 예전 서버는 무시한다. */
  stuckDays?: number;
}): Promise<string> {
  const p: Record<string, string> = { mode: 'shipments' };
  if (opts.status) p.status = opts.status;
  if (opts.code) p.code = opts.code.toUpperCase();
  if (opts.q) p.q = opts.q;
  if (opts.from) p.from = opts.from;
  if (opts.to) p.to = opts.to;
  if (opts.page && opts.page > 1) p.page = String(opts.page);
  if (opts.unpaid) p.unpaid = '1';
  if (opts.stuckDays && opts.stuckDays > 0) p.stuck_days = String(Math.floor(opts.stuckDays));
  return get(p);
}

/** The computed receipt amount for one shipment (real receipt logic): total, basis, outstanding. */
export async function fetchCompanyQuote(trackingNo: string): Promise<string> {
  const no = (trackingNo || '').trim();
  if (!no) throw new Error('조회번호가 비어 있어요.');
  return get({ mode: 'quote', no });
}

/**
 * The owner's own work-pattern analysis lives in a separate endpoint (dorothy_pattern.php)
 * that sits next to the report endpoint and takes the same token. Derive its URL from the
 * configured report URL so the user doesn't have to enter a second address.
 */
function patternUrl(): string {
  if (!endpointUrl) return '';
  if (endpointUrl.includes('dorothy_report.php')) return endpointUrl.replace('dorothy_report.php', 'dorothy_pattern.php');
  // Fall back: swap the last path segment (and any query) for the pattern file.
  return endpointUrl.replace(/[^/]*(\?.*)?$/, 'dorothy_pattern.php');
}

// ── 업무 패턴의 '내 이름' (사장님 본인 기록만 보게) ──
// 서버 활동 기록(air_entry_log)은 직원 이름별이라, 이름을 안 주면 서버가 가장 활발한 사람으로 추정한다.
// 설정 → 회사 현황 연결에서 고른 이름을 이 기기에 저장해 두고 who= 로 보낸다. 백그라운드(새 JS 컨텍스트)
// 에서도 쓰이므로 store 를 거치지 않고 여기서 직접 읽는다.
const OWNER_KEY = 'dorothy.companyOwner';
let ownerName = '';
let ownerLoaded = false;

/** 저장된 '내 이름'(업무 패턴용). 없으면 ''. */
export async function getCompanyOwner(): Promise<string> {
  if (!ownerLoaded) {
    try {
      ownerName = (await AsyncStorage.getItem(OWNER_KEY)) ?? '';
    } catch {
      ownerName = '';
    }
    ownerLoaded = true;
  }
  return ownerName;
}

/** '내 이름'을 저장한다(빈 값이면 지움 → 서버가 다시 추정). 서버 목록의 이름 그대로(정확히 일치해야 함). */
export async function setCompanyOwner(name: string): Promise<void> {
  ownerName = (name || '').trim() ? name : '';
  ownerLoaded = true;
  try {
    if (ownerName) await AsyncStorage.setItem(OWNER_KEY, ownerName);
    else await AsyncStorage.removeItem(OWNER_KEY);
  } catch {
    // 저장 실패해도 이번 실행 동안은 메모리 값으로 동작
  }
}

/** 서버 활동 기록에 있는 사용자 이름 목록(많이 쓴 순). 실패하면 throw. */
export async function fetchCompanyPatternUsers(): Promise<{ name: string; count: number }[]> {
  const d = JSON.parse(await fetchPatternText(30, '')) as { ok?: boolean; error?: string; users?: unknown };
  if (d?.ok === false && d.error) throw new Error(d.error === 'no_activity_log' ? '서버에 활동 기록 표가 없어요.' : '이름 목록을 받지 못했어요.');
  const list = Array.isArray(d?.users) ? (d.users as { name?: unknown; count?: unknown }[]) : [];
  return list
    .map((u) => ({ name: typeof u?.name === 'string' ? u.name : '', count: Number(u?.count) || 0 }))
    .filter((u) => u.name.trim() !== '');
}

/** Fetches the owner's work-pattern JSON (hours/weekdays/work-type distribution + summary) as text. */
export async function fetchCompanyPattern(days = 90): Promise<string> {
  const who = await getCompanyOwner();
  const text = await fetchPatternText(days, who);
  // 이름을 안 골랐거나(서버 추정) 고른 이름이 서버 목록에 없으면, 도로시가 남의 기록을 사장님 것으로
  // 말하지 않게 그 사실을 응답에 덧붙인다.
  try {
    const d = JSON.parse(text) as Record<string, unknown>;
    if (d && typeof d === 'object' && d.who_guessed === true) {
      d.app_note = who
        ? `설정에서 고른 이름 '${who}'이(가) 서버 기록에 없어 가장 활발한 사용자로 추정했어요. 사장님 본인 기록이 아닐 수 있어요.`
        : '사장님 이름이 아직 지정되지 않아 가장 활발한 사용자로 추정했어요. 사장님 본인 기록이 아닐 수 있어요(설정 → 회사 현황 연결 → 내 이름).';
      return JSON.stringify(d);
    }
  } catch {
    // JSON 이 아니면 그대로
  }
  return text;
}

async function fetchPatternText(days: number, who: string): Promise<string> {
  const base = patternUrl();
  if (!base || !token) {
    throw new Error('회사 현황이 아직 연결되지 않았어요. 설정 → "회사 현황 연결"에서 주소와 토큰을 넣어 주세요.');
  }
  const url = `${base}${base.includes('?') ? '&' : '?'}days=${encodeURIComponent(String(days))}${who ? `&who=${encodeURIComponent(who)}` : ''}`;
  let res: Response;
  try {
    res = await fetch(url, { method: 'GET', headers: { 'X-Dorothy-Token': token, Accept: 'application/json' } });
  } catch {
    throw new Error('회사 서버에 연결할 수 없어요. 주소가 맞는지, 인터넷이 되는지 확인해 주세요.');
  }
  const text = await res.text();
  if (res.status === 401 || res.status === 403) throw new Error('회사 서버가 접근을 거부했어요(토큰 불일치). 설정의 토큰을 확인해 주세요.');
  if (!res.ok) throw new Error(`회사 서버 오류 (${res.status}): ${text.slice(0, 300)}`);
  return text;
}

/** The funds/P&L endpoint (dorothy_finance.php) sits next to the report endpoint, same token. */
function financeUrl(): string {
  if (!endpointUrl) return '';
  if (endpointUrl.includes('dorothy_report.php')) return endpointUrl.replace('dorothy_report.php', 'dorothy_finance.php');
  return endpointUrl.replace(/[^/]*(\?.*)?$/, 'dorothy_finance.php');
}

/**
 * Funds on hand + a month's revenue/deposits/expense/profit, per currency (matches the admin accounting
 * page). accountId → that account's recent transactions; ym (YYYY-MM) → that month instead of this one.
 */
export async function fetchCompanyFinance(accountId?: number, ym?: string): Promise<string> {
  return getFinance({
    ...(accountId ? { account: String(accountId) } : {}),
    ...(ym && /^\d{4}-\d{2}$/.test(ym) ? { ym } : {}),
  });
}

/**
 * Money owed to KF (receivables), per customer and per currency with aging buckets — the same rules as
 * the balance-sheet receivable. customerId → that customer's unpaid shipments too. An old server ignores
 * mode=receivables and answers with the plain finance payload, which has no "receivables" key.
 */
export async function fetchCompanyReceivables(customerId?: number, opts: { fresh?: boolean } = {}): Promise<string> {
  // fresh=1 makes the server skip its 5-minute cache. Only the all-customers call sends it (that is the
  // pull-to-refresh case); a one-customer call is cheap and never cached that way.
  return getFinance({
    mode: 'receivables',
    ...(customerId ? { customer: String(customerId) } : opts.fresh ? { fresh: '1' } : {}),
  });
}

async function getFinance(params: Record<string, string>): Promise<string> {
  const base = financeUrl();
  if (!base || !token) {
    throw new Error('회사 현황이 아직 연결되지 않았어요. 설정 → "회사 현황 연결"에서 주소와 토큰을 넣어 주세요.');
  }
  const qs = Object.entries(params)
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .join('&');
  const url = qs ? `${base}${base.includes('?') ? '&' : '?'}${qs}` : base;
  let res: Response;
  try {
    res = await fetch(url, { method: 'GET', headers: { 'X-Dorothy-Token': token, Accept: 'application/json' } });
  } catch {
    throw new Error('회사 서버에 연결할 수 없어요. 주소가 맞는지, 인터넷이 되는지 확인해 주세요.');
  }
  const text = await res.text();
  if (res.status === 401 || res.status === 403) throw new Error('회사 서버가 접근을 거부했어요(토큰 불일치). 설정의 토큰을 확인해 주세요.');
  if (res.status === 404) throw new Error('자금 API(dorothy_finance.php)가 서버에 아직 없어요. 회사 서버 배포를 확인해 주세요.');
  if (!res.ok) throw new Error(`회사 서버 오류 (${res.status}): ${text.slice(0, 300)}`);
  return text;
}

/**
 * The generic read-only data endpoint (dorothy_data.php) sits next to the report endpoint and takes
 * the same token — so the owner doesn't enter a second address. It lets the assistant read ANY table
 * on the site (SELECT only; sensitive tables/columns are blocked/redacted server-side).
 */
function dataUrl(): string {
  if (!endpointUrl) return '';
  if (endpointUrl.includes('dorothy_report.php')) return endpointUrl.replace('dorothy_report.php', 'dorothy_data.php');
  return endpointUrl.replace(/[^/]*(\?.*)?$/, 'dorothy_data.php');
}

async function getData(params: Record<string, string>): Promise<string> {
  const base = dataUrl();
  if (!base || !token) {
    throw new Error('회사 현황이 아직 연결되지 않았어요. 설정 → "회사 현황 연결"에서 주소와 토큰을 넣어 주세요.');
  }
  const qs = Object.entries(params)
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .join('&');
  const url = `${base}${base.includes('?') ? '&' : '?'}${qs}`;
  let res: Response;
  try {
    res = await fetch(url, { method: 'GET', headers: { 'X-Dorothy-Token': token, Accept: 'application/json' } });
  } catch {
    throw new Error('회사 서버에 연결할 수 없어요. 주소가 맞는지, 인터넷이 되는지 확인해 주세요.');
  }
  const text = await res.text();
  if (res.status === 401 || res.status === 403) throw new Error('회사 서버가 접근을 거부했어요(토큰 불일치). 설정의 토큰을 확인해 주세요.');
  // A table that does not exist or is blocked (passwords, tokens, passports): newer servers answer 400, older 404.
  if (!res.ok && text.includes('table_not_found_or_blocked')) throw new Error('그 표는 없거나, 민감 정보라 도로시가 볼 수 없게 막혀 있어요. company_tables로 표 이름을 확인해 주세요.');
  if (res.status === 404) throw new Error('범용 읽기 API(dorothy_data.php)가 서버에 아직 없어요. 회사 서버 배포를 확인해 주세요.');
  if (!res.ok) throw new Error(`회사 서버 오류 (${res.status}): ${text.slice(0, 300)}`);
  return text;
}

/** Lists the tables Dorothy may read on the company site (+ row counts). */
export async function fetchCompanyTables(): Promise<string> {
  return getData({ mode: 'tables' });
}

/** 기기 날짜 기준 오늘 'YYYY-MM-DD'. */
function localYmd(d = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** 행의 etd 를 'YYYY-MM-DD' 로(없거나 형식이 다르면 ''). 서버 kf_carrier_schedule.etd 는 DATE. */
function rowEtd(r: Record<string, unknown>): string {
  const m = String(r?.etd ?? '').match(/^(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : '';
}

function parseRowsPayload(text: string): { rows: Record<string, unknown>[]; total: number | null } {
  const j = JSON.parse(text) as unknown;
  const obj = j as { rows?: unknown; data?: unknown; items?: unknown; total?: unknown };
  const rows = obj?.rows ?? obj?.data ?? obj?.items ?? (Array.isArray(j) ? j : []);
  const total = typeof obj?.total === 'number' ? obj.total : null;
  return { rows: Array.isArray(rows) ? (rows as Record<string, unknown>[]) : [], total };
}

export type CarrierRowsResult = {
  /** 오늘 이후(오늘 포함) 출항 선편, 출항일 빠른 순. */
  rows: Record<string, unknown>[];
  /** 서버에 더 있는데 한 번에 다 못 받았으면 true(서버 한도 200행). */
  truncated: boolean;
};

const CARRIER_LIMIT = 200; // dorothy_data.php rows 모드 상한

/**
 * Every readable table with its columns in one call (mode=schema), so Dorothy can go straight to
 * company_rows / company_aggregate. Falls back to the plain table list on a server without it.
 */
export async function fetchCompanySchema(): Promise<string> {
  try {
    return await getData({ mode: 'schema' });
  } catch {
    return getData({ mode: 'tables' });
  }
}

/**
 * Exact sums / counts computed by the server (mode=aggregate), instead of paging rows and adding
 * them up. Money sums are split by currency server-side. Filters are exact matches.
 */
export async function fetchCompanyAggregate(opts: {
  table: string;
  fn: 'sum' | 'count' | 'avg' | 'min' | 'max';
  col?: string;
  groupBy?: string;
  dateCol?: string;
  from?: string;
  to?: string;
  filters?: Record<string, string>;
  limit?: number;
}): Promise<string> {
  const t = (opts.table || '').trim();
  if (!t) throw new Error('테이블 이름이 비어 있어요.');
  const p: Record<string, string> = { mode: 'aggregate', table: t, fn: opts.fn };
  if (opts.col) p.col = opts.col;
  if (opts.groupBy) p.group_by = opts.groupBy;
  if (opts.dateCol) p.date_col = opts.dateCol;
  if (opts.from) p.from = opts.from;
  if (opts.to) p.to = opts.to;
  if (opts.filters && Object.keys(opts.filters).length) p.filters = JSON.stringify(opts.filters);
  if (opts.limit) p.limit = String(opts.limit);
  try {
    return await getData(p);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    // An older server answers 400 unknown_mode: say so plainly instead of a raw error.
    if (/unknown_mode/.test(msg)) throw new Error('회사 서버가 아직 합계 기능을 몰라요(서버 업데이트 필요). company_rows로 행을 읽어 주세요.');
    // The server refuses to total a money column whose currency it cannot tell (so ₱ and ₩ are never added).
    if (/currency_unknown/.test(msg)) throw new Error('이 금액 칸은 통화(₱/₩)를 알 수 없어 서버가 합계를 거절했어요. 통화 칸으로 거르거나(filters) company_finance·company_receivables를 쓰세요.');
    throw e;
  }
}

/**
 * 선사 사이트에서 수집해 서버 테이블(kf_carrier_schedule)에 적재된 선편 중 '오늘 이후 출항'만, 출항일
 * 빠른 순으로 돌려준다. 자동 Sailing 공급용. 테이블이 아직 없거나 비면 빈 배열.
 *
 * 서버가 since_col/since_val(etd >= 오늘)을 알면 서버에서 거르고, 모르는 예전 서버면 그 값을 무시하고
 * 지난 행부터 주므로(첫 행이 오늘 이전), 그때는 최신 출항순(desc)으로 다시 받아 앱에서 거른다.
 */
export async function fetchUpcomingCarrierRows(today = localYmd()): Promise<CarrierRowsResult> {
  const base = { mode: 'rows', table: 'kf_carrier_schedule', limit: String(CARRIER_LIMIT), order: 'etd' };
  const upcoming = (rs: Record<string, unknown>[]) =>
    rs.filter((r) => { const e = rowEtd(r); return e !== '' && e >= today; }).sort((a, b) => rowEtd(a).localeCompare(rowEtd(b)));
  let first: { rows: Record<string, unknown>[]; total: number | null } | null = null;
  try {
    first = parseRowsPayload(await getData({ ...base, dir: 'asc', since_col: 'etd', since_val: today }));
  } catch {
    first = null; // since 를 거부하는 서버일 수도 있으니 아래 방식으로 한 번 더
  }
  if (first && first.rows.every((r) => { const e = rowEtd(r); return e === '' || e >= today; })) {
    return {
      rows: upcoming(first.rows),
      truncated: first.total !== null ? first.total > first.rows.length : first.rows.length >= CARRIER_LIMIT,
    };
  }
  // 예전 서버(since 미지원): 가장 늦은 출항부터 200행을 받아 오늘 이후만 남긴다.
  try {
    const desc = parseRowsPayload(await getData({ ...base, dir: 'desc' }));
    const rows = upcoming(desc.rows);
    // 받은 200행이 전부 미래면, 그보다 가까운 출항이 더 있을 수 있다.
    const truncated = desc.rows.length >= CARRIER_LIMIT && rows.length === desc.rows.length && (desc.total === null || desc.total > desc.rows.length);
    return { rows, truncated };
  } catch {
    return { rows: first ? upcoming(first.rows) : [], truncated: false };
  }
}

/** (예전 이름) 오늘 이후 출항 선편 행 배열. */
export async function fetchCarrierScheduleRows(): Promise<Record<string, unknown>[]> {
  return (await fetchUpcomingCarrierRows()).rows;
}

/**
 * 선사 실시간 수집을 서버에 트리거한다: eKMTC(dorothy_fetch_ekmtc.php), ONE(dorothy_fetch_one.php).
 * 서버가 선사 공개 스케줄을 긁어 kf_carrier_schedule 에 저장하고, 이어서 syncCarrierSchedule 로 읽어 오면 최신 선편이 들어온다.
 * 하나라도 성공하면 ok(저장·수집 건수는 합계). 엔드포인트가 없거나(옛 서버) 실패한 선사는 조용히 넘어간다.
 * HMM 은 선사 사이트가 서버 접속을 막아 아직 없음(사무실 PC 경로 필요).
 */
export async function triggerCarrierFetch(): Promise<{ ok: boolean; saved?: number; collected?: number }> {
  if (!endpointUrl || !token) return { ok: false };
  const urlFor = (file: string) =>
    endpointUrl.includes('dorothy_report.php') ? endpointUrl.replace('dorothy_report.php', file) : endpointUrl.replace(/[^/]*(\?.*)?$/, file);
  const one = async (file: string) => {
    try {
      const res = await fetch(urlFor(file), { method: 'GET', headers: { 'X-Dorothy-Token': token, Accept: 'application/json' } });
      return (await res.json()) as { ok?: boolean; saved?: number; collected?: number };
    } catch {
      return { ok: false };
    }
  };
  const results = await Promise.all(['dorothy_fetch_ekmtc.php', 'dorothy_fetch_one.php'].map(one));
  const good = results.filter((j) => j.ok);
  if (!good.length) return { ok: false };
  return { ok: true, saved: good.reduce((n, j) => n + (j.saved ?? 0), 0), collected: good.reduce((n, j) => n + (j.collected ?? 0), 0) };
}

/** Lists one table's columns (name/type). */
export async function fetchCompanyColumns(table: string): Promise<string> {
  const t = (table || '').trim();
  if (!t) throw new Error('테이블 이름이 비어 있어요.');
  return getData({ mode: 'columns', table: t });
}

/** Reads rows from one table, with optional text search / exact filter / order / paging. */
export async function fetchCompanyRows(opts: {
  table: string;
  limit?: number;
  offset?: number;
  q?: string;
  whereCol?: string;
  whereVal?: string;
  order?: string;
  dir?: 'asc' | 'desc';
  sinceCol?: string;
  sinceVal?: string;
  untilVal?: string;
}): Promise<string> {
  const t = (opts.table || '').trim();
  if (!t) throw new Error('테이블 이름이 비어 있어요.');
  const p: Record<string, string> = { mode: 'rows', table: t };
  if (opts.limit) p.limit = String(opts.limit);
  if (opts.offset) p.offset = String(opts.offset);
  if (opts.q) p.q = opts.q;
  if (opts.whereCol) { p.where_col = opts.whereCol; p.where_val = opts.whereVal ?? ''; }
  if (opts.order) { p.order = opts.order; if (opts.dir) p.dir = opts.dir; }
  const ranged = !!opts.sinceCol && !!(opts.sinceVal || opts.untilVal);
  if (ranged && opts.sinceCol) {
    p.since_col = opts.sinceCol;
    if (opts.sinceVal) p.since_val = opts.sinceVal;
    if (opts.untilVal) p.until_val = opts.untilVal;
  }
  const text = await getData(p);
  // An older server silently ignores since_col and returns unfiltered rows; it also has no has_more.
  if (ranged && !/"has_more"\s*:/.test(text)) {
    throw new Error('회사 서버가 아직 범위 조건(since_col)을 몰라요(서버 업데이트 필요). order로 정렬해 읽어 주세요.');
  }
  return text;
}

/**
 * Intake photos for one shipment (조회번호), as ready-to-display absolute image URLs. The endpoint
 * (dorothy_photos.php) is a sibling of the report endpoint and takes the same token.
 */
export async function fetchCompanyPhotos(trackingNo: string): Promise<string> {
  const no = (trackingNo || '').trim();
  if (!no) throw new Error('조회번호가 비어 있어요.');
  if (!endpointUrl || !token) {
    throw new Error('회사 현황이 아직 연결되지 않았어요. 설정 → "회사 현황 연결"에서 주소와 토큰을 넣어 주세요.');
  }
  const base = endpointUrl.includes('dorothy_report.php')
    ? endpointUrl.replace('dorothy_report.php', 'dorothy_photos.php')
    : endpointUrl.replace(/[^/]*(\?.*)?$/, 'dorothy_photos.php');
  const url = `${base}${base.includes('?') ? '&' : '?'}no=${encodeURIComponent(no)}`;
  let res: Response;
  try {
    res = await fetch(url, { method: 'GET', headers: { 'X-Dorothy-Token': token, Accept: 'application/json' } });
  } catch {
    throw new Error('회사 서버에 연결할 수 없어요. 주소가 맞는지, 인터넷이 되는지 확인해 주세요.');
  }
  const text = await res.text();
  if (res.status === 401 || res.status === 403) throw new Error('회사 서버가 접근을 거부했어요(토큰 불일치). 설정의 토큰을 확인해 주세요.');
  if (res.status === 404) throw new Error('사진 조회 API(dorothy_photos.php)가 서버에 아직 없어요. 회사 서버 배포를 확인해 주세요.');
  if (!res.ok) throw new Error(`회사 서버 오류 (${res.status}): ${text.slice(0, 300)}`);
  return text;
}

/** KF 서버 견적 미리보기(dorothy_report.php?mode=quote_preview) 결과. 통화별 합계는 절대 서로 더하지 않는다. */
export type CompanyQuotePreview = {
  ok: boolean;
  as_of?: string;
  kind?: string;
  customer?: string | null;
  /** '고객 계약단가' | '기본 요금표' | '기본 요금표(중량별 자동단가)' */
  rate_source?: string;
  rates?: { per_kg: number | null; per_cbm: number | null; currency: string };
  basis?: string | null;
  min_charge_note?: string | null;
  extra_lines?: { label: string; amount: number; currency: string }[];
  totals?: { currency: string; amount: number }[];
  warnings?: string[];
  /** 계산에 더 필요한 값('kg' | 'cbm'). */
  needs?: string;
  ambiguous?: boolean;
  candidates?: string[];
  message?: string;
  error?: string;
};

/**
 * 새 견적을 회사 요금 계산기로 미리 본다(읽기 전용). 이 모드가 아직 배포되지 않은 서버는 기본 보고서를
 * 돌려주므로, 견적 응답 모양(rate_source·needs·ambiguous)이 아니면 실패로 던진다 → 호출부가 폰 단가로.
 */
export async function fetchCompanyQuotePreview(q: {
  kind: 'dry' | 'frozen' | 'air' | 'air_food';
  cbm?: number | null;
  kg?: number | null;
  items?: string[];
  customer?: string | null;
  region?: string | null;
}, timeoutMs = 8000): Promise<CompanyQuotePreview> {
  const p: Record<string, string> = { mode: 'quote_preview', kind: q.kind };
  if (q.cbm != null && Number.isFinite(q.cbm) && q.cbm > 0) p.cbm = String(q.cbm);
  if (q.kg != null && Number.isFinite(q.kg) && q.kg > 0) p.kg = String(q.kg);
  if (q.items?.length) p.items = JSON.stringify(q.items);
  if (q.customer?.trim()) p.customer = q.customer.trim();
  if (q.region?.trim()) p.region = q.region.trim();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const text = await Promise.race([
    get(p),
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('회사 서버 응답이 늦어요.')), timeoutMs);
    }),
  ]).finally(() => clearTimeout(timer));
  let d: CompanyQuotePreview;
  try {
    d = JSON.parse(text) as CompanyQuotePreview;
  } catch {
    throw new Error('회사 서버 견적 응답을 읽지 못했어요.');
  }
  if (!d || typeof d !== 'object') throw new Error('회사 서버 견적 응답을 읽지 못했어요.');
  if (d.ok === false) throw new Error(d.error || '회사 서버가 견적을 계산하지 못했어요.');
  if (typeof d.rate_source !== 'string' && !d.needs && !d.ambiguous) throw new Error('회사 서버에 견적 미리보기가 아직 없어요(배포 전).');
  return d;
}

/** dorothy_report.php 옆의 다른 도로시 주소(file) + 물음표 뒤 값들. 토큰은 넣지 않는다(토큰은 늘 머리줄로만). */
export function companyFileUrl(file: string, params: Record<string, string> = {}): string {
  const base = endpointUrl.includes('dorothy_report.php') ? endpointUrl.replace('dorothy_report.php', file) : endpointUrl.replace(/[^/]*(\?.*)?$/, file);
  const qs = Object.entries(params)
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .join('&');
  return qs ? `${base}${base.includes('?') ? '&' : '?'}${qs}` : base;
}

/**
 * 토큰이 있어야 받을 수 있는 그림 한 장(예: PC 원격 조작 스크린샷)을 같은 토큰 머리줄로 받아 base64 로 돌려준다.
 * 주소에 토큰을 넣지 않으려고 이렇게 받는다(받은 걸 폰 임시 파일로 저장해 보여 주는 건 부르는 쪽).
 */
export async function companyFetchBase64(file: string, params: Record<string, string>, timeoutMs = 30000): Promise<{ base64: string; mime: string }> {
  if (!endpointUrl || !token) {
    throw new Error('회사 현황이 아직 연결되지 않았어요. 설정 → "회사 현황 연결"에서 주소와 토큰을 넣어 주세요.');
  }
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  let res: Response;
  let buf: ArrayBuffer;
  try {
    res = await fetch(companyFileUrl(file, params), { method: 'GET', headers: { 'X-Dorothy-Token': token, Accept: 'image/*' }, signal: ctrl.signal });
    buf = await res.arrayBuffer();
  } catch {
    throw new Error('회사 서버에 연결할 수 없어요(인터넷 또는 응답 늦음).');
  } finally {
    clearTimeout(timer);
  }
  if (res.status === 401 || res.status === 403) throw new Error('회사 서버가 접근을 거부했어요(토큰 불일치). 설정의 토큰을 확인해 주세요.');
  if (res.status === 404) throw new Error('그림이 서버에 없어요(지워졌거나 아직 안 올라옴).');
  if (!res.ok) throw new Error(`회사 서버 오류 (${res.status})`);
  const mime = (res.headers.get('content-type') || 'image/jpeg').split(';')[0].trim();
  if (!mime.startsWith('image/')) throw new Error('서버가 그림이 아닌 것을 보냈어요.');
  const bytes = new Uint8Array(buf);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return { base64: btoa(bin), mime };
}

/**
 * (wave4 PB) dorothy_report.php 옆의 다른 도로시 주소(dorothy_watch.php·dorothy_kakao_send.php·dorothy_mail.php·
 * dorothy_call.php)를 같은 토큰 헤더로 부른다. body 가 있으면 POST JSON. 서버의 {ok:false,message} 는 그대로 돌려준다
 * (호출부가 이유를 보여 주게). 연결 실패·토큰 거절·배포 전(404)은 한국어 오류로 던진다.
 */
export async function companyCall<T = Record<string, unknown>>(
  file: string,
  opts: { params?: Record<string, string>; body?: Record<string, unknown>; timeoutMs?: number } = {},
): Promise<T & { ok?: boolean; error?: string; message?: string }> {
  if (!endpointUrl || !token) {
    throw notSent('회사 현황이 아직 연결되지 않았어요. 설정 → "회사 현황 연결"에서 주소와 토큰을 넣어 주세요.');
  }
  const url = companyFileUrl(file, opts.params);
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), opts.timeoutMs ?? 30000);
  let res: Response;
  try {
    res = await fetch(url, {
      method: opts.body ? 'POST' : 'GET',
      headers: { 'X-Dorothy-Token': token, Accept: 'application/json', ...(opts.body ? { 'Content-Type': 'application/json' } : {}) },
      ...(opts.body ? { body: JSON.stringify(opts.body) } : {}),
      signal: ctrl.signal,
    });
  } catch {
    throw new Error('회사 서버에 연결할 수 없어요(인터넷 또는 응답 늦음).');
  } finally {
    clearTimeout(timer);
  }
  const text = await res.text();
  if (res.status === 401 || res.status === 403) throw notSent('회사 서버가 접근을 거부했어요(토큰 불일치). 설정의 토큰을 확인해 주세요.');
  if (res.status === 404 && !text.trim().startsWith('{')) throw notSent(`이 기능의 서버 파일(${file})이 아직 배포되지 않았어요.`);
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`회사 서버 응답을 읽지 못했어요 (${res.status}).`);
  }
}
/** 서버가 요청을 받지 않은 게 확실한 오류(연결 안 함·토큰 거절·서버 파일 없음). 길 이어 보내기(sendRoute)가 이 표시를 보고 '분명한 실패'로 다룬다. */
const notSent = (message: string): Error => Object.assign(new Error(message), { notSent: true });
