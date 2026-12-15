/**
 * 송장방 박스 정리(앱 쪽 실행) — 2026-12-15 사장님 요청(안 A). 고르는 규칙은 songjang.ts(순수, 시험 있음).
 *
 * 하는 일(사장님이 [보내기]를 누르기 전에는 아무것도 보내지 않는다):
 *  1. 송장방(설정한 방 이름과 똑같은 방만)의 새 글을 모은다: 이 폰 카톡 알림(보낸 사람·전체 글) + 사무실 PC 카톡 목록
 *     (dorothy_kakao_inbox.php — 미리보기 첫 줄만, 보낸 사람 없음) + 도우미가 사진 라벨을 읽어 주면 그 글(photos[]).
 *  2. 한국지사 쪽 질문·입고 글을 10분 단위로 묶고, 이미 직원·사장님이 답한 것은 건너뛴다(카드를 올린 뒤 답이 나오면 카드를 닫는다).
 *  3. 근거(라벨 코드 → 송장번호 → 보내는 업체 → 이름·발송 알림, 서버 입고·항차)를 모아 답 초안 카드를 대화에 올린다.
 *  4. 확실하지 않은 박스는 '주인 못 찾은 박스' 목록에 남겨, 고객이 나중에 고객방에 송장번호를 주면 다시 맞춰 카드를 올린다.
 * AI(모델)는 부르지 않는다 — 낱말·숫자 맞추기만(사용료 0).
 */
import AsyncStorage from '@react-native-async-storage/async-storage';

import * as inbox from './inbox';
import { logError } from './errorLog';
import { fetchOfficeInbox, manilaToMs, markGarbled, officeSource, OFFICE_APP, toMessages } from './officeInbox';
import { cjTrackingUrl } from './parcel';
import { maskText } from './secretMask';
import {
  analyze,
  answeredBy,
  customersForCode,
  buildCustomers,
  cardHead,
  cardInfo,
  CUSTOMER_ASK,
  DEFAULT_ANSWERERS,
  DEFAULT_SONGJANG_ROOMS,
  extractFacts,
  groupText,
  groupTriggers,
  isSongjangRoom,
  matchUnclaimed,
  parseCodeTable,
  parseDayFile,
  photoToMsg,
  pruneUnclaimed,
  recentShippers,
  routeDraft,
  routeFor,
  toUnclaimed,
  type SjCustomer,
  type SjGroup,
  type SjInbound,
  type SjMsg,
  type SongjangInfo,
  type Unclaimed,
} from './songjang';
import { manilaToday, planContext } from './schedulePlan';
import { pushIncomingChat } from './incoming';
import { bumpAutoWork } from './teamLog';
import type { ChatLine } from './unidentifiedText';
import type { ChatDraft, ChatTurn } from './types';

const ON_KEY = 'dorothy.songjang.on';
const ROOMS_KEY = 'dorothy.songjang.rooms';
const ANS_KEY = 'dorothy.songjang.answerers';
const CODES_KEY = 'dorothy.songjang.codes';
const SINCE_KEY = 'dorothy.songjang.since';
const DONE_KEY = 'dorothy.songjang.done';
const RAISED_KEY = 'dorothy.songjang.raised';
const UNCLAIMED_KEY = 'dorothy.songjang.unclaimed';
const UNCLAIMED_AT_KEY = 'dorothy.songjang.unclaimedAt';
const CLOSE_KEY = 'dorothy.songjang.toClose';
const LAST_RUN = 'dorothy.songjang.lastRun';

const DAY = 86_400_000;
const GAP_MS = 5 * 60_000;
/** 묶음이 끝난 뒤 이만큼 기다렸다가 올린다(이어 올리는 사진·글을 한 카드로). */
const SETTLE_MS = 3 * 60_000;
/** 한 번에 올리는 카드 수(남은 것은 다음 실행에). */
export const MAX_CARDS = 3;
/** 회사 서버 고객 찾기는 묶음 하나에 이만큼까지. */
const MAX_LOOKUPS = 3;
/** 밤에 받은 대화 파일은 최근 며칠 것만, 3시간에 한 번 새로 읽는다. */
const DAY_FILES = 5;
const DAY_FILES_EVERY = 3 * 3600_000;
export const DAY_FILE_DIR = 'raw/카카오톡/_대화';

const within = <T,>(p: Promise<T>, ms: number, fallback: T) => Promise.race([p.catch(() => fallback), new Promise<T>((r) => setTimeout(() => r(fallback), ms))]);

async function readJson<T>(key: string, fallback: T): Promise<T> {
  try {
    const raw = await AsyncStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}
const writeJson = (key: string, v: unknown) => AsyncStorage.setItem(key, JSON.stringify(v)).catch(() => {});

// ───────────── 설정 ─────────────

export type SongjangSettings = { on: boolean; rooms: string[]; answerers: string[]; codes: string };

const strList = (raw: string | null, fallback: string[]): string[] => {
  try {
    const v = raw ? (JSON.parse(raw) as unknown) : null;
    return Array.isArray(v) && v.length && v.every((x) => typeof x === 'string') ? (v as string[]) : fallback;
  } catch {
    return fallback;
  }
};

/** 기본은 켜짐(사장님이 직접 부탁한 일, 방은 송장방). */
export async function songjangSettings(): Promise<SongjangSettings> {
  const [on, rooms, ans, codes] = await Promise.all([ON_KEY, ROOMS_KEY, ANS_KEY, CODES_KEY].map((k) => AsyncStorage.getItem(k).catch(() => null)));
  return { on: on !== 'false', rooms: strList(rooms, DEFAULT_SONGJANG_ROOMS), answerers: strList(ans, DEFAULT_ANSWERERS), codes: codes ?? '' };
}

const cleanList = (xs: string[]) => [...new Set(xs.map((x) => String(x).trim()).filter((x) => x.length >= 2))].slice(0, 12);

export async function setSongjang(p: Partial<SongjangSettings>): Promise<void> {
  if (typeof p.on === 'boolean') await AsyncStorage.setItem(ON_KEY, p.on ? 'true' : 'false');
  if (Array.isArray(p.rooms) && cleanList(p.rooms).length) await writeJson(ROOMS_KEY, cleanList(p.rooms));
  if (Array.isArray(p.answerers)) await writeJson(ANS_KEY, cleanList(p.answerers));
  if (typeof p.codes === 'string') await AsyncStorage.setItem(CODES_KEY, p.codes.slice(0, 4000));
}

export async function unclaimedList(): Promise<Unclaimed[]> {
  const v = await readJson<unknown>(UNCLAIMED_KEY, []);
  return Array.isArray(v) ? (v as Unclaimed[]).filter((u) => u && typeof u.id === 'string' && Array.isArray(u.tracking)) : [];
}

// ───────────── 글 모으기 ─────────────

const mask = (t: string, time: number) => maskText(String(t ?? ''), { otp: Date.now() - time < 30 * 60_000 });
const k12 = (s: string) => String(s ?? '').replace(/^\[PC 글자 인식[^\]]*\]\s*/, '').replace(/\s+/g, '').slice(0, 12);

type Office = Awaited<ReturnType<typeof fetchOfficeInbox>>;

const officeNow = (hours: number): Promise<Office> => within(fetchOfficeInbox(hours), 20_000, null);

/** 송장방 글(오래된 순)과 사장님이 그 방에 답장한 시각. */
async function songjangMsgs(rooms: string[], sinceMs: number, now: number, office: Office): Promise<{ msgs: SjMsg[]; replied: number[]; photoTexts: number }> {
  const phone = (await inbox.collectMessages({ sinceMs, limit: 2000 }).catch(() => []))
    .filter((m) => isSongjangRoom(m.conversation || m.sender, rooms))
    .map((m): SjMsg => ({ time: m.time, room: (m.conversation || m.sender).trim(), app: m.app, sender: m.sender === m.conversation ? '' : m.sender, text: mask(m.text, m.time), via: 'phone' }));
  const pc: SjMsg[] = [];
  const replied: number[] = [];
  let photoTexts = 0;
  if (office) {
    for (const it of office.items) {
      const src = officeSource(it.room);
      const time = manilaToMs(it.seen_at);
      if (src.viber || !isSongjangRoom(src.room, rooms) || !Number.isFinite(time) || time < sinceMs) continue;
      pc.push({ time, room: src.room, app: OFFICE_APP, sender: '', text: it.preview ? markGarbled(mask(it.preview, time)) : '(미리보기 없음)', via: 'pc' });
    }
    for (const h of office.handled ?? []) {
      const src = officeSource(h.room);
      if (!src.viber && isSongjangRoom(src.room, rooms)) replied.push(manilaToMs(h.seen_at));
    }
    for (const p of office.photos ?? []) {
      const time = manilaToMs(p.sent_at || p.seen_at);
      if (!isSongjangRoom(p.room, rooms) || !Number.isFinite(time) || time < sinceMs) continue;
      const m = photoToMsg(
        { id: p.id, time, room: p.room, ocrText: mask(p.ocr_text, time), trackingNos: p.tracking_nos, sender: p.sender, labelCode: p.label_code, supplier: p.supplier, supplierPhone: p.supplier_phone },
        OFFICE_APP,
      );
      if (m) {
        pc.push(m);
        photoTexts += 1;
      }
    }
  }
  // 같은 글이 폰 알림·PC 목록 둘 다로 오면 폰 것(보낸 사람이 있음)만.
  const dedup = pc.filter((m) => !phone.some((p) => Math.abs(p.time - m.time) < 6 * 60_000 && k12(p.text) === k12(m.text)));
  return { msgs: [...phone, ...dedup].filter((m) => m.time <= now + 60_000).sort((a, b) => a.time - b.time), replied: replied.filter(Number.isFinite), photoTexts };
}

let dayCache: { at: number; lines: ChatLine[] } | null = null;

/** 사무실 PC 도우미가 밤에 Leo-Brain 에 넣은 최근 며칠 대화(보낸 사람·전체 글). 드라이브가 없으면 빈 목록. */
async function dayFileLines(now: number): Promise<ChatLine[]> {
  if (dayCache && now - dayCache.at < DAY_FILES_EVERY) return dayCache.lines;
  const lines: ChatLine[] = [];
  try {
    /* eslint-disable @typescript-eslint/no-require-imports */
    const brain: typeof import('./brain') = require('./brain');
    const google: typeof import('./google') = require('./google');
    /* eslint-enable @typescript-eslint/no-require-imports */
    if (await brain.brainAvailable().catch(() => false)) {
      const list = await within(brain.brainListFresh(DAY_FILE_DIR, 60), 15_000, null);
      const files = (list?.entries ?? [])
        .map((e) => ({ e, day: /^(\d{4}-\d{2}-\d{2})\.md$/.exec(e.name)?.[1] ?? '' }))
        .filter((x) => x.day)
        .sort((a, b) => b.day.localeCompare(a.day))
        .slice(0, DAY_FILES);
      for (const f of files) {
        const text = await within(google.driveReadText(list!.email, f.e.id), 20_000, '');
        for (const l of parseDayFile(f.day, text)) lines.push({ ...l, text: mask(l.text, l.time) });
      }
    }
  } catch (e) {
    logError('songjang.dayFiles', e);
  }
  dayCache = { at: now, lines };
  return lines;
}

/** 고객방 글(최근 30일): 이 폰 알림 + 사무실 PC 목록 + 밤에 받은 대화. */
async function customerLines(now: number, office: Office, withDayFiles: boolean): Promise<ChatLine[]> {
  const phone = await inbox.collectMessages({ sinceMs: now - 30 * DAY, limit: 5000 }).catch(() => []);
  const lines: ChatLine[] = phone.map((m) => ({ time: m.time, app: m.app, room: (m.conversation || m.sender || '').trim(), sender: m.sender, text: mask(m.text, m.time) }));
  if (office) for (const m of toMessages(office.items)) lines.push({ time: m.time, app: m.app, room: m.conversation, sender: '', text: mask(m.text, m.time) });
  if (withDayFiles) lines.push(...(await dayFileLines(now)));
  return lines.filter((l) => l.room);
}

/** 고객 목록: 고객방 이름 + 거래처 연결(확정한 방) + 코드 표. */
async function customersFrom(lines: ChatLine[], codes: string): Promise<SjCustomer[]> {
  const rooms = new Map<string, { room: string; app: string }>();
  for (const l of lines) if (!rooms.has(l.room)) rooms.set(l.room, { room: l.room, app: l.app });
  let linked: { name: string; room: string; app: string }[] = [];
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const cl: typeof import('./customerLinks') = require('./customerLinks');
    linked = cl.parseLinks(await readJson<unknown>('dorothy.customerLinks', [])).flatMap((l) => l.kakaoRooms.map((room) => ({ name: l.customer, room, app: rooms.get(room)?.app ?? '카카오톡' })));
  } catch {
    // 거래처 연결 없음
  }
  return buildCustomers({ rooms: [...rooms.values()], codes: parseCodeTable(codes), linked });
}

/** 라벨 코드가 고객 목록에 없으면 회사 서버 고객(이름·영문 이름·지역)에서 찾아 붙인다. */
async function addServerCustomers(codes: string[], customers: SjCustomer[], lines: ChatLine[], codeTable: string): Promise<SjCustomer[]> {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const company: typeof import('./company') = require('./company');
  if (!company.companyConfigured()) return customers;
  const server: { name: string; nameEn?: string; region?: string | null }[] = [];
  for (const code of codes.slice(0, MAX_LOOKUPS)) {
    if (customersForCode(code, customers).exact.length) continue;
    const raw = await within(company.fetchCompanyLookup('customer', code), 10_000, '');
    try {
      const d = JSON.parse(raw) as { customers?: { name_kr?: string; name_en?: string; region?: string }[] };
      for (const c of Array.isArray(d.customers) ? d.customers : []) if (c?.name_kr) server.push({ name: c.name_kr, nameEn: c.name_en || undefined, region: c.region ?? null });
    } catch {
      // 못 읽으면 고객방·코드 표만으로
    }
  }
  if (!server.length) return customers;
  const rooms = new Map<string, { room: string; app: string }>();
  for (const l of lines) if (!rooms.has(l.room)) rooms.set(l.room, { room: l.room, app: l.app });
  const linkedNow = customers.flatMap((c) => c.rooms.map((r) => ({ name: c.name, room: r.room, app: r.app })));
  return buildCustomers({ rooms: [...rooms.values()], codes: parseCodeTable(codeTable), server, linked: linkedNow });
}

async function serverInbound(): Promise<SjInbound[]> {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const home: typeof import('./homeSummary') = require('./homeSummary');
    const page = await within(home.shipmentsPage({ status: '입고' }), 12_000, null);
    return (page?.shipments ?? []).map((s) => ({ customer: s.customer, voyageCode: s.voyageCode, boxes: s.boxes, items: s.items, daysInStatus: s.daysInStatus, trackingNo: s.trackingNo }));
  } catch {
    return [];
  }
}

const trackUrl = (no: string, carrier: string) => (carrier === 'cj' ? cjTrackingUrl(no) : null);

// ───────────── 실행 ─────────────

type Post = (turn: { role: 'assistant'; text: string; drafts?: ChatDraft[] }) => void | Promise<void>;

let seq = 0;
/** 대화 받은 함에 넣기(백그라운드·설정 화면 공용 — 앱이 열려 있으면 바로 대화에 붙는다). */
export const incomingPost: Post = (turn) => pushIncomingChat({ ...turn, id: `sj-${Date.now().toString(36)}-${(seq += 1)}`, createdAt: new Date().toISOString() });
type Raised = Record<string, { draftId: string; end: number; room: string }>;
export type SongjangRun = { cards: number; matched: number; closed: number; skipped: number; unclaimed: number; photoTexts: number; first: string } | null;

/**
 * 한 번 돌기. force = 기다리는 시간·간격 없이(설정의 '지금 확인'). 꺼져 있으면 null.
 * post = 대화에 올리기(앱이 열려 있으면 appendChat, 백그라운드면 pushIncomingChat).
 */
export async function runSongjang(post: Post, opts: { force?: boolean; now?: number } = {}): Promise<SongjangRun> {
  const now = opts.now ?? Date.now();
  const s = await songjangSettings();
  if (!s.on) return null;
  if (!opts.force) {
    const last = Number(await AsyncStorage.getItem(LAST_RUN).catch(() => null)) || 0;
    if (now - last < GAP_MS) return null;
  }
  await AsyncStorage.setItem(LAST_RUN, String(now)).catch(() => {});

  const since = Number(await AsyncStorage.getItem(SINCE_KEY).catch(() => null)) || now - 3 * 3600_000;
  const [doneRaw, raised, unclaimed0] = await Promise.all([readJson<string[]>(DONE_KEY, []), readJson<Raised>(RAISED_KEY, {}), unclaimedList()]);
  const done = new Set(Array.isArray(doneRaw) ? doneRaw : []);
  const oldestRaised = Math.min(now, ...Object.values(raised ?? {}).map((r) => r.end));
  const from = Math.max(now - DAY, Math.min(since - 30 * 60_000, oldestRaised));
  const office = await officeNow(Math.min(48, Math.ceil((now - from) / 3600_000) + 1));
  const { msgs, replied, photoTexts } = await songjangMsgs(s.rooms, from, now, office);

  // 이미 올린 카드에 답이 나왔으면 닫는다(앱이 열릴 때 drainSongjangCloses 가 닫음).
  const toClose = await readJson<{ id: string; at: number }[]>(CLOSE_KEY, []);
  let unclaimed = pruneUnclaimed(unclaimed0, now);
  let closed = 0;
  const groups = groupTriggers(msgs, s.answerers);
  for (const [gid, r] of Object.entries(raised ?? {})) {
    const g = groups.find((x) => x.id === gid) ?? ({ id: gid, room: r.room, end: r.end } as SjGroup);
    if (now - r.end > DAY) {
      delete raised[gid];
      continue;
    }
    if (answeredBy(g, msgs, s.answerers, replied)) {
      toClose.push({ id: r.draftId, at: now });
      unclaimed = unclaimed.filter((u) => u.id !== gid);
      delete raised[gid];
      closed += 1;
    }
  }

  // 새 묶음: 아직 안 본 것, 답이 안 나온 것, (force 가 아니면) 3분 지나 끝난 것.
  let skipped = 0;
  const fresh: SjGroup[] = [];
  for (const g of groups) {
    if (done.has(g.id) || g.start < since - 30 * 60_000) continue;
    if (answeredBy(g, msgs, s.answerers, replied)) {
      done.add(g.id);
      skipped += 1;
      continue;
    }
    if (!opts.force && now - g.end < SETTLE_MS) continue;
    fresh.push(g);
  }
  const todo = fresh.slice(0, MAX_CARDS);

  let cards = 0;
  let matched = 0;
  let first = '';
  // 주인 못 찾은 박스만 있으면 30분에 한 번만 다시 맞춰 본다(고객방 글 읽기가 가볍지 않다).
  const checkedAt = Number(await AsyncStorage.getItem(UNCLAIMED_AT_KEY).catch(() => null)) || now - 3 * DAY;
  const recheck = unclaimed.length > 0 && (opts.force || now - checkedAt >= 30 * 60_000);
  if (todo.length || recheck) {
    const lines = await customerLines(now, office, true);
    let customers = await customersFrom(lines, s.codes);
    const hits = recheck ? matchUnclaimed(unclaimed, lines, customers, checkedAt) : [];
    const [inbound, ctx] =
      todo.length || hits.length ? await Promise.all([serverInbound(), within(planContext(), 20_000, { today: manilaToday(now) })]) : [[] as SjInbound[], { today: manilaToday(now) }];
    const voyages = ctx.voyages ?? [];
    const today = ctx.today || manilaToday(now);
    const stamp = now.toString(36);

    for (const [i, g] of todo.entries()) {
      const text = groupText(g);
      customers = await addServerCustomers(extractFacts(text).labels.map((l) => l.code), customers, lines, s.codes);
      const a = analyze({ text, time: g.start, customers, lines, inbound, voyages, today });
      const info = cardInfo(g, a, trackUrl);
      const draftId = `sj-${stamp}-${i}`;
      const drafts: ChatDraft[] = [
        // 송장방은 사무실 PC 카톡 방 → 보낼 때 PC 카톡 줄이 먼저(chat.tsx draftAction).
        { id: draftId, kind: 'kakao', room: g.room, app: OFFICE_APP, text: a.draft, who: g.room, cat: 'reply', quote: info.asked, songjang: info },
      ];
      if (a.customerAsk) {
        // 근거가 하나도 없을 때: 최근 사흘 택배 보냈다고 한 고객(최대 2곳)에게 송장번호를 묻는 글(보내기는 사장님이).
        for (const [j, c] of recentShippers(lines, customers, now - 3 * DAY).entries()) {
          drafts.push({ id: `${draftId}-ask${j}`, kind: 'kakao', room: c.room, app: c.app, text: CUSTOMER_ASK, who: c.name, cat: 'chat', quote: c.line.text.slice(0, 200) });
        }
      }
      await post({ role: 'assistant', text: cardHead(g, a), drafts });
      if (!first) first = cardHead(g, a).split('\n').slice(0, 2).join(' ');
      done.add(g.id);
      raised[g.id] = { draftId, end: g.end, room: g.room };
      const u = toUnclaimed(g, a);
      if (u && !unclaimed.some((x) => x.id === u.id)) unclaimed.push(u);
      cards += 1;
    }

    // 주인 못 찾은 박스: 고객방에 새로 온 송장번호와 맞춰 본다.
    for (const [j, h] of hits.entries()) {
      const facts = extractFacts(h.u.text);
      const route = routeFor(h.customer, facts, inbound, voyages, today);
      const info: SongjangInfo = {
        group: h.u.id,
        confidence: 'high',
        evidence: [{ src: '송장번호', when: new Date(h.line.time).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }), where: h.line.room, quote: h.line.text.slice(0, 60) }],
        candidates: [],
        tracking: [{ no: h.no, carrier: '', url: null }],
        sender: null,
        photos: 0,
        asked: h.u.text,
      };
      const text = `송장번호 ${h.no} 박스 — ${routeDraft(h.customer.name, route)}`;
      await post({
        role: 'assistant',
        text: `📦 주인 못 찾았던 박스를 찾았어요: ${h.customer.name} 고객방에 송장번호 ${h.no}가 올라왔어요.\n송장방 원문: "${h.u.text.slice(0, 80)}"\n답장 초안을 붙였어요. 확인하고 [보내기]를 눌러야 나가요.`,
        drafts: [{ id: `sj-${stamp}-u${j}`, kind: 'kakao', room: h.u.room, app: OFFICE_APP, text, who: h.u.room, cat: 'reply', quote: h.u.text, songjang: info }],
      });
      unclaimed = unclaimed.filter((x) => x.id !== h.u.id);
      matched += 1;
    }
    if (recheck) await AsyncStorage.setItem(UNCLAIMED_AT_KEY, String(now)).catch(() => {});
  }

  await Promise.all([
    writeJson(DONE_KEY, [...done].slice(-300)),
    writeJson(RAISED_KEY, raised),
    writeJson(UNCLAIMED_KEY, unclaimed),
    writeJson(CLOSE_KEY, toClose.filter((x) => now - x.at < 2 * DAY).slice(-100)),
    // 남은 묶음(한도 초과)은 다음에 다시 보게 since 를 그 앞에서 멈춘다.
    AsyncStorage.setItem(SINCE_KEY, String(fresh.length > todo.length ? Math.min(...fresh.slice(todo.length).map((g) => g.start)) : Math.max(since, now - 30 * 60_000))).catch(() => {}),
  ]);
  if (cards + matched) await bumpAutoWork('songjang', cards + matched, AsyncStorage, now);
  return { cards, matched, closed, skipped, unclaimed: unclaimed.length, photoTexts, first };
}

/**
 * 송장방에서 먼저 답이 나와 닫을 카드를 닫는다(앱이 열려 있을 때만 부름). 닫은 수.
 * 아직 대화에 안 들어온 카드(받은 함에 있음)는 다음에 다시 본다.
 */
export async function drainSongjangCloses(chat: readonly ChatTurn[], close: (turnId: string, draftId: string) => void): Promise<number> {
  const list = await readJson<{ id: string; at: number }[]>(CLOSE_KEY, []);
  if (!Array.isArray(list) || !list.length) return 0;
  const left: { id: string; at: number }[] = [];
  let n = 0;
  for (const x of list) {
    const turn = chat.find((t) => Array.isArray(t.drafts) && t.drafts.some((d) => d?.id === x.id));
    const d = turn?.drafts?.find((dd) => dd?.id === x.id);
    if (turn && d) {
      if (!d.status) {
        close(turn.id, x.id);
        n += 1;
      }
    } else if (Date.now() - x.at < 2 * DAY) left.push(x);
  }
  await writeJson(CLOSE_KEY, left);
  return n;
}
