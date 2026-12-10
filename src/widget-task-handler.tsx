import AsyncStorage from '@react-native-async-storage/async-storage';
import type { WidgetRepresentation, WidgetTaskHandlerProps } from 'react-native-android-widget';

import * as company from './lib/company';
import { getRate, naverPhpKrw, rateSourceLabel } from './lib/fx';
import { companyFinance } from './lib/homeSummary';
import { CalendarWidget } from './widgets/CalendarWidget';
import { CompanyWidget } from './widgets/CompanyWidget';
import { FxWidget } from './widgets/FxWidget';
import { isSleepyHour, parseSkinPref } from './lib/skins';
import { xpFrom, xpLine, type XpInput } from './lib/xp';
import { TodayWidget, type TodayLook } from './widgets/TodayWidget';
import { CALENDAR_CACHE_KEY, calendarLinesFrom, companyLinesFrom, todayLinesFrom, type CalendarCache, type TodayData } from './widgets/lines';

export type WidgetName = 'Today' | 'Company' | 'Fx' | 'Calendar';

const parse = (raw: string | null): unknown => {
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
};

/** 저장소(AsyncStorage)에서 오늘 할 일·회신 대기를 읽어 위젯에 보여줄 줄들을 만든다. 네트워크 없음. */
async function todayLines(): Promise<string[]> {
  try {
    const [tasksRaw, followRaw, candRaw] = await Promise.all([
      AsyncStorage.getItem('dorothy.tasks'),
      AsyncStorage.getItem('dorothy.followups'),
      AsyncStorage.getItem('dorothy.todoCandidates'),
    ]);
    return todayLinesFrom({
      tasks: parse(tasksRaw) as TodayData['tasks'],
      followups: parse(followRaw) as TodayData['followups'],
      todoCandidates: parse(candRaw) as unknown[],
    });
  } catch {
    return ['도로시를 한 번 열어주세요'];
  }
}

/**
 * '오늘' 위젯 모양: 고른 화면 스타일·캐릭터(dorothy.skin)와 업무 레벨 줄. 할 일·회신은 앱이 넘겨준 최신 값(today)을,
 * 없으면 저장소 값을 쓴다. 문서(견적·인보이스)는 늘 저장소에서. 표정: 늦은 밤 졸림, 오늘 경험치를 얻었으면 해냈어요.
 */
async function todayLook(today?: TodayData): Promise<TodayLook | undefined> {
  try {
    const [skinRaw, tasksRaw, followRaw, docsRaw] = await Promise.all([
      AsyncStorage.getItem('dorothy.skin'),
      today ? null : AsyncStorage.getItem('dorothy.tasks'),
      today ? null : AsyncStorage.getItem('dorothy.followups'),
      AsyncStorage.getItem('dorothy.documents'),
    ]);
    const pref = parseSkinPref(skinRaw);
    const info = xpFrom({
      tasks: ((today ? today.tasks : parse(tasksRaw)) ?? []) as XpInput['tasks'],
      followups: ((today ? today.followups : parse(followRaw)) ?? []) as XpInput['followups'],
      documents: (parse(docsRaw) ?? []) as XpInput['documents'],
    });
    const mood = isSleepyHour(new Date().getHours()) ? 'sleepy' : info.today > 0 ? 'happy' : 'idle';
    return { pref, mood, xp: xpLine(info, 6) };
  } catch {
    return undefined;
  }
}

/**
 * 회사 서버에서 '이번 주 챙길 것'(attention, JSON)과 이번 달 장부(dorothy_finance.php, 통화별)를 받아 줄로.
 * 응답은 한 줄짜리 JSON이라 반드시 파싱해서 읽는다. 연결 안 됐으면 안내.
 */
async function companyLines(): Promise<string[]> {
  try {
    const ok = await company.loadCompanyConfig();
    if (!ok) return ['회사 연결이 필요해요', '설정 → 회사 현황 연결'];
    const [attention, fin] = await Promise.all([
      company.fetchCompanyAttention().then((t) => JSON.parse(t) as unknown).catch(() => null),
      companyFinance().catch(() => null),
    ]);
    return companyLinesFrom(attention, fin ? { month: fin.month, revenue: fin.revenue, expense: fin.expense } : null);
  } catch {
    return ['회사 현황을 못 불러왔어요', '잠시 후 다시 갱신돼요'];
  }
}

/** 앱이 받아 둔 캘린더 일정(dorothy.widgetCalendar)으로 줄을 만든다. 위젯은 구글에 직접 묻지 않는다(백그라운드 로그인 만료 방지). */
async function calendarLines(): Promise<{ lines: string[]; asOf: string }> {
  try {
    const cache = parse(await AsyncStorage.getItem(CALENDAR_CACHE_KEY)) as CalendarCache | null;
    return calendarLinesFrom(cache, Date.now());
  } catch {
    return { lines: ['일정을 못 불러왔어요'], asOf: '' };
  }
}

/** 오늘 환율(KRW↔PHP): 네이버 실시간을 먼저, 안 되면 일일 기준 환율. 출처를 그대로 적는다. */
async function fxData(): Promise<{ pesoToWon: string; wonToPeso: string; date: string }> {
  const show = (perPeso: number, date: string) => ({
    pesoToWon: `1페소 = ₩${perPeso.toFixed(2)}`,
    wonToPeso: `₩1,000 = ₱${(1000 / perPeso).toFixed(2)}`,
    date,
  });
  try {
    const n = await naverPhpKrw().catch(() => null);
    if (n && n.krwPerPhp > 0) {
      const hm = new Date(n.asOf).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' });
      return show(n.krwPerPhp, n.source === 'naver' ? `${rateSourceLabel(n)} · ${hm}` : `${rateSourceLabel(n)} · ${n.provider ?? ''}`);
    }
    const r = await getRate('PHP', 'KRW'); // 1페소 = r원
    if (!r || !r.rate) return { pesoToWon: '환율 못 불러옴', wonToPeso: '', date: '' };
    return show(r.rate, `일일 기준 환율 · ${r.source}`);
  } catch {
    return { pesoToWon: '환율 못 불러옴', wonToPeso: '', date: '' };
  }
}

/**
 * 위젯 이름으로 그릴 화면을 만든다. 백그라운드 핸들러와 앱 안 즉시 갱신(widgets/refresh.ts)이 같이 쓴다.
 * today를 주면 저장소 대신 그 값(앱 메모리의 최신 상태)으로 '오늘' 위젯을 그린다.
 */
export async function renderWidgetByName(name: WidgetName, today?: TodayData): Promise<WidgetRepresentation> {
  if (name === 'Company') return <CompanyWidget lines={await companyLines()} />;
  if (name === 'Fx') return <FxWidget {...(await fxData())} />;
  if (name === 'Calendar') return <CalendarWidget {...(await calendarLines())} />;
  const [lines, look] = await Promise.all([today ? todayLinesFrom(today) : todayLines(), todayLook(today)]);
  return <TodayWidget lines={lines} look={look} />;
}

const NAMES: WidgetName[] = ['Today', 'Company', 'Fx', 'Calendar'];

/** 홈 위젯이 추가·갱신·리사이즈·탭될 때 호출. 백그라운드(헤드리스)에서 돈다. */
export async function widgetTaskHandler(props: WidgetTaskHandlerProps) {
  const name = props.widgetInfo.widgetName as WidgetName;
  switch (props.widgetAction) {
    case 'WIDGET_ADDED':
    case 'WIDGET_UPDATE':
    case 'WIDGET_RESIZED':
    case 'WIDGET_CLICK':
      if (NAMES.includes(name)) props.renderWidget(await renderWidgetByName(name));
      break;
    default:
      break;
  }
}
