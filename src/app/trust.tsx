// 신뢰 계기판(/trust): 도로시가 쓴 초안이 최근 30일 동안 어떻게 됐는지 일 종류별로 — 맡겨도 되는지 숫자로 본다.
// 계산은 lib/trust.ts, 기록은 lib/trustLog.ts. 화면을 열 때 결재 기한이 지난 초안을 '묵힘'으로 쓸어 담는다.
import { useEffect, useMemo, useState } from 'react';
import { Alert, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';

import { Mascot } from '../components/pixel';
import { Card } from '../components/ui';
import { canDelegate, DAILY_CAP, DELEGABLE, GATE_DAYS, type Delegation } from '../lib/delegation';
import { readDelegation, setDelegationMode } from '../lib/delegationTask';
import { useStore } from '../lib/store';
import { useTheme } from '../lib/theme';
import { CAT_LABEL, pct, READY_ASIS, READY_MIN, trustStats, verdict, type CatStat, type DraftCat, type TrustEntry } from '../lib/trust';
import { sweepTrustLog } from '../lib/trustLog';

export default function TrustScreen() {
  const t = useTheme();
  const { state, loaded } = useStore();
  const [log, setLog] = useState<TrustEntry[] | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [modes, setModes] = useState<Delegation>({});

  useEffect(() => {
    let alive = true;
    readDelegation()
      .then((m) => alive && setModes(m))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    if (!loaded) return;
    let alive = true;
    sweepTrustLog(state.chat)
      .then((l) => {
        if (!alive) return;
        setLog(l);
        setNow(Date.now());
      })
      .catch(() => alive && setLog([]));
    return () => {
      alive = false;
    };
  }, [loaded, state.chat]);

  const stats = useMemo(() => (log ? trustStats(log, now) : []), [log, now]);
  // 맡기기 스위치는 맡긴 뒤와 같은 기준(60일)으로 본다 — 켤 때와 백그라운드가 보낼 때 기준이 같아야 해서.
  const gate = useMemo(() => (log ? trustStats(log, now, GATE_DAYS) : []), [log, now]);
  const toggle = (cat: DraftCat, on: boolean) => {
    const apply = () =>
      setDelegationMode(cat, on ? 'auto' : 'ask')
        .then(setModes)
        .catch(() => {});
    if (!on) return void apply();
    Alert.alert(
      `${CAT_LABEL[cat]}을(를) 도로시에게 맡길까요?`,
      `결재함에 올라온 ${CAT_LABEL[cat]} 초안을 30분 뒤 도로시가 카톡 답장으로 직접 보내요.\n\n· 30분 안에 [안 보냄]을 누르면 안 나가요\n· 금액·규칙집에 걸린 상대·사장님 확인 표시가 있는 글은 늘 사장님께\n· 네 건 중 한 건은 표본으로 사장님께\n· 마닐라 8~20시, 하루 최대 ${DAILY_CAP}건\n· 성적이 떨어지면 저절로 멈춰요`,
      [
        { text: '취소', style: 'cancel' },
        { text: '맡기기', onPress: apply },
      ],
    );
  };
  const edits = useMemo(() => (log ?? []).filter((e) => e.outcome === 'edited' && e.before && e.after).slice(-8).reverse(), [log]);
  const total = stats.reduce((n, s) => n + s.n, 0);
  const ready = stats.filter((s) => s.ready);

  return (
    <ScrollView style={{ backgroundColor: t.bg }} contentContainerStyle={styles.container}>
      <View style={styles.head}>
        <Mascot size={44} framed mood={ready.length ? 'happy' : 'think'} />
        <View style={{ flex: 1 }}>
          <Text style={[styles.headTitle, { color: t.text, fontFamily: t.font }]}>
            {log == null ? '성적 모으는 중…' : total ? `최근 30일 초안 ${total}건` : '아직 기록이 없어요'}
          </Text>
          <Text style={{ color: t.subtext, fontSize: 13, lineHeight: 19, fontFamily: t.bodyFont }}>
            도로시가 쓴 초안을 사장님이 그대로 보냈는지, 고쳐서 보냈는지, 버렸는지 세어요. 표본 {READY_MIN}건 이상에 그대로 보냄 {pct(READY_ASIS)} 이상이면 그 일은
            &ldquo;맡길 준비됨&rdquo;이에요.
          </Text>
        </View>
      </View>

      {stats.map((s) => (
        <StatCard key={s.cat} s={s} mode={modes[s.cat]} gate={gate.find((g) => g.cat === s.cat)} onToggle={(on) => toggle(s.cat, on)} />
      ))}

      {log != null && !total ? (
        <Card>
          <Text style={{ color: t.subtext, lineHeight: 20, fontFamily: t.bodyFont }}>
            오늘부터 세기 시작해요. 결재함·대화의 초안을 보내거나 안 보냄을 누를 때마다 쌓여요.
          </Text>
        </Card>
      ) : null}

      {edits.length ? (
        <View style={{ gap: 8 }}>
          <Text style={[styles.group, { color: t.subtext, fontFamily: t.font }]}>✏️ 사장님이 고친 초안(최근)</Text>
          {edits.map((e) => (
            <Card key={e.key} style={{ gap: 6, padding: 14 }}>
              <Text style={{ color: t.subtext, fontSize: 12, fontFamily: t.bodyFont }}>
                {CAT_LABEL[e.cat]} · {Math.round((e.ratio ?? 0) * 100)}% 같음
              </Text>
              <Text style={{ color: t.subtext, fontSize: 13, lineHeight: 19, textDecorationLine: 'line-through', fontFamily: t.bodyFont }} numberOfLines={3}>
                {e.before}
              </Text>
              <Text style={{ color: t.text, fontSize: 14, lineHeight: 20, fontFamily: t.bodyFont }} numberOfLines={4}>
                {e.after}
              </Text>
            </Card>
          ))}
        </View>
      ) : null}
    </ScrollView>
  );
}

function StatCard({ s, mode, gate, onToggle }: { s: CatStat; mode?: 'ask' | 'auto'; gate?: CatStat; onToggle: (on: boolean) => void }) {
  const t = useTheme();
  const on = mode === 'auto';
  const can = canDelegate(s.cat, gate);
  const delegable = DELEGABLE.includes(s.cat);
  const parts: { n: number; color: string; label: string }[] = [
    { n: s.asis, color: t.accent, label: '그대로' },
    { n: s.edited, color: t.warn, label: '고침' },
    { n: s.dropped, color: t.danger, label: '안 보냄' },
    { n: s.expired, color: t.border, label: '묵힘' },
  ];
  return (
    <Card style={{ gap: 10, padding: 14 }}>
      <View style={{ flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between' }}>
        <Text style={{ color: t.text, fontSize: 16, fontWeight: '800', fontFamily: t.font }}>{CAT_LABEL[s.cat]}</Text>
        <Text style={{ color: s.ready ? t.accent : t.text, fontSize: 20, fontWeight: '800', fontFamily: t.font }}>{pct(s.asisRate)}</Text>
      </View>
      <View style={[styles.bar, { backgroundColor: t.border }, t.pixel && { borderRadius: 0 }]}>
        {parts.map((p) => (p.n ? <View key={p.label} style={{ flex: p.n, backgroundColor: p.color }} /> : null))}
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
        {parts.map((p) => (
          <Text key={p.label} style={{ color: t.subtext, fontSize: 12, fontFamily: t.bodyFont }}>
            <Text style={{ color: p.color === t.border ? t.subtext : p.color }}>■</Text> {p.label} {p.n}
          </Text>
        ))}
      </View>
      <Text style={{ color: s.ready ? t.accent : t.subtext, fontSize: 13, fontWeight: s.ready ? '700' : '400', fontFamily: t.bodyFont }}>
        {s.ready ? '✅ ' : ''}
        {verdict(s)}
      </Text>
      {s.auto ? <Text style={{ color: t.subtext, fontSize: 12, fontFamily: t.bodyFont }}>🤖 대신 보냄 {s.auto}건(성적엔 안 넣음)</Text> : null}
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: t.border, paddingTop: 10 }}>
        <View style={{ flex: 1 }}>
          <Text style={{ color: t.text, fontSize: 14, fontWeight: '700', fontFamily: t.font }}>도로시에게 맡기기</Text>
          <Text style={{ color: on && !can.ok ? t.warn : t.subtext, fontSize: 12, lineHeight: 17, fontFamily: t.bodyFont }}>
            {on
              ? can.ok
                ? '켜짐 — 30분 안에 안 막으면 도로시가 보내요'
                : '켜져 있지만 성적이 내려가 잠시 멈췄어요 — 다시 오르면 이어가요'
              : can.ok
                ? '켜면 결재함 초안을 30분 뒤 도로시가 보내요'
                : can.why}
          </Text>
        </View>
        {delegable ? <Switch value={on} disabled={!on && !can.ok} onValueChange={onToggle} /> : null}
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  container: { padding: 16, gap: 14, paddingBottom: 40 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  headTitle: { fontSize: 18, fontWeight: '800' },
  group: { fontSize: 13, fontWeight: '800', paddingHorizontal: 4 },
  bar: { flexDirection: 'row', height: 10, borderRadius: 5, overflow: 'hidden' },
});
