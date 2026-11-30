import { useFocusEffect, useLocalSearchParams, useRouter, type Href } from 'expo-router';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { ActivityIndicator, Alert, Linking, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Body, Button, Card, Title } from '../components/ui';
import { BriefCard } from '../components/BriefCard';
import { FeedMenuButton } from '../components/FeedMenu';
import { UpdateChip } from '../components/AppStartJobs';
import { describeError } from '../lib/assistant';
import { CallRecord, isMissed, syncCalls, todaysCalls } from '../lib/calls';
import { companyConfigured, loadCompanyConfig } from '../lib/company';
import { openDialer, openSmsDraft } from '../lib/contacts';
import { useFollowupDraft } from '../lib/followupDraft';
import { waitingItems } from '../layouts/a/logic';
import {
  awaitingDueLabel,
  awaitingIsNow,
  cachedTodayEvents,
  companyWeek,
  isAwaiting,
  freshTodayEvents,
  manilaDateLabel,
  overnightLine,
  mdWeek,
  sailingDeadlines,
  sailingWeek,
  waitedLabel,
  type CompanyWeek,
  type DayEvents,
  type Loaded,
  type WeekItem,
} from '../lib/feedData';
import { companyFinance, companyReceivables, money, type Finance, type ReceivablesResult } from '../lib/homeSummary';
import { callLogGranted } from '../lib/inbox';
import { LAYOUT } from '../lib/layout';
import { manilaDayKey } from '../lib/manilaTime';
import { buildAndCache, todaysBrief } from '../lib/morningBrief';
import { useStore } from '../lib/store';
import { Theme, useTheme } from '../lib/theme';
import type { Followup, Task } from '../lib/types';
import { speak, stopSpeaking, useSpeaking } from '../lib/voice';

/**
 * 전화로 갚을 회신(부재중 전화에서 온 것)은 '연락 대기'에, 나머지 회신은 '지금 할 일'에. 받을 것은 따로.
 * 통화 요약에서 찾아 등록한 할 일(출처 '통화: 상대')은 전화 회신이 아니라 해 줄 일이라 '지금 할 일'에.
 */
const isCallFollowup = (f: Followup) =>
  !isAwaiting(f) && !/^통화:\s/.test(f.source ?? '') && (/전화|통화|부재중/.test(f.source ?? '') || f.what === '전화 회신');

/** 회사 숫자는 2분, 일정은 5분 안에 다시 들어오면 그대로 둔다(당겨서 새로고침은 언제나 새로). */
const COMPANY_TTL = 2 * 60_000;
const CAL_TTL = 5 * 60_000;

type Cal = { kind: 'loading' } | { kind: 'off' } | { kind: 'error' } | { kind: 'ok'; data: DayEvents; cached: boolean; refreshFailed?: boolean };
type FinState = Finance | 'error' | null;
type Row = { key: string; dot: string; title: string; sub?: string; onPress?: () => void; right?: ReactNode; label?: string };

const timeOf = (ms: number) => new Date(ms).toLocaleTimeString('ko-KR', { hour: 'numeric', minute: '2-digit' });
/** 소리로 읽을 금액(반올림, 통화 단위는 말로). ₱와 ₩는 따로 읽는다. */
const spokenMoney = (currency: string, amount: number) =>
  `${Math.round(amount).toLocaleString('ko-KR')}${currency === 'PHP' ? '페소' : currency === 'KRW' ? '원' : ` ${currency}`}`;

export default function Today() {
  const t = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { state, loaded, getState, actions } = useStore();
  const draft = useFollowupDraft();
  const params = useLocalSearchParams<{ brief?: string }>();
  const speaking = useSpeaking();

  const [over, setOver] = useState<{ line: string } | null>(null);
  const [calls, setCalls] = useState<CallRecord[] | null>(null);
  // 통화 기록 권한(null = 아직 확인 전). 꺼져 있으면 부재중은 '없음'이 아니라 '모름'이다.
  const [callsOn, setCallsOn] = useState<boolean | null>(null);
  const [configured, setConfigured] = useState(() => companyConfigured());
  const [week, setWeek] = useState<Loaded<CompanyWeek> | null>(null);
  const [rcv, setRcv] = useState<ReceivablesResult | null>(null);
  const [fin, setFin] = useState<FinState>(null);
  const [cal, setCal] = useState<Cal>({ kind: 'loading' });
  const [refreshing, setRefreshing] = useState(false);
  const [brief, setBrief] = useState('');
  const [briefAt, setBriefAt] = useState('');
  const [briefLoading, setBriefLoading] = useState(false);
  // 오늘 아침(알림 전)에 미리 만들어 둔 브리핑이 있으면 그 시각 — 아래 링크가 '바로 보기'가 된다.
  const [cachedAt, setCachedAt] = useState('');
  const companyAt = useRef(0);
  const calAt = useRef(0);
  const spoke = useRef(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  /** 이 폰 안의 것: 할 일 후보, 오늘 통화, 밤사이 한 줄(권한이 켜진 것만). */
  const loadLocal = useCallback(async () => {
    actions.reloadTodoCandidates().catch(() => {});
    todaysBrief()
      .then((c) => alive.current && setCachedAt(c?.builtAt ?? ''))
      .catch(() => {});
    const granted = await callLogGranted().catch(() => false);
    if (alive.current) setCallsOn(granted);
    if (granted) {
      await syncCalls().catch(() => {});
      const list = await todaysCalls().catch(() => null);
      if (alive.current) setCalls(list);
    } else if (alive.current) setCalls(null);
    const o = await overnightLine();
    if (alive.current) setOver(o);
  }, [actions]);

  /** 회사 서버: 이번 주 항차·미수금·이번 달 장부. 하나가 실패해도 나머지는 보여 준다. */
  const loadCompany = useCallback(async (fresh: boolean) => {
    await loadCompanyConfig().catch(() => {});
    const ok = companyConfigured();
    if (!alive.current) return;
    setConfigured(ok);
    if (!ok) {
      setWeek({ kind: 'off' });
      setRcv(null);
      setFin(null);
      return;
    }
    companyAt.current = Date.now();
    await Promise.all([
      companyWeek().then((w) => alive.current && setWeek(w)),
      companyReceivables({ fresh }).then((r) => alive.current && setRcv(r)),
      companyFinance()
        .catch(() => null)
        .then((f) => alive.current && setFin(f ?? 'error')),
    ]);
  }, []);

  /** 오늘 일정: 위젯 캐시를 먼저 보여 주고, 뒤에서 구글에서 새로 받는다. */
  const loadCalendar = useCallback(async () => {
    calAt.current = Date.now();
    const cached = await cachedTodayEvents();
    if (cached && alive.current) setCal((c) => (c.kind === 'ok' && !c.cached ? c : { kind: 'ok', data: cached, cached: true }));
    const fresh = await freshTodayEvents();
    if (!alive.current) return;
    if (fresh.kind === 'ok') setCal({ kind: 'ok', data: fresh.data, cached: false });
    else if (fresh.kind === 'off') setCal({ kind: 'off' });
    else setCal((c) => (c.kind === 'ok' ? { ...c, refreshFailed: true } : { kind: 'error' }));
  }, []);

  useFocusEffect(
    useCallback(() => {
      loadLocal();
      if (Date.now() - companyAt.current > COMPANY_TTL) loadCompany(false);
      if (Date.now() - calAt.current > CAL_TTL) loadCalendar();
      return () => {
        // 이 화면에서 읽어 주던 건 화면을 떠나면 멈춘다.
        if (spoke.current) {
          spoke.current = false;
          stopSpeaking();
        }
      };
    }, [loadLocal, loadCompany, loadCalendar]),
  );

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await Promise.all([loadLocal(), loadCompany(true), loadCalendar()]).catch(() => {});
    if (alive.current) setRefreshing(false);
  }, [loadLocal, loadCompany, loadCalendar]);

  const briefRunning = useRef(false);
  const runBriefing = useCallback(async () => {
    if (briefRunning.current) return;
    briefRunning.current = true;
    setBriefLoading(true);
    try {
      const { text, cache } = await buildAndCache(getState());
      if (alive.current) {
        setBrief(text);
        setBriefAt(cache?.builtAt ?? '');
        if (cache) setCachedAt(cache.builtAt);
      }
    } catch (e) {
      if (alive.current) {
        setBrief(describeError(e));
        setBriefAt('');
      }
    } finally {
      briefRunning.current = false;
      if (alive.current) setBriefLoading(false);
    }
  }, [getState]);

  /** 오늘 미리 만들어 둔 브리핑이 있으면 바로 보여 주고, 없으면 지금 만든다. */
  const openBrief = useCallback(async () => {
    const c = await todaysBrief().catch(() => null);
    if (c) {
      if (alive.current) {
        setBrief(c.text);
        setBriefAt(c.builtAt);
      }
      return;
    }
    runBriefing();
  }, [runBriefing]);

  // 아침 정리 알림(/today?brief=1)으로 열렸으면: 알림 전에 만들어 둔 게 있으면 바로, 없으면 지금 만든다
  // (그 알림을 누른 것으로 충분). 파라미터는 지워 둔다: 다음 날 알림을 또 누르면 다시 연다.
  useFocusEffect(
    useCallback(() => {
      if (params.brief !== '1' || !loaded || !state.apiKey || briefRunning.current) return;
      router.setParams({ brief: undefined });
      openBrief();
    }, [params.brief, loaded, state.apiKey, router, openBrief]),
  );

  if (!loaded) return <ActivityIndicator style={{ marginTop: insets.top + 40 }} color={t.accent} />;

  const now = new Date();
  const nowMs = now.getTime();
  const endOfToday = new Date(now);
  endOfToday.setHours(23, 59, 59, 999);
  const go = (href: Href) => router.navigate(href);

  // ── 1. 지금 할 일 ──
  const open = state.tasks.filter((x) => !x.done && x.dueAt && Date.parse(x.dueAt) <= endOfToday.getTime());
  const due = [...open].sort((a, b) => (a.dueAt ?? '').localeCompare(b.dueAt ?? ''));
  const openFollowups = (state.followups ?? []).filter((f) => f && !f.done);
  const replyFollowups = openFollowups.filter((f) => !isCallFollowup(f) && !isAwaiting(f)).sort((a, b) => (a.createdAt ?? '').localeCompare(b.createdAt ?? ''));
  // 받을 것(상대가 줄 것): 기한이 지났거나 이틀 안인 것만 '지금 할 일'에(나머지는 할 일 화면에).
  const awaitingNow = openFollowups
    .filter((f) => isAwaiting(f) && awaitingIsNow(f, nowMs))
    .sort((a, b) => (a.dueAt ?? a.createdAt ?? '').localeCompare(b.dueAt ?? b.createdAt ?? ''));
  const callFollowups = openFollowups.filter(isCallFollowup);
  const candidates = state.todoCandidates ?? [];
  const deadlines = sailingDeadlines(state.sailings, now);

  const taskRow = (task: Task): Row => {
    const ms = Date.parse(task.dueAt!);
    const late = ms < nowMs;
    const days = Math.round((new Date(now).setHours(0, 0, 0, 0) - new Date(ms).setHours(0, 0, 0, 0)) / 86_400_000);
    const when = days >= 2 ? `${days}일 전` : days === 1 ? `어제 ${timeOf(ms)}` : timeOf(ms);
    return {
      key: `t-${task.id}`,
      dot: late ? t.danger : ms - nowMs < 2 * 3600_000 ? t.warn : t.accent,
      title: task.title,
      sub: late ? `기한 지남 · ${when}` : `오늘 ${when}`,
      onPress: () => go('/tasks'),
      right: (
        <Pressable
          onPress={() => actions.setTaskDone(task.id, true)}
          hitSlop={8}
          accessibilityLabel={`${task.title} 완료`}
          style={[styles.doneBtn, { borderColor: t.accent }]}
        >
          <Text style={{ color: t.accent, fontSize: 12, fontWeight: '800' }}>✓ 완료</Text>
        </Pressable>
      ),
    };
  };
  const lateTasks = due.filter((x) => Date.parse(x.dueAt!) < nowMs);
  const todayTasks = due.filter((x) => Date.parse(x.dueAt!) >= nowMs);
  const todoRows: Row[] = [
    ...lateTasks.map(taskRow),
    ...deadlines.filter((d) => d.days === 0).map((d) => ({ key: d.key, dot: t.danger, title: d.title, sub: d.sub, onPress: () => go('/schedule') })),
    ...todayTasks.map(taskRow),
    ...replyFollowups.map((f) => {
      const waited = waitedLabel(f.createdAt, nowMs);
      const longWait = !!f.createdAt && nowMs - Date.parse(f.createdAt) >= 3 * 3600_000;
      return {
        key: `f-${f.id}`,
        dot: longWait ? t.danger : t.warn,
        title: `${f.who} · ${f.what}`,
        sub: [f.source, waited ? `${waited} 회신 대기` : '회신 대기'].filter(Boolean).join(' · '),
        label: draft.busyId === f.id ? '쓰는 중…' : '초안',
        onPress: () => draft.make(f),
      };
    }),
    ...awaitingNow.map((f) => {
      const due = awaitingDueLabel(f, nowMs);
      return {
        key: `a-${f.id}`,
        dot: due.late ? t.danger : t.warn,
        title: `${f.who} · ${f.what}`,
        sub: ['받을 것', due.text || `${waitedLabel(f.createdAt, nowMs)} 기다림`, f.dueNote].filter(Boolean).join(' · '),
        label: draft.busyId === f.id ? '쓰는 중…' : '재촉',
        onPress: () => draft.make(f),
      };
    }),
    ...deadlines.filter((d) => d.days > 0).map((d) => ({ key: d.key, dot: t.warn, title: d.title, sub: d.sub, onPress: () => go('/schedule') })),
    ...(candidates.length
      ? [
          {
            key: 'cand',
            dot: t.accent,
            title: `등록할 할 일 ${candidates.length}건`,
            sub: `${candidates.slice(0, 2).map((c) => c.title).join(' · ')} — 등록/무시 확인`,
            onPress: () => go('/tasks'),
          },
        ]
      : []),
  ];
  // 도로시가 알아낸 '확인할 기억': 할 일 수에는 세지 않는 조용한 한 줄(맨 끝).
  const memQueue = state.memoryQueue ?? [];
  const memRows: Row[] = memQueue.length
    ? [{ key: 'memq', dot: t.border, title: `확인할 기억 ${memQueue.length}개`, sub: `${memQueue[memQueue.length - 1].content} — 맞는지 확인`, onPress: () => go('/memory') }]
    : [];
  const TODO_MAX = 5;

  // ── 2. 이번 주 출항·도착 ──
  const companyItems = week?.kind === 'ok' ? week.data.items : [];
  const weekItems: WeekItem[] = [...companyItems, ...sailingWeek(state.sailings, companyItems.map((i) => i.code ?? ''), now)].sort((a, b) =>
    (a.ymd || '9999').localeCompare(b.ymd || '9999'),
  );
  const todayYmd = manilaDayKey(now);

  // ── 3. 돈 ──
  const rcvData = rcv?.kind === 'ok' ? rcv.data : null;
  const finData = fin && fin !== 'error' ? fin : null;
  const oldest = rcvData ? [...rcvData.customers].sort((a, b) => b.oldestDays - a.oldestDays)[0] : undefined;
  const moneyHas = !!rcvData?.totals.length || !!finData;

  // ── 4. 연락 대기 ──
  const missedGroups = (() => {
    const m = new Map<string, { name: string; number: string; count: number; last: number }>();
    for (const c of (calls ?? []).filter(isMissed)) {
      const k = (c.number || c.name || '?').replace(/\D/g, '') || c.name || '?';
      const g = m.get(k);
      if (g) {
        g.count += 1;
        g.last = Math.max(g.last, c.time);
      } else m.set(k, { name: c.name, number: c.number, count: 1, last: c.time });
    }
    return [...m.values()].sort((a, b) => b.last - a.last);
  })();
  const registered = (who: string) => callFollowups.some((f) => f.who === who);
  const contactRows: Row[] = [
    ...missedGroups.map((g) => {
      const who = g.name || g.number || '모르는 번호';
      return {
        key: `m-${g.number}-${g.last}`,
        dot: t.danger,
        title: `${who} 부재중 ${g.count}통`,
        sub: timeOf(g.last),
        onPress: g.number ? () => openDialer(g.number) : undefined,
        right: (
          <View style={styles.rowActions}>
            {!!g.number && (
              <Pressable onPress={() => openSmsDraft(g.number)} hitSlop={8} accessibilityLabel="문자 앱 열기" style={styles.iconAct}>
                <Text style={{ fontSize: 17 }}>💬</Text>
              </Pressable>
            )}
            {registered(who) ? (
              <Text style={{ color: t.subtext, fontSize: 12 }}>등록됨</Text>
            ) : (
              <Pressable
                onPress={() => {
                  actions.addFollowup({ who, what: '전화 회신', source: '부재중 전화' });
                  Alert.alert('회신 대기 등록', `${who}에게 전화 회신을 '할 일'에 넣었어요.`);
                }}
                hitSlop={8}
                style={[styles.doneBtn, { borderColor: t.accent }]}
              >
                <Text style={{ color: t.accent, fontSize: 12, fontWeight: '800' }}>회신 등록</Text>
              </Pressable>
            )}
          </View>
        ),
      };
    }),
    ...callFollowups.map((f) => ({
      key: `cf-${f.id}`,
      dot: t.subtext,
      title: `${f.who} · ${f.what}`,
      sub: [f.source, waitedLabel(f.createdAt, nowMs)].filter(Boolean).join(' · '),
      onPress: () => go('/tasks'),
    })),
  ];
  const contactPeople = new Set([...missedGroups.map((g) => g.name || g.number), ...callFollowups.map((f) => f.who)]).size;

  // ── 5. 오늘 일정 ──
  const events = cal.kind === 'ok' ? cal.data.events : [];

  // ── 순서 고정(1~5). 볼 게 있는 카드만 펼치고, 빈 카드는 아래 한 줄로 접는다 ──
  const weekVisible = weekItems.length > 0 || week?.kind === 'error' || (week?.kind === 'ok' && week.data.partial) || (configured && week === null);
  const moneyVisible = configured;
  const cards = [
    { id: 'todo', show: todoRows.length > 0 || memRows.length > 0, has: todoRows.length > 0, label: '지금 할 일' },
    { id: 'week', show: weekVisible, has: weekItems.length > 0, label: '이번 주 출항·도착' },
    { id: 'money', show: moneyVisible, has: moneyHas, label: '돈' },
    { id: 'contact', show: contactRows.length > 0, has: contactRows.length > 0, label: '연락 대기' },
    { id: 'cal', show: events.length > 0 || cal.kind === 'error' || (cal.kind === 'ok' && (!!cal.data.partial || !!cal.refreshFailed)), has: events.length > 0, label: '오늘 일정' },
  ];
  const shown = cards.filter((c) => c.show);
  const rank = (id: string) => shown.findIndex((c) => c.id === id) + 1;
  const count = cards.filter((c) => c.has).length;
  const emptyLabels = cards
    .filter((c) => !c.show)
    // 연결 안 된 것은 '없음'이 아니라 '모름': 아래 연결 안내 줄이 대신 말한다.
    .filter((c) => !((c.id === 'week' || c.id === 'money') && !configured) && !(c.id === 'cal' && cal.kind !== 'ok'))
    .map((c) => c.label);

  // ── 맨 위 한 줄 + 읽어주기 ──
  const summary = [
    `${manilaDateLabel(now)}.`,
    count ? `오늘 볼 것 ${count}가지예요.` : '오늘 따로 챙길 건 없어요.',
    over?.line ? `${over.line.replace(/ · /g, ', ')}.` : '',
    todoRows.length ? `지금 할 일 ${todoRows.length}건. ${todoRows.slice(0, 2).map((r) => r.title).join(', ')}.` : '',
    weekItems.length ? `이번 주 ${weekItems.slice(0, 2).map((i) => `${i.ymd ? `${Number(i.ymd.slice(5, 7))}월 ${Number(i.ymd.slice(8, 10))}일` : ''} ${i.title}`).join(', ')}.` : '',
    rcvData?.totals.length ? `받을 돈은 ${rcvData.totals.map((x) => spokenMoney(x.currency, x.aging.total)).join(', ')}. 통화별로 따로예요.` : '',
    contactRows.length ? `연락 대기 ${contactPeople}명.` : '',
    events.length ? `오늘 일정 ${events.length}건, ${events[0].time} ${events[0].title}.` : '',
  ]
    .filter(Boolean)
    .join(' ');
  const listen = () => {
    if (speaking) {
      stopSpeaking();
      spoke.current = false;
      return;
    }
    spoke.current = true;
    speak(brief && !briefLoading ? brief : summary, () => {
      spoke.current = false;
    });
  };

  const isEvening = now.getHours() >= 18;
  const eveningItems = isEvening ? waitingItems(state, nowMs) : [];
  const companyLoading = configured && (week === null || (rcv === null && fin === null));

  return (
    // 상태 표시줄 아래부터 그린다(스크롤한 글이 시계·배터리 아이콘 밑으로 비치지 않게). A 화면은 위에 머리줄(‹ 대화 · ☰)이 있어 띄울 필요가 없다.
    <View style={{ flex: 1, paddingTop: LAYOUT === 'a' ? 0 : insets.top, backgroundColor: t.bg }}>
      <ScrollView
        contentContainerStyle={[styles.container, { paddingTop: 10 }]}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={t.accent} colors={[t.accent]} />}
      >
        {/* ── 머리줄: 마닐라 날짜 · 오늘 볼 것 N가지 · 업데이트 칩 · ☰ 메뉴 ── */}
        <View style={styles.header}>
          <View style={{ flex: 1 }}>
            <Text style={{ color: t.subtext, fontSize: 13 }}>{manilaDateLabel(now)} · 마닐라</Text>
            <Text style={[styles.hello, { color: t.text }]} numberOfLines={2}>
              {count ? `오늘 볼 것 ${count}가지` : companyLoading || shown.length ? '오늘 볼 것' : '오늘 볼 것이 없어요'}
            </Text>
          </View>
          <UpdateChip />
          {/* ☰ 메뉴는 B 화면에만 있다(C 화면은 자기 메뉴가 있다). */}
          {LAYOUT === 'b' && <FeedMenuButton />}
        </View>

        {/* ── 밤사이 한 줄 + 읽어주기 ── */}
        <View style={[styles.brief, { backgroundColor: t.card, borderColor: t.border }]}>
          <Text style={{ color: t.subtext, fontSize: 13, flex: 1 }} numberOfLines={2}>
            {over?.line || '오늘 볼 것을 순서대로 모았어요'}
          </Text>
          <Pressable
            onPress={listen}
            accessibilityRole="button"
            accessibilityLabel={speaking ? '읽기 멈춤' : '읽어주기'}
            hitSlop={6}
            style={({ pressed }) => [styles.listen, { backgroundColor: speaking ? t.danger : t.accentSoft, opacity: pressed ? 0.8 : 1 }]}
          >
            <Text style={{ color: speaking ? '#fff' : t.accent, fontSize: 13, fontWeight: '800' }}>{speaking ? '■ 그만' : '▶ 읽어주기'}</Text>
          </Pressable>
        </View>

        {!state.apiKey && (
          <Card style={{ borderColor: t.accent }}>
            <Title>시작하기</Title>
            <Body>도로시가 생각하고 대답하려면 Claude API 키가 필요해요. 설정에서 키와 내 소개를 입력해 주세요.</Body>
            <Button label="설정으로 가기" onPress={() => go('/settings')} />
          </Card>
        )}

        <BriefCard text={brief} loading={briefLoading} builtAt={briefAt} onRebuild={runBriefing} />

        {/* ── 1. 지금 할 일 ── */}
        {rank('todo') > 0 && (
          <FeedCard t={t} rank={rank('todo')} title="지금 할 일" meta={todoRows.length ? `${todoRows.length}건` : undefined} top={todoRows.length > 0}>
            {todoRows.slice(0, TODO_MAX).map((r, i) => (
              <FeedRow key={r.key} t={t} row={r} first={i === 0} />
            ))}
            {todoRows.length > TODO_MAX && (
              <FeedRow t={t} first={false} row={{ key: 'more', dot: 'transparent', title: `외 ${todoRows.length - TODO_MAX}건 · 할 일 전체 보기`, onPress: () => go('/tasks') }} />
            )}
            {memRows.map((r) => (
              <FeedRow key={r.key} t={t} row={r} first={todoRows.length === 0} />
            ))}
          </FeedCard>
        )}

        {/* ── 2. 이번 주 출항·도착 ── */}
        {rank('week') > 0 && (
          <FeedCard t={t} rank={rank('week')} title="이번 주 출항 · 도착" meta={weekItems.length ? `${weekItems.length}건` : undefined}>
            {week === null && configured && weekItems.length === 0 ? (
              <Skeleton t={t} lines={3} />
            ) : (
              <View style={{ paddingTop: 2 }}>
                {weekItems.slice(0, 6).map((it, i) => {
                  const isToday = it.ymd === todayYmd;
                  const past = !!it.ymd && it.ymd < todayYmd;
                  return (
                    <Pressable
                      key={it.key}
                      onPress={() => go(it.href)}
                      accessibilityRole="button"
                      style={({ pressed }) => [styles.tl, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: t.border }, { opacity: pressed ? 0.7 : past ? 0.6 : 1 }]}
                    >
                      <Text style={[styles.tlDate, { color: isToday ? t.accent : t.subtext }]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7}>{isToday ? '오늘' : mdWeek(it.ymd) || '날짜 미정'}</Text>
                      <View style={[styles.tlDot, { backgroundColor: it.kind === 'depart' ? t.accent : t.warn }]} />
                      <View style={{ flex: 1 }}>
                        <Text style={{ color: t.text, fontSize: 15, fontWeight: '700' }} numberOfLines={1}>
                          {it.title}
                        </Text>
                        {!!it.sub && (
                          <Text style={{ color: t.subtext, fontSize: 12 }} numberOfLines={1}>
                            {it.sub}
                          </Text>
                        )}
                      </View>
                      <Text style={[styles.chev, { color: t.subtext }]}>›</Text>
                    </Pressable>
                  );
                })}
                {weekItems.length > 6 && (
                  <FeedRow t={t} first={false} row={{ key: 'wmore', dot: 'transparent', title: `외 ${weekItems.length - 6}건 · 출항 스케줄 보기`, onPress: () => go('/schedule') }} />
                )}
                {week?.kind === 'error' && (
                  <FeedRow
                    t={t}
                    first={weekItems.length === 0}
                    row={{ key: 'werr', dot: t.subtext, title: '회사 항차는 못 불러왔어요', sub: '아래로 당기면 다시 불러와요', onPress: () => go('/company') }}
                  />
                )}
                {week?.kind === 'ok' && week.data.partial && (
                  <Text style={{ color: t.subtext, fontSize: 12, paddingTop: 6 }}>출항이나 도착 중 하나는 서버에서 못 불러왔어요</Text>
                )}
              </View>
            )}
          </FeedCard>
        )}

        {/* ── 3. 돈 (₱와 ₩는 따로) ── */}
        {rank('money') > 0 && (
          <FeedCard t={t} rank={rank('money')} title="돈" meta="₱와 ₩는 따로 계산">
            {rcv === null && fin === null ? (
              <Skeleton t={t} lines={3} />
            ) : (
              <>
                <View style={styles.money}>
                  {(['PHP', 'KRW'] as const).map((cur) => (
                    <MoneyColumn key={cur} t={t} currency={cur} rcv={rcv} fin={fin} onReceivables={() => go('/receivables')} onFinance={() => go('/finance')} />
                  ))}
                </View>
                {oldest && oldest.oldestDays > 0 && (
                  <FeedRow
                    t={t}
                    first={false}
                    row={{
                      key: 'oldest',
                      dot: oldest.oldestDays > 90 ? t.danger : oldest.oldestDays > 60 ? t.warn : t.subtext,
                      title: `가장 오래 밀린 곳 · ${oldest.name}`,
                      sub: `${oldest.oldestDays}일 · ${oldest.byCurrency.map((x) => money({ currency: x.currency, amount: x.aging.total })).join(' / ')}`,
                      onPress: () => go({ pathname: '/receivables', params: { customer: String(oldest.customerId), sort: 'oldest' } }),
                    }}
                  />
                )}
              </>
            )}
          </FeedCard>
        )}

        {/* ── 4. 연락 대기 ── */}
        {rank('contact') > 0 && (
          <FeedCard t={t} rank={rank('contact')} title="연락 대기" meta={`${contactPeople}명`}>
            {contactRows.slice(0, 6).map((r, i) => (
              <FeedRow key={r.key} t={t} row={r} first={i === 0} />
            ))}
            {contactRows.length > 6 && (
              <FeedRow t={t} first={false} row={{ key: 'cmore', dot: 'transparent', title: `외 ${contactRows.length - 6}건 · 할 일에서 모두 보기`, onPress: () => go('/tasks') }} />
            )}
          </FeedCard>
        )}

        {/* ── 5. 오늘 일정 ── */}
        {rank('cal') > 0 && (
          <FeedCard
            t={t}
            rank={rank('cal')}
            title="오늘 일정"
            meta={cal.kind === 'ok' && (cal.cached || cal.refreshFailed) ? `${timeOf(cal.data.savedAt)} 기준` : events.length ? `${events.length}건` : undefined}
          >
            {events.map((e, i) => (
              <FeedRow
                key={e.id}
                t={t}
                first={i === 0}
                row={{
                  key: e.id,
                  dot: t.accent,
                  title: `${e.time}  ${e.title}`,
                  sub: e.location,
                  // 휴대폰 캘린더 앱을 그 시각으로 연다(일정 자세히 보기·고치기는 캘린더에서).
                  onPress: () => Linking.openURL(`content://com.android.calendar/time/${e.startMs}`).catch(() => {}),
                }}
              />
            ))}
            {cal.kind === 'error' && <FeedRow t={t} first row={{ key: 'calerr', dot: t.subtext, title: '일정을 못 불러왔어요', sub: '아래로 당기면 다시 불러와요' }} />}
            {cal.kind === 'ok' && (cal.refreshFailed || cal.data.partial) && (
              <Text style={{ color: t.subtext, fontSize: 12, paddingTop: 6 }}>{cal.refreshFailed ? '새로 못 불러와서 저장해 둔 일정을 보여 줘요' : '일부 구글 계정은 못 불러왔어요'}</Text>
            )}
          </FeedCard>
        )}

        {/* ── 접힌 카드·연결 안내: 조용한 한 줄씩 ── */}
        <View style={{ gap: 6, paddingHorizontal: 4 }}>
          {emptyLabels.length > 0 && <Text style={{ color: t.subtext, fontSize: 12 }}>✓ {emptyLabels.join(' · ')} — 지금은 없어요</Text>}
          {!configured && (
            <QuietLink t={t} text="회사 서버를 연결하면 출항·도착과 받을 돈이 여기 보여요 · 설정" onPress={() => go('/settings')} />
          )}
          {cal.kind === 'off' && <QuietLink t={t} text="구글 캘린더를 연결하면 오늘 일정이 보여요 · 설정" onPress={() => go('/settings')} />}
          {callsOn === false && <QuietLink t={t} text="통화 기록을 허용하면 부재중 전화도 챙겨요 · 설정" onPress={() => go('/settings')} />}
          {isEvening ? (
            // 저녁: 아직 확인을 기다리는 것(초안·받을 것·기한 지난 할 일·후보·기억)을 바로 보여 준다(요청 글 없이).
            <View style={{ gap: 4 }}>
              <Text style={{ color: t.subtext, fontSize: 12, fontWeight: '700' }}>🌙 오늘 마무리 — 아직 남은 것</Text>
              {eveningItems.length ? (
                eveningItems.map((it) => (
                  <QuietLink
                    key={it.key}
                    t={t}
                    text={`${it.title}${it.value ? ` · ${it.value}` : ''}`}
                    onPress={() => (it.turnId ? router.navigate({ pathname: '/chat', params: { turn: it.turnId } }) : go((it.href ?? '/tasks') as Href))}
                  />
                ))
              ) : (
                <Text style={{ color: t.subtext, fontSize: 12 }}>✓ 확인을 기다리는 건 없어요</Text>
              )}
            </View>
          ) : (
            !!state.apiKey &&
            !brief &&
            !briefLoading && (
              <QuietLink
                t={t}
                text={cachedAt ? `☀️ 오늘 정리 바로 보기 (${timeOf(Date.parse(cachedAt))}에 만들어 둠)` : '☀️ 도로시에게 오늘 자세한 정리 받기'}
                onPress={openBrief}
              />
            )
          )}
        </View>
      </ScrollView>
    </View>
  );
}

function FeedCard({ t, rank, title, meta, top, children }: { t: Theme; rank: number; title: string; meta?: string; top?: boolean; children: ReactNode }) {
  return (
    <View style={[styles.card, { backgroundColor: t.card, borderColor: top ? t.accent : t.border }]}>
      <View style={styles.cardHead}>
        <View style={[styles.rank, { backgroundColor: top ? t.accent : t.accentSoft }]}>
          <Text style={{ color: top ? t.accentText : t.accent, fontSize: 12, fontWeight: '800' }}>{rank}</Text>
        </View>
        <Text style={{ color: t.text, fontSize: 16, fontWeight: '800', flexShrink: 1 }} numberOfLines={1}>
          {title}
        </Text>
        <View style={{ flex: 1 }} />
        {!!meta && (
          <Text style={{ color: t.subtext, fontSize: 12, flexShrink: 1 }} numberOfLines={1}>
            {meta}
          </Text>
        )}
      </View>
      {children}
    </View>
  );
}

function FeedRow({ t, row, first }: { t: Theme; row: Row; first: boolean }) {
  return (
    <Pressable
      onPress={row.onPress}
      disabled={!row.onPress}
      accessibilityRole={row.onPress ? 'button' : undefined}
      style={({ pressed }) => [styles.row, !first && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: t.border }, { opacity: pressed ? 0.7 : 1 }]}
    >
      <View style={[styles.dot, { backgroundColor: row.dot }]} />
      <View style={{ flex: 1 }}>
        <Text style={{ color: t.text, fontSize: 15, fontWeight: '700' }} numberOfLines={2}>
          {row.title}
        </Text>
        {!!row.sub && (
          <Text style={{ color: t.subtext, fontSize: 12, marginTop: 1 }} numberOfLines={2}>
            {row.sub}
          </Text>
        )}
      </View>
      {row.right}
      {!!row.label && <Text style={{ color: t.accent, fontSize: 12, fontWeight: '800' }}>{row.label}</Text>}
      {!!row.onPress && !row.right && <Text style={[styles.chev, { color: t.subtext }]}>›</Text>}
    </Pressable>
  );
}

/** 한 통화의 받을 돈 · 이번 달 매출·지출. 서버 값만 쓰고, 못 읽으면 '못 불러왔어요'(0으로 채우지 않음). */
function MoneyColumn({
  t,
  currency,
  rcv,
  fin,
  onReceivables,
  onFinance,
}: {
  t: Theme;
  currency: 'PHP' | 'KRW';
  rcv: ReceivablesResult | null;
  fin: FinState;
  onReceivables: () => void;
  onFinance: () => void;
}) {
  const sym = currency === 'PHP' ? '₱ 페소' : '₩ 원화';
  const owed =
    rcv === null
      ? '…'
      : rcv.kind === 'ok'
        ? (() => {
            const x = rcv.data.totals.find((c) => c.currency === currency);
            return x ? money({ currency, amount: x.aging.total }) : '없음';
          })()
        : rcv.kind === 'old_server'
          ? '서버 업데이트 필요'
          : '못 불러왔어요';
  const finVal = (list: 'revenue' | 'expense') => {
    if (fin === null) return '…';
    if (fin === 'error') return '못 불러왔어요';
    // 서버가 그 칸 계산에 실패하면(빈 값) '없음'처럼 보이지 않게 실패로 보여 준다.
    if ((list === 'revenue' ? fin.revenueMissing : fin.expenseMissing) === true) return '못 불러왔어요';
    const x = fin[list].find((m) => m.currency === currency);
    return x ? money(x) : '–';
  };
  const month = fin && fin !== 'error' && /^\d{4}-\d{2}/.test(fin.month) ? `${Number(fin.month.slice(5, 7))}월` : '이번 달';
  return (
    <View style={[styles.mcol, { backgroundColor: t.bg, borderColor: t.border }]}>
      <Text style={{ color: t.subtext, fontSize: 12, fontWeight: '800' }}>{sym}</Text>
      <Pressable onPress={onReceivables} accessibilityRole="button" style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1 })}>
        <Text style={[styles.mlab, { color: t.subtext }]}>받을 돈 ›</Text>
        <Text style={[styles.mval, { color: t.text }]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6}>
          {owed}
        </Text>
      </Pressable>
      <Pressable onPress={onFinance} accessibilityRole="button" style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1, gap: 2 })}>
        <Text style={[styles.mlab, { color: t.subtext }]}>{month} 매출 ›</Text>
        <Text style={[styles.msmall, { color: t.text }]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6}>
          {finVal('revenue')}
        </Text>
        <Text style={[styles.mlab, { color: t.subtext }]}>{month} 지출</Text>
        <Text style={[styles.msmall, { color: t.text }]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6}>
          {finVal('expense')}
        </Text>
      </Pressable>
    </View>
  );
}

function Skeleton({ t, lines }: { t: Theme; lines: number }) {
  return (
    <View style={{ gap: 10, paddingVertical: 6 }} accessibilityLabel="불러오는 중">
      {Array.from({ length: lines }, (_, i) => (
        <View key={i} style={{ height: 12, borderRadius: 6, width: `${90 - i * 18}%`, backgroundColor: t.border }} />
      ))}
    </View>
  );
}

function QuietLink({ t, text, onPress }: { t: Theme; text: string; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} hitSlop={6} accessibilityRole="button" style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1, paddingVertical: 4 })}>
      <Text style={{ color: t.subtext, fontSize: 12, textDecorationLine: 'underline' }}>{text}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  container: { paddingHorizontal: 16, paddingBottom: 24, gap: 12 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  hello: { fontSize: 24, fontWeight: '800', letterSpacing: -0.5, marginTop: 2 },
  brief: { flexDirection: 'row', alignItems: 'center', gap: 10, borderRadius: 16, borderWidth: StyleSheet.hairlineWidth, paddingHorizontal: 14, paddingVertical: 10 },
  listen: { borderRadius: 14, paddingHorizontal: 12, paddingVertical: 7 },
  card: { borderRadius: 20, borderWidth: StyleSheet.hairlineWidth, paddingHorizontal: 16, paddingTop: 14, paddingBottom: 8 },
  cardHead: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 4 },
  rank: { width: 22, height: 22, borderRadius: 11, alignItems: 'center', justifyContent: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 10, minHeight: 48 },
  rowActions: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  iconAct: { paddingHorizontal: 2 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  chev: { fontSize: 20, marginTop: -2 },
  doneBtn: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 9, paddingVertical: 4 },
  tl: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 10, minHeight: 48 },
  tlDate: { width: 62, fontSize: 12, fontWeight: '800' },
  tlDot: { width: 8, height: 8, borderRadius: 4 },
  money: { flexDirection: 'row', gap: 8, paddingVertical: 6 },
  mcol: { flex: 1, borderRadius: 14, borderWidth: StyleSheet.hairlineWidth, padding: 10, gap: 6, minWidth: 0 },
  mlab: { fontSize: 11 },
  mval: { fontSize: 18, fontWeight: '800', letterSpacing: -0.3 },
  msmall: { fontSize: 14, fontWeight: '700' },
});
