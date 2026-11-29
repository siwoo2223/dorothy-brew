import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, Text, View } from 'react-native';

import { boxLabel, type Shipment, shipmentsPage } from '../../lib/homeSummary';
import { useStore } from '../../lib/store';
import type { Sailing } from '../../lib/types';
import { CCard, CHeader, Chip, cStyles, Muted, SectionHead, Segments, Steps, TodayLine, useCTheme } from './ui';
import { daysSince, daysUntil, docCutoffSoon, mdw, publishScope, refreshC, stuckTotal, useCData, type StuckGroup, type Voyage } from './data';

/** 화물 한 건의 진행 단계(서버 상태 이름 → 몇 번째 칸). 모르는 상태면 -1(막대 안 그림). */
const STEP_LABELS = ['입고', '출항', '입항', '통관', '배송', '완료'];
const STEP_OF: Record<string, number> = {
  입고: 0,
  환적입고: 0,
  출항: 1,
  환적출항: 1,
  입항: 2,
  하역: 2,
  환적입항: 2,
  통관: 3,
  배송준비중: 4,
  배송중: 4,
  배송완료: 5,
};
const stepOf = (status: string) => (status in STEP_OF ? STEP_OF[status] : -1);
const ATTENTION = '__today';

/** 상태 이름을 진행 순서대로(모르는 상태는 뒤로). */
const byPipeline = (a: { label: string }, b: { label: string }) => {
  const x = stepOf(a.label);
  const y = stepOf(b.label);
  return (x < 0 ? 99 : x) - (y < 0 ? 99 : y);
};

export default function CargoTab() {
  const t = useCTheme();
  const router = useRouter();
  const { state, loaded } = useStore();
  const { cargo } = useCData();
  const c = cargo.data;
  const [seg, setSeg] = useState<string>(ATTENTION);
  const [rows, setRows] = useState<Shipment[] | null>(null);
  const [rowsErr, setRowsErr] = useState(false);
  const [rowsLoading, setRowsLoading] = useState(false);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [total, setTotal] = useState<number | null>(null);
  const seq = useRef(0);
  const rowsAt = useRef(0);

  useFocusEffect(
    useCallback(() => {
      refreshC('cargo');
    }, []),
  );

  const loadRows = useCallback(async (status: string, p = 1) => {
    if (status === ATTENTION) return;
    const my = ++seq.current;
    setRowsLoading(true);
    if (p === 1) setRowsErr(false);
    try {
      const r = await shipmentsPage({ status, page: p });
      if (my !== seq.current) return;
      setRows((prev) => (p === 1 ? r.shipments : [...(prev ?? []), ...r.shipments]));
      setHasMore(r.hasMore);
      setTotal(r.total);
      setPage(p);
      rowsAt.current = Date.now();
    } catch {
      if (my !== seq.current) return;
      if (p === 1) {
        setRows(null);
        setRowsErr(true);
      }
    } finally {
      if (my === seq.current) setRowsLoading(false);
    }
  }, []);

  /** 구간을 바꾸면 그 상태의 화물을 새로 받는다. */
  const changeSeg = (k: string) => {
    if (k === seg) return;
    seq.current++;
    rowsAt.current = 0;
    setSeg(k);
    setRows(null);
    setHasMore(false);
    setTotal(null);
    setRowsErr(false);
    setRowsLoading(false);
    if (k !== ATTENTION) loadRows(k, 1);
  };
  // 다른 화면에 갔다 돌아왔을 때는 2분 지났을 때만 다시 받는다.
  useFocusEffect(
    useCallback(() => {
      if (seg !== ATTENTION && rowsAt.current && Date.now() - rowsAt.current > 120_000) loadRows(seg, 1);
    }, [seg, loadRows]),
  );

  const statuses = useMemo(() => [...(c?.statuses ?? [])].sort(byPipeline), [c?.statuses]);
  const docSoon = useMemo(() => docCutoffSoon(state.sailings), [state.sailings]);
  const stuck = stuckTotal(c);
  const attentionCount = c ? docSoon.length + (c.departing?.length ?? 0) + (c.arriving?.length ?? 0) + (c.stuck?.length ?? 0) : null;
  const segItems = [{ key: ATTENTION, label: '챙길 것', count: attentionCount }, ...statuses.map((s) => ({ key: s.label, label: s.label, count: s.value }))];
  // 고른 상태가 서버 목록에서 사라졌으면(건수 0) '챙길 것'을 보여 준다.
  const view = seg === ATTENTION || !c?.statuses || c.statuses.some((s) => s.label === seg) ? seg : ATTENTION;

  const todayText =
    cargo.state === 'off'
      ? '회사 서버 연결 전이에요 · 설정에서 연결해 주세요'
      : !c
        ? cargo.state === 'error'
          ? '화물 현황을 못 불러왔어요 · 당겨서 다시'
          : '불러오는 중…'
        : [
            `서류마감 ${docSoon.length}`,
            c.arriving ? `이번 주 도착 ${c.arriving.length}` : '도착 못 불러옴',
            stuck !== null ? `7일 넘게 멈춘 화물 ${stuck}` : '멈춘 화물 못 불러옴',
          ].join(' · ');

  // '도' 버튼용 화면 기준(지금 보이는 것).
  useEffect(() => {
    if (!c) return;
    const lines: string[] = [];
    lines.push(`[오늘] ${todayText}`);
    if (statuses.length) lines.push(`[상태별 건수] ${statuses.map((s) => `${s.label} ${s.value}`).join(', ')}`);
    for (const s of docSoon) lines.push(`- 서류마감 ${s.docCutoff}: ${s.carrier} ${s.voyageNo ?? ''} (출항 ${s.etd ?? '?'})`);
    for (const v of c.departing ?? []) lines.push(`- 이번 주 출항: ${v.code} ${v.route} ${v.date}`);
    for (const v of c.arriving ?? []) lines.push(`- 이번 주 도착: ${v.code} ${v.route} ${v.date}`);
    for (const g of c.stuck ?? []) lines.push(`- 7일 넘게 멈춤: ${g.status} ${g.cnt}건${g.oldest ? ` (가장 오래된 것 ${g.oldest})` : ''}`);
    if (view !== ATTENTION && rows) {
      lines.push(`[지금 고른 구간: ${view}${total !== null ? `, 전체 ${total}건 중 ${rows.length}건 보임` : ''}]`);
      for (const r of rows.slice(0, 25)) {
        lines.push(`- ${r.trackingNo} · ${r.customer} · ${r.voyageCode} · ${r.status}${r.daysInStatus !== null ? ` ${r.daysInStatus}일째` : ''} · 박스 ${r.boxes} · ${r.cbm}CBM`);
      }
    }
    const summary = view === ATTENTION ? `챙길 것 ${attentionCount ?? 0}건` : `${view} ${total ?? rows?.length ?? 0}건`;
    publishScope('cargo', summary, lines);
  }, [c, docSoon, statuses, view, rows, total, todayText, attentionCount]);

  const openShipment = (s: Shipment) =>
    router.navigate({
      pathname: '/shipment',
      params: {
        no: s.trackingNo, customer: s.customer, voyage: s.voyageCode, status: s.status,
        days: s.daysInStatus !== null ? String(s.daysInStatus) : '', items: s.items,
        boxes: String(s.boxes), lines: s.lines !== null ? String(s.lines) : '', cbm: String(s.cbm), weight: String(s.weightKg), unpaid: s.unpaid ? '1' : '',
      },
    });
  const openVoyage = (code: string) => router.navigate({ pathname: '/shipments', params: { code, status: '', filter: '', title: `${code} 화물` } });
  const openStuck = (g: StuckGroup) =>
    router.navigate({ pathname: '/shipments', params: { status: g.status, code: '', filter: 'stuck', title: `${g.status} · 7일 넘게 멈춤` } });

  const pull = () => {
    refreshC('cargo', true);
    if (view !== ATTENTION) loadRows(view, 1);
  };

  if (!loaded) return <View style={{ flex: 1, backgroundColor: t.bg }}><CHeader title="화물" /><ActivityIndicator style={{ marginTop: 40 }} color={t.accent} /></View>;

  return (
    <View style={{ flex: 1, backgroundColor: t.bg }}>
      <CHeader title="화물" />
      <TodayLine text={todayText} danger={cargo.state === 'error' && !c} />
      {c && segItems.length > 1 && <Segments items={segItems} value={view} onChange={changeSeg} />}
      <ScrollView
        contentContainerStyle={cStyles.scroll}
        refreshControl={<RefreshControl refreshing={cargo.loading || rowsLoading} onRefresh={pull} tintColor={t.accent} colors={[t.accent]} />}
      >
        {cargo.state === 'off' ? (
          <CCard onPress={() => router.navigate('/settings')}>
            <Text style={[cStyles.title, { color: t.text }]}>회사 서버가 아직 연결되지 않았어요</Text>
            <Muted>설정 → 회사 현황 연결에서 주소와 키를 넣으면 화물이 여기 보여요. ›</Muted>
          </CCard>
        ) : !c ? (
          cargo.state === 'error' ? (
            <Muted>화물 현황을 못 불러왔어요. 아래로 당겨서 다시 불러와 주세요.</Muted>
          ) : (
            <ActivityIndicator style={{ marginTop: 30 }} color={t.accent} />
          )
        ) : view === ATTENTION ? (
          <AttentionList
            docSoon={docSoon}
            departing={c.departing}
            arriving={c.arriving}
            stuck={c.stuck}
            onVoyage={openVoyage}
            onStuck={openStuck}
            onSchedule={() => router.navigate('/schedule')}
            stale={cargo.state === 'error'}
          />
        ) : rowsErr ? (
          <Muted>{view} 화물 목록을 못 불러왔어요. 아래로 당겨서 다시 불러와 주세요.</Muted>
        ) : !rows ? (
          <ActivityIndicator style={{ marginTop: 30 }} color={t.accent} />
        ) : rows.length === 0 ? (
          <Muted>{view} 상태인 화물이 없어요.</Muted>
        ) : (
          <>
            <Muted>{`${view} 화물 ${total !== null ? `${total}건 중 ` : ''}${rows.length}건 · 누르면 상세`}</Muted>
            {rows.map((s, i) => (
              <ShipmentCard key={`${s.trackingNo}-${i}`} s={s} onPress={() => openShipment(s)} />
            ))}
            {hasMore && (
              <Pressable
                onPress={() => !rowsLoading && loadRows(view, page + 1)}
                style={({ pressed }) => [{ borderWidth: 1, borderColor: t.border, borderRadius: 14, paddingVertical: 12, alignItems: 'center', opacity: pressed ? 0.8 : 1 }]}
              >
                {rowsLoading ? <ActivityIndicator color={t.accent} /> : <Text style={{ color: t.accent, fontWeight: '700' }}>더 보기</Text>}
              </Pressable>
            )}
          </>
        )}
      </ScrollView>
    </View>
  );
}

function AttentionList(p: {
  docSoon: Sailing[];
  departing: Voyage[] | null;
  arriving: Voyage[] | null;
  stuck: StuckGroup[] | null;
  onVoyage: (code: string) => void;
  onStuck: (g: StuckGroup) => void;
  onSchedule: () => void;
  stale: boolean;
}) {
  const t = useCTheme();
  const nothing = !p.docSoon.length && !p.departing?.length && !p.arriving?.length && !p.stuck?.length;
  return (
    <>
      {p.stale && <Muted>새로 못 불러와서 조금 전 값을 보여 드려요. 당겨서 다시 시도해 주세요.</Muted>}
      {p.docSoon.length > 0 && <SectionHead title="서류마감 (오늘·내일)" more="출항 스케줄" onMore={p.onSchedule} />}
      {p.docSoon.map((s) => {
        const d = daysUntil(s.docCutoff ?? '');
        return (
          <CCard key={s.id} onPress={p.onSchedule}>
            <View style={cStyles.row}>
              <Text style={[cStyles.title, { color: t.text, flex: 1 }]} numberOfLines={1}>{`${s.carrier}${s.voyageNo ? ` ${s.voyageNo}` : ''}`}</Text>
              <Chip text={d === 0 ? '서류마감 오늘' : '서류마감 D-1'} tone="warn" />
            </View>
            <Text style={{ color: t.subtext, fontSize: 12 }} numberOfLines={2}>
              {[s.from && s.to ? `${s.from} → ${s.to}` : s.from || s.to || '', s.etd ? `출항 ${mdw(s.etd)}` : '', s.cyCutoff ? `반입마감 ${mdw(s.cyCutoff)}` : ''].filter(Boolean).join(' · ')}
            </Text>
          </CCard>
        );
      })}

      {(p.departing?.length ?? 0) + (p.arriving?.length ?? 0) > 0 && <SectionHead title="이번 주 출항 · 도착" />}
      {(p.departing ?? []).map((v) => (
        <VoyageCard key={`d-${v.code}`} v={v} kind="출항" onPress={() => p.onVoyage(v.code)} />
      ))}
      {(p.arriving ?? []).map((v) => (
        <VoyageCard key={`a-${v.code}`} v={v} kind="도착" onPress={() => p.onVoyage(v.code)} />
      ))}
      {p.departing === null && p.arriving === null && <Muted>이번 주 출항·도착은 못 불러왔어요.</Muted>}

      {(p.stuck?.length ?? 0) > 0 && <SectionHead title="7일 넘게 멈춘 화물" />}
      {(p.stuck ?? []).map((g) => {
        const days = daysSince(g.oldest);
        return (
          <CCard key={g.status} onPress={() => p.onStuck(g)}>
            <View style={cStyles.row}>
              <Text style={[cStyles.title, { color: t.text, flex: 1 }]}>{g.status}</Text>
              <Chip text={`${g.cnt}건 멈춤`} tone="danger" />
            </View>
            <Text style={{ color: t.subtext, fontSize: 12 }}>
              {days !== null ? `가장 오래된 건 ${days}일째 · ` : ''}누르면 목록 ›
            </Text>
          </CCard>
        );
      })}
      {p.stuck === null && <Muted>멈춘 화물은 못 불러왔어요.</Muted>}

      {nothing && p.departing !== null && p.stuck !== null && <Muted>오늘 챙길 화물이 없어요 👍 위에서 상태를 고르면 화물 목록이 보여요.</Muted>}
    </>
  );
}

function VoyageCard({ v, kind, onPress }: { v: Voyage; kind: '출항' | '도착'; onPress: () => void }) {
  const t = useCTheme();
  const d = daysUntil(v.date);
  const soon = d !== null && d >= 0 && d <= 1;
  return (
    <CCard onPress={onPress} label={`${v.code} ${kind}`}>
      <View style={cStyles.row}>
        <Text style={[cStyles.title, { color: t.text, flex: 1 }]} numberOfLines={1}>{v.code}</Text>
        <Chip text={`${kind} ${d === 0 ? '오늘' : v.date ? mdw(v.date) : '날짜 모름'}`} tone={soon ? 'warn' : 'acc'} />
      </View>
      <Text style={{ color: t.subtext, fontSize: 12 }} numberOfLines={1}>{[v.route, '누르면 이 항차 화물 ›'].filter(Boolean).join(' · ')}</Text>
    </CCard>
  );
}

function ShipmentCard({ s, onPress }: { s: Shipment; onPress: () => void }) {
  const t = useCTheme();
  const step = stepOf(s.status);
  const finished = s.status === '배송완료';
  const long = !finished && s.daysInStatus !== null && s.daysInStatus >= 7;
  return (
    <CCard onPress={onPress} label={`${s.trackingNo} 상세`}>
      <View style={cStyles.row}>
        <Text style={[cStyles.title, { color: t.text, flex: 1 }]} numberOfLines={1}>{s.customer || s.trackingNo || '고객 미상'}</Text>
        <Chip text={`${s.status}${s.daysInStatus !== null && !finished ? ` ${s.daysInStatus}일째` : ''}`} tone={long ? 'danger' : finished ? 'plain' : 'acc'} />
      </View>
      <Text style={{ color: t.subtext, fontSize: 12 }} numberOfLines={1}>
        {[s.trackingNo, s.voyageCode, s.departureDate ? `출항 ${mdw(s.departureDate.slice(0, 10))}` : ''].filter(Boolean).join(' · ')}
      </Text>
      {step >= 0 && <Steps labels={STEP_LABELS} done={finished ? STEP_LABELS.length : step} current={!finished} />}
      <Text style={{ color: t.text, fontSize: 12, marginTop: 2 }} numberOfLines={1}>
        {[boxLabel(s.boxes, s.lines), `${s.cbm} CBM`, s.unpaid ? '입금 기록 0' : '', s.items].filter(Boolean).join(' · ')}
      </Text>
    </CCard>
  );
}
