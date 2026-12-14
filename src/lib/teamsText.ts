/**
 * 업무 분업(팀) — 순수 계산. 사장님이 정한 팀: 한국 / 마닐라 / 세부 / 개인 / 부업.
 * 카톡방·할 일·회신 대기마다 팀을 붙인다: 사장님이 정해 준 것(set_team)이 먼저, 없으면 이름·내용의 낱말로 추측, 그래도 없으면 '미분류'.
 * React Native 없이 돈다 → tests/teams.test.ts.
 */

export const TEAMS = ['한국', '마닐라', '세부', '개인', '부업'] as const;
export type Team = (typeof TEAMS)[number];
export const UNSORTED = '미분류';
/** 팀 판에서 빼 두는 방(광고·오픈채팅·앱 알림). 사장님이 팀을 정해 준 방은 절대 여기로 안 온다. */
export const NOISE = '광고·알림';

export type TeamMap = { rooms: Record<string, Team>; items: Record<string, Team> };
export const emptyTeamMap = (): TeamMap => ({ rooms: {}, items: {} });

/** "마닐라팀", "manila", "세부 팀" 같은 말 → 팀 이름. 모르면 null. */
export function parseTeam(s: string | null | undefined): Team | null {
  const t = String(s ?? '').trim().toLowerCase().replace(/\s+/g, '').replace(/팀$/, '');
  if (!t) return null;
  const alias: Record<string, Team> = {
    한국: '한국', korea: '한국', kr: '한국',
    마닐라: '마닐라', manila: '마닐라',
    세부: '세부', cebu: '세부',
    개인: '개인', personal: '개인', private: '개인',
    부업: '부업', side: '부업', 사이드: '부업',
  };
  return alias[t] ?? null;
}

// 순서가 중요하다: 부업·투자처럼 분명한 낱말이 먼저(‘마닐라 블로그 글’은 부업), 그다음 지역 —
// 'KF CEBU'처럼 회사명과 지역이 같이 있으면 지역(세부)이 먼저 잡혀야 한다. 가족 낱말은 약해서 맨 끝.
const RULES: [Team, RegExp][] = [
  ['부업', /부업|부수입|사이드\s*잡|side\s*(job|business)|블로그|포스팅|쇼츠|쇼핑몰|쇼피|shopee|포켓몬|\btcg\b|카피앱|에어비앤비|airbnb/i],
  ['개인', /코인|\bxrp\b|\bbtc\b|비트코인|pdax|주식|트레이딩|거래량\s*알람/i],
  ['세부', /세부|cebu|막탄|mactan|만다우에|mandaue|라푸라푸|lapu/i],
  ['마닐라', /마닐라|manila|파라냐케|para[ñn]aque|마카티|makati|\bbgc\b|파사이|pasay|퀘존|quezon|타귁|taguig|ncr/i],
  ['한국', /한국|korea|서울|부산|인천|평택|대구|광주|대전|경기|cj대한통운|한진택배|롯데택배|로젠|우체국|\+82/i],
  ['개인', /가족|엄마|아빠|어머니|아버지|아내|와이프|남편|아들|딸|형님|누나|동생|병원|검진|생일|기념일|개인/i],
];

/** 이름·내용 낱말로 팀 추측. 못 정하면 null. */
export function guessTeam(...texts: (string | null | undefined)[]): Team | null {
  const t = texts.filter(Boolean).join(' ');
  if (!t.trim()) return null;
  for (const [team, re] of RULES) if (re.test(t)) return team;
  return null;
}

const normKey = (s: string) => s.normalize('NFC').trim().toLowerCase();

export type TeamRoom = { key: string; name: string; count: number; last: number; lastText: string; senders: number };
export type TeamTask = { id: string; title: string; dueAt?: string; notes?: string };
export type TeamFollowup = { id: string; who: string; what: string; direction?: 'owe' | 'awaiting'; dueAt?: string };

export type TeamBoard = Record<Team | typeof UNSORTED | typeof NOISE, { rooms: TeamRoom[]; tasks: TeamTask[]; followups: TeamFollowup[]; guessed: number }>;

// ── 광고·오픈채팅·앱 알림 걸러 내기 ──
/** 카톡 오픈채팅 익명 프로필(‘티비 보는 라이언’, ‘손흔드는 라이언’). */
const ANON = /(^|\s)(라이언|어피치|무지|프로도|네오|튜브|제이지|콘|춘식이|죠르디|스카피|앙몬드|팬다주니어)$/;
/** 도로시·클로드 같은 앱이 보낸 알림 방. */
const SYSTEM = /^claude|권한을 요청|leo-brain|도로시 알림/i;
/** 회사 방(‘KF 한국지사’, ‘KF - 박은비(마닐라)’)은 광고로 보지 않는다. */
const COMPANY = /^kf(\s|-|$)/i;
/** 단체방 이름에 이런 말이 있으면 홍보·커뮤니티 방. */
const NAME_AD = /ktv|jtv|\bbar\b|클럽|\bclub\b|마사지|massage|스파|\bspa\b|렌트|\brent|환전|테더|usdt|호핑|투어|\btour|골프|golf|맛집|식당|분식|횟집|스시|sushi|공구|쇼핑|부동산|중고|직구|광고|홍보|이벤트|구인|구직|알바|정보방|오픈채팅|거주|교민|커뮤니티|dining|restaurant/i;
/** 이 말이 있으면 1:1 방이어도 광고(거래처가 일로 쓸 일이 거의 없는 말). */
const TEXT_AD = /\(광고\)|광고\)|팝니다|회원권|성업\s*중|운영자\s*분|신메뉴|리뉴얼\s*오픈|통번역|마사지|아가씨|업소/;
/** 단체방에서만 광고로 보는 말(1:1 거래처 글에도 나올 수 있어서). */
const TEXT_AD_GROUP = /이벤트|오픈|할인|프로모션|예약\s*문의|메뉴|투어|렌트|매매|판매|분식|식당|맛집|술자리|출시|업그레이드|이신가요\?|상담/;

/** 방이 광고·오픈채팅·앱 알림이면 그 이유, 아니면 null. 사장님이 팀을 정해 준 방은 늘 null. */
export function noiseKind(map: TeamMap, r: Pick<TeamRoom, 'key' | 'name' | 'lastText' | 'senders'>): '광고·오픈채팅' | '앱 알림' | null {
  if (map.rooms[normKey(r.key)] ?? map.rooms[normKey(r.name)]) return null;
  const name = String(r.name ?? '').trim();
  if (SYSTEM.test(name)) return '앱 알림';
  if (COMPANY.test(name)) return null;
  if (ANON.test(name)) return '광고·오픈채팅';
  // 마지막 글은 '보낸 사람: 글' 꼴 — 글만 본다.
  const text = String(r.lastText ?? '').replace(/^[^:]{1,40}:\s*/, '');
  if (TEXT_AD.test(text)) return '광고·오픈채팅';
  if (r.senders > 1 && (NAME_AD.test(name) || TEXT_AD_GROUP.test(text))) return '광고·오픈채팅';
  return null;
}


/**
 * 방 하나의 팀: 정해 둔 것 → 추측(방 이름, 1:1 방이면 최근 글도) → null. guessed=true면 추측.
 * 단체방은 최근 글로 추측하지 않는다(‘한국에서 공수해온 곱창’ 같은 홍보 글이 한국팀으로 들어가서).
 */
export function roomTeam(map: TeamMap, key: string, name: string, sample = '', group = false): { team: Team | null; guessed: boolean } {
  const fixed = map.rooms[normKey(key)] ?? map.rooms[normKey(name)];
  if (fixed) return { team: fixed, guessed: false };
  const g = guessTeam(name) ?? (group ? null : guessTeam(sample));
  return { team: g, guessed: !!g };
}

export function itemTeam(map: TeamMap, id: string, ...texts: (string | undefined)[]): { team: Team | null; guessed: boolean } {
  const fixed = map.items[id];
  if (fixed) return { team: fixed, guessed: false };
  const g = guessTeam(...texts);
  return { team: g, guessed: !!g };
}

/** 팀별 판: 방(최근 메시지 묶음)·열린 할 일·열린 회신 대기를 팀에 나눈다. */
export function buildTeamBoard(input: { rooms: TeamRoom[]; tasks: TeamTask[]; followups: TeamFollowup[]; map: TeamMap }): TeamBoard {
  const board = Object.fromEntries([...TEAMS, UNSORTED, NOISE].map((t) => [t, { rooms: [], tasks: [], followups: [], guessed: 0 }])) as unknown as TeamBoard;
  for (const r of input.rooms) {
    if (noiseKind(input.map, r)) {
      board[NOISE].rooms.push(r);
      continue;
    }
    const { team, guessed } = roomTeam(input.map, r.key, r.name, r.lastText, r.senders > 1);
    const b = board[team ?? UNSORTED];
    b.rooms.push(r);
    if (guessed) b.guessed++;
  }
  for (const t of input.tasks) {
    const { team, guessed } = itemTeam(input.map, t.id, t.title, t.notes);
    const b = board[team ?? UNSORTED];
    b.tasks.push(t);
    if (guessed) b.guessed++;
  }
  for (const f of input.followups) {
    const { team, guessed } = roomTeam(input.map, f.who, f.who, f.what);
    const fixed = input.map.items[f.id];
    const b = board[fixed ?? team ?? UNSORTED];
    b.followups.push(f);
    if (!fixed && guessed) b.guessed++;
  }
  for (const b of Object.values(board)) b.rooms.sort((a, z) => z.last - a.last);
  // 미분류는 회사 방(KF …)·1:1 방을 먼저 — 사장님께 "어느 팀인가요?"를 물을 가치가 큰 방부터 보이게.
  const rank = (r: TeamRoom) => (COMPANY.test(r.name) ? 0 : r.senders <= 1 ? 1 : 2);
  board[UNSORTED].rooms.sort((a, z) => rank(a) - rank(z) || z.last - a.last);
  return board;
}

function hhmm(ms: number): string {
  return new Date(ms).toLocaleString('ko-KR', { timeZone: 'Asia/Manila', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
}
const shortDue = (iso?: string) => (iso && !Number.isNaN(Date.parse(iso)) ? ` (기한 ${hhmm(Date.parse(iso))})` : '');

/** 팀별 판을 글로. only = 한 팀만. 방은 팀마다 최근 순 8개까지. */
export function teamBoardText(board: TeamBoard, opts: { only?: Team | null; hours: number; maxRooms?: number } = { hours: 48 }): string {
  const maxRooms = opts.maxRooms ?? 8;
  const teams = (opts.only ? [opts.only] : [...TEAMS, UNSORTED]) as (Team | typeof UNSORTED)[];
  const out: string[] = [];
  for (const t of teams) {
    const b = board[t];
    if (!b) continue;
    const empty = !b.rooms.length && !b.tasks.length && !b.followups.length;
    if (empty && t === UNSORTED) continue;
    out.push(`## ${t}${t === UNSORTED ? '' : '팀'}${b.guessed ? ` (추측으로 넣은 것 ${b.guessed}개)` : ''}`);
    if (empty) {
      out.push('- 최근 움직임 없음');
      continue;
    }
    if (b.rooms.length) {
      out.push(`카톡방(최근 ${opts.hours}시간):`);
      for (const r of b.rooms.slice(0, maxRooms))
        out.push(`- ${r.name} · ${r.count}건 · 마지막 ${hhmm(r.last)}${r.senders > 1 ? ' · 단체방' : ''} — ${r.lastText}`);
      if (b.rooms.length > maxRooms) out.push(`- …방 ${b.rooms.length - maxRooms}개 더`);
    }
    if (b.tasks.length) {
      out.push('열린 할 일:');
      for (const x of b.tasks.slice(0, 10)) out.push(`- ${x.title}${shortDue(x.dueAt)} [id ${x.id}]`);
    }
    const owe = b.followups.filter((f) => f.direction !== 'awaiting');
    const wait = b.followups.filter((f) => f.direction === 'awaiting');
    if (owe.length) {
      out.push('사장님이 답할 것:');
      for (const f of owe.slice(0, 10)) out.push(`- ${f.who}: ${f.what}${shortDue(f.dueAt)} [id ${f.id}]`);
    }
    if (wait.length) {
      out.push('받을 것(상대가 줄 것):');
      for (const f of wait.slice(0, 10)) out.push(`- ${f.who}: ${f.what}${shortDue(f.dueAt)} [id ${f.id}]`);
    }
  }
  const noise = board[NOISE]?.rooms ?? [];
  if (!opts.only && noise.length) {
    out.push(`## 뺀 방(광고·오픈채팅·앱 알림 ${noise.length}개)`);
    out.push(`- ${noise.slice(0, 6).map((r) => r.name).join(', ')}${noise.length > 6 ? ' …' : ''}`);
    out.push('- 일하는 방이 섞였으면 도로시에게 "○○방은 마닐라팀이야"라고 알려 주세요(정해 준 방은 다시 빠지지 않아요).');
  }
  return out.join('\n').trim() || '최근 움직임이 없어요.';
}

/** 방 이름/항목 id 하나를 팀에 붙인다(새 판을 돌려줌). team=null이면 정한 것을 지운다(다시 추측). */
export function assignTeam(map: TeamMap, target: { room?: string; id?: string }, team: Team | null): TeamMap {
  const next: TeamMap = { rooms: { ...map.rooms }, items: { ...map.items } };
  if (target.room) {
    const k = normKey(target.room);
    if (team) next.rooms[k] = team;
    else delete next.rooms[k];
  }
  if (target.id) {
    if (team) next.items[target.id] = team;
    else delete next.items[target.id];
  }
  return next;
}

/** 저장된 글 → 판(깨졌거나 모르는 팀 이름은 버림). */
export function parseTeamMap(raw: string | null): TeamMap {
  const map = emptyTeamMap();
  if (!raw) return map;
  try {
    const o = JSON.parse(raw) as Partial<TeamMap>;
    for (const [k, v] of Object.entries(o.rooms ?? {})) if (TEAMS.includes(v as Team)) map.rooms[k] = v as Team;
    for (const [k, v] of Object.entries(o.items ?? {})) if (TEAMS.includes(v as Team)) map.items[k] = v as Team;
  } catch {
    /* 빈 판 */
  }
  return map;
}
