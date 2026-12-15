// 화면 이름 → 앱 안 주소. 도로시의 open_screen 도구("카메라 켜줘", "미수금 보여줘")와 답 속 앱 링크
// [미수금 보기](dorothy:/receivables)가 같은 표를 쓴다. 순수 함수만(테스트에서 바로 부른다).

export const SCREENS = {
  camera: '/camera',
  schedule: '/schedule',
  finance: '/finance',
  receivables: '/receivables',
  company: '/company',
  shipments: '/shipments',
  shipment: '/shipment',
  tasks: '/tasks',
  topics: '/topics',
  memory: '/memory',
  journal: '/journal',
  documents: '/documents',
  expenses: '/expenses',
  fixedcosts: '/fixedcosts',
  meeting: '/meeting',
  today: '/today',
  watches: '/watches',
  activity: '/activity',
  logs: '/logs',
  pc: '/pc',
  skills: '/skills',
  explore: '/explore',
  connections: '/connections',
  approvals: '/approvals',
  customer: '/customer',
  trust: '/trust',
  links: '/links',
  rules: '/rules',
  team: '/team',
  room: '/room',
} as const;

export type ScreenName = keyof typeof SCREENS;
export const SCREEN_NAMES = Object.keys(SCREENS) as ScreenName[];

export type ScreenReq = { screen: string; code?: string | null; status?: string | null };
export type ScreenHref = { pathname: (typeof SCREENS)[ScreenName]; params?: Record<string, string> };

export const isScreenName = (s: unknown): s is ScreenName => typeof s === 'string' && Object.prototype.hasOwnProperty.call(SCREENS, s);

const clean = (v: unknown, n = 60) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, n) : '');

/**
 * 화면 요청 → expo-router 주소. 모르는 화면이면 null. shipment는 조회번호(code)가, customer는 거래처 이름(code)이 있어야 하고,
 * shipments는 항차 코드(code)·상태(status)로 거를 수 있다.
 */
export function screenHref(req: ScreenReq): ScreenHref | null {
  const screen = clean(req?.screen, 20).toLowerCase();
  if (!isScreenName(screen)) return null;
  const code = clean(req.code);
  const status = clean(req.status, 20);
  if (screen === 'shipment') return code ? { pathname: SCREENS.shipment, params: { no: code } } : null;
  // 거래처 한 장: code = 거래처(사람) 이름. 이름 없이는 열 수 없다.
  if (screen === 'customer') return code ? { pathname: SCREENS.customer, params: { name: code } } : null;
  // 거래처 연결: code가 있으면 그 거래처를 펼쳐서.
  if (screen === 'links') return code ? { pathname: SCREENS.links, params: { name: code } } : { pathname: SCREENS.links };
  // 팀 대화방: code = 팀원 id(logistics 등). 없으면 비서 팀 화면.
  if (screen === 'room') return code ? { pathname: SCREENS.room, params: { id: code } } : { pathname: SCREENS.team };
  // 보관함: code = 보관 문서 id(팀 보고서 링크). 있으면 그 문서를 펼쳐서.
  if (screen === 'documents') return code ? { pathname: SCREENS.documents, params: { id: code } } : { pathname: SCREENS.documents };
  // 주제별 대화: code가 있으면 그 이름의 폴더를 펼쳐서(없으면 폴더 목록).
  if (screen === 'topics') return { pathname: SCREENS.topics, params: { folder: code } };
  if (screen === 'shipments' && (code || status)) {
    const voyage = code.toUpperCase();
    const title = [voyage, status].filter(Boolean).join(' · ') + ' 화물';
    return { pathname: SCREENS.shipments, params: { code: voyage, status, filter: '', title } };
  }
  return { pathname: SCREENS[screen] };
}

/** 'dorothy:/receivables', 'dorothy://shipment?code=…' 같은 앱 링크 → 화면 요청. 앱 링크가 아니거나 모르는 화면이면 null. */
export function parseAppLink(url: string): ScreenReq | null {
  const m = /^dorothy(?:v2)?:\/{1,2}([a-z]+)\/?(?:\?(.*))?$/i.exec(String(url ?? '').trim());
  if (!m) return null;
  const screen = m[1].toLowerCase();
  if (!isScreenName(screen)) return null;
  const req: ScreenReq = { screen };
  for (const part of (m[2] ?? '').split('&')) {
    const [k, v = ''] = part.split('=');
    let val = '';
    try {
      val = decodeURIComponent(v.replace(/\+/g, ' '));
    } catch {
      val = v;
    }
    if (k === 'code' || k === 'no' || k === 'name') req.code = val; // name = 거래처 한 장
    else if (k === 'status') req.status = val;
  }
  return screenHref(req) ? req : null;
}

/** 이 화면을 연다고 사장님께 한 줄로(도구 결과·⏹ 안내). */
export const SCREEN_LABEL: Record<ScreenName, string> = {
  camera: '카메라', schedule: '출항 스케줄', finance: '회사 돈', receivables: '미수금', company: '회사 화물',
  shipments: '화물 목록', shipment: '화물 상세', tasks: '할 일', memory: '기억', journal: '여행 일지',
  documents: '문서·보고서 보관함', expenses: '지출', fixedcosts: '월 고정지출', meeting: '회의 녹음', today: '오늘 한눈에',
  watches: '예약·감시',
  activity: '도로시가 한 일·회사 변경 기록',
  logs: '기록 검색',
  pc: 'PC 원격 조작',
  skills: '스킬',
  explore: '둘러보기',
  connections: '앱·서비스 연결',
  approvals: '결재함',
  topics: '주제별 대화',
  customer: '거래처 한 장',
  trust: '신뢰 계기판',
  links: '거래처 연결',
  rules: '회사 규칙집',
  team: '비서 팀 기록',
  room: '팀 대화방',
};

/** 오늘 브리핑 캐시를 쓸지: 오늘(마닐라 날짜) 만든 것이고 글이 있으면 그것, 아니면 null(새로 만든다). */
export function pickBriefCache<T extends { day?: unknown; text?: unknown }>(cache: T | null | undefined, todayKey: string): T | null {
  return cache && cache.day === todayKey && typeof cache.text === 'string' && cache.text.trim() ? cache : null;
}
