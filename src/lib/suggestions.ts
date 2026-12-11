/**
 * 둘러보기: 맡기실 만한 일 제안 (GitHub #245 ⑥). 캘린더·할 일·회신 대기·기억을 보고 도로시가 대신 해 줄 만한 일을
 * 카드로 고른다. 카드의 [맡기기]는 대화 입력칸에 부탁 글을 넣기만 한다 — 사장님이 ↑를 눌러야 보내고,
 * 그 뒤에도 전화·발송·주문·예약은 각각 확인 카드를 눌러야만 실행된다.
 * 순수 함수만(tests/suggestions.test.ts).
 */
export type Suggestion = { id: string; icon: string; title: string; why: string; prompt: string; kind: 'calendar' | 'task' | 'followup' | 'memory' | 'tool' };

type Ev = { id: string; title: string; start: string; allDay?: boolean; location?: string };
type Tk = { id: string; title: string; dueAt?: string; done: boolean };
type Fu = { id: string; who: string; what: string; done: boolean; direction?: 'owe' | 'awaiting' };
type Mem = { id: string; category: string; content: string };

const DAY = 86400000;
const OFFSET = 8 * 3600000;

function whenText(startIso: string, now: number): string {
  const s = /^\d{4}-\d{2}-\d{2}$/.test(startIso) ? Date.parse(`${startIso}T00:00:00+08:00`) : Date.parse(startIso);
  if (!Number.isFinite(s)) return '';
  const d0 = Math.floor((now + OFFSET) / DAY);
  const d1 = Math.floor((s + OFFSET) / DAY);
  const diff = d1 - d0;
  if (diff === 0) return '오늘';
  if (diff === 1) return '내일';
  if (diff === 2) return '모레';
  const d = new Date(s + OFFSET);
  return `${d.getUTCMonth() + 1}/${d.getUTCDate()}`;
}

const RULES: { re: RegExp; icon: string; title: (t: string) => string; prompt: (t: string, w: string) => string }[] = [
  {
    re: /생일|기념일|anniversary|birthday|결혼/i,
    icon: '🎂',
    title: (t) => `${t} — 식당·선물 준비`,
    prompt: (t, w) => `${w} "${t}" 일정이 있어. 근처 괜찮은 식당 후보 3곳(가격대·리뷰·예약 방법)이랑 선물 아이디어 찾아줘. 예약은 내가 고르면 확인받고 진행해.`,
  },
  {
    re: /출장|항공|비행|flight|공항|airport|PR\d{3}|5J\d{3}|KE\d{2,4}|OZ\d{2,4}|여행/i,
    icon: '✈️',
    title: (t) => `${t} — 이동·숙소 챙기기`,
    prompt: (t, w) => `${w} "${t}" 일정이 있어. 필요한 항공·숙소·공항 이동을 정리하고, 숙소 가격이 내려가면 알려주게 가격 감시도 걸어줘(결제는 하지 말고 확인받아).`,
  },
  {
    re: /병원|검진|치과|진료|clinic|hospital|doctor|dentist/i,
    icon: '🩺',
    title: (t) => `${t} — 예약 확인`,
    prompt: (t, w) => `${w} "${t}" 일정이 있어. 준비물·주의사항 정리하고, 병원에 예약 확인 전화가 필요하면 대본 만들어서 확인 카드로 보여줘.`,
  },
  {
    re: /미팅|회의|meeting|면담|상담|방문/i,
    icon: '🤝',
    title: (t) => `${t} — 미팅 준비`,
    prompt: (t, w) => `${w} "${t}" 미팅이 있어. 상대 회사·지난 대화·관련 화물이나 미수금을 찾아서 미팅 전에 볼 요약을 만들어줘.`,
  },
];

/** 제안 카드 고르기. 최대 max개, 같은 일은 한 번만. */
export function buildSuggestions(
  d: { events: Ev[]; tasks: Tk[]; followups: Fu[]; memories: Mem[]; now: number; aiCallOn?: boolean; pcOn?: boolean },
  max = 8,
): Suggestion[] {
  const out: Suggestion[] = [];
  const seen = new Set<string>();
  const push = (s: Suggestion) => {
    if (seen.has(s.id) || out.length >= max) return;
    seen.add(s.id);
    out.push(s);
  };

  // 1) 앞으로 14일 캘린더 일정
  const until = d.now + 14 * DAY;
  for (const e of d.events) {
    const s = /^\d{4}-\d{2}-\d{2}$/.test(e.start) ? Date.parse(`${e.start}T00:00:00+08:00`) : Date.parse(e.start);
    if (!Number.isFinite(s) || s < d.now - 6 * 3600000 || s > until) continue;
    const rule = RULES.find((r) => r.re.test(`${e.title} ${e.location ?? ''}`));
    if (!rule) continue;
    const w = whenText(e.start, d.now);
    push({ id: `cal:${e.id}`, icon: rule.icon, title: rule.title(e.title.slice(0, 40)), why: `캘린더 · ${w}`, prompt: rule.prompt(e.title.slice(0, 80), w), kind: 'calendar' });
  }

  // 2) 답장해야 하는 회신 대기(앞의 2개)
  for (const f of d.followups.filter((x) => !x.done && x.direction !== 'awaiting').slice(0, 2)) {
    push({ id: `fu:${f.id}`, icon: '💬', title: `${f.who} — ${f.what}`.slice(0, 60), why: '답장 기다리는 중', prompt: `${f.who}에게 "${f.what}" 답장 초안 만들어줘. 보내기 전에 확인 카드로 보여줘.`, kind: 'followup' });
  }

  // 3) 기한 3일 안 할 일
  for (const t of d.tasks.filter((x) => !x.done && x.dueAt && Date.parse(x.dueAt) - d.now < 3 * DAY).slice(0, 2)) {
    push({ id: `task:${t.id}`, icon: '✅', title: t.title.slice(0, 60), why: `할 일 · ${whenText(String(t.dueAt), d.now)}까지`, prompt: `할 일 "${t.title}" — 내가 대신 해 줄 수 있는 부분이 있으면 순서대로 정리하고 진행해줘(밖으로 나가는 건 확인받고).`, kind: 'task' });
  }

  // 4) 기억 속 날짜(가족·건강): "3월 5일" "12/24" 같은 날짜가 앞으로 14일 안이면
  const today = new Date(d.now + OFFSET);
  for (const m of d.memories) {
    if (!/가족|건강|기념|생일|family|health/i.test(`${m.category} ${m.content}`)) continue;
    const md = /(\d{1,2})\s*월\s*(\d{1,2})\s*일/.exec(m.content) ?? /\b(\d{1,2})\/(\d{1,2})\b/.exec(m.content);
    if (!md) continue;
    const mon = Number(md[1]) - 1;
    const day = Number(md[2]);
    if (mon < 0 || mon > 11 || day < 1 || day > 31) continue;
    let y = today.getUTCFullYear();
    let at = Date.UTC(y, mon, day) - OFFSET;
    if (at < d.now - DAY) at = Date.UTC(++y, mon, day) - OFFSET;
    if (at - d.now > 14 * DAY) continue;
    const label = m.content.replace(/\s+/g, ' ').slice(0, 50);
    push({ id: `mem:${m.id}`, icon: '🎁', title: label, why: `기억 · ${mon + 1}/${day}`, prompt: `기억해 둔 "${label}" 날이 다가와. 챙길 것(선물·식당 예약·연락)을 제안해줘. 예약이나 주문은 확인받고 진행해.`, kind: 'memory' });
  }

  // 5) 늘 할 수 있는 일(도구 안내) — 남는 칸만
  if (d.aiCallOn) push({ id: 'tool:call', icon: '📞', title: '전화 대신 걸기', why: '필리핀 업무 번호 · 확인 카드 뒤 발신', prompt: '대신 전화 걸어줘: (어디에, 무엇을 물을지 적어 주세요)', kind: 'tool' });
  if (d.pcOn) push({ id: 'tool:shop', icon: '🛒', title: '쇼핑·예약 대신 하기', why: '사무실 PC 브라우저 · 단계마다 확인 카드', prompt: '사무실 PC로 이거 주문(또는 예약)해줘: (사이트·상품·수량 적어 주세요). 결제 전에 꼭 확인받아.', kind: 'tool' });
  push({ id: 'tool:price', icon: '💸', title: '가격 내려가면 알림', why: '숙소·항공·상품 페이지', prompt: '이 페이지 가격 내려가면 알려줘: (주소를 붙여 주세요)', kind: 'tool' });
  push({ id: 'tool:meet', icon: '📅', title: '대화방에서 약속 잡기', why: '내 캘린더 빈 시간으로 후보 제안', prompt: '(방 이름) 방에 다음 주 약속 후보 3개 보내줘. 내 캘린더 빈 시간으로 잡고, 보내기 전에 확인받아.', kind: 'tool' });
  return out;
}
