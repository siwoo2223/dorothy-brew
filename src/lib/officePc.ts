/**
 * 사무실 PC 카톡으로 아무 방에나 보내기 (wave4 PB · P3).
 *
 * 흐름: 도로시가 send_kakao_pc 로 확인 카드를 띄움 → 사장님이 [보내기]를 누른 그때만 회사 서버
 * (backend/api/dorothy_kakao_send.php)에 한 건을 넣음 → 사무실 PC 발송 도우미가 평소 발송처럼 가져가 그 PC의
 * 카카오톡으로 보냄. 도우미가 꺼져 있으면 서버가 넣지 않고 이유를 돌려준다. 넣은 뒤 20분(서버 KFW_KAKAO_EXPIRE_MIN)
 * 안에 못 보내면 서버가 취소한다(나중에 뜬금없이 나가지 않게). 결과(보냄·실패·취소)는 서버 소식으로 대화에 올라온다.
 *
 * 순수 함수(agentLabel·pickRoom)는 tests/officePc.test.ts.
 */
import { companyCall } from './company';
import { logEvent } from './serverLog';
import { matchRoom } from './roomMatch';

export type OfficeAgent = {
  online: boolean;
  seen_at: string;
  age_sec: number | null;
  quiet: boolean;
  quiet_hours: string;
  busy: boolean;
  stopped: boolean;
  remaining_today: number;
  queue: number;
  timezone: string;
  expire_min: number;
};

export type OfficeRoom = { room: string; tab: string; who: string; from: 'mapped' | 'pc_list' };

const FILE = 'dorothy_kakao_send.php';

/* ───────────── 순수 함수 ───────────── */

/** 몇 초 전 → '방금' · '3분 전' · '2시간 전'. */
export function agoLabel(sec: number | null | undefined): string {
  if (sec == null || !Number.isFinite(sec) || sec < 0) return '';
  if (sec < 60) return '방금';
  if (sec < 3600) return `${Math.floor(sec / 60)}분 전`;
  if (sec < 86400) return `${Math.floor(sec / 3600)}시간 전`;
  return `${Math.floor(sec / 86400)}일 전`;
}

/**
 * 카드·도구 답에 보일 도우미 상태 한 줄.
 * 예: 'PC 켜짐(3분 전 확인) · 앞에 2건 대기 · 20분 안에 못 보내면 취소' / 'PC 꺼짐 — 마지막 확인 11-30 09:12'.
 */
export function agentLabel(a: OfficeAgent): string {
  if (a.stopped) return '관리자 화면에서 카톡 발송 「중지」 상태 — 보내지 않아요';
  if (!a.online) return `PC 꺼짐 — ${a.seen_at ? `마지막 확인 ${a.seen_at.slice(5, 16)}` : '연결된 적 없음'}`;
  const parts = [`PC 켜짐(${agoLabel(a.age_sec) || '방금'} 확인)`];
  if (a.quiet) parts.push(`쉬는 시간(${a.quiet_hours}) — 자동 발송은 쉬고, 사장님이 [보내기]를 누른 건 바로 보냄`);
  if (a.busy) parts.push('PC를 사람이 쓰는 중이면 끝날 때까지 기다림');
  if (a.queue > 0) parts.push(`앞에 ${a.queue}건 대기`);
  parts.push(`${a.expire_min || 20}분 안에 못 보내면 취소`);
  return parts.join(' · ');
}

const key = (s: string) => s.normalize('NFC').toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, '');

/** 카톡 방 이름이 같은지: 대소문자·띄어쓰기·대시 모양(–, —, －) 차이는 무시, 글자가 다르면 다른 방. */
export function sameRoomName(a: string, b: string): boolean {
  const n = (s: string) => (s || '').normalize('NFC').replace(/[\u2010-\u2015\u2212\uff0d]/g, '-').replace(/\s+/g, '').toLowerCase();
  return n(a) === n(b) && n(a) !== '';
}

/** 말한 방 이름 → 똑같은 방(있으면) + 비슷한 후보(최대 8). 똑같지 않으면 보내지 않고 후보를 보여 준다. */
export function pickRoom(rooms: OfficeRoom[], name: string): { exact: OfficeRoom | null; candidates: OfficeRoom[] } {
  const want = name.trim();
  // 대소문자·띄어쓰기·대시 모양만 다른 같은 방("manila office" = "MANILA OFFICE")은 같은 방으로 본다.
  // 그중 PC 카톡에서 읽어 온 실제 이름(pc_list)을 쓴다 — 도우미는 카톡 창 제목과 글자가 같아야 보낸다.
  // 그런 방이 서로 다른 이름으로 둘 이상이면 애매하니 고르지 않는다.
  const same = rooms.filter((r) => sameRoomName(r.room, want));
  const pick = (list: OfficeRoom[]) => (new Set(list.map((r) => r.room)).size === 1 ? list[0] : null);
  const exact = pick(same.filter((r) => r.from === 'pc_list')) ?? (same.some((r) => r.from === 'pc_list') ? null : pick(same));
  if (exact) return { exact, candidates: [] };
  if (same.length) return { exact: null, candidates: same.slice(0, 8) };
  const k = key(want);
  const candidates = k ? rooms.filter((r) => key(`${r.room} ${r.who}`).includes(k) || (key(r.room).length > 1 && k.includes(key(r.room)))) : [];
  // #241: 이름 일부로도 못 찾으면, 글자 하나 잘못 읽은 이름(끌통 ↔ 빨통)도 가까운 후보로 보여 준다.
  if (!candidates.length && k) {
    const near = matchRoom(rooms.map((r) => r.room), want, 8).candidates;
    for (const n of near) {
      const r = rooms.find((x) => x.room === n);
      if (r && !candidates.includes(r)) candidates.push(r);
    }
  }
  return { exact: null, candidates: candidates.slice(0, 8) };
}

/* ───────────── 서버 ───────────── */

export async function officeRooms(q = ''): Promise<{ rooms: OfficeRoom[]; total: number; agent: OfficeAgent; blocked: string; namesReadAt: string | null }> {
  const r = await companyCall<{ rooms?: OfficeRoom[]; total?: number; agent?: OfficeAgent; blocked?: string; names_read_at?: string | null }>(FILE, {
    params: { action: 'rooms', ...(q ? { q } : {}) },
  });
  if (!r.ok || !r.agent) throw new Error(r.message || '사무실 PC 카톡 정보를 못 읽었어요.');
  return { rooms: r.rooms ?? [], total: r.total ?? 0, agent: r.agent, blocked: r.blocked ?? '', namesReadAt: r.names_read_at ?? null };
}

/** 보낼 줄에 넣은 것의 결과: sent=보냄, failed/cancelled=못 보냄, 그 외=아직. */
export async function officeSendStatus(id: number): Promise<{ status: string; note: string }> {
  const r = await companyCall<{ status?: string; note?: string }>(FILE, { params: { action: 'status', id: String(id) } });
  if (!r.ok) throw new Error(r.message || '발송 결과를 못 읽었어요.');
  return { status: r.status ?? '', note: r.note ?? '' };
}

/**
 * 사장님이 카드의 [보내기]를 누른 뒤에만 부른다. clientId = 카드 id(두 번 눌러도 한 번만).
 * auto = 앱이 스스로 보내는 것(예약 요청 자동 전달 등) — 서버가 쉬는 시간을 지킨다. 사장님이 누른 건 쉬는 시간에도 보낸다.
 */
export async function officeSend(room: string, text: string, clientId: string, opts: { auto?: boolean } = {}): Promise<{ ok: boolean; message: string; id?: number; expiresAt?: string; agent?: OfficeAgent }> {
  const r = await companyCall<{ id?: number; expires_at?: string; agent?: OfficeAgent; suggest?: string[] }>(FILE, {
    body: { action: 'send', room, text, client_id: clientId.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 40), ...(opts.auto ? { auto: true } : {}) },
  });
  // 회사 서버 기록장: 방 이름·결과·글 길이만(보낸 글 내용은 넣지 않음).
  const meta = { room, client_id: clientId.slice(0, 40), chars: text.length, auto: !!opts.auto };
  if (!r.ok) {
    logEvent('officeSend', 'warn', `"${room}" 방 PC 카톡 줄에 못 넣음: ${r.message || r.error || '이유 없음'}`, meta);
    const near = r.suggest?.length ? `\n비슷한 방: ${r.suggest.join(', ')}` : '';
    return { ok: false, message: (r.message || '사무실 PC 카톡 줄에 넣지 못했어요.') + near + '\n(보내지 않았어요)' };
  }
  logEvent('officeSend', 'info', `"${room}" 방 PC 카톡 줄에 넣음(#${r.id ?? '?'})`, { ...meta, id: r.id ?? null });
  return { ok: true, message: '', id: r.id, expiresAt: r.expires_at, agent: r.agent };
}
