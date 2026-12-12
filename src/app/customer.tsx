import { router, useLocalSearchParams, useNavigation } from 'expo-router';
import { useEffect, useLayoutEffect, useMemo, useState, type ReactNode } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { Mascot } from '../components/pixel';
import { Button, Card } from '../components/ui';
import { callTimeOf } from '../lib/callStore';
import * as company from '../lib/company';
import { customerAsk, customerCard, type CardCall, type CardEvent, type CardMessage } from '../lib/customerCard';
import { linkFor } from '../lib/customerLinks';
import { useCustomerLinks } from '../lib/customerLinkStore';
import { handOffToChat } from '../lib/draftHandoff';
import * as google from '../lib/google';
import { companyReceivables, shipmentsPage, type CustomerReceivable, type Shipment } from '../lib/homeSummary';
import * as inbox from '../lib/inbox';
import * as recordings from '../lib/recordings';
import { useStore } from '../lib/store';
import { useTheme } from '../lib/theme';
import { dueLine } from '../lib/waiting';

type Remote = {
  loading: boolean;
  receivables: CustomerReceivable[];
  shipments: Shipment[];
  calls: CardCall[];
  messages: CardMessage[];
  events: CardEvent[];
  /** 회사 서버를 못 읽었을 때 한 줄. */
  companyNote: string;
};

const within = <T,>(p: Promise<T>, ms: number, fallback: T) => Promise.race([p.catch(() => fallback), new Promise<T>((r) => setTimeout(() => r(fallback), ms))]);
const pad = (n: number) => String(n).padStart(2, '0');
const mdhm = (iso: string) => {
  const d = new Date(Date.parse(iso));
  return Number.isNaN(d.getTime()) ? iso : `${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

/**
 * 거래처 한 장(/customer?name=…): 한 거래처의 미수·진행 화물·회신할 것·받을 것·할 일·다음 약속·지난 통화·최근 메시지·문서.
 * 이 폰에 있는 것은 바로, 회사 서버·캘린더·통화 기록은 뒤에서 불러와 채운다(각각 실패해도 나머지는 보인다). 읽기만 한다.
 */
export default function CustomerScreen() {
  const t = useTheme();
  const navigation = useNavigation();
  const { state, actions } = useStore();
  const params = useLocalSearchParams<{ name?: string }>();
  const name = String(params.name ?? '').trim();
  const [remote, setRemote] = useState<Remote>({ loading: true, receivables: [], shipments: [], calls: [], messages: [], events: [], companyNote: '' });
  // 화면 기준 시각: 렌더 중에 Date.now()를 부르지 않게(React Compiler 순수성) 열 때·다 받아 왔을 때만 바꾼다.
  const [now, setNow] = useState(() => Date.now());
  const [loadedFor, setLoadedFor] = useState('');
  const loading = remote.loading || loadedFor !== name;

  useLayoutEffect(() => {
    navigation.setOptions({ title: name || '거래처' });
  }, [navigation, name]);

  useEffect(() => {
    if (!name) return;
    let alive = true;
    (async () => {
      const now = Date.now();
      await company.loadCompanyConfig().catch(() => {});
      const on = company.companyConfigured();
      const hasGoogle = (await google.connectedEmails().catch(() => [] as string[])).length > 0;
      const [recv, ships, sums, msgs, evs] = await Promise.all([
        on ? within(companyReceivables(), 8000, { kind: 'error' } as Awaited<ReturnType<typeof companyReceivables>>) : Promise.resolve(null),
        on ? within(shipmentsPage({ q: name }).then((p) => p.shipments), 8000, null as Shipment[] | null) : Promise.resolve([] as Shipment[]),
        within(recordings.getCallSummaries(), 4000, [] as recordings.CallSummary[]),
        within(inbox.getMessages(now - 14 * 86_400_000, 400), 4000, [] as inbox.InboxMessage[]),
        hasGoogle ? within(google.listEvents(new Date(now), new Date(now + 14 * 86_400_000), 50), 8000, [] as google.CalendarEvent[]) : Promise.resolve([] as google.CalendarEvent[]),
      ]);
      if (!alive) return;
      const companyNote = !on ? '회사 현황이 연결되지 않아 화물·미수는 빠졌어요.' : recv?.kind !== 'ok' || ships === null ? '회사 서버를 다 읽지 못했어요. 잠시 뒤 다시 열어 보세요.' : '';
      setRemote({
        loading: false,
        receivables: recv?.kind === 'ok' ? recv.data.customers : [],
        shipments: ships ?? [],
        calls: sums.map((x) => ({ name: x.name, summary: x.summary, at: callTimeOf(x) })),
        messages: msgs,
        events: evs.filter((e) => !e.allDay).map((e) => ({ title: e.title, start: e.start, location: e.location })),
        companyNote,
      });
      setLoadedFor(name);
      setNow(Date.now());
    })();
    return () => {
      alive = false;
    };
  }, [name]);

  const links = useCustomerLinks();
  const link = useMemo(() => linkFor(links, name), [links, name]);
  const card = useMemo(
    () =>
      // 다른 거래처로 바뀌어 아직 받아 오는 중이면 이전 거래처의 원격 기록은 섞지 않는다.
      customerCard({
        name,
        followups: state.followups,
        tasks: state.tasks,
        documents: state.documents,
        receivables: loadedFor === name ? remote.receivables : [],
        shipments: loadedFor === name ? remote.shipments : [],
        calls: loadedFor === name ? remote.calls : [],
        messages: loadedFor === name ? remote.messages : [],
        events: loadedFor === name ? remote.events : [],
        aliases: link?.kakaoRooms ?? [],
        now,
      }),
    [name, state.followups, state.tasks, state.documents, remote, loadedFor, now, link],
  );

  if (!name) {
    return (
      <View style={[styles.center, { backgroundColor: t.bg }]}>
        <Text style={{ color: t.subtext, fontFamily: t.bodyFont }}>거래처 이름이 없어요.</Text>
      </View>
    );
  }

  const ask = () => {
    handOffToChat({ text: customerAsk(name), focus: true });
    router.navigate('/chat');
  };

  return (
    <ScrollView style={{ backgroundColor: t.bg }} contentContainerStyle={styles.container}>
      <View style={styles.head}>
        <Mascot size={44} framed mood={card.awaiting.length || card.owed.length ? 'think' : 'idle'} />
        <View style={{ flex: 1 }}>
          <Text style={[styles.name, { color: t.text, fontFamily: t.font }]} numberOfLines={1}>
            {name}
          </Text>
          {card.customer?.nameEn ? <Text style={{ color: t.subtext, fontSize: 13, fontFamily: t.bodyFont }}>{card.customer.nameEn}</Text> : null}
        </View>
        {loading ? <ActivityIndicator size="small" /> : null}
      </View>

      {remote.companyNote ? <Text style={{ color: t.subtext, fontSize: 12, fontFamily: t.bodyFont }}>{remote.companyNote}</Text> : null}
      <Pressable onPress={() => router.navigate({ pathname: '/links', params: { name } })} accessibilityRole="link" hitSlop={6}>
        <Text style={{ color: link ? t.subtext : t.accent, fontSize: 13, fontFamily: t.bodyFont }} numberOfLines={2}>
          {link
            ? `🔗 ${[...link.kakaoRooms.map((r) => `💬 ${r}`), ...link.emails.map((e) => `✉️ ${e}`), ...link.phones.map((p) => `📞 ${p}`)].join(' · ') || '연결됨'}${link.note ? ` · ${link.note}` : ''} ›`
            : '🔗 카톡 방·메일 연결하기 ›'}
        </Text>
      </Pressable>
      {!loading && card.empty ? <Text style={{ color: t.subtext, fontFamily: t.bodyFont }}>이 이름으로 찾은 기록이 없어요. 이름을 조금 다르게(회사 이름·영문) 불러 보세요.</Text> : null}

      {card.owed.length ? (
        <Section title="💰 미수">
          <Line strong text={card.owed.map((o) => o.text).join(' · ')} sub={card.oldestDays != null ? `가장 오래된 건 ${card.oldestDays}일` : undefined} />
          {card.customer ? <Link label="미수금 자세히" onPress={() => router.navigate({ pathname: '/receivables', params: { customer: String(card.customer!.id) } })} /> : null}
        </Section>
      ) : null}

      {card.shipments.length ? (
        <Section title="🚢 화물">
          {card.shipments.map((s) => (
            <Line
              key={s.trackingNo}
              text={`${s.voyageCode || s.trackingNo} · ${s.status}${s.unpaid ? ' · 미입금' : ''}`}
              sub={[s.trackingNo, s.items, s.departureDate ? `출항 ${s.departureDate.slice(5, 10)}` : ''].filter(Boolean).join(' · ')}
              tone={s.unpaid ? 'danger' : undefined}
              onPress={() =>
                router.navigate({
                  pathname: '/shipment',
                  params: {
                    no: s.trackingNo, customer: s.customer, voyage: s.voyageCode, status: s.status,
                    days: s.daysInStatus !== null ? String(s.daysInStatus) : '', items: s.items,
                    boxes: String(s.boxes), lines: s.lines !== null ? String(s.lines) : '', cbm: String(s.cbm), weight: String(s.weightKg), unpaid: s.unpaid ? '1' : '',
                  },
                })
              }
            />
          ))}
        </Section>
      ) : null}

      {card.owe.length || card.awaiting.length || card.tasks.length ? (
        <Section title="📌 열린 일">
          {card.owe.map((f) => (
            <Line key={f.id} text={`회신할 것 · ${f.what}`} sub={dueLine(f, now) || undefined} onPress={() => router.navigate('/tasks')} />
          ))}
          {card.awaiting.map((f) => (
            <Line
              key={f.id}
              text={`받을 것 · ${f.what}`}
              sub={dueLine(f, now) || undefined}
              tone={f.dueAt && Date.parse(f.dueAt) <= now ? 'danger' : undefined}
              right={{ label: '받았어요', onPress: () => actions.completeFollowup(f.id) }}
            />
          ))}
          {card.tasks.map((x) => (
            <Line key={x.id} text={`할 일 · ${x.title}`} sub={x.dueAt ? `${mdhm(x.dueAt)}까지` : undefined} onPress={() => router.navigate('/tasks')} />
          ))}
        </Section>
      ) : null}

      {card.events.length ? (
        <Section title="📅 다음 약속">
          {card.events.map((e, i) => (
            <Line key={i} text={`${mdhm(e.start)} ${e.title}`} sub={e.location} />
          ))}
        </Section>
      ) : null}

      {card.lastCall || card.messages.length ? (
        <Section title="💬 최근 연락">
          {card.lastCall ? <Line text={`📞 ${card.lastCall.day} 통화`} sub={card.lastCall.line} /> : null}
          {card.messages.map((m, i) => (
            <Line key={i} text={`${m.sender || m.conversation} · ${mdhm(new Date(m.time).toISOString())}`} sub={m.text} />
          ))}
        </Section>
      ) : null}

      {card.docs.length ? (
        <Section title="📄 문서">
          {card.docs.map((d) => (
            <Line key={d.id} text={d.title} sub={`${d.kind === 'quote' ? '견적서' : d.kind === 'invoice' ? '인보이스' : '문서'} · ${d.createdAt.slice(0, 10)}`} onPress={() => router.navigate('/documents')} />
          ))}
        </Section>
      ) : null}

      <Button label="🤖 도로시에게 이 거래처 정리 부탁" onPress={ask} />
    </ScrollView>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  const t = useTheme();
  return (
    <View style={{ gap: 8 }}>
      <Text style={[styles.sectionTitle, { color: t.subtext, fontFamily: t.font }]}>{title}</Text>
      <Card style={{ gap: 4, padding: 12 }}>{children}</Card>
    </View>
  );
}

function Line({ text, sub, tone, strong, onPress, right }: { text: string; sub?: string; tone?: 'danger'; strong?: boolean; onPress?: () => void; right?: { label: string; onPress: () => void } }) {
  const t = useTheme();
  const body = (
    <View style={styles.line}>
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={{ color: tone === 'danger' ? t.danger : t.text, fontSize: strong ? 18 : 14.5, fontWeight: strong ? '800' : '600', fontFamily: t.font }}>{text}</Text>
        {sub ? (
          <Text style={{ color: t.subtext, fontSize: 12.5, lineHeight: 18, fontFamily: t.bodyFont }} numberOfLines={2}>
            {sub}
          </Text>
        ) : null}
      </View>
      {right ? (
        <Pressable onPress={right.onPress} hitSlop={6} style={[styles.chip, { backgroundColor: t.accentSoft }, t.pixel && { borderRadius: 0 }]}>
          <Text style={{ color: t.accent, fontSize: 12.5, fontWeight: '700', fontFamily: t.font }}>{right.label}</Text>
        </Pressable>
      ) : onPress ? (
        <Text style={{ color: t.subtext, fontSize: 16 }}>›</Text>
      ) : null}
    </View>
  );
  return onPress ? (
    <Pressable onPress={onPress} style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}>
      {body}
    </Pressable>
  ) : (
    body
  );
}

function Link({ label, onPress }: { label: string; onPress: () => void }) {
  const t = useTheme();
  return (
    <Pressable onPress={onPress} hitSlop={6}>
      <Text style={{ color: t.accent, fontSize: 13, fontWeight: '700', marginTop: 4, fontFamily: t.font }}>{label} ›</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  container: { padding: 16, gap: 16, paddingBottom: 40 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  head: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  name: { fontSize: 20, fontWeight: '800' },
  sectionTitle: { fontSize: 13, fontWeight: '800', paddingHorizontal: 4 },
  line: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 6 },
  chip: { borderRadius: 12, paddingHorizontal: 10, paddingVertical: 6 },
});
