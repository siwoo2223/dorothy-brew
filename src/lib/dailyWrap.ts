/**
 * 하루 결산: 저녁에 도로시가 "오늘 한 일 · 사장님이 고친 것 · 남은 것 · 확신 없는 것"을 한 글로 보고한다.
 * 숫자는 이 폰에 저장된 실제 기록(도로시가 한 일·신뢰 계기판·할 일·회신·후보·확인할 기억)에서만 센다 — AI 없이, 지어내지 않게.
 * 순수 계산. 실행(저녁 20~22시 하루 한 번, 대화 글 + 알림)은 proactiveTask의 evening 단계.
 */
import type { ActivityEntry } from './activityLog';
import { CAT_LABEL, type TrustEntry } from './trust';

const OFF = 8 * 3600_000;
const WEEK = ['일', '월', '화', '수', '목', '금', '토'];
const dayKey = (t: number) => new Date(t + OFF).toISOString().slice(0, 10);
const clip = (s: string, n: number) => {
  const v = String(s ?? '').replace(/\s+/g, ' ').trim();
  return v.length > n ? `${v.slice(0, n - 1)}…` : v;
};

export type WrapInput = {
  now: number;
  activity: readonly ActivityEntry[];
  trust: readonly TrustEntry[];
  tasks: readonly { title: string; dueAt?: string; done?: boolean }[];
  followups: readonly { who?: string; what?: string; done?: boolean; direction?: string; dueAt?: string }[];
  candidates: number;
  memoryQueue: number;
  /** 결재함에 아직 남은 초안 수. */
  pendingDrafts: number;
  /** 오늘 부재중(못 셌으면 null). */
  missedCalls: number | null;
};

export type Wrap = { text: string; title: string; body: string; empty: boolean };

const names = (xs: readonly string[], max = 3) => {
  const n = [...new Set(xs.map((x) => clip(x, 20)).filter(Boolean))];
  return n.length > max ? `${n.slice(0, max).join('·')} 외 ${n.length - max}` : n.join('·');
};

export function dailyWrap(i: WrapInput): Wrap {
  const today = dayKey(i.now);
  const isToday = (iso?: string | number) => {
    const t = typeof iso === 'number' ? iso : Date.parse(String(iso ?? ''));
    return Number.isFinite(t) && dayKey(t) === today;
  };
  const d = new Date(i.now + OFF);
  const head = `🌙 오늘 결산 (${d.getUTCMonth() + 1}/${d.getUTCDate()} ${WEEK[d.getUTCDay()]})`;

  // 1) 도로시가 한 일
  const act = i.activity.filter((a) => a && isToday(a.at));
  const sent = act.filter((a) => a.kind === 'sent' || a.kind === 'telegram');
  const made = act.filter((a) => a.kind === 'task' || a.kind === 'calendar' || a.kind === 'memory' || a.kind === 'other');
  const bg = act.filter((a) => a.kind === 'bg');
  const did: string[] = [];
  if (sent.length) did.push(`- 보냄 ${sent.length}건: ${sent.slice(0, 3).map((a) => clip(a.to ? `${a.to} — ${a.what}` : a.what, 40)).join(' / ')}${sent.length > 3 ? ' …' : ''}`);
  if (made.length) did.push(`- 정리 ${made.length}건(할 일·일정·기억 등)`);
  if (bg.length) did.push(`- 알아서 확인 ${bg.length}번`);

  // 2) 사장님이 고친 것(신뢰 계기판의 오늘 기록)
  // 대신 보낸 것(auto)은 사장님이 본 게 아니라 '한 일'의 보냄에 이미 들어 있다.
  const tr = i.trust.filter((e) => e && isToday(e.at) && e.outcome !== 'auto');
  const asis = tr.filter((e) => e.outcome === 'asis').length;
  const edited = tr.filter((e) => e.outcome === 'edited');
  const dropped = tr.filter((e) => e.outcome === 'dropped').length;
  const fixed: string[] = [];
  if (tr.length) {
    fixed.push(`- 초안 ${tr.length}건 중 그대로 ${asis} · 고침 ${edited.length} · 안 보냄 ${dropped}${tr.length >= 3 ? ` (그대로 ${Math.round((asis / tr.length) * 100)}%)` : ''}`);
    for (const e of edited.slice(-2)) if (e.before && e.after) fixed.push(`  · ${CAT_LABEL[e.cat]}: "${clip(e.before, 30)}" → "${clip(e.after, 30)}"`);
  }

  // 3) 남은 것
  const endToday = Date.parse(`${today}T23:59:59+08:00`);
  const due = i.tasks.filter((t) => t && !t.done && t.dueAt && Date.parse(t.dueAt) <= endToday);
  const owe = i.followups.filter((f) => f && !f.done && f.direction !== 'awaiting');
  const late = i.followups.filter((f) => f && !f.done && f.direction === 'awaiting' && !!f.dueAt && Date.parse(f.dueAt) <= i.now);
  const left = [
    due.length ? `- 오늘까지 할 일 ${due.length}: ${names(due.map((t) => t.title), 2)}` : '',
    owe.length ? `- 회신할 곳 ${owe.length}: ${names(owe.map((f) => f.who ?? ''))}` : '',
    late.length ? `- 기한 지난 받을 것 ${late.length}: ${names(late.map((f) => f.who ?? ''))}` : '',
    i.pendingDrafts ? `- 결재 기다리는 초안 ${i.pendingDrafts}건` : '',
    i.candidates ? `- 등록 기다리는 할 일 후보 ${i.candidates}건` : '',
    i.missedCalls ? `- 오늘 부재중 ${i.missedCalls}건` : '',
  ].filter(Boolean);

  // 4) 확신 없는 것: 사장님 확인이 필요한 회신(규칙에 걸림), 묵힌 초안, 확인할 기억
  const needOk = owe.filter((f) => /사장님 확인 필요/.test(String(f.what ?? '')));
  const expired = tr.filter((e) => e.outcome === 'expired').length;
  const unsure = [
    needOk.length ? `- 규칙에 걸려 초안을 안 쓴 곳 ${needOk.length}: ${names(needOk.map((f) => f.who ?? ''))}` : '',
    expired ? `- 아무도 안 본 채 묵힌 초안 ${expired}건 — 필요 없는 초안이었는지 알려 주시면 고를 기준을 다듬을게요` : '',
    i.memoryQueue ? `- 맞는지 확인할 기억 ${i.memoryQueue}건` : '',
  ].filter(Boolean);

  const empty = !did.length && !fixed.length && !left.length && !unsure.length;
  const sections = [
    head,
    did.length ? `**✅ 도로시가 한 일**\n${did.join('\n')}` : '**✅ 도로시가 한 일**\n- 오늘은 대신 보낸 것이 없어요',
    fixed.length ? `**✏️ 사장님이 고친 것**\n${fixed.join('\n')}` : '',
    left.length ? `**⏳ 남은 것**\n${left.join('\n')}` : '**⏳ 남은 것**\n- 없어요 👍',
    unsure.length ? `**❓ 확신 없는 것**\n${unsure.join('\n')}` : '',
    left.length || unsure.length ? '내일로 넘길 건 [할 일](dorothy:/tasks), 결정할 건 [결재함](dorothy:/approvals)에서 처리하세요. 성적은 [신뢰 계기판](dorothy:/trust).' : '',
  ].filter(Boolean);

  const bodyParts = [
    sent.length ? `보냄 ${sent.length}` : '',
    tr.length ? `초안 그대로 ${asis}/${tr.length}` : '',
    left.length ? `남은 것 ${left.length}가지` : '남은 것 없음',
    unsure.length ? `확인할 것 ${unsure.length}가지` : '',
  ].filter(Boolean);
  return { text: sections.join('\n\n'), title: '🌙 오늘 결산', body: bodyParts.join(' · '), empty };
}
