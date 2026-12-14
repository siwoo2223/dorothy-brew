/**
 * A 화면의 왼쪽 서랍(☰ · 화면 왼쪽 끝 밀기 · 머리줄 '확인 N'): 지난 대화 찾기, 확인 기다리는 것,
 * 회사(화물 · 돈 · 출항 스케줄 한 줄 요약), 오늘 한눈에, 내 것, 지난 대화, 프로필. 바깥을 누르거나 뒤로 가기,
 * 왼쪽으로 밀면 닫힌다. 숫자는 회사 서버·이 폰 저장소에서 온 것만(못 받으면 '못 불러왔어요'). ₱와 ₩는 따로.
 */
import { router, type Href } from 'expo-router';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Animated, Easing, Keyboard, Modal, PanResponder, Pressable, ScrollView, StyleSheet, Text, TextInput, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { readChatArchive } from '../../lib/chatArchive';
import { showTurnSnippet } from '../../lib/citeLink';
import { money } from '../../lib/homeSummary';
import { mergeTurns, searchTurns, whenLabel, type TurnHit } from '../../lib/recall';
import { useStore } from '../../lib/store';
import { useTheme, type Theme } from '../../lib/theme';
import { refreshC, useCData, type CData } from '../c/data';
import { jumpToTurn } from './AThreadJobs';
import { AIcon, type AIconName } from './icons';
import { cargoLine, mdw, nextDeparture, recentTopics, waitingItems, type WaitItem } from './logic';
import { closeADrawer, setTodoTurnLater, useADrawer } from './state';

const FAILED = '못 불러왔어요';
const short = (m: { currency: string; amount: number }) => money(m).replace(/\.00$/, '');

function cargoText(d: CData['cargo']): string {
  if (d.state === 'off') return '회사 서버 연결 전 · 설정에서 연결';
  if (d.state === 'error') return FAILED;
  if (d.state === 'ok') return cargoLine(d.data) ?? FAILED;
  return '불러오는 중…';
}

/** 통화별 합(₱·₩는 절대 더하지 않는다), 페소 먼저. 0에 가까운 건 뺀다. */
function byCurrency(list: { currency: string; amount: number }[]): { currency: string; amount: number }[] {
  return list
    .filter((x) => x && Number.isFinite(x.amount) && Math.abs(x.amount) >= 0.005)
    .sort((a, b) => (a.currency === 'PHP' ? -1 : b.currency === 'PHP' ? 1 : a.currency.localeCompare(b.currency)));
}

/** '돈' 줄: 지금 잔고(회사 서버 자금 · 계좌 잔액 합, 통화별). 잔고를 못 받으면 받을 돈으로 대신 보여 준다. */
function moneyText(d: CData['money']): string {
  if (d.state === 'off') return '회사 서버 연결 전 · 설정에서 연결';
  if (d.state === 'error' || (d.state === 'ok' && !d.data)) return FAILED;
  if (d.state !== 'ok' || !d.data) return '불러오는 중…';
  const funds = byCurrency(Array.isArray(d.data.fin?.funds) ? d.data.fin.funds : []);
  if (d.data.fin?.fundsMissing) return `잔고 ${FAILED}`;
  if (d.data.fin) return funds.length ? `잔고 ${funds.map(short).join(' · ')}` : '잔고 0';
  const r = d.data.rcv;
  if (r.kind === 'old_server') return `잔고 ${FAILED} · 받을 돈 서버 업데이트 필요`;
  if (r.kind !== 'ok') return `잔고 ${FAILED}`;
  const totals = byCurrency((Array.isArray(r.data.totals) ? r.data.totals : []).map((x) => ({ currency: x.currency, amount: x.aging?.total ?? NaN })));
  return `잔고 ${FAILED} · 받을 돈 ${totals.length ? totals.map(short).join(' · ') : '없음'}`;
}

function scheduleText(cargo: CData['cargo'], sailings: Parameters<typeof nextDeparture>[1]): string {
  const next = nextDeparture(cargo.state === 'ok' ? cargo.data?.departing : null, sailings);
  if (next) return `다음 출항 ${mdw(next.ymd)} ${next.name}`;
  if (cargo.state === 'ok') return '이번 주 출항 없음';
  if (cargo.state === 'off') return '저장된 출항 없음';
  if (cargo.state === 'error') return FAILED;
  return '불러오는 중…';
}

export function ADrawerHost() {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const req = useADrawer();
  const { state, loaded, actions, getState } = useStore();
  const data = useCData();
  const panelW = Math.min(Math.round(width * 0.85), 380);
  const [x] = useState(() => new Animated.Value(-panelW));
  // 닫히는 동안(밀려 나가는 그림)에도 그려 둔다. 열림이 꺼지는 그 순간에 켠다(효과 안에서 바로 바꾸지 않게).
  const [closing, setClosing] = useState(false);
  const [wasOpen, setWasOpen] = useState(req.open);
  // #286: '확인 기다리는 것' 목록은 기본으로 접어 둔다(제목을 누르면 펼침). '확인 N'으로 열면 펼친 채로.
  const [pendingOpen, setPendingOpen] = useState(req.open && req.section === 'pending');
  if (wasOpen !== req.open) {
    setWasOpen(req.open);
    if (!req.open) setClosing(true);
    else setPendingOpen(req.section === 'pending');
  }
  const shown = req.open || closing;
  const [q, setQ] = useState('');
  // 찾기 결과(지금 대화 + 이 폰 보관함). null = 아직 안 찾음.
  const [hits, setHits] = useState<{ q: string; list: TurnHit[]; matched: number } | null>(null);
  const scrollRef = useRef<ScrollView>(null);
  // '확인 N'으로 열었으면 '확인 기다리는 것'에 한 번 맞춘다(열 때마다 한 번).
  const scrolledFor = useRef(-1);

  useEffect(() => {
    if (req.open) {
      Keyboard.dismiss();
      x.setValue(-panelW);
      Animated.timing(x, { toValue: 0, duration: 220, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start();
      // 열 때마다 회사 숫자·할 일 후보를 새로 본다(2분 안에 다시 열면 받아 둔 것 그대로).
      refreshC('cargo').catch(() => {});
      refreshC('money').catch(() => {});
      actions.reloadTodoCandidates().catch(() => {});
    } else {
      Animated.timing(x, { toValue: -panelW, duration: 170, easing: Easing.in(Easing.cubic), useNativeDriver: true }).start(() => setClosing(false));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [req.open, req.seq]);

  // 왼쪽으로 밀어 닫기(세로 스크롤은 그대로).
  const pan = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_, g) => g.dx < -12 && Math.abs(g.dx) > Math.abs(g.dy) * 1.5,
        onPanResponderMove: (_, g) => x.setValue(Math.min(0, g.dx)),
        onPanResponderRelease: (_, g) => {
          if (g.dx < -panelW / 3 || g.vx < -0.6) closeADrawer();
          else Animated.spring(x, { toValue: 0, useNativeDriver: true, bounciness: 0 }).start();
        },
        onPanResponderTerminate: () => Animated.spring(x, { toValue: 0, useNativeDriver: true, bounciness: 0 }).start(),
      }),
    [x, panelW],
  );

  const go = (href: Href) => {
    closeADrawer();
    router.navigate(href);
  };
  const openItem = (it: WaitItem) => {
    closeADrawer();
    if (it.turnId) {
      // 접어 둔 할 일 후보 말이면 다시 펼쳐서 보여 준다.
      if (it.key === 'cand') setTodoTurnLater(it.turnId, false);
      const id = it.turnId;
      setTimeout(() => jumpToTurn(id, { getState }), 120);
    } else if (it.href) router.navigate(it.href as Href);
  };
  // 서랍 안에서 바로 찾는다(도로시에게 묻지 않음 — 비용 없음). 결과를 누르면 그 말로 간다.
  const search = async () => {
    const s = q.trim();
    if (!s) return;
    Keyboard.dismiss();
    const archive = await readChatArchive().catch(() => []);
    const r = searchTurns(mergeTurns(archive, getState().chat ?? []), { keyword: s, limit: 20 });
    setHits({ q: s, list: r.hits, matched: r.matched });
  };
  const openHit = (h: TurnHit) => {
    const id = h.turn.id;
    closeADrawer();
    const live = getState().chat ?? [];
    // 지금 대화에 있으면 그 말로 스크롤, 보관함에만 있으면 그 대목을 창으로.
    if (live.some((x) => x.id === id)) setTimeout(() => jumpToTurn(id, { getState }), 120);
    else showTurnSnippet(id, live).catch(() => {});
  };

  if (!shown) return null;

  const items = loaded ? waitingItems(state) : [];
  const topics = loaded ? recentTopics(state.chat) : [];
  const openTasks = (state.tasks ?? []).filter((x) => x && !x.done).length;
  const name = state.profile?.name?.trim() || '사장님';
  const fade = x.interpolate({ inputRange: [-panelW, 0], outputRange: [0, 1], extrapolate: 'clamp' });

  return (
    <Modal visible transparent animationType="none" statusBarTranslucent navigationBarTranslucent onRequestClose={closeADrawer}>
      <View style={{ flex: 1 }}>
        <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(0,0,0,0.38)', opacity: fade }]}>
          <Pressable style={StyleSheet.absoluteFill} onPress={closeADrawer} accessibilityLabel="서랍 닫기" />
        </Animated.View>
        <Animated.View
          {...pan.panHandlers}
          style={[
            styles.panel,
            { width: panelW, backgroundColor: t.card, paddingTop: insets.top + 10, paddingBottom: Math.max(insets.bottom, 10), transform: [{ translateX: x }] },
          ]}
        >
          <ScrollView ref={scrollRef} contentContainerStyle={{ paddingBottom: 10, gap: 16 }} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
            {/* 지난 대화 찾기: 서랍 안에서 바로 찾아 보여 준다. */}
            <View style={[styles.search, { backgroundColor: t.bg }]}>
              <AIcon name="search" size={18} color={t.subtext} />
              <TextInput
                value={q}
                onChangeText={(v) => {
                  setQ(v);
                  if (!v.trim()) setHits(null);
                }}
                placeholder="지난 대화 찾기"
                placeholderTextColor={t.subtext}
                returnKeyType="search"
                onSubmitEditing={search}
                style={{ flex: 1, color: t.text, fontSize: 15, paddingVertical: 8 }}
                accessibilityLabel="지난 대화 찾기"
              />
              {!!q.trim() && (
                <Pressable onPress={search} hitSlop={8} accessibilityRole="button" accessibilityLabel="찾기">
                  <Text style={{ color: t.accent, fontSize: 13, fontWeight: '800' }}>찾기</Text>
                </Pressable>
              )}
            </View>

            {hits && (
              <View>
                <SectionHead t={t} title={`"${hits.q}" 찾은 말`} count={hits.matched} />
                {hits.list.length ? (
                  hits.list.map((h) => (
                    <Row key={h.turn.id} t={t} onPress={() => openHit(h)}>
                      <Text style={[styles.rowText, { color: t.text }]} numberOfLines={2}>
                        {h.turn.role === 'user' ? '나: ' : '도로시: '}
                        {h.snippet}
                      </Text>
                      <Text style={[styles.value, { color: t.subtext }]}>{whenLabel(h.turn.createdAt)}</Text>
                    </Row>
                  ))
                ) : (
                  <Text style={[styles.empty, { color: t.subtext }]}>지난 대화에서 못 찾았어요</Text>
                )}
              </View>
            )}

            <View
              onLayout={(e) => {
                if (req.section !== 'pending' || scrolledFor.current === req.seq) return;
                scrolledFor.current = req.seq;
                const y = e.nativeEvent.layout.y;
                scrollRef.current?.scrollTo({ y: Math.max(0, y - 4), animated: false });
              }}
            >
              <SectionHead t={t} title="확인 기다리는 것" count={items.length} open={pendingOpen} onPress={() => setPendingOpen((v) => !v)} />
              {/* 결재함: 초안·후보·기억을 한 화면에서 바로 승인·보류. */}
              {!pendingOpen ? null : items.length ? (
                <Row t={t} onPress={() => go('/approvals')}>
                  <Text style={[styles.rowText, { color: t.accent, fontWeight: '800' }]} numberOfLines={1}>
                    📋 결재함에서 한 번에 처리
                  </Text>
                  <Text style={[styles.value, { color: t.accent }]}>›</Text>
                </Row>
              ) : null}
              {!pendingOpen ? null : items.length ? (
                items.map((it) => (
                  <Row key={it.key} t={t} onPress={() => openItem(it)}>
                    <View style={[styles.dot, { backgroundColor: it.tone === 'danger' ? t.danger : it.tone === 'warn' ? t.warn : it.tone === 'sub' ? t.subtext : t.accent }]} />
                    <Text style={[styles.rowText, { color: t.text }]} numberOfLines={1}>
                      {it.title}
                    </Text>
                    {!!it.value && <Text style={[styles.value, { color: t.subtext }]}>{it.value}</Text>}
                  </Row>
                ))
              ) : (
                <Text style={[styles.empty, { color: t.subtext }]}>{loaded ? '지금은 없어요' : '불러오는 중…'}</Text>
              )}
            </View>

            <View>
              <SectionHead t={t} title="회사" />
              <LinkRow t={t} icon="team" title="비서팀" sub="팀원별 대화 · 맡긴 일 · 보고" onPress={() => go('/team')} />
              <LinkRow t={t} icon="ship" title="화물" sub={cargoText(data.cargo)} onPress={() => go('/company')} />
              <LinkRow t={t} icon="wallet" title="돈" sub={moneyText(data.money)} onPress={() => go('/finance')} />
              <LinkRow t={t} icon="cal" title="출항 스케줄" sub={scheduleText(data.cargo, state.sailings)} onPress={() => go('/schedule')} />
              <LinkRow t={t} icon="sun" title="오늘 한눈에" sub="할 일 · 출항 · 돈 · 연락 · 일정을 한 화면에" onPress={() => go('/today')} />
            </View>

            <View>
              <SectionHead t={t} title="내 것" />
              <View style={styles.grid}>
                <GridItem t={t} icon="building" label="회사" onPress={() => go('/company')} />
                <GridItem t={t} icon="list" label="할 일" count={openTasks} onPress={() => go('/tasks')} />
                <GridItem t={t} icon="notes" label="주제별 대화" onPress={() => go({ pathname: '/topics', params: { folder: '' } })} />
                <GridItem t={t} icon="brain" label="기억" onPress={() => go('/memory')} />
                <GridItem t={t} icon="book" label="여행 일지" onPress={() => go('/journal')} />
                <GridItem t={t} icon="doc" label="견적·인보이스" onPress={() => go('/documents')} />
                <GridItem t={t} icon="receipt" label="지출" onPress={() => go('/expenses')} />
                <GridItem t={t} icon="mic" label="회의 녹음" onPress={() => go('/meeting')} />
                <GridItem t={t} icon="notes" label="회의 기록" onPress={() => go('/meetings')} />
                <GridItem t={t} icon="check" label="한 일 기록" onPress={() => go('/activity')} />
                <GridItem t={t} icon="cal" label="예약·감시" onPress={() => go('/watches')} />
                <GridItem t={t} icon="tool" label="개발 요청" onPress={() => go('/feedback')} />
                <GridItem t={t} icon="gear" label="설정" onPress={() => go('/settings')} />
              </View>
            </View>

            {topics.length > 0 && (
              <View>
                <SectionHead t={t} title="지난 대화" />
                {topics.map((tp) => (
                  <Row
                    key={tp.turnId}
                    t={t}
                    onPress={() => {
                      closeADrawer();
                      setTimeout(() => jumpToTurn(tp.turnId, { getState }), 120);
                    }}
                  >
                    <Text style={[styles.rowText, { color: t.text }]} numberOfLines={1}>
                      {tp.text}
                    </Text>
                    <Text style={[styles.value, { color: t.subtext }]}>{tp.when}</Text>
                  </Row>
                ))}
              </View>
            )}
          </ScrollView>

          <Pressable onPress={() => go('/settings')} accessibilityRole="button" style={({ pressed }) => [styles.profile, { borderTopColor: t.border, opacity: pressed ? 0.7 : 1 }]}>
            <View style={[styles.avatar, { backgroundColor: t.accentSoft }]}>
              <Text style={{ color: t.accent, fontWeight: '800', fontSize: 13 }}>{name.slice(0, 1)}</Text>
            </View>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={{ color: t.text, fontSize: 14, fontWeight: '700' }} numberOfLines={1}>
                {name}
              </Text>
              <Text style={{ color: t.subtext, fontSize: 11.5 }} numberOfLines={1}>
                내 소개 · 설정
              </Text>
            </View>
          </Pressable>
        </Animated.View>
      </View>
    </Modal>
  );
}

function SectionHead({ t, title, count, open, onPress }: { t: Theme; title: string; count?: number; open?: boolean; onPress?: () => void }) {
  const inner = (
    <>
      <Text style={{ color: t.subtext, fontSize: 12.5, fontWeight: '800', flex: 1 }}>
        {title}
        {onPress ? (open ? '  ▲' : '  ▼') : ''}
      </Text>
      {count !== undefined && count > 0 && (
        <View style={[styles.count, { backgroundColor: t.accentSoft }]}>
          <Text style={{ color: t.accent, fontSize: 11.5, fontWeight: '800' }}>{count}</Text>
        </View>
      )}
    </>
  );
  if (!onPress) return <View style={styles.sectionHead}>{inner}</View>;
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityState={{ expanded: !!open }} accessibilityLabel={`${title} ${open ? '접기' : '펼치기'}`} style={[styles.sectionHead, { paddingVertical: 6 }]}>
      {inner}
    </Pressable>
  );
}

function Row({ t, onPress, children }: { t: Theme; onPress: () => void; children: ReactNode }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" style={({ pressed }) => [styles.row, { backgroundColor: pressed ? t.accentSoft : 'transparent' }]}>
      {children}
    </Pressable>
  );
}

function LinkRow({ t, icon, title, sub, onPress }: { t: Theme; icon: AIconName; title: string; sub: string; onPress: () => void }) {
  return (
    <Row t={t} onPress={onPress}>
      <View style={[styles.ico, { backgroundColor: t.bg }]}>
        <AIcon name={icon} size={18} color={t.text} />
      </View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={{ color: t.text, fontSize: 14.5, fontWeight: '700' }} numberOfLines={1}>
          {title}
        </Text>
        <Text style={{ color: t.subtext, fontSize: 12 }} numberOfLines={2}>
          {sub}
        </Text>
      </View>
      <AIcon name="chev" size={16} color={t.subtext} />
    </Row>
  );
}

function GridItem({ t, icon, label, count, onPress }: { t: Theme; icon: AIconName; label: string; count?: number; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" style={({ pressed }) => [styles.gridItem, { backgroundColor: pressed ? t.accentSoft : 'transparent' }]}>
      <AIcon name={icon} size={18} color={t.text} />
      <Text style={{ color: t.text, fontSize: 14, flex: 1 }} numberOfLines={1}>
        {label}
      </Text>
      {!!count && <Text style={{ color: t.subtext, fontSize: 12, fontWeight: '700' }}>{count}</Text>}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  panel: { position: 'absolute', top: 0, bottom: 0, left: 0, borderTopRightRadius: 24, borderBottomRightRadius: 24, paddingHorizontal: 12, elevation: 12 },
  search: { flexDirection: 'row', alignItems: 'center', gap: 8, borderRadius: 12, paddingHorizontal: 11, minHeight: 44 },
  sectionHead: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 4, marginBottom: 2 },
  count: { borderRadius: 999, paddingHorizontal: 8, paddingVertical: 1 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 6, paddingVertical: 8, minHeight: 44, borderRadius: 10 },
  rowText: { flex: 1, fontSize: 14 },
  value: { fontSize: 12, textAlign: 'right' },
  dot: { width: 8, height: 8, borderRadius: 4 },
  empty: { fontSize: 13, paddingHorizontal: 6, paddingVertical: 8 },
  ico: { width: 32, height: 32, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  grid: { flexDirection: 'row', flexWrap: 'wrap' },
  gridItem: { width: '50%', flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 6, paddingVertical: 8, minHeight: 44, borderRadius: 10 },
  profile: { flexDirection: 'row', alignItems: 'center', gap: 10, borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 10, paddingHorizontal: 4, marginTop: 4 },
  avatar: { width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center' },
});
