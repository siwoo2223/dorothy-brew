/**
 * 송장방 박스 정리 - 순수 함수만(테스트: tests/songjang.test.ts).
 *
 * 2026-12-15 사장님 요청(안 A): 한국지사가 송장방에 "어디 물건?"·"지역?"·"몇 차?"·"이름없음"을 묻거나 입고 박스를 올리면,
 * 도로시가 어느 고객·지역·냉동/드라이/항공·몇 차인지 근거와 함께 답장 초안 카드로 올린다. 보내기는 사장님이 [보내기]를 눌러야만.
 *
 * 주인 찾는 순서(사장님 설명, wiki/팀/업무-물류운영팀.md):
 *  1. 라벨의 'KF냉동 - 고객코드' → 바로 그 고객(가장 강한 근거)
 *  2. 택배 송장번호 → 고객방에 고객이 보낸 송장번호와 맞춤(이것 하나로도 확실)
 *  3. 라벨의 보내는 업체 → 고객방에서 그 업체를 말한 고객
 *  4. 이름·상호 조각, 고객방의 "N박스 보냈어요" 같은 발송 알림, 서버 입고 기록
 * 확실(high)은 1·2가 맞았거나, 서로 다른 근거가 둘 이상 같은 고객을 가리키고 2등과 차이가 날 때만. 아니면 "확인 중이에요"와 후보.
 * 스티커를 붙인 뒤 답이 바뀌면 재작업이라(09-23, 10-22) 근거가 약하면 정하지 않는다.
 */
import { pickKfVoyages, type KfVoyage } from './schedulePlan';
import { isOwnerQuestion } from './ownerHuntText';
import { isPhotoOnly, type ChatLine } from './unidentifiedText';
import { carrierCode, normalizeParcelNo, CARRIERS, type CarrierCode } from './parcel';

export const DEFAULT_SONGJANG_ROOMS = ['송장방'];
/** 송장방에서 답을 하는 쪽(이 사람이 뒤에 말하면 이미 답한 것으로 본다). 설정에서 바꾼다. 사장님 카톡 이름도 넣어 두면 좋다. */
export const DEFAULT_ANSWERERS = ['손팀장', '양대리'];

export type SjType = '냉동' | '드라이' | '항공';
export type SjMsg = { time: number; room: string; app: string; sender: string; text: string; via: 'phone' | 'pc' };
export type SjKind = 'question' | 'inbound' | 'photo' | 'answer' | 'other';

/**
 * 송장방 사진의 글자 인식 결과(사무실 PC 도우미가 dorothy_kakao_inbox.php 의 photos[] 로 줄 때만 있음).
 * 글 올린 것과 똑같이 맞춘다 — 따로 정한 칸(송장번호·라벨 코드·보내는 분)은 글에 덧붙여 같은 규칙으로 읽힌다.
 */
export type SjPhotoText = {
  id?: string;
  time: number;
  room: string;
  ocrText: string;
  trackingNos?: string[];
  sender?: string;
  labelCode?: string;
  supplier?: string;
  supplierPhone?: string;
};

/** 사진 글자 인식 → 송장방 글 하나(입고 글로 읽히게 '사진 라벨:' 머리를 붙인다). 글이 비면 null. */
export function photoToMsg(p: SjPhotoText, app: string): SjMsg | null {
  const parts = [
    String(p.ocrText ?? '').replace(/\s+/g, ' ').trim().slice(0, 1000),
    p.labelCode ? `라벨 ${p.labelCode}` : '',
    ...(p.trackingNos ?? []).map((n) => `송장번호 ${n}`),
    p.supplier ? `보내는 분: ${p.supplier}${p.supplierPhone ? ` ${p.supplierPhone}` : ''}` : '',
  ].filter(Boolean);
  if (!parts.length || !Number.isFinite(p.time)) return null;
  return { time: p.time, room: p.room, app, sender: p.sender ?? '', text: `사진 라벨: ${parts.join('\n')}`, via: 'pc' };
}

const OCR_PREFIX = /^\[PC 글자 인식[^\]]*\]\s*/;
const clean = (s: string) => String(s ?? '').replace(OCR_PREFIX, '').trim();
const norm = (s: string) => String(s ?? '').normalize('NFC').toLowerCase().replace(/[\s\-–—_·.,()[\]{}'"/]+/g, '');

/** 방 이름이 같은지: 대소문자·띄어쓰기·대시 모양만 무시(글자가 다르면 다른 방 — 비슷한 이름으로 넓히지 않는다). */
export function isSongjangRoom(room: string, rooms: readonly string[]): boolean {
  const n = (s: string) => String(s ?? '').normalize('NFC').replace(/[‐-―−－]/g, '-').replace(/\s+/g, '').toLowerCase();
  const r = n(room);
  return !!r && rooms.some((w) => n(w) === r);
}

/** 답을 하는 쪽(설정 목록의 이름이 보낸 사람 이름 안에 있으면). */
export function isAnswerer(sender: string, answerers: readonly string[]): boolean {
  const s = norm(sender);
  return !!s && answerers.some((a) => norm(a).length >= 2 && s.includes(norm(a)));
}

const Q_RE =
  /어디\s*(물건|거|꺼|건|껀|고객|분)|누구\s*(꺼|거|것|껀|건|물건|박스)|지역\s*(은|이|좀)?\s*(어디|[?？]|확인|알려)|^\s*지역\s*[?？]?\s*$|몇\s*차|차수\s*(는|좀|확인|[?？]|알려)|이름\s*(이\s*)?(없|안\s*적|미기재)|이름없음|(냉동|드라이|항공)\s*(인지|일까|인가|맞나|이에요\s*[?？])|구분\s*(좀|확인|부탁|[?？])|어느\s*(고객|분|차|지역)|확인\s*(좀\s*)?부탁|(차|지역|냉동|드라이|항공|고객|물건|박스)[^\n]{0,12}[?？]/;
const ANSWER_RE =
  /(으로|로)\s*(잡아|넣어|처리|해\s*주)|잡아\s*(주세요|주시|드릴게요)|물건\s*(입니다|이에요|예요)|\d{1,3}\s*차\s*(\d{1,2}\s*일\s*)?(로|에|입니다|예요|제품|까지)|이름\s*없음\s*으로|\S\s*말고\s*\S|지역은\s*(마닐라|세부|앙헬레스|클락|보홀|다바오|바기오)/;
const INBOUND_RE =
  /사진\s*라벨\s*:|들어\s*왔|들어\s*온|입고\s*(됐|되었|했|완료|됨)|도착\s*(했|했습니다|함)|받는\s*(분|사람)\s*[:：]?|보내는\s*(분|사람|곳)|\d+\s*(개|박스|box|ctn|상자)\s*(들어|입고|도착|왔)|송장\s*번호|운송장/i;
const NEGATIVE_RE = /(아직|안)\s*(들어|입고|도착)|^(네|넵|예)[\s,.~!]|없습니다|없어요|없네요|잠시만/;

/** 송장방 글 하나의 종류. 답(물음표 없음) → 질문 → 사진만 → 입고 글 순서로 본다. */
export function classify(text: string): SjKind {
  const t = clean(text);
  if (!t || t === '(미리보기 없음)') return 'other';
  // 답 모양("○○으로 잡아주세요", "이름없음으로")이 물음표 없이 오면 답 — '이름없음' 같은 낱말이 질문과 겹친다.
  if (ANSWER_RE.test(t) && !/[?？]/.test(t)) return 'answer';
  if (Q_RE.test(t) || isOwnerQuestion(t)) return 'question';
  if (isPhotoOnly(t)) return 'photo';
  const f = extractFacts(t);
  if (NEGATIVE_RE.test(t) && !f.tracking.length && !f.labels.length) return 'other';
  if (INBOUND_RE.test(t) || f.labels.length || f.tracking.length) return 'inbound';
  return 'other';
}

// ───────────── 글에서 뽑기 ─────────────

export type SjLabel = { method: SjType | null; code: string };
export type SjTracking = { no: string; carrier: CarrierCode | 'auto' };
export type SjFacts = {
  labels: SjLabel[];
  tracking: SjTracking[];
  /** 라벨의 보내는 분(업체)·연락처(글에 있을 때만). */
  sender: { name: string; phone: string | null } | null;
  /** 라벨의 받는 분(코드 모양이 아니면 이름 조각으로 쓴다). */
  consignee: string | null;
  boxes: number | null;
  typeHint: SjType | null;
  areaHint: string | null;
};

const METHOD: [RegExp, SjType][] = [
  [/^(냉동|냉장|frozen|reefer|ref)$/i, '냉동'],
  [/^(드라이|상온|dry)$/i, '드라이'],
  [/^(항공|air)$/i, '항공'],
];
const methodOf = (w: string): SjType | null => METHOD.find(([re]) => re.test(w))?.[1] ?? null;
const CODE_STOP = /^(입니다|이에요|예요|으로|로|박스|상자|택배|물건|확인|고객|코드|고객코드|이름|없음|이름없음|주소|받는분|보내는분)$/;
const LABEL_RE = /k\s*f\s*[-_.]?\s*(냉동|냉장|드라이|상온|항공|frozen|reefer|dry|air)\s*[-–—_:./)\]>]+\s*([a-z0-9가-힣][a-z0-9가-힣&+]{0,19})/gi;
const PHONE_RE = /(?<!\d)0\d{1,2}[-.\s]?\d{3,4}[-.\s]?\d{4}(?!\d)/g;
const AREAS: [RegExp, string][] = [
  [/마닐라|manila|퀘존|마카티|말라떼|파사이|bgc/i, '마닐라'],
  [/세부|cebu|막탄/i, '세부'],
  [/앙헬레스|앵헬레스|angeles/i, '앙헬레스'],
  [/클락|clark/i, '클락'],
  [/보홀|bohol/i, '보홀'],
  [/다바오|davao/i, '다바오'],
  [/바기오|baguio/i, '바기오'],
];
export const areaOf = (s: string): string | null => AREAS.find(([re]) => re.test(String(s ?? '')))?.[1] ?? null;

function typeHintOf(t: string): SjType | null {
  const found = new Set<SjType>();
  if (/냉동|냉장|frozen/i.test(t)) found.add('냉동');
  if (/드라이|상온|\bdry\b/i.test(t)) found.add('드라이');
  if (/항공|\bair\b/i.test(t)) found.add('항공');
  return found.size === 1 ? [...found][0] : null; // "냉동인지 항공인지"처럼 둘이면 모름
}

/** 택배 송장번호(10~14자리, 하이픈·띄어쓰기 허용). 전화번호 모양은 뺀다. */
export function trackingNumbers(text: string): SjTracking[] {
  const t = String(text ?? '');
  const phones = new Set((t.match(PHONE_RE) ?? []).map((p) => p.replace(/\D/g, '')));
  const out: SjTracking[] = [];
  for (const m of t.matchAll(/(?<!\d)\d(?:[\d-]|\s(?=\d)){8,20}\d(?!\d)/g)) {
    // 띄어 쓴 두 숫자가 붙어 읽히면 조각마다 다시 본다.
    const no = [m[0], ...m[0].split(/\s+/)].map((x) => normalizeParcelNo(x)).find((x): x is string => !!x);
    if (!no || phones.has(no) || /^01[016789]\d{7,8}$/.test(no) || out.some((x) => x.no === no)) continue;
    const before = t.slice(Math.max(0, (m.index ?? 0) - 16), m.index ?? 0);
    // 계좌번호(은행 이름·계좌 뒤)는 송장번호가 아니다.
    if (/농협|국민|신한|우리은행|하나은행|기업|새마을|카카오뱅크|토스|은행|계좌|예금주|입금/.test(before)) continue;
    out.push({ no, carrier: carrierCode(before) });
  }
  return out.slice(0, 5);
}

export function extractFacts(text: string): SjFacts {
  const t = clean(text);
  const labels: SjLabel[] = [];
  for (const m of t.matchAll(LABEL_RE)) {
    const code = m[2].trim();
    if (CODE_STOP.test(code) || labels.some((l) => norm(l.code) === norm(code))) continue;
    labels.push({ method: methodOf(m[1]), code });
  }
  const line = (re: RegExp) => t.split('\n').map((l) => re.exec(l)).find(Boolean) ?? null;
  const sm = line(/(?:보내는\s*(?:분|사람|곳|업체)|발송인|발송처|보낸\s*(?:곳|업체|분))\s*[:：]?\s*([^\n,/|]{2,40})/);
  let sender: SjFacts['sender'] = null;
  if (sm) {
    const phone = (sm[1].match(PHONE_RE) ?? [])[0] ?? null;
    const name = sm[1].replace(PHONE_RE, '').replace(/[()[\]]/g, ' ').replace(/\s+/g, ' ').trim();
    if (name.length >= 2) sender = { name: name.slice(0, 30), phone: phone ? phone.replace(/[.\s]/g, '-') : null };
  }
  const cm = line(/(?:받는\s*(?:분|사람|곳)|수취인|수하인)\s*[:：]?\s*([^\n,/|]{2,40})/);
  const consignee = cm ? cm[1].replace(PHONE_RE, '').replace(/\s+/g, ' ').trim() || null : null;
  if (consignee) for (const m of consignee.matchAll(LABEL_RE)) if (!labels.some((l) => norm(l.code) === norm(m[2]))) labels.push({ method: methodOf(m[1]), code: m[2] });
  const bm = /(?<![\d])(\d{1,3})\s*(개|박스|box|ctn|상자|카톤)/i.exec(t);
  return {
    labels,
    tracking: trackingNumbers(t),
    sender,
    consignee,
    boxes: bm ? Number(bm[1]) : null,
    typeHint: labels.find((l) => l.method)?.method ?? typeHintOf(t),
    areaHint: areaOf(t),
  };
}

// ───────────── 묶기 · 이미 답함 ─────────────

export type SjGroup = { id: string; room: string; app: string; via: 'phone' | 'pc'; sender: string; start: number; end: number; msgs: SjMsg[]; photos: number; asks: boolean };
export const GROUP_GAP_MS = 10 * 60_000;

/**
 * 송장방 글(오래된 순)을 카드 단위로 묶는다: 답하는 쪽이 아닌 사람의 질문·입고 글·사진을, 같은 사람(모르면 아무나)이
 * 10분 안에 이어 올린 것끼리. 사진만 있는 묶음은 글이 없어 맞출 수 없으니 카드를 만들지 않는다(text 없음).
 */
export function groupTriggers(msgs: readonly SjMsg[], answerers: readonly string[]): SjGroup[] {
  const sorted = [...msgs].sort((a, b) => a.time - b.time);
  const groups: SjGroup[] = [];
  let cur: SjGroup | null = null;
  for (const m of sorted) {
    const kind = classify(m.text);
    const mine = !m.sender || !isAnswerer(m.sender, answerers);
    if (!mine || (kind !== 'question' && kind !== 'inbound' && kind !== 'photo')) {
      // 답하는 쪽의 말·잡담은 묶음을 끊는다.
      if (!mine || kind === 'answer') cur = null;
      continue;
    }
    const sameWho = !cur || !m.sender || !cur.sender || cur.sender === m.sender;
    if (cur && sameWho && m.time - cur.end <= GROUP_GAP_MS) {
      cur.msgs.push(m);
      cur.end = m.time;
      if (!cur.sender && m.sender) cur.sender = m.sender;
      if (m.via === 'phone') cur.via = 'phone';
    } else {
      cur = { id: `${norm(m.room)}|${m.time}`, room: m.room, app: m.app, via: m.via, sender: m.sender, start: m.time, end: m.time, msgs: [m], photos: 0, asks: false };
      groups.push(cur);
    }
    if (kind === 'photo') cur.photos += 1;
    if (kind === 'question') cur.asks = true;
  }
  return groups.filter((g) => g.msgs.some((m) => classify(m.text) !== 'photo' && isBoxTalk(clean(m.text))));
}

const BOX_RE = /어디\s*(물건|거|꺼|건|껀|고객|분)|누구\s*(꺼|거|것|껀|건|물건|박스)|지역|몇\s*차|차수|이름\s*(이\s*)?없|이름없음|냉동|드라이|항공|박스|상자|파레트|들어왔|들어온|입고|사진\s*라벨/;

/**
 * 박스 얘기인지: 송장방에는 결제·통관·작업 일정 같은 긴 의논도 오간다(2026-12 송장방 내보내기로 맞춰 봄).
 * 라벨·송장번호·보내는 분·받는 분·박스 수가 있거나, 박스·지역·차수 낱말이 있는 짧은 글만 카드로 만든다.
 */
export function isBoxTalk(text: string): boolean {
  const f = extractFacts(text);
  if (f.labels.length || f.tracking.length || f.sender || f.consignee) return true;
  return BOX_RE.test(text) && Array.from(text).length <= 200;
}

/** 묶음 글 전체(사진 알림 빼고). */
export const groupText = (g: SjGroup): string => g.msgs.map((m) => clean(m.text)).filter((t) => t && !isPhotoOnly(t)).join('\n');

/**
 * 묶음 뒤(24시간 안) 같은 방에서 이미 답이 나왔는지: 답하는 쪽이 질문이 아닌 말을 했거나, 누구든 답 모양의 말
 * ("○○으로 잡아주세요", "N차로")을 했거나, 사무실 PC가 본 '사장님이 그 방에 답장함'이 있으면. 답한 글(또는 시각)을 돌려준다.
 */
export function answeredBy(g: SjGroup, later: readonly SjMsg[], answerers: readonly string[], ownerRepliedAt: readonly number[] = []): SjMsg | { time: number; sender: string; text: string } | null {
  const until = g.end + 24 * 3600_000;
  for (const m of [...later].sort((a, b) => a.time - b.time)) {
    if (m.time <= g.end || m.time > until || !isSongjangRoom(m.room, [g.room])) continue;
    const k = classify(m.text);
    if (k === 'answer') return m;
    if (m.sender && isAnswerer(m.sender, answerers) && k !== 'question') return m;
  }
  const t = ownerRepliedAt.find((x) => x > g.end && x <= until);
  return t ? { time: t, sender: '사장님(사무실 PC)', text: '(이 방에 답장함)' } : null;
}

// ───────────── 고객 목록 ─────────────

export type SjCustomer = { name: string; area: string | null; rooms: { room: string; app: string }[]; codes: string[] };

/** 'KF - 고객 (지역)' 모양의 고객방 → 고객 이름·지역. 직원 방('KF 손팀장')·다른 방은 null. */
export function parseCustomerRoom(room: string): { name: string; area: string | null } | null {
  const m = /^\s*kf\s*[-–—]\s*(.+?)\s*$/i.exec(String(room ?? ''));
  if (!m) return null;
  let name = m[1];
  let area: string | null = null;
  const tail = /[([]\s*([^)\]]+?)\s*[)\]]\s*$/.exec(name);
  if (tail) {
    area = areaOf(tail[1]);
    if (area) name = name.slice(0, tail.index).trim();
  }
  name = name.replace(/\s+/g, ' ').trim();
  return name.length >= 2 ? { name, area } : null;
}

/** 사장님이 적어 둔 코드 표: 줄마다 '코드 = 고객 이름'(또는 '코드: 고객'). */
export function parseCodeTable(text: string): { code: string; name: string }[] {
  return String(text ?? '')
    .split('\n')
    .map((l) => /^\s*([^=:：]{1,20}?)\s*[=:：]\s*(.{2,60}?)\s*$/.exec(l))
    .filter((m): m is RegExpExecArray => !!m)
    .map((m) => ({ code: m[1].trim(), name: m[2].trim() }));
}

/** 고객방 이름·코드 표·회사 서버 고객(이름·지역)을 합친 목록. */
export function buildCustomers(input: {
  rooms: readonly { room: string; app: string }[];
  codes?: readonly { code: string; name: string }[];
  server?: readonly { name: string; nameEn?: string; region?: string | null }[];
  /** 거래처 연결에서 사장님이 확정한 방(이름 짐작 없이 그 고객). */
  linked?: readonly { name: string; room: string; app: string }[];
}): SjCustomer[] {
  const by = new Map<string, SjCustomer>();
  const get = (name: string) => {
    const k = norm(name);
    let c = by.get(k);
    if (!c) {
      c = { name, area: null, rooms: [], codes: [] };
      by.set(k, c);
    }
    return c;
  };
  for (const r of input.rooms) {
    const p = parseCustomerRoom(r.room);
    if (!p) continue;
    const c = get(p.name);
    if (!c.rooms.some((x) => x.room === r.room)) c.rooms.push({ room: r.room, app: r.app });
    c.area = c.area ?? p.area;
  }
  for (const l of input.linked ?? []) {
    if (!l.name || !l.room) continue;
    const c = get(l.name);
    if (!c.rooms.some((x) => x.room === l.room)) c.rooms.push({ room: l.room, app: l.app });
    c.area = c.area ?? parseCustomerRoom(l.room)?.area ?? null;
  }
  for (const s of input.server ?? []) {
    if (!s.name) continue;
    const c = get(s.name);
    c.area = c.area ?? areaOf(String(s.region ?? ''));
    if (s.nameEn && !c.codes.includes(s.nameEn)) c.codes.push(s.nameEn);
  }
  for (const x of input.codes ?? []) {
    const c = get(x.name);
    if (!c.codes.includes(x.code)) c.codes.push(x.code);
  }
  return [...by.values()];
}

/** 라벨 코드 → 고객: 코드 표·영문 이름·고객 이름과 똑같으면 exact, 이름 안에 들어 있으면 part. */
export function customersForCode(code: string, customers: readonly SjCustomer[]): { exact: SjCustomer[]; part: SjCustomer[] } {
  const k = norm(code);
  if (k.length < 2) return { exact: [], part: [] };
  const exact = customers.filter((c) => norm(c.name) === k || c.codes.some((x) => norm(x) === k));
  const part = exact.length ? [] : customers.filter((c) => (k.length >= 3 || /[가-힣]{2}/.test(k)) && (norm(c.name).includes(k) || c.codes.some((x) => norm(x).includes(k))));
  return { exact, part };
}

const customerOfRoom = (room: string, customers: readonly SjCustomer[]) => customers.find((c) => c.rooms.some((r) => r.room === room)) ?? null;

// ───────────── 근거 모으기 · 순위 ─────────────

export type SjSource = 'label' | 'tracking' | 'sender' | 'announce' | 'server' | 'name';
export const SOURCE_LABEL: Record<SjSource, string> = {
  label: '라벨 코드',
  tracking: '송장번호',
  sender: '보내는 업체',
  announce: '고객방 발송 알림',
  server: '서버 입고',
  name: '이름 조각',
};
const WEIGHT: Record<SjSource, number> = { label: 10, tracking: 9, sender: 4, announce: 3, server: 3, name: 2 };

export type SjEvidence = { src: SjSource; customer: string; time: number | null; where: string; quote: string };
/** 서버 입고 줄(회사 서버 company_shipments, 상태 입고). */
export type SjInbound = { customer: string; voyageCode: string; boxes: number; items: string; daysInStatus: number | null; trackingNo: string };

export type SjRoute = { area: string | null; type: SjType | null; round: string | null; why: string[] };
export type SjCandidate = { name: string; score: number; sources: SjSource[]; evidence: SjEvidence[]; route: SjRoute; draft: string };
export type SjAnalysis = {
  facts: SjFacts;
  candidates: SjCandidate[];
  confidence: 'high' | 'mid' | 'low';
  /** 확실할 때만 고른 고객(아니면 null). */
  pick: SjCandidate | null;
  draft: string;
  /** 후보도 없을 때 손으로 찾는 데 쓸 글. */
  supplierAsk: string | null;
  customerAsk: string | null;
};

const SHIP_RE = /보냈|보내드렸|발송|보낼게|보낼\s*예정|출고|택배|송장|운송장|박스\s*(갑니다|가요|보내)/;
const DAY = 86_400_000;

const clip = (s: string, n: number) => {
  const t = String(s ?? '').replace(/\s+/g, ' ').trim();
  return Array.from(t).length > n ? `${Array.from(t).slice(0, n).join('')}…` : t;
};

/** 받침이 있으면 '으로', 없거나 ㄹ이면 '로'. 숫자·영문은 읽는 소리로 대충. */
export function josaRo(word: string): string {
  const w = String(word ?? '').trim();
  const last = w.slice(-1);
  const code = last.charCodeAt(0);
  if (code >= 0xac00 && code <= 0xd7a3) {
    const jong = (code - 0xac00) % 28;
    return `${w}${jong === 0 || jong === 8 ? '로' : '으로'}`;
  }
  if (/[0136780lmnLMN]$/.test(last)) return `${w}${/[18lL]$/.test(last) ? '로' : '으로'}`;
  return `${w}로`;
}

const typeOfVoyage = (code: string): SjType | null => (/^(REF|FROZEN)/i.test(code) ? '냉동' : /^DRY/i.test(code) ? '드라이' : /^AIR/i.test(code) ? '항공' : null);
const roundOf = (code: string): string | null => {
  const m = /(\d{1,4})\s*$/.exec(String(code ?? ''));
  return m ? `${Number(m[1])}차` : null;
};

/** 다음 차수: 오늘 입고분을 실을 수 있는 가장 빠른 KF 항차(냉동·드라이는 마감 2영업일 전 기준, 항공은 출발 전). 지역이 항로에 적혀 있으면 그쪽. */
export function nextRound(voyages: readonly KfVoyage[], type: SjType | null, area: string | null, today: string): KfVoyage | null {
  if (!type || !voyages.length) return null;
  const byArea = (list: KfVoyage[]) => {
    if (!area) return list;
    const hit = list.filter((v) => v.route && areaOf(v.route) === area);
    const other = list.filter((v) => !v.route || !areaOf(v.route));
    return hit.length ? hit : other;
  };
  if (type === '항공') {
    const air = byArea(voyages.filter((v) => /AIR/i.test(v.mode) && v.departure >= today));
    return air.sort((a, b) => a.departure.localeCompare(b.departure))[0] ?? null;
  }
  const list = byArea(voyages.filter((v) => (typeOfVoyage(v.mode) ?? typeOfVoyage(v.code)) === type));
  return pickKfVoyages(today, list, today, type === '냉동' ? 'reefer' : 'dry')[0] ?? null;
}

/** 확실할 때 쓰는 답: "○○ 물건입니다. 마닐라 / 드라이 / 39차로 잡아주세요". 모르는 칸은 '확인 필요'로 적는다(짐작하지 않음). */
export function routeDraft(name: string, r: SjRoute): string {
  const parts = [r.area, r.type, r.round].filter((x): x is string => !!x);
  const missing = [!r.area ? '지역' : '', !r.type ? '냉동/드라이/항공' : '', !r.round ? '차수' : ''].filter(Boolean);
  const head = `${name} 물건입니다.`;
  if (!parts.length) return `${head} ${missing.join('·')} 확인해서 바로 말씀드릴게요.`;
  const body = `${parts.slice(0, -1).map((p) => `${p} / `).join('')}${josaRo(parts[parts.length - 1])} 잡아주세요`;
  return `${head} ${body}${missing.length ? ` (${missing.join('·')} 확인 필요)` : ''}`;
}

/** 확실하지 않을 때 쓰는 답(스티커는 기다려 달라고). */
export function unsureDraft(cands: readonly { name: string }[], facts: SjFacts): string {
  if (cands.length) return `확인 중이에요. ${cands.slice(0, 3).map((c) => c.name).join(' / ')} 중 한 분 물건으로 보여요. 확인되면 바로 말씀드릴게요. 스티커는 잠시만 기다려 주세요.`;
  const no = facts.tracking[0]?.no;
  return `확인 중이에요.${no ? ` 송장번호 ${no}로 고객 확인하고` : ' 고객 확인하고'} 바로 말씀드릴게요. 스티커는 잠시만 기다려 주세요.`;
}

/** 업체에 물어볼 글(업체 연락처가 글에 있을 때만 카드에 보인다). */
export function supplierAskText(facts: SjFacts): string | null {
  if (!facts.sender?.phone) return null;
  const no = facts.tracking[0]?.no;
  return `안녕하세요, KF 김포 창고입니다. ${facts.sender.name}에서 보내신 택배${no ? `(송장번호 ${no})` : ''}가 받는 분 표시 없이 들어왔어요. 어느 고객님(화주) 물건인지 알려 주실 수 있을까요? 감사합니다.`;
}

export const CUSTOMER_ASK = '안녕하세요! 김포 창고에 받는 분 표시가 없는 박스가 들어왔어요. 최근 택배 보내신 게 있으면 송장번호를 알려 주세요. 확인해서 바로 잡아 드릴게요.';

/**
 * 근거를 모아 고객 후보·확실도·답 초안을 만든다.
 * lines = 고객방 글(최근 30일, 이 폰 알림·사무실 PC 목록·밤에 받은 대화), inbound = 서버 입고 줄, voyages = KF 항차.
 */
export function analyze(input: {
  text: string;
  time: number;
  customers: readonly SjCustomer[];
  lines: readonly ChatLine[];
  inbound?: readonly SjInbound[];
  voyages?: readonly KfVoyage[];
  today: string;
}): SjAnalysis {
  const facts = extractFacts(input.text);
  const { customers } = input;
  const ev = new Map<string, SjEvidence[]>();
  const add = (c: SjCustomer, e: Omit<SjEvidence, 'customer'>) => {
    const list = ev.get(c.name) ?? [];
    if (!list.some((x) => x.src === e.src && x.quote === e.quote)) list.push({ ...e, customer: c.name });
    ev.set(c.name, list);
  };
  // 1. 라벨 코드
  for (const l of facts.labels) {
    const hit = customersForCode(l.code, customers);
    const list = hit.exact.length ? hit.exact : hit.part.length === 1 ? hit.part : [];
    for (const c of list) add(c, { src: 'label', time: input.time, where: '송장방 글', quote: `KF${l.method ?? ''}-${l.code}${hit.exact.length ? '' : ' (이름 일부)'}` });
  }
  // 고객방 글: 최근 30일, 고객방만.
  const roomLines = input.lines
    .filter((l) => l.time >= input.time - 30 * DAY && l.time <= input.time + 3 * DAY)
    .map((l) => ({ l, c: customerOfRoom(l.room, customers) }))
    .filter((x): x is { l: ChatLine; c: SjCustomer } => !!x.c);
  // 2. 송장번호
  for (const t of facts.tracking) {
    for (const { l, c } of roomLines) {
      if (String(l.text ?? '').replace(/[\s-]/g, '').includes(t.no)) add(c, { src: 'tracking', time: l.time, where: l.room, quote: clip(l.text, 60) });
    }
  }
  // 3. 보내는 업체: 고객방(14일)에서 그 업체 이름을 말한 고객.
  const sKey = facts.sender ? norm(facts.sender.name).replace(/(주식회사|주|유통|상사|식품|푸드|마트|택배)$/, '') : '';
  if (sKey.length >= 2) {
    for (const { l, c } of roomLines) {
      if (l.time >= input.time - 14 * DAY && norm(l.text).includes(sKey)) add(c, { src: 'sender', time: l.time, where: l.room, quote: clip(l.text, 60) });
    }
  }
  // 4-1. 고객방 발송 알림(14일): 박스 수가 같거나 글 낱말이 겹칠 때만(낱말 없는 알림은 따로 약한 후보).
  const words = new Set(
    clean(input.text)
      .toLowerCase()
      .split(/[^a-z가-힣0-9]+/)
      .filter((w) => w.length >= 2 && !/^\d+$/.test(w) && !/^(박스|상자|택배|들어|들어왔|들어왔습니다|입고|물건|어디|누구|확인|부탁|지역|냉동|드라이|항공|이름없음|받는|보내는)/.test(w)),
  );
  for (const { l, c } of roomLines) {
    if (l.time < input.time - 14 * DAY || !SHIP_RE.test(l.text)) continue;
    const lb = /(?<![\d])(\d{1,3})\s*(개|박스|box|ctn|상자)/i.exec(l.text);
    const sameBoxes = facts.boxes != null && lb && Number(lb[1]) === facts.boxes;
    const low = String(l.text).toLowerCase();
    const shared = [...words].filter((w) => low.includes(w));
    if (sameBoxes || shared.length) add(c, { src: 'announce', time: l.time, where: l.room, quote: clip(l.text, 60) });
  }
  // 4-2. 이름 조각: 글에 고객 이름(2글자 이상)이 그대로 있거나, 받는 분 이름이 고객 이름과 겹칠 때.
  const flat = norm(input.text);
  const cons = facts.consignee ? norm(facts.consignee) : '';
  for (const c of customers) {
    const k = norm(c.name);
    if (k.length < 2) continue;
    if (flat.includes(k) || (cons && cons.length >= 2 && (cons.includes(k) || k.includes(cons)))) add(c, { src: 'name', time: input.time, where: '송장방 글', quote: clip(facts.consignee && cons.includes(k) ? `받는 분: ${facts.consignee}` : c.name, 40) });
  }
  // 서버 입고(사흘 안): 이미 후보인 고객을, 박스 수까지 같을 때만 받쳐 준다(입고 줄은 매일 많아 혼자서는 근거가 약하다).
  for (const s of input.inbound ?? []) {
    if ((s.daysInStatus != null && s.daysInStatus > 3) || facts.boxes == null || s.boxes !== facts.boxes) continue;
    const c = customers.find((x) => norm(x.name) === norm(s.customer));
    if (c && ev.has(c.name)) add(c, { src: 'server', time: null, where: '회사 서버 입고', quote: clip(`${s.customer} ${s.voyageCode} ${s.boxes}박스 ${s.items}`, 60) });
  }

  const cands: SjCandidate[] = [...ev.entries()].map(([name, list]) => {
    const best = new Map<SjSource, number>();
    for (const e of list) best.set(e.src, WEIGHT[e.src]);
    const score = [...best.values()].reduce((a, b) => a + b, 0);
    const c = customers.find((x) => x.name === name)!;
    const route = routeFor(c, facts, input.inbound ?? [], input.voyages ?? [], input.today);
    return { name, score, sources: [...best.keys()], evidence: list.sort((a, b) => WEIGHT[b.src] - WEIGHT[a.src]).slice(0, 4), route, draft: routeDraft(name, route) };
  });
  cands.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
  const top = cands[0];
  const second = cands[1];
  const strong = (c: SjCandidate) => c.sources.includes('label') || c.sources.includes('tracking');
  const lead = top ? !second || top.score - second.score >= 3 : false;
  const rivalStrong = cands.slice(1).some(strong);
  const high = !!top && lead && !rivalStrong && (strong(top) || top.sources.length >= 2);
  const confidence: SjAnalysis['confidence'] = high ? 'high' : top ? 'mid' : 'low';
  const pick = high ? top : null;
  return {
    facts,
    candidates: cands.slice(0, 3),
    confidence,
    pick,
    draft: pick ? pick.draft : unsureDraft(cands, facts),
    supplierAsk: pick ? null : supplierAskText(facts),
    customerAsk: pick || cands.length ? null : CUSTOMER_ASK,
  };
}

/** 고객 하나의 지역·구분·차수와 그 근거. */
export function routeFor(c: SjCustomer, facts: SjFacts, inbound: readonly SjInbound[], voyages: readonly KfVoyage[], today: string): SjRoute {
  const why: string[] = [];
  const area = c.area ?? facts.areaHint;
  if (c.area) why.push(`지역: 고객방 이름(${c.area})`);
  else if (facts.areaHint) why.push(`지역: 송장방 글(${facts.areaHint})`);
  // 서버에 이 고객의 최근 입고가 이미 차수에 잡혀 있으면 그 차수·구분이 가장 확실하다.
  const srv = inbound.find((s) => norm(s.customer) === norm(c.name) && (s.daysInStatus == null || s.daysInStatus <= 3) && typeOfVoyage(s.voyageCode));
  let type: SjType | null = facts.labels.find((l) => l.method)?.method ?? null;
  if (type) why.push(`구분: 라벨(KF${type})`);
  if (!type && facts.typeHint) {
    type = facts.typeHint;
    why.push(`구분: 송장방 글(${type})`);
  }
  if (!type && srv) {
    type = typeOfVoyage(srv.voyageCode);
    why.push(`구분: 서버 입고(${srv.voyageCode})`);
  }
  let round: string | null = null;
  if (srv && typeOfVoyage(srv.voyageCode) === type) {
    round = roundOf(srv.voyageCode);
    if (round) why.push(`차수: 서버에 잡힌 ${srv.voyageCode}`);
  }
  if (!round) {
    const v = nextRound(voyages, type, area, today);
    if (v) {
      round = roundOf(v.code) ?? v.code;
      why.push(`차수: 다음 항차 ${v.code}(${v.departure} 출항)`);
    }
  }
  return { area, type, round, why };
}

// ───────────── 주인 못 찾은 박스 ─────────────

export type Unclaimed = { id: string; room: string; app: string; time: number; text: string; tracking: string[]; labels: string[]; sender: string | null };
export const UNCLAIMED_DAYS = 30;

/** 확실하지 않았던 묶음을 목록에 남긴다(송장번호·라벨이 있어야 나중에 맞출 수 있다). */
export function toUnclaimed(g: SjGroup, a: SjAnalysis): Unclaimed | null {
  if (a.pick || (!a.facts.tracking.length && !a.facts.labels.length)) return null;
  return {
    id: g.id,
    room: g.room,
    app: g.app,
    time: g.start,
    text: clip(groupText(g), 200),
    tracking: a.facts.tracking.map((t) => t.no),
    labels: a.facts.labels.map((l) => l.code),
    sender: a.facts.sender?.name ?? null,
  };
}

export type UnclaimedHit = { u: Unclaimed; customer: SjCustomer; line: ChatLine; no: string };

/** 고객방에 새로 온 글(since 이후)에서 못 찾은 박스의 송장번호가 나오면 그 고객. 한 박스에 고객이 둘 이상 나오면 맞추지 않는다. */
export function matchUnclaimed(list: readonly Unclaimed[], lines: readonly ChatLine[], customers: readonly SjCustomer[], since: number): UnclaimedHit[] {
  const out: UnclaimedHit[] = [];
  for (const u of list) {
    const hits: UnclaimedHit[] = [];
    for (const l of lines) {
      if (l.time < since) continue;
      const c = customerOfRoom(l.room, customers);
      if (!c) continue;
      const digits = String(l.text ?? '').replace(/[\s-]/g, '');
      const no = u.tracking.find((n) => digits.includes(n));
      if (no && !hits.some((h) => h.customer.name === c.name)) hits.push({ u, customer: c, line: l, no });
    }
    if (hits.length === 1) out.push(hits[0]);
  }
  return out;
}

export function pruneUnclaimed(list: readonly Unclaimed[], now: number): Unclaimed[] {
  return list.filter((u) => now - u.time < UNCLAIMED_DAYS * DAY).slice(-100);
}

/** 최근(since 이후) 고객방에서 택배를 보냈다고 한 고객(최근 순, 최대 max) — 아무 근거도 없을 때 송장번호를 물어볼 곳. */
export function recentShippers(lines: readonly ChatLine[], customers: readonly SjCustomer[], since: number, max = 2): { name: string; room: string; app: string; line: ChatLine }[] {
  const out = new Map<string, { name: string; room: string; app: string; line: ChatLine }>();
  for (const l of [...lines].sort((a, b) => b.time - a.time)) {
    if (l.time < since || !SHIP_RE.test(l.text) || !/택배|송장|운송장|보냈|발송/.test(l.text)) continue;
    const c = customerOfRoom(l.room, customers);
    if (c && !out.has(c.name)) out.set(c.name, { name: c.name, room: l.room, app: l.app, line: l });
  }
  return [...out.values()].slice(0, max);
}

// ───────────── 밤에 받은 대화(Leo-Brain raw/카카오톡/_대화/YYYY-MM-DD.md) ─────────────

/**
 * 사무실 PC 도우미가 새벽에 쓴 하루치 대화 파일 → 줄. 모양: '## 방' 다음 코드 칸 안에 '[보낸 사람] [오후 3:05] 글'.
 * 시각은 그 PC 시계(한국 시간)라 +09:00 으로 읽는다(14·30일 창에만 쓰니 몇 시간 차이는 상관없다).
 */
export function parseDayFile(day: string, text: string, app = '카카오톡(사무실 PC)'): ChatLine[] {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return [];
  const out: ChatLine[] = [];
  let room = '';
  for (const raw of String(text ?? '').split('\n')) {
    const h = /^##\s+(.+?)\s*$/.exec(raw);
    if (h) {
      room = h[1];
      continue;
    }
    if (!room || raw.startsWith('```')) continue;
    const m = /^\[([^\]]+)\]\s*\[(오전|오후)\s*(\d{1,2}):(\d{2})\]\s?(.*)$/.exec(raw);
    if (m) {
      let hh = Number(m[3]) % 12;
      if (m[2] === '오후') hh += 12;
      const time = Date.parse(`${day}T${String(hh).padStart(2, '0')}:${m[4]}:00+09:00`);
      out.push({ time, app, room, sender: m[1], text: m[5] });
    } else if (out.length && out[out.length - 1].room === room && raw.trim()) {
      out[out.length - 1].text += `\n${raw}`;
    }
  }
  return out;
}

// ───────────── 카드에 보일 것 ─────────────

/** 초안에 붙는 송장방 정보(카드의 근거·확실도·후보 고르기). */
export type SongjangInfo = {
  group: string;
  confidence: 'high' | 'mid' | 'low';
  /** 근거 줄: 출처 · 날짜 · 글 조각. */
  evidence: { src: string; when: string; where: string; quote: string }[];
  /** 누르면 초안이 그 고객 답으로 바뀌는 후보(최대 3). */
  candidates: { name: string; why: string; draft: string }[];
  tracking: { no: string; carrier: string; url: string | null }[];
  sender: { name: string; phone: string | null; ask: string | null } | null;
  /** 글 없이 사진만 올라온 수. */
  photos: number;
  /** 송장방 원문(몇 줄). */
  asked: string;
};

const md = (ms: number | null) => {
  if (ms == null || !Number.isFinite(ms)) return '';
  const d = new Date(ms);
  return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

export const CONFIDENCE_LABEL: Record<SongjangInfo['confidence'], string> = { high: '확실', mid: '확인 필요', low: '근거 없음' };

export function cardInfo(g: SjGroup, a: SjAnalysis, trackUrl: (no: string, carrier: CarrierCode | 'auto') => string | null): SongjangInfo {
  const ev = (a.pick ? [a.pick] : a.candidates).flatMap((c) => c.evidence).slice(0, 6);
  return {
    group: g.id,
    confidence: a.confidence,
    evidence: [
      ...ev.map((e) => ({ src: SOURCE_LABEL[e.src], when: md(e.time), where: e.where, quote: e.quote })),
      ...(a.pick?.route.why ?? []).map((w) => ({ src: '판단', when: '', where: '', quote: w })),
    ],
    candidates: a.pick ? [] : a.candidates.map((c) => ({ name: c.name, why: c.sources.map((s) => SOURCE_LABEL[s]).join('·'), draft: c.draft })),
    tracking: a.facts.tracking.map((t) => ({ no: t.no, carrier: t.carrier === 'auto' ? '' : CARRIERS[t.carrier].name, url: trackUrl(t.no, t.carrier) })),
    sender: a.facts.sender ? { name: a.facts.sender.name, phone: a.facts.sender.phone, ask: a.supplierAsk } : null,
    photos: g.photos,
    asked: clip(groupText(g), 300),
  };
}

/** 대화에 올릴 말 머리. */
export function cardHead(g: SjGroup, a: SjAnalysis): string {
  const who = g.sender ? `${g.sender} · ` : '';
  const conf = a.confidence === 'high' ? `✅ ${a.pick!.name} 물건으로 보여요(근거 ${a.pick!.sources.map((s) => SOURCE_LABEL[s]).join('·')}).` : a.candidates.length ? `🟡 확인 필요 — 후보 ${a.candidates.map((c) => c.name).join(' / ')}` : '⚪ 맞는 고객을 못 찾았어요.';
  const photo = g.photos ? `\n사진만 올라온 것 ${g.photos}장 — 직접 확인해 주세요(사진 속 글은 아직 못 읽어요).` : '';
  return `📦 ${g.room} (${who}${md(g.start)}): "${clip(groupText(g), 80)}"\n${conf}${photo}\n답장 초안을 붙였어요. 확인하고 [보내기]를 눌러야 나가요.`;
}
