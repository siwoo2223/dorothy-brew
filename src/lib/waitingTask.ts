/**
 * 도로시가 먼저 확인하기 — '회신 대기·받을 것'을 휴대폰 기록으로 찾아 한 덩어리 대화 글과 답장·재촉 초안으로
 * 준비한다. 계산은 waiting.ts(순수 함수), 여기는 저장소·휴대폰 기록·알림을 잇는 쪽.
 *
 *  - runWaitingCheck: 백그라운드(proactiveTask)에서 30분쯤마다. 밤(마닐라 22–07시)엔 아무것도 안 하고, 대화 글은
 *    2시간에 한 번까지. 초안은 Haiku가 '걸린 것'에만 쓴다. 본 저장 칸은 건드리지 않고 받은 함(incoming)에만 넣는다.
 *    보내는 일은 없다 — 초안은 채팅의 보내기 확인 카드로만 보이고, 사장님이 [보내기]를 눌러야 나간다.
 *  - recordDorothySend: 확인 카드로 보낸 것을 적어 둔다(그 방은 답한 것으로 보고, 알림에 다시 뜬 내 말을 상대 말로 착각하지 않게).
 *  - findAnsweredAwaiting: 화면(FollowupSync)에서 — 받을 것의 상대가 그 방·번호·주소로 답했으면 정리할 id.
 *  - roomReplyNotes: read_messages 방 머리줄에 붙일 '답장 흔적' 메모.
 * 무거운 모듈(inbox·google·contacts·notifications)은 일할 때 안에서 불러온다(화면 없이 깨어났을 때를 위해).
 */
import AsyncStorage from '@react-native-async-storage/async-storage';

import { logError } from './errorLog';
import { peekIncoming, peekIncomingStyle, pushIncoming, pushIncomingChat } from './incoming';
import type { TriageAlert } from './srcLink';
import type { AppState } from './store';
import type { ChatDraft, Followup, Sailing } from './types';
import * as w from './waiting';

const H = 3_600_000;
const DAY = 86_400_000;

const SENT_LOG = 'dorothy.sentByDorothy';
const LAST_TURN = 'dorothy.waiting.lastTurn';
const ALERTED = 'dorothy.waiting.alerted';
const TAGS = 'dorothy.waiting.roomTags';
const NUDGED = 'dorothy.waiting.nudged';
const ASK_SCAN = 'dorothy.waiting.askScan';

async function readJson<T>(key: string, fallback: T): Promise<T> {
  try {
    const raw = await AsyncStorage.getItem(key);
    if (!raw) return fallback;
    const v = JSON.parse(raw);
    return v == null ? fallback : (v as T);
  } catch {
    return fallback;
  }
}
const asList = <T,>(v: unknown): T[] => (Array.isArray(v) ? (v.filter((x) => x && typeof x === 'object') as T[]) : []);
const asMap = <T,>(v: unknown): Record<string, T> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, T>) : {});

// ───────────── 도로시가 보낸 기록 ─────────────
export type DorothySend = { time: number; kind: 'kakao' | 'gmail'; to: string; text: string };

/** 확인 카드로 보낸 것 하나를 적는다(최근 14일·100건). 화면에서만 쓴다(백그라운드는 읽기만). */
export async function recordDorothySend(e: Omit<DorothySend, 'time'>): Promise<void> {
  try {
    const cutoff = Date.now() - 14 * DAY;
    const list = asList<DorothySend>(await readJson(SENT_LOG, [])).filter((x) => typeof x.time === 'number' && x.time >= cutoff);
    list.push({ kind: e.kind, to: String(e.to ?? '').slice(0, 120), text: String(e.text ?? '').slice(0, 300), time: Date.now() });
    await AsyncStorage.setItem(SENT_LOG, JSON.stringify(list.slice(-100)));
  } catch (err) {
    logError('waiting.sentLog', err);
  }
}

async function readDorothySends(sinceMs: number): Promise<DorothySend[]> {
  return asList<DorothySend>(await readJson(SENT_LOG, [])).filter((x) => typeof x.time === 'number' && x.time >= sinceMs);
}

const sameText = (a: string, b: string) => {
  const x = w.normName(a);
  const y = w.normName(b);
  return x.length >= 2 && (x === y || (x.length > 12 && (x.startsWith(y.slice(0, 40)) || y.startsWith(x.slice(0, 40)))));
};

// ───────────── 광고방 제외 목록(#222) ─────────────
export const AD_ROOMS_KEY = 'dorothy.adRooms';
/** 사장님이 설정에서 넣은 '광고방 제외 목록'(방 이름 일부). 회신 대기·확인 요약·초안에서 뺀다. */
export async function readAdRooms(): Promise<string[]> {
  const v = await readJson<unknown>(AD_ROOMS_KEY, []);
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && !!x.trim()) : [];
}
export async function saveAdRooms(rooms: string[]): Promise<string[]> {
  const clean = Array.from(new Set(rooms.map((r) => String(r ?? '').trim()).filter(Boolean))).slice(0, 100);
  await AsyncStorage.setItem(AD_ROOMS_KEY, JSON.stringify(clean));
  return clean;
}

// ───────────── 백그라운드: 회신 대기·받을 것 ─────────────
export type WaitingCtx = {
  /** 백그라운드가 읽은 최소 상태(키·두뇌). */
  state: AppState;
  /** 같은 실행의 챙김(triage) 한 줄들 — 대화 글을 올리면 그 안에 함께 접어 넣는다. */
  alerts: TriageAlert[];
  /** Haiku 한 번 부르기(낮은 노력). */
  ask: (system: string, user: string, maxTokens: number) => Promise<string>;
};

/**
 * 한 번 실행. 대화 글을 올렸으면 true(그때 챙김 알림도 그 글·알림 하나로 접혔다는 뜻), 아니면 false —
 * 부르는 쪽은 false면 챙김을 예전처럼 하나씩 알린다.
 */
export async function runWaitingCheck(ctx: WaitingCtx): Promise<boolean> {
  const now = Date.now();
  if (w.isQuietManila(now)) return false;
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const inbox: typeof import('./inbox') = require('./inbox');

  const [sailings, stored, pending] = await Promise.all([
    readJson<Sailing[]>('dorothy.sailings', []).then((v) => asList<Sailing>(v)),
    readJson<Followup[]>('dorothy.followups', []).then((v) => asList<Followup>(v)),
    peekIncoming<Followup>('followups').then((b) => b.items).catch(() => [] as Followup[]),
  ]);
  const followups = [...stored, ...pending.filter((p) => !stored.some((s) => s.id === p.id))];

  // 1) 사장님이 보낸 문자·메일에서 '받을 것' 찾기(모델 없이, 한 시간에 한 번).
  try {
    await scanAsks(now, sailings, followups);
  } catch (e) {
    logError('waiting.asks', e);
  }

  if (now - (Number(await AsyncStorage.getItem(LAST_TURN).catch(() => null)) || 0) < w.TURN_GAP_MS) return false;

  // 2) 회신 대기 방.
  const [tagsRaw, alertedRaw, nudgedRaw] = await Promise.all([readJson(TAGS, {}), readJson<Record<string, number> | null>(ALERTED, null), readJson(NUDGED, {})]);
  // 방 꼬리표: 광고·자동 안내는 60일, 개인 대화는 14일 동안 다시 보지 않는다(답할 일 없던 말은 그 말만 넘긴다).
  const tags = asMap<{ kind: string; until: number }>(tagsRaw);
  const firstRun = alertedRaw == null;
  const alerted = asMap<number>(alertedRaw);
  const nudged = asMap<number>(nudgedRaw);
  for (const [k, v] of Object.entries(tags)) if (!v || !(Number(v.until) > now)) delete tags[k];
  for (const [k, v] of Object.entries(alerted)) if (!(now - Number(v) < 7 * DAY)) delete alerted[k];
  for (const [k, v] of Object.entries(nudged)) if (!(now - Number(v) < 30 * DAY)) delete nudged[k];

  let rooms: w.WaitingRoom[] = [];
  let unverified = false;
  // 2026-12-07 #197 - 사무실 PC 카톡·바이버 목록에서 읽은 것도(휴대폰 알림 권한이 없어도) 회신 대기 후보로.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const officeInbox: typeof import('./officeInbox') = require('./officeInbox');
  const office = await officeInbox.fetchOfficeInbox(72).catch(() => null);
  const notif = inbox.notificationAccessGranted();
  if (notif || office) {
    const since = now - w.MAX_WAIT_AGE_MS;
    const watch = notif && inbox.replyWatchGranted();
    unverified = notif && !watch;
    const [phoneMsgs, sends, replies, seen, fxRooms, adRooms] = await Promise.all([
      notif ? inbox.getMessages(since, 800).catch(() => []) : Promise.resolve([]),
      readDorothySends(since),
      watch ? inbox.getSentReplies(since, 400).catch(() => []) : Promise.resolve([]),
      watch ? inbox.getSeenRooms(since, 400) : Promise.resolve([]),
      readJson<string[]>('dorothy.fxRooms', []).then((v) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string') : [])),
      readAdRooms(),
    ]);
    const msgs = [...phoneMsgs, ...(office ? officeInbox.toMessages(office.items).filter((m) => m.time >= since) : [])];
    const handled = office?.handled ?? [];
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { replyAnswers }: typeof import('./followupSync') = require('./followupSync');
    const allRooms = [...new Set(msgs.map((m) => String(m.conversation || m.sender || '').trim()).filter(Boolean))];
    rooms = officeInbox.dropOfficeDupes(
      w.findWaitingRooms(msgs, {
        now,
        skipApps: ['문자'],
        skipRooms: [...fxRooms, ...adRooms],
        isTagged: (k) => !!tags[k],
        alreadyAlerted: (k, t) => alerted[k] === t,
        ownText: (room, text) => sends.some((s) => s.kind === 'kakao' && w.sameName(s.to, room) && sameText(s.text, text)),
        repliedAfter: (room, app, t) =>
          sends.some((s) => s.kind === 'kakao' && s.time > t && w.sameName(s.to, room)) ||
          officeInbox.officeReplied(handled, room, app, t) ||
          (watch && replyAnswers(room, t, replies, seen, allRooms.filter((r) => !w.sameName(r, room)))),
      }),
    );
    if (firstRun) {
      // 처음 켠 날은 지난 사흘 치가 한꺼번에 쏟아지지 않게, 하루 넘은 방은 조용히 본 것으로만 적는다.
      for (const r of rooms) if (now - r.lastAt > DAY) alerted[r.key] = r.lastAt;
      rooms = rooms.filter((r) => now - r.lastAt <= DAY);
    }
  }

  // 3) 기한이 지난 받을 것(아직 한 번도 재촉 안 한 것).
  const nudges = followups
    .filter((f) => !f.done && f.direction === 'awaiting' && !!f.dueAt && Date.parse(f.dueAt) <= now && !nudged[f.id])
    .sort((a, b) => String(a.dueAt).localeCompare(String(b.dueAt)))
    .slice(0, 3);

  const top = rooms.slice(0, 5);
  if (!top.length && !nudges.length) {
    if (firstRun) await AsyncStorage.setItem(ALERTED, JSON.stringify(alerted)).catch(() => {});
    return false;
  }

  // 4) Haiku 한 번: 방 분류 + 걸린 것만 초안. 실패하면(throw) 아무것도 적지 않고 다음 실행에 다시.
  const pendingStyle = await peekIncomingStyle().catch(() => null);
  const style = pendingStyle?.guide || String(asMap<unknown>(await readJson('dorothy.styleProfile', {})).guide ?? '');
  // 상대가 만날·통화할 시간을 물은 방이 있으면 캘린더 빈 시간을 같이 준다(못 읽으면 평소대로).
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { slotsForDraft }: typeof import('./freeSlotsStore') = require('./freeSlotsStore');
  const slots = await slotsForDraft(top.flatMap((r) => r.recent.slice(-3).map((m) => String(m.text))), now).catch(() => '');
  // 회사 규칙집(기억 분류 '규칙'): 어기는 초안은 쓰지 않고, '내가 직접 볼 것'은 초안 없이 확인 필요로.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { rulesBlock, rulesFrom }: typeof import('./rules') = require('./rules');
  const memories = await readJson<unknown>('dorothy.memories', []);
  const rules = rulesBlock(rulesFrom(Array.isArray(memories) ? (memories as import('./types').Memory[]) : []));
  // 상대가 마감·다음 배·화물 상태를 물은 방이 있으면 회사 자료(위키 마감 요약·다음 항차·그 거래처 화물)를 같이 준다.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { factsForDraft }: typeof import('./draftFactsTask') = require('./draftFactsTask');
  const facts = await factsForDraft(top, now).catch(() => '');
  const prompt = w.buildDraftPrompt({ rooms: top, nudges, style, now, slots, rules, facts });
  const answer = w.parseDraftJson(await ctx.ask(prompt.system, prompt.user, 1400));

  const replyRooms: { r: w.WaitingRoom; gist: string; draft: string }[] = [];
  top.forEach((r, i) => {
    const a = answer.rooms.find((x) => x.id === `R${i + 1}`);
    if (!a) return; // 답이 없던 방은 다음에 다시 본다
    if (a.kind === 'reply' && replyRooms.length >= 3) return; // 한 번에 세 곳까지 — 나머지는 다음 번에
    alerted[r.key] = r.lastAt;
    if (a.kind === 'ad' || a.kind === 'info') tags[r.key] = { kind: a.kind, until: now + 60 * DAY };
    else if (a.kind === 'personal') tags[r.key] = { kind: a.kind, until: now + 14 * DAY };
    if (a.kind === 'reply') replyRooms.push({ r, gist: a.gist, draft: a.draft });
  });
  for (const f of nudges) nudged[f.id] = now;
  await Promise.all([
    AsyncStorage.setItem(ALERTED, JSON.stringify(alerted)),
    AsyncStorage.setItem(TAGS, JSON.stringify(tags)),
    AsyncStorage.setItem(NUDGED, JSON.stringify(nudged)),
  ]).catch((e) => logError('waiting.save', e));
  if (!replyRooms.length && !nudges.length) return false;

  // 5) 회신 대기(해 줄 것)로도 적어 둔다 — 오늘 피드·연락 탭에 보이고, 답장이 감지되면 저절로 빠진다.
  const owe: Followup[] = replyRooms.map(({ r, gist }) => ({
    id: `wr-${w.shortHash(r.key)}-${r.lastAt.toString(36)}`,
    who: r.room.slice(0, 60),
    what: `답장: ${gist || '답을 기다려요'}`.slice(0, 40),
    done: false,
    createdAt: new Date(r.lastAt).toISOString(),
    source: r.app,
    direction: 'owe',
    // 바이버 방은 도로시가 보낼 길이 없다(카톡으로 잘못 보내지 않게 via 없음).
    ...(r.app === officeInbox.OFFICE_VIBER_APP ? {} : { via: { kind: 'kakao' as const, to: r.room } }),
  }));
  if (owe.length) await pushIncoming('followups', owe);

  const drafts: ChatDraft[] = [];
  replyRooms.forEach(({ r, draft }, i) => {
    if (draft && r.app !== officeInbox.OFFICE_VIBER_APP) drafts.push({ id: `d-${now.toString(36)}-r${i}`, kind: 'kakao', room: r.room, text: draft, app: r.app, who: r.room, followupId: owe[i].id, cat: 'reply', quote: w.quoteOf(r.recent, r.group) || undefined });
  });
  const nudgeItems: w.NudgeItem[] = nudges.map((f, i) => {
    const draft = answer.nudges.find((x) => x.id === `N${i + 1}`)?.draft ?? '';
    const item: w.NudgeItem = { who: f.who, what: f.what, line: w.dueLine(f, now) };
    if (!draft) return item;
    const id = `d-${now.toString(36)}-n${i}`;
    if (f.via?.kind === 'sms') item.smsDraft = draft;
    else if (f.via?.kind === 'gmail') {
      const subject = f.via.subject ? (/^re:/i.test(f.via.subject) ? f.via.subject : `Re: ${f.via.subject}`) : f.what;
      drafts.push({ id, kind: 'gmail', to: f.via.to, subject, body: draft, threadId: f.via.threadId, who: f.who, cat: 'nudge' });
    } else drafts.push({ id, kind: 'kakao', room: f.via?.to || f.who, text: draft, ...(f.via?.app ? { app: f.via.app } : {}), who: f.who, cat: 'nudge' });
    return item;
  });

  const roomItems: w.RoomItem[] = replyRooms.map(({ r, gist }) => ({ room: r.room, app: r.app, gist, lastAt: r.lastAt }));
  const hasDrafts = drafts.length > 0;
  const text = w.digestText({ rooms: roomItems, nudges: nudgeItems, alerts: ctx.alerts, unverified, hasDrafts, now });
  const turnId = `pt-${now.toString(36)}`;
  await pushIncomingChat({ id: turnId, role: 'assistant', text, createdAt: new Date(now).toISOString(), drafts: drafts.length ? drafts : undefined });
  await AsyncStorage.setItem(LAST_TURN, String(now)).catch(() => {});

  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const notifications: typeof import('./notifications') = require('./notifications');
    const copy = w.notifyCopy({ rooms: roomItems, nudges: nudgeItems, hasDrafts, alerts: ctx.alerts });
    // 누르면 이 글로 바로 간다. 초안이 있으면 '답장 쓰기' 버튼도(그 글을 열 뿐, 보내지 않음 — 보내기는 확인 카드에서).
    await notifications.notifyNow('urgent', {
      title: copy.title,
      body: copy.body,
      url: `/chat?turn=${turnId}`,
      ai: true,
      ...(hasDrafts ? { categoryIdentifier: notifications.ALERT_CATEGORY, data: { turnId } } : {}),
    });
  } catch (e) {
    logError('waiting.notify', e);
  }
  return true;
}

/** 사장님이 보낸 문자·메일 중 '보내 달라'는 요청을 받을 것으로(받은 함에). 한 시간에 한 번. */
async function scanAsks(now: number, sailings: Sailing[], followups: Followup[]): Promise<void> {
  const last = Number(await AsyncStorage.getItem(ASK_SCAN).catch(() => null)) || 0;
  if (now - last < H) return;
  const since = Math.max(last || now - DAY, now - 3 * DAY);
  const found: Followup[] = [];
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const inbox: typeof import('./inbox') = require('./inbox');
  if (await inbox.smsGranted().catch(() => false)) {
    const sent = (await inbox.getSms(since, 200).catch(() => [])).filter((s) => s.type === 'sent' && s.time > since);
    const asks = sent.map((s) => ({ s, ask: w.detectAsk(s.body) })).filter((x) => !!x.ask);
    if (asks.length) {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const contacts: typeof import('./contacts') = require('./contacts');
      await contacts.loadContacts().catch(() => []);
      for (const { s, ask } of asks) {
        found.push(
          w.makeAwaiting({
            id: `aw-s-${s.time.toString(36)}-${String(s.address).replace(/\D/g, '').slice(-6)}`,
            who: contacts.nameFor(s.address) || s.address,
            ask: ask!,
            askAt: s.time,
            source: '문자',
            via: { kind: 'sms', to: s.address },
            text: s.body,
            sailings,
          }),
        );
      }
    }
  }
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const google: typeof import('./google') = require('./google');
    if ((await google.connectedEmails()).length) {
      const mails = await google.searchMail('in:sent newer_than:3d', 15).catch(() => []);
      for (const m of mails) {
        const t = Date.parse(m.date);
        if (!(t > since)) continue;
        const ask = w.detectAsk(`${m.subject}\n${m.snippet}`);
        const to = w.mailAddress(m.to ?? '');
        if (!ask || !to) continue;
        found.push(
          w.makeAwaiting({
            id: `aw-g-${w.shortHash(m.id)}`,
            who: w.mailName(m.to ?? '') || to,
            ask,
            askAt: t,
            source: 'Gmail',
            via: { kind: 'gmail', to, threadId: m.threadId, subject: m.subject },
            text: `${m.subject}\n${m.snippet}`,
            sailings,
          }),
        );
      }
    }
  } catch (e) {
    logError('waiting.mail', e);
  }
  const fresh = found.filter(
    (f) => !followups.some((o) => o.id === f.id || (!o.done && o.direction === 'awaiting' && w.sameName(o.who, f.who) && o.what === f.what)),
  );
  if (fresh.length) await pushIncoming('followups', fresh);
  await AsyncStorage.setItem(ASK_SCAN, String(now));
}

// ───────────── 화면: 받을 것이 왔는지 ─────────────
/**
 * 받을 것 중 상대가 그 방(카톡 알림)·번호(받은 문자)·주소(메일)로 요청 뒤 답한 것의 id. 답이 왔다고 꼭 서류가
 * 온 건 아니지만 '상대가 답함'까지가 이 목록의 몫이다(그 뒤는 사장님이 확인). 휴대폰이 볼 수 있는 것만 본다.
 */
export async function findAnsweredAwaiting(open: Followup[]): Promise<string[]> {
  const items = open.filter((f) => f && !f.done && f.direction === 'awaiting');
  if (!items.length) return [];
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const inbox: typeof import('./inbox') = require('./inbox');
  const now = Date.now();
  const startOf = (f: Followup) => Date.parse(f.createdAt) || now - 14 * DAY;
  const oldest = Math.max(now - 14 * DAY, Math.min(...items.map(startOf)));
  const [msgs, sms] = await Promise.all([
    inbox.notificationAccessGranted() ? inbox.getMessages(oldest, 1500).catch(() => []) : Promise.resolve([]),
    items.some((f) => f.via?.kind === 'sms') && (await inbox.smsGranted().catch(() => false))
      ? inbox.getSms(oldest, 500).then((l) => l.filter((s) => s.type === 'received')).catch(() => [])
      : Promise.resolve([]),
  ]);
  const out: string[] = [];
  let mailChecks = 0;
  for (const f of items) {
    const since = startOf(f);
    const v = f.via;
    if (!v || v.kind === 'kakao') {
      const target = v?.to || f.who;
      if (msgs.some((m) => m.time > since && (w.sameName(m.conversation || m.sender, target) || w.sameName(m.sender, target)))) out.push(f.id);
    } else if (v.kind === 'sms') {
      if (sms.some((s) => s.time > since && w.sameNumber(s.address, v.to))) out.push(f.id);
    } else if (v.kind === 'gmail' && mailChecks < 5) {
      mailChecks++;
      try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const google: typeof import('./google') = require('./google');
        if (!(await google.connectedEmails()).length) continue;
        const r = await google.searchMail(`from:${v.to} after:${Math.floor(since / 1000)}`, 1);
        if (r.length) out.push(f.id);
      } catch {
        // 메일을 못 보면 그대로 둔다
      }
    }
  }
  return out;
}

// ───────────── read_messages 머리줄 메모 ─────────────
type Msg = { time: number; app: string; conversation: string; sender: string; text: string };

/**
 * 방마다(최근 사흘 안에 상대가 말한 방만) 휴대폰이 본 답장 흔적 한 마디. key는 inbox.formatMessages의 방 머리
 * (`${app} · ${방}`). 휴대폰이 못 본 답(PC 카톡 등)은 모르니 '감지 안 됨'으로만 말한다(단정하지 않음).
 */
export async function roomReplyNotes(messages: Msg[]): Promise<Record<string, string>> {
  const now = Date.now();
  const last = new Map<string, { app: string; room: string; at: number }>();
  for (const m of messages) {
    const room = m.conversation || m.sender;
    if (!room || !Number.isFinite(m.time)) continue;
    const key = `${m.app} · ${room}`;
    const cur = last.get(key);
    if (!cur || m.time > cur.at) last.set(key, { app: m.app, room, at: m.time });
  }
  const recent = [...last.entries()].filter(([, v]) => now - v.at <= w.MAX_WAIT_AGE_MS && v.app !== '문자');
  if (!recent.length) return {};
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const inbox: typeof import('./inbox') = require('./inbox');
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { replyAnswers }: typeof import('./followupSync') = require('./followupSync');
  const since = Math.min(...recent.map(([, v]) => v.at));
  const watch = inbox.replyWatchGranted();
  const [sends, replies, seen] = await Promise.all([
    readDorothySends(since),
    watch ? inbox.getSentReplies(since, 400).catch(() => []) : Promise.resolve([]),
    watch ? inbox.getSeenRooms(since, 400) : Promise.resolve([]),
  ]);
  const rooms = recent.map(([, v]) => v.room);
  const out: Record<string, string> = {};
  for (const [key, v] of recent) {
    const mine = sends.filter((s) => s.kind === 'kakao' && s.time > v.at && w.sameName(s.to, v.room));
    if (mine.length) out[key] = `도로시로 답장 보냄 ${w.mdHm(mine[mine.length - 1].time)}`;
    else if (watch && replyAnswers(v.room, v.at, replies, seen, rooms.filter((r) => !w.sameName(r, v.room)))) out[key] = '마지막 말 뒤 답장 감지됨';
    else out[key] = watch ? `마지막 말 ${w.mdHm(v.at)} 뒤 휴대폰에서 답장 감지 안 됨` : '답장 여부 모름(답장 감지 꺼짐)';
  }
  return out;
}
