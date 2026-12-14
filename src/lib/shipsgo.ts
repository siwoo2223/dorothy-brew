/**
 * ShipsGo API v2 — 읽기 전용 클라이언트(GitHub #237/#238 "출항했어?" 확인).
 *
 * 공개 문서(2026-12-14에 읽음): https://api.shipsgo.com/docs/v2/ · 명세 https://api.shipsgo.com/docs/v2/specs/openapi.json
 *  - 주소: https://api.shipsgo.com/v2 · 인증: 요청 머리글 X-Shipsgo-User-Token
 *  - GET /ocean/shipments?filters[container_number]=eq:AAAU7777777 (또는 filters[booking_number]=eq:…) → { message, shipments[], meta }
 *  - GET /ocean/shipments/{id} → { message, shipment }  (route, containers[].movements[]: event DEPA·ARRV…, status ACT|EST, timestamp)
 *  - 크레딧은 화물을 "등록"(POST /ocean/shipments)할 때만 문서에 나온다(응답 머리글 X-Shipsgo-Credits-Cost, 402). 조회(GET)에는 없다.
 *
 * 이 파일은 GET만 보낸다 — 등록(POST)·수정(PATCH)·삭제(DELETE)를 보내는 코드가 아예 없다(sgGet 하나뿐).
 * 토큰은 이 기기에만(SecureStore) 두고, 기록·대화·오류 글에 넣지 않는다(오류 글은 scrub으로 한 번 더 지운다).
 * 응답 안의 글(선박·항구·선사 이름)은 밖에서 온 자료다: 짧게 자르고 글자만 남긴다. 날짜는 받은 그대로만 — 없으면 null.
 *
 * 순수 함수(parseShipment·cleanToken·tokenProblem …)와 가짜 fetch로 도는 요청은 tests/shipsgo.test.ts.
 * 실제 B/L·컨테이너 번호는 테스트에 쓰지 않는다(저장소 공개).
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

export const SHIPSGO_BASE = 'https://api.shipsgo.com/v2';
const TOKEN_KEY = 'dorothy.shipsgoToken';
const TIMEOUT_MS = 15000;

export type SgLocation = { code: string; name: string; timezone: string };
export type SgMovement = {
  /** EMSH·GTIN·LOAD·DEPA·ARRV·DISC·GTOT·EMRT 중 하나(그 밖의 값은 버린다). */
  event: string;
  /** ACT=실제, EST=예정. 그 밖의 값·빈 값은 null — 절대 '실제'로 치지 않는다. */
  status: 'ACT' | 'EST' | null;
  location: SgLocation | null;
  /** ShipsGo가 준 시각 글 그대로(ISO 8601, 보통 그 항구 시간대 오프셋이 붙는다). 없으면 ''. */
  timestamp: string;
  vessel: string;
  voyage: string;
};
export type SgContainer = { number: string; status: string; movements: SgMovement[] };
export type SgShipment = {
  id: number;
  status: string;
  carrier: string;
  containerNumber: string;
  bookingNumber: string;
  containerCount: number | null;
  pol: SgLocation | null;
  pod: SgLocation | null;
  /** 경로 날짜(실제/예정 구분이 없는 칸). 받은 글 그대로, 없으면 ''. */
  routeLoading: string;
  routeDischarge: string;
  containers: SgContainer[];
  /** 'YYYY-MM-DD HH:MM:SS' — 문서상 UTC. */
  checkedAt: string;
  updatedAt: string;
  discarded: boolean;
};

export type SgErrorKind = 'no_token' | 'bad_token' | 'forbidden' | 'credits' | 'not_found' | 'rate' | 'server' | 'network' | 'shape';

/** 사장님께 보일 글만 담는 오류. 토큰·응답 본문은 들어가지 않는다. */
export class ShipsGoError extends Error {
  kind: SgErrorKind;
  constructor(kind: SgErrorKind, message: string) {
    super(message);
    this.name = 'ShipsGoError';
    this.kind = kind;
  }
}

const EVENTS = new Set(['EMSH', 'GTIN', 'LOAD', 'DEPA', 'ARRV', 'DISC', 'GTOT', 'EMRT']);
const SHIPMENT_STATUS = new Set(['NEW', 'INPROGRESS', 'BOOKED', 'LOADED', 'SAILING', 'ARRIVED', 'DISCHARGED', 'UNTRACKED']);
const CONTAINER_STATUS = new Set(['EMPTY_SHIPPER', 'GATE_IN', 'LOADED', 'SAILING', 'ARRIVED', 'DISCHARGED', 'GATE_OUT', 'EMPTY_RETURN', 'UNKNOWN', 'BOOKED']);

const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const raw = (v: unknown): string => (typeof v === 'string' || typeof v === 'number' ? String(v).trim() : '');

/** 밖에서 온 이름(선박·항구·선사): 글자·숫자·흔한 기호만, 한 줄, 최대 max자. 지시문이 길게 실려 오지 못하게 한다. */
export function safeName(v: unknown, max = 40): string {
  return raw(v)
    .replace(/[^\p{L}\p{N} .,'()/&+-]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

/** 번호·코드: 영문 대문자·숫자·하이픈·밑줄만. */
const safeCode = (v: unknown, max = 30) => raw(v).toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, max);
/** 시각 글: 숫자와 ISO 기호만(그 밖의 글자가 섞였으면 빈 글 → '날짜 없음'으로 다룬다). */
const safeStamp = (v: unknown) => {
  const s = raw(v);
  return /^[0-9T:.+Z -]{10,35}$/.test(s) ? s : '';
};
/** IANA 시간대 이름 모양('Asia/Seoul')만. */
const safeZone = (v: unknown) => {
  const s = raw(v);
  return /^[A-Za-z_]+(?:\/[A-Za-z0-9_+-]+){1,2}$/.test(s) ? s : '';
};

function toLocation(v: unknown): SgLocation | null {
  const o = obj(v);
  if (!o) return null;
  const code = safeCode(o.code, 8);
  const name = safeName(o.name);
  if (!code && !name) return null;
  return { code, name, timezone: safeZone(o.timezone) };
}

function toMovement(v: unknown): SgMovement | null {
  const o = obj(v);
  if (!o) return null;
  const event = safeCode(o.event, 6);
  if (!EVENTS.has(event)) return null;
  const st = raw(o.status).toUpperCase();
  return {
    event,
    status: st === 'ACT' ? 'ACT' : st === 'EST' ? 'EST' : null,
    location: toLocation(o.location),
    timestamp: safeStamp(o.timestamp),
    vessel: safeName(obj(o.vessel)?.name),
    voyage: safeName(o.voyage, 20),
  };
}

/**
 * 화물 상세(또는 목록의 한 줄) → SgShipment. 모양이 다르면 null — 짐작해서 채우지 않는다.
 * 모르는 상태 값은 'UNKNOWN', 모르는 이동 종류는 버리고, ACT/EST가 아닌 표시는 null로 둔다.
 */
export function parseShipment(v: unknown): SgShipment | null {
  const o = obj(v);
  if (!o) return null;
  const id = Number(o.id);
  if (!Number.isInteger(id) || id <= 0) return null;
  const route = obj(o.route);
  const pol = obj(route?.port_of_loading);
  const pod = obj(route?.port_of_discharge);
  const status = safeCode(o.status, 20);
  const containers: SgContainer[] = (Array.isArray(o.containers) ? o.containers : [])
    .map((c): SgContainer | null => {
      const co = obj(c);
      if (!co) return null;
      const cs = safeCode(co.status, 20);
      return {
        number: safeCode(co.number, 20),
        status: CONTAINER_STATUS.has(cs) ? cs : 'UNKNOWN',
        movements: (Array.isArray(co.movements) ? co.movements : []).map(toMovement).filter((m): m is SgMovement => !!m),
      };
    })
    .filter((c): c is SgContainer => !!c);
  const count = Number(o.container_count);
  return {
    id,
    status: SHIPMENT_STATUS.has(status) ? status : 'UNKNOWN',
    carrier: safeName(obj(o.carrier)?.name) || safeCode(obj(o.carrier)?.scac, 6),
    containerNumber: safeCode(o.container_number, 20),
    bookingNumber: safeCode(o.booking_number, 30),
    containerCount: Number.isInteger(count) && count >= 0 ? count : null,
    pol: toLocation(pol?.location),
    pod: toLocation(pod?.location),
    routeLoading: safeStamp(pol?.date_of_loading),
    routeDischarge: safeStamp(pod?.date_of_discharge),
    containers,
    checkedAt: safeStamp(o.checked_at),
    updatedAt: safeStamp(o.updated_at),
    discarded: o.discarded_at != null && raw(o.discarded_at) !== '',
  };
}

/* ───────────── 토큰 ───────────── */

/** 붙여 넣을 때 섞인 공백·줄바꿈을 뺀다. */
export function cleanToken(v: string): string {
  return String(v ?? '').replace(/\s+/g, '');
}

/** 문제가 없으면 null, 있으면 사장님께 보일 글(토큰 값은 넣지 않는다). */
export function tokenProblem(v: string): string | null {
  const t = cleanToken(v);
  if (!t) return 'ShipsGo 토큰이 비어 있어요.';
  if (!/^[\x21-\x7E]+$/.test(t)) return '토큰에 한글이나 특수 글자가 섞였어요. ShipsGo 화면의 토큰만 복사해 주세요.';
  if (t.length < 16) return '토큰이 너무 짧아요. 끝까지 다 복사됐는지 확인해 주세요.';
  if (t.length > 300) return '토큰이 너무 길어요. 토큰만 복사됐는지 확인해 주세요.';
  return null;
}

/** 화면에 보일 가린 토큰: 끝 4자만. */
export function maskToken(v: string): string {
  const t = cleanToken(v);
  return t ? `…${t.slice(-4)}` : '';
}

/** 글에서 토큰을 지운다(네트워크 오류 글에 머리글 값이 섞여 나오는 경우 대비). */
export function scrub(text: string, token: string): string {
  const t = cleanToken(token);
  return t ? String(text).split(t).join('(토큰 가림)') : String(text);
}

export async function loadShipsGoToken(): Promise<string> {
  try {
    const v = Platform.OS === 'web' ? await AsyncStorage.getItem(TOKEN_KEY) : await SecureStore.getItemAsync(TOKEN_KEY);
    return cleanToken(v ?? '');
  } catch {
    return '';
  }
}

/** 저장(빈 글이면 지운다). 모양이 틀리면 저장하지 않고 이유를 던진다. */
export async function saveShipsGoToken(value: string): Promise<void> {
  const t = cleanToken(value);
  if (t) {
    const problem = tokenProblem(t);
    if (problem) throw new ShipsGoError('bad_token', problem);
  }
  if (Platform.OS === 'web') {
    if (t) await AsyncStorage.setItem(TOKEN_KEY, t);
    else await AsyncStorage.removeItem(TOKEN_KEY);
  } else if (t) await SecureStore.setItemAsync(TOKEN_KEY, t);
  else await SecureStore.deleteItemAsync(TOKEN_KEY);
}

/** 설정 화면용: 저장된 토큰의 끝 4자(없으면 ''). */
export async function shipsGoTokenHint(): Promise<string> {
  const t = await loadShipsGoToken();
  return t ? t.slice(-4) : '';
}

/* ───────────── 요청(GET만) ───────────── */

export type SgDeps = { token: string; fetchImpl?: typeof fetch; timeoutMs?: number };

function statusError(status: number): ShipsGoError {
  if (status === 401) return new ShipsGoError('bad_token', 'ShipsGo가 토큰을 받아 주지 않았어요(401). 설정 → ShipsGo 연결에서 토큰을 다시 붙여 넣어 주세요.');
  if (status === 402) return new ShipsGoError('credits', 'ShipsGo가 크레딧 부족(402)이라고 답했어요. 조회만 했고 새로 등록한 것은 없어요. ShipsGo 화면에서 확인해 주세요.');
  if (status === 403) return new ShipsGoError('forbidden', '이 ShipsGo 토큰으로는 볼 권한이 없어요(403). 토큰을 만든 계정의 권한을 확인해 주세요.');
  if (status === 404) return new ShipsGoError('not_found', 'ShipsGo에 그 화물이 없어요(404).');
  if (status === 429) return new ShipsGoError('rate', 'ShipsGo 요청이 너무 많아요(429, 회사 전체 1분 100번). 1분 뒤 다시 해 주세요.');
  if (status >= 500) return new ShipsGoError('server', `ShipsGo 서버가 지금 답을 못 해요(${status}). 잠시 뒤 다시 해 주세요.`);
  return new ShipsGoError('server', `ShipsGo가 요청을 받아 주지 않았어요(${status}).`);
}

/** 유일한 요청 함수. 항상 GET, 항상 api.shipsgo.com/v2 아래. 본문을 보내지 않는다. */
async function sgGet(path: string, query: Record<string, string>, deps: SgDeps): Promise<Record<string, unknown>> {
  const token = cleanToken(deps.token);
  if (!token) throw new ShipsGoError('no_token', 'ShipsGo 토큰이 없어요.');
  const problem = tokenProblem(token);
  if (problem) throw new ShipsGoError('bad_token', problem);
  const qs = Object.entries(query)
    .map(([k, v]) => `${encodeURIComponent(k).replace(/%5B/g, '[').replace(/%5D/g, ']')}=${encodeURIComponent(v)}`)
    .join('&');
  const url = `${SHIPSGO_BASE}${path}${qs ? `?${qs}` : ''}`;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), deps.timeoutMs ?? TIMEOUT_MS);
  let res: Response;
  try {
    res = await (deps.fetchImpl ?? fetch)(url, { method: 'GET', headers: { 'X-Shipsgo-User-Token': token, Accept: 'application/json' }, signal: ctl.signal });
  } catch {
    // 원래 오류 글은 쓰지 않는다(머리글 값이 섞여 나올 수 있다).
    throw new ShipsGoError('network', 'ShipsGo에 연결하지 못했어요(인터넷 또는 응답 늦음). 잠시 뒤 다시 해 주세요.');
  } finally {
    clearTimeout(timer);
  }
  if (!res.ok) throw statusError(res.status);
  try {
    const j = obj(JSON.parse(await res.text()));
    if (j) return j;
  } catch {
    // 아래에서 같은 글로 던진다
  }
  throw new ShipsGoError('shape', 'ShipsGo 응답을 읽지 못했어요(모양이 문서와 달라요).');
}

export type SgFind = { by: 'container_number' | 'booking_number'; value: string };

/**
 * 내 ShipsGo 계정에 이미 등록된 화물 중에서 번호로 찾는다(목록 조회 — 새로 등록하지 않는다).
 * 돌려준 줄의 번호가 요청한 번호와 다르면 버린다(다른 화물의 날짜를 보여 주지 않으려고): 컨테이너 번호로 찾았을 때는
 * 목록의 대표 컨테이너 번호가 다를 수 있어(여러 컨테이너 화물) 상세에서 다시 맞춰 본다 — matchesFind.
 */
export async function findOceanShipments(find: SgFind, deps: SgDeps): Promise<{ shipments: SgShipment[]; more: boolean }> {
  const value = safeCode(find.value, 30);
  if (!value) return { shipments: [], more: false };
  const j = await sgGet('/ocean/shipments', { [`filters[${find.by}]`]: `eq:${value}`, take: '5' }, deps);
  if (!Array.isArray(j.shipments)) throw new ShipsGoError('shape', 'ShipsGo 응답을 읽지 못했어요(화물 목록이 없어요).');
  const shipments = j.shipments.map(parseShipment).filter((s): s is SgShipment => !!s);
  return { shipments, more: obj(j.meta)?.more === true };
}

/** 화물 한 건의 상세(이동 기록 포함). */
export async function getOceanShipment(id: number, deps: SgDeps): Promise<SgShipment> {
  if (!Number.isInteger(id) || id <= 0) throw new ShipsGoError('shape', 'ShipsGo 화물 번호가 이상해요.');
  const j = await sgGet(`/ocean/shipments/${id}`, {}, deps);
  const s = parseShipment(j.shipment);
  if (!s) throw new ShipsGoError('shape', 'ShipsGo 응답을 읽지 못했어요(화물 상세가 없어요).');
  return s;
}

/** 상세 화물이 정말 요청한 번호의 화물인지. */
export function matchesFind(s: SgShipment, find: SgFind): boolean {
  const value = safeCode(find.value, 30);
  if (!value) return false;
  if (find.by === 'booking_number') return s.bookingNumber === value;
  return s.containerNumber === value || s.containers.some((c) => c.number === value);
}

/** 설정 화면 [연결 확인]: 목록 1건만 읽어 본다(조회). 되면 true, 안 되면 ShipsGoError를 던진다. */
export async function checkShipsGoToken(deps: SgDeps): Promise<true> {
  const j = await sgGet('/ocean/shipments', { take: '1' }, deps);
  if (!Array.isArray(j.shipments)) throw new ShipsGoError('shape', 'ShipsGo 응답을 읽지 못했어요(화물 목록이 없어요).');
  return true;
}
