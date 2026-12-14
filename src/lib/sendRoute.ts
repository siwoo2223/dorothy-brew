/**
 * 답장 카드의 [보내기]가 막다른 길로 끝나지 않게: 보낼 길을 차례로 이어 간다 (#239, #232).
 *
 *   휴대폰 알림 답장  ↔  사무실 PC 카톡 보낼 줄  →  카톡 공유 화면(방은 사장님이 고름)
 *
 * 사장님이 카드의 [보내기]를 누른 뒤에만 불린다(인증번호·빨간 경고 검사는 부르는 쪽이 먼저 한다).
 * 지키는 것:
 *  - 다음 길로 넘어가는 건 앞 길이 "분명히 안 됐다"고 한 때뿐. 보냈는지 알 수 없으면(응답이 끊김 등) 거기서 멈춘다 —
 *    같은 글이 두 길로 두 번 나가면 안 된다. 멈춘 카드는 다시 눌러도 그 길만 다시 해 본다.
 *  - 방 이름이 똑같을 때만 보낸다. 휴대폰 쪽(네이티브)은 이름 일부만 겹쳐도 가장 최근 방으로 보내므로,
 *    이름이 겹치는 다른 방 알림이 하나라도 있으면 알림 답장은 건너뛴다.
 *  - 텔레그램·바이버 등 카톡이 아닌 방의 글은 사무실 PC 카톡·카톡 공유 화면으로 절대 넘기지 않는다.
 *  - 결과 글에 어느 길로 갔는지, 앞 길은 왜 건너뛰었는지 적는다. PC 줄에 넣은 것·공유 화면을 연 것은 "아직 보낸 게 아님".
 *
 * 순수 함수 + 끼워 넣는 deps(실제 것은 sendRouteDeps.ts). 시험: tests/sendRoute.test.ts.
 */
import { OFFICE_APP } from './officeInbox';
import { pickRoom, type OfficeRoom } from './officePc';
import { matchRoom } from './roomMatch';

export type SendVia = 'phone' | 'officePc' | 'kakaoShare' | 'systemShare';
/** sent = 나감 · queued = PC 줄에 넣음(아직 안 나감) · shared = 공유 화면을 엶(전송은 사장님이) · unsure = 나갔는지 모름(멈춤) · failed = 안 나감. */
export type SendOutcome = 'sent' | 'queued' | 'shared' | 'unsure' | 'failed';
export type RouteCard = { id: string; kind: 'kakao' | 'kakaoPc'; room: string; text: string; app?: string };
export type Skip = { via: SendVia; why: string };
export type SendResult = { outcome: SendOutcome; ok: boolean; via: SendVia | null; message: string; skipped: Skip[] };
/** 나갔는지 모르는 채 멈춘 카드: 어느 길의 어느 방이었는지(다시 누르면 그 길만). */
export type UnsureMark = { via: 'phone' | 'officePc'; room: string };

export type SendRouteDeps = {
  /** 휴대폰에서 지금 알림 답장이 되는 방 이름(maxAgeMs 안에 알림이 온 방). */
  repliableRooms(maxAgeMs: number): Promise<string[]>;
  /** 그 이름의 방에 휴대폰 알림을 마지막으로 보낸 메신저 이름(모르면 null). */
  lastAppOf(room: string): Promise<string | null>;
  replyToRoom(room: string, text: string): Promise<{ ok: boolean; room?: string; app?: string; error?: string }>;
  /** 회사 현황(사무실 PC 카톡 길)이 연결돼 있는지. */
  companyOn(): boolean;
  /** 읽기만 하는 호출 — 못 읽으면 던진다(던져도 아무것도 안 나간 것이 확실). */
  officeRooms(q: string): Promise<{ rooms: OfficeRoom[]; blocked: string }>;
  /** 줄에 넣기. {ok:false} = 서버가 안 넣었다고 답함. 던지면 = 넣었는지 모름. */
  officeSend(room: string, text: string, clientId: string): Promise<{ ok: boolean; message: string; expiresAt?: string }>;
  /** 줄에 넣은 뒤 결과 소식을 자주 확인하게 한다. */
  followOfficeSend?(): void;
  shareToKakao(text: string): 'kakao' | 'chooser' | null;
  systemShare(text: string): Promise<boolean>;
  unsure: { get(id: string): Promise<UnsureMark | null>; set(id: string, m: UnsureMark): Promise<void>; clear(id: string): Promise<void> };
};

/** 휴대폰 알림 답장은 이 시간 안에 알림이 온 방만(오래된 알림 동작은 눌러도 안 나갈 수 있다). */
export const REPLY_WINDOW_MS = 6 * 60 * 60 * 1000;
const ALL_AGES_MS = 3650 * 24 * 60 * 60 * 1000;
/** 나갔는지 몰라 멈춘 결과 글의 첫머리. 카드는 이 글이면 '공유로 보내기' 줄을 숨긴다(두 번 나가지 않게). */
export const SEND_UNSURE = '확인이 필요해요 —';

export const VIA_LABEL: Record<SendVia, string> = {
  phone: '휴대폰 알림 답장',
  officePc: '사무실 PC 카톡',
  kakaoShare: '카톡 공유 화면',
  systemShare: '휴대폰 공유창',
};

/** 카톡 방의 글인지(앱 표시가 없으면 카톡으로 본다). 사무실 PC 카톡도 같은 카톡. */
export const isKakaoApp = (app?: string | null): boolean => !app || app === '카카오톡' || app === OFFICE_APP;

/** 카드의 '공유로 보내기' 줄이 여는 곳: 카톡 글이면 카톡 공유 화면, 다른 메신저 글이면 휴대폰 공유창. */
export const shareViaFor = (app?: string | null): 'kakao' | 'system' => (isKakaoApp(app) ? 'kakao' : 'system');

/** 휴대폰에서 열 앱 이름: 사무실 PC 카톡 방은 휴대폰 카카오톡(같은 계정)으로 연다(#232 "카카오톡(사무실 PC) 앱을 열지 못했어요"). */
export const phoneAppFor = (app: string): string => (app === OFFICE_APP ? '카카오톡' : app);

/** 보낼 길의 순서. otherMessenger = 카톡이 아닌 메신저 방의 글. */
export function planKakaoSend(c: { kind: 'kakao' | 'kakaoPc'; app?: string; otherMessenger?: boolean }): SendVia[] {
  if (c.kind !== 'kakaoPc' && (c.otherMessenger || !isKakaoApp(c.app))) return ['phone', 'systemShare'];
  // 사무실 PC에서 본 방·PC 카톡 카드는 PC 먼저(그 방은 휴대폰 알림이 없거나 오래됐기 쉽다).
  if (c.kind === 'kakaoPc' || c.app === OFFICE_APP) return ['officePc', 'phone', 'kakaoShare'];
  return ['phone', 'officePc', 'kakaoShare'];
}

const firstLine = (s: unknown): string => String(s ?? '').split('\n')[0].trim().replace(/[.。]\s*$/, '');
const errLine = (e: unknown): string => firstLine(e instanceof Error ? e.message : e) || '알 수 없는 오류';
/** 네이티브 알림 답장과 같은 기준: 한쪽 이름이 다른 쪽에 들어 있으면 겹친다(대소문자 무시). */
const overlaps = (a: string, b: string): boolean => {
  const [x, y] = [a.trim().toLowerCase(), b.trim().toLowerCase()];
  return !!x && !!y && (x.includes(y) || y.includes(x));
};

type Step = { done: SendResult } | { skip: string };

/** 휴대폰 알림 답장 한 번. 조건이 하나라도 안 맞으면 보내지 않고 이유를 돌려준다. */
async function tryPhone(c: RouteCard, kakao: boolean, lastApp: string | null, deps: SendRouteDeps): Promise<Step> {
  let recent: string[];
  let all: string[];
  try {
    recent = await deps.repliableRooms(REPLY_WINDOW_MS);
    all = await deps.repliableRooms(ALL_AGES_MS);
  } catch {
    return { skip: '휴대폰 알림을 읽지 못했어요' };
  }
  const m = matchRoom(recent, c.room);
  if (!m.exact) return { skip: m.candidates.length ? `이 방의 최근 알림이 없어요(이름이 비슷한 방만 있어요: ${m.candidates.slice(0, 3).join(', ')})` : '이 방의 최근 알림이 휴대폰에 없어요' };
  const room = m.exact;
  const clash = [...new Set([...recent, ...all])].find((r) => r !== room && overlaps(r, room));
  if (clash) return { skip: `이름이 겹치는 다른 방("${clash}") 알림이 있어 엉뚱한 방으로 갈 수 있어요` };
  // 알림 답장 동작은 방 이름으로만 기억된다 — 같은 이름의 방이 다른 메신저에 있으면 그쪽으로 나갈 수 있다.
  if (lastApp && (kakao ? lastApp !== '카카오톡' : !!c.app && lastApp !== c.app)) return { skip: `같은 이름의 방 알림이 ${lastApp}에서 왔어요(다른 메신저로 나갈 수 있어요)` };
  let r: Awaited<ReturnType<SendRouteDeps['replyToRoom']>>;
  try {
    r = await deps.replyToRoom(room, c.text);
  } catch {
    await deps.unsure.set(c.id, { via: 'phone', room }).catch(() => {});
    return { done: result('unsure', 'phone', `${SEND_UNSURE} 휴대폰 알림 답장이 나갔는지 확인하지 못했어요. 두 번 나가지 않게 다른 길로는 넘기지 않았어요.\n${room} 방을 열어 나갔는지 봐 주세요. 안 나갔으면 [보내기]를 다시 눌러 주세요.`) };
  }
  if (!r.ok) return { skip: firstLine(r.error) || '알림 답장이 안 됐어요' };
  const wrongRoom = r.room && r.room !== room ? `\n⚠️ 알림 답장이 "${r.room}" 방으로 나갔어요. 그 방을 바로 확인해 주세요.` : '';
  const wrongApp = kakao && r.app && r.app !== '카카오톡' ? `\n⚠️ 카카오톡이 아니라 ${r.app}로 나갔어요. 바로 확인해 주세요.` : '';
  return { done: result('sent', 'phone', `휴대폰 알림 답장으로 ${room}에 보냈어요: "${c.text}"${wrongRoom}${wrongApp}`) };
}

/** 사무실 PC 카톡 보낼 줄. 상태 읽기(안전) → 똑같은 이름의 방 → 넣기(여기서 응답이 끊기면 멈춤). */
async function tryOfficePc(c: RouteCard, deps: SendRouteDeps, retryRoom?: string): Promise<Step> {
  let room = retryRoom ?? '';
  if (!room) {
    if (!deps.companyOn()) return { skip: '회사 현황 연결이 안 돼 있어요' };
    let info: Awaited<ReturnType<SendRouteDeps['officeRooms']>>;
    try {
      info = await deps.officeRooms(c.room);
    } catch (e) {
      return { skip: `사무실 PC 상태를 읽지 못했어요(${errLine(e)})` };
    }
    if (info.blocked) return { skip: firstLine(info.blocked) };
    const pick = pickRoom(info.rooms, c.room);
    if (!pick.exact) {
      const near = pick.candidates.slice(0, 3).map((x) => x.room).join(', ');
      return { skip: `PC 카톡 목록에 이름이 똑같은 방이 없어요${near ? `(비슷한 방: ${near})` : ''}` };
    }
    room = pick.exact.room;
  }
  let r: Awaited<ReturnType<SendRouteDeps['officeSend']>>;
  try {
    r = await deps.officeSend(room, c.text, c.id);
  } catch {
    await deps.unsure.set(c.id, { via: 'officePc', room }).catch(() => {});
    deps.followOfficeSend?.();
    return {
      done: result(
        'unsure',
        'officePc',
        `${SEND_UNSURE} 사무실 PC 카톡 보낼 줄에 들어갔는지 확인하지 못했어요(서버 응답이 끊겼어요). 두 번 나가지 않게 다른 길로는 넘기지 않았어요.\n잠시 뒤 대화에 PC 결과 소식이 올라오는지 봐 주세요. 소식이 없으면 [보내기]를 다시 눌러 주세요 — 같은 카드는 PC 줄에 한 번만 들어가요.`,
      ),
    };
  }
  if (!r.ok) return { skip: firstLine(r.message) || '서버가 줄에 넣지 않았어요' };
  deps.followOfficeSend?.();
  const until = r.expiresAt ? r.expiresAt.slice(11, 16) : '';
  return {
    done: result(
      'queued',
      'officePc',
      `사무실 PC 카톡 보낼 줄에 넣었어요 → ${room}\n아직 보낸 건 아니에요. PC 도우미가 가져가 보내면(보통 1~2분, 앞에 대기가 있으면 더) 결과를 여기 알려 드려요. ${until ? `${until}(카톡 설정 시간대)까지` : '20분 안에'} 못 보내면 저절로 취소돼요.`,
    ),
  };
}

/** 공유 화면을 연다(보내기는 그 화면에서 사장님이). kakao = 카톡 공유 화면 먼저, 안 되면 휴대폰 공유창. */
async function tryShare(c: RouteCard, kakao: boolean, deps: SendRouteDeps): Promise<Step> {
  let opened: 'kakao' | 'chooser' | null = null;
  if (kakao) {
    try {
      opened = deps.shareToKakao(c.text);
    } catch {
      opened = null;
    }
  }
  if (opened === 'kakao') return { done: result('shared', 'kakaoShare', `카톡 공유 화면을 열었어요 — "${c.room}" 방을 고르고 전송을 눌러 주세요.\n아직 보낸 건 아니에요(그 화면에서 전송을 눌러야 나가요).`) };
  const ok = opened === 'chooser' || (await deps.systemShare(c.text).catch(() => false));
  if (!ok) return { skip: '이 기기에서는 공유 화면을 열지 못했어요' };
  return { done: result('shared', 'systemShare', `휴대폰 공유창을 열었어요 — 보낼 앱과 "${c.room}" 방을 고르고 전송을 눌러 주세요.\n아직 보낸 건 아니에요(그 화면에서 전송을 눌러야 나가요).`) };
}

function result(outcome: SendOutcome, via: SendVia | null, message: string): SendResult {
  return { outcome, ok: outcome === 'sent' || outcome === 'queued' || outcome === 'shared', via, message, skipped: [] };
}

/** 결과 글 아래에 붙는 '앞 길은 왜 건너뛰었는지' 줄들. */
export function skippedLines(skipped: Skip[]): string {
  return skipped.map((s) => `\n↪ ${VIA_LABEL[s.via]}으로는 못 보냈어요 — ${s.why}`).join('');
}

/**
 * 카드 한 장을 보낸다. 앞 길이 분명히 안 될 때만 다음 길로. 돌려주는 message 는 대화에 그대로 올라간다.
 */
export async function runKakaoSend(c: RouteCard, deps: SendRouteDeps): Promise<SendResult> {
  if (!c.text.trim() || !c.room.trim()) return result('failed', null, '보내지 않았어요 — 방 이름이나 보낼 내용이 비어 있어요.');
  const lastApp = await deps.lastAppOf(c.room).catch(() => null);
  // 앱 표시가 없는 카드(대화에서 만든 답장)는 그 방 알림이 어느 메신저에서 왔는지로 정한다.
  const otherMessenger = c.kind === 'kakao' && (!isKakaoApp(c.app) || (!c.app && !!lastApp && lastApp !== '카카오톡'));
  const kakao = !otherMessenger;

  // 지난번에 나갔는지 모르는 채 멈춘 카드: 그 길만 다시 해 보고, 안 돼도 다른 길로 넘기지 않는다.
  const mark = await deps.unsure.get(c.id).catch(() => null);
  if (mark) {
    const step = mark.via === 'officePc' ? await tryOfficePc(c, deps, mark.room) : await tryPhone(c, kakao, lastApp, deps);
    if ('done' in step) {
      if (step.done.ok) await deps.unsure.clear(c.id).catch(() => {});
      return step.done;
    }
    return result(
      'failed',
      null,
      `보내지 못했어요 — ${VIA_LABEL[mark.via]}: ${step.skip}\n앞서 누른 것이 나갔는지 확인하지 못한 카드라, 두 번 나가지 않게 다른 길로는 넘기지 않았어요. "${mark.room}" 방에서 나갔는지 먼저 보시고, 안 나갔으면 아래 공유로 보내기를 눌러 주세요.`,
    );
  }

  const skipped: Skip[] = [];
  for (const via of planKakaoSend({ kind: c.kind, app: c.app, otherMessenger })) {
    const step = via === 'phone' ? await tryPhone(c, kakao, lastApp, deps) : via === 'officePc' ? await tryOfficePc(c, deps) : await tryShare(c, via === 'kakaoShare', deps);
    if ('done' in step) return { ...step.done, skipped, message: step.done.message + skippedLines(skipped) };
    skipped.push({ via, why: step.skip });
  }
  return { ...result('failed', null, `보내지 못했어요 — 보낼 수 있는 길이 없었어요.${skippedLines(skipped)}`), skipped };
}
