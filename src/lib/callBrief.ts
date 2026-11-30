// 전화 걸기 전 브리핑과 통화 뒤 '빠진 것' 확인. 모델 호출 없이 이 폰에 있는 것만 모은다:
// 그 사람과의 회신할 것·받을 것, 지난 통화 요약, 최근 메시지 3개, (거래처면) 미수금, 그 이름이 들어간 할 일.
// 순수 함수만(저장은 callBriefStore.ts). ₱·₩는 절대 더하지 않고 따로 적는다.
import { contactFromRecordingName } from './callTodoParse';
import { dueLine, md, sameName, sameNumber } from './waiting';
import type { Followup, Task } from './types';

export type BriefSummary = { name: string; summary: string; at: string };
export type BriefMessage = { time: number; conversation: string; sender: string; text: string };
export type BriefCustomer = { name: string; nameEn?: string; byCurrency: { currency: string; aging: { total: number } }[] };
/** 통화 뒤 확인할 열린 일(회신할 것·받을 것·할 일). keywords = 요약에서 찾을 말. */
export type BriefItem = { label: string; keywords: string[] };
export type CallBrief = { who: string; number: string; lines: string[]; items: BriefItem[]; at: string };

const clip = (s: string, n: number) => {
  const v = String(s ?? '').replace(/\s+/g, ' ').trim();
  return v.length > n ? `${v.slice(0, n - 1)}…` : v;
};
const money = (cur: string, n: number) => `${cur === 'KRW' ? '₩' : '₱'}${Math.round(n).toLocaleString('en-US')}`;

const STOP = new Set(['보내기', '보내', '주기', '드리기', '확인', '회신', '답장', '연락', '전달', '관련', '문의', '요청', '부탁', '처리', '받기', '건']);
/** 열린 일 글에서 요약과 맞춰 볼 말(이름은 뺀다). */
export function keywordsOf(text: string, who: string): string[] {
  const name = String(who ?? '').replace(/\s+/g, '');
  return [
    ...new Set(
      String(text ?? '')
        .split(/[\s,·/()[\]\-—:~]+/)
        .map((w) => w.replace(/(을|를|이|가|은|는|에게|께|한테|으로|로|의|도|만|까지)$/, '').trim())
        .filter((w) => w.length >= 2 && !STOP.has(w) && !(name.length >= 2 && (name.includes(w) || w.includes(name)))),
    ),
  ].slice(0, 6);
}

function matchesPerson(text: string, who: string, number: string): boolean {
  return (!!who && sameName(text, who)) || (!!number && sameNumber(text, number));
}

/** 이 사람에게 전화하기 전에 볼 것. lines가 비면 브리핑 없이 바로 전화 앱을 연다. */
export function buildCallBrief(input: {
  who: string;
  number: string;
  followups: readonly Followup[];
  tasks: readonly Task[];
  summaries: readonly BriefSummary[];
  messages: readonly BriefMessage[];
  customers: readonly BriefCustomer[];
  now: number;
}): CallBrief {
  const who = String(input.who ?? '').trim();
  const number = String(input.number ?? '').trim();
  const lines: string[] = [];
  const items: BriefItem[] = [];
  const open = input.followups.filter((f) => f && !f.done && (matchesPerson(f.who, who, number) || (!!f.via?.to && matchesPerson(f.via.to, who, number))));
  const owe = open.filter((f) => f.direction !== 'awaiting');
  const wait = open.filter((f) => f.direction === 'awaiting');
  const due = (f: Followup) => {
    const d = dueLine(f, input.now);
    return d ? `(${d})` : '';
  };
  if (owe.length) lines.push(`회신할 것: ${owe.slice(0, 3).map((f) => `${clip(f.what, 40)}${due(f)}`).join(' · ')}`);
  if (wait.length) lines.push(`받을 것: ${wait.slice(0, 3).map((f) => `${clip(f.what, 40)}${due(f)}`).join(' · ')}`);
  for (const f of [...owe, ...wait].slice(0, 6)) items.push({ label: clip(f.what, 40), keywords: keywordsOf(f.what, f.who) });

  const nameOk = (n: string) => who.replace(/\s+/g, '').length >= 2 && sameName(n, who);
  const tasks = input.tasks.filter((t) => t && !t.done && nameOk(t.title) && String(t.title).replace(/\s+/g, '').length > who.replace(/\s+/g, '').length);
  if (tasks.length) {
    lines.push(`할 일: ${tasks.slice(0, 2).map((t) => clip(t.title, 40)).join(' · ')}`);
    for (const t of tasks.slice(0, 3)) items.push({ label: clip(t.title, 40), keywords: keywordsOf(t.title, who) });
  }

  const cust = input.customers.find((c) => c && (nameOk(c.name) || (!!c.nameEn && c.nameEn.replace(/\s+/g, '').length >= 4 && sameName(c.nameEn, who))));
  if (cust) {
    const owed = cust.byCurrency.filter((b) => b && b.aging && b.aging.total > 0.005).map((b) => money(b.currency, b.aging.total));
    if (owed.length) lines.push(`미수 ${owed.join(' · ')}`);
  }

  const calls = input.summaries
    .filter((s) => s && matchesPerson(contactFromRecordingName(s.name), who, number))
    .sort((a, b) => (Date.parse(b.at) || 0) - (Date.parse(a.at) || 0));
  if (calls[0]) {
    const first = String(calls[0].summary ?? '')
      .split('\n')
      .map((l) => l.replace(/^[\s#*\-•\d.]+/, '').trim())
      .find((l) => l.length >= 4 && !/^(요약|통화\s*요약|summary)[:：]?$/i.test(l));
    const day = Number.isNaN(Date.parse(calls[0].at)) ? '' : md(new Date(Date.parse(calls[0].at) + 8 * 3600_000).toISOString().slice(0, 10));
    if (first) lines.push(`지난 통화${day ? ` ${day}` : ''}: ${clip(first, 70)}`);
  }

  const msgs = input.messages
    .filter((m) => m && (matchesPerson(m.conversation, who, number) || matchesPerson(m.sender, who, number)))
    .sort((a, b) => b.time - a.time)
    .slice(0, 3);
  if (msgs.length) lines.push(`최근 메시지: ${msgs.map((m) => `"${clip(m.text, 40)}"`).join(' / ')}`);

  return { who, number, lines, items, at: new Date(input.now).toISOString() };
}

/**
 * 통화 요약에서 안 보이는 열린 일. 열린 일의 말이 하나도 요약에 없으면 '빠진 것'으로 본다
 * (요약에 없다는 뜻일 뿐, 통화에서 정말 안 나왔다고 단정하지 않는다 — 문구도 그렇게 쓴다).
 */
export function missedInSummary(items: readonly BriefItem[], summary: string): string[] {
  const hay = String(summary ?? '').toLowerCase().replace(/\s+/g, '');
  if (!hay) return [];
  return items.filter((it) => it.keywords.length > 0 && !it.keywords.some((k) => hay.includes(k.toLowerCase().replace(/\s+/g, '')))).map((it) => it.label);
}

/** 통화 뒤 알림 글: '요약에 패킹리스트 · 견적 얘기가 안 보여요'. */
export function missedNote(who: string, missed: readonly string[]): { title: string; body: string } | null {
  if (!missed.length) return null;
  return { title: `📞 ${who || '통화'} — 빠진 것 없나요?`, body: `통화 요약에 ${missed.slice(0, 3).join(' · ')} 얘기가 안 보여요. 다시 연락할지 확인해 보세요.` };
}

/** 이 녹음(파일 이름·통화 시각)이 저장해 둔 브리핑의 통화인지: 같은 사람이고, 브리핑 뒤 6시간 안. */
export function briefForCall(briefs: readonly CallBrief[], recordingName: string, callIso: string): CallBrief | null {
  const contact = contactFromRecordingName(recordingName);
  const t = Date.parse(callIso);
  if (!contact || !Number.isFinite(t)) return null;
  const hit = briefs
    .filter((b) => b && (sameName(contact, b.who) || sameNumber(contact, b.number)))
    .filter((b) => {
      const at = Date.parse(b.at);
      return Number.isFinite(at) && t >= at - 10 * 60_000 && t - at <= 6 * 3600_000;
    })
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  return hit[0] ?? null;
}
