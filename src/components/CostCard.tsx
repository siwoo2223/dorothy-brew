/**
 * 설정 → 🧠 도로시 두뇌 → 💵 사용료(추정): 오늘·이번 달 금액(고급/기본 두뇌 몫), 최근 7일 막대, 월 한도.
 * 숫자는 src/lib/costMeter.ts가 응답마다 적은 토큰을 공개 정가로 계산한 추정이다.
 */
import { useEffect, useState } from 'react';
import { Alert, StyleSheet, Text, View } from 'react-native';

import { dayTotals, lastDays, manilaDay, monthOf, monthTotals, overCap, setCapUsd, usd, useCostMeter, type Totals } from '../lib/costMeter';
import { useTheme } from '../lib/theme';
import { Body, Button, Card, Input, Title } from './ui';

function split(t: Totals): string {
  const parts = [
    t.byFamily.opus ? `고급(Opus) ${usd(t.byFamily.opus)}` : '',
    t.byFamily.haiku ? `기본(Haiku) ${usd(t.byFamily.haiku)}` : '',
    t.byFamily.sonnet ? `Sonnet ${usd(t.byFamily.sonnet)}` : '',
    t.byFamily.other ? `기타 ${usd(t.byFamily.other)}` : '',
  ].filter(Boolean);
  return parts.length ? parts.join(' · ') : '아직 없음';
}

export function CostCard() {
  const t = useTheme();
  const data = useCostMeter();
  const [capText, setCapText] = useState('');
  // 설정 화면은 계속 떠 있으니 1분마다 '지금'을 새로 잡는다(날짜·달이 바뀌어도 맞게).
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(id);
  }, []);
  const today = manilaDay(now);
  const month = monthOf(today);
  const d = dayTotals(data, today);
  const m = monthTotals(data, month);
  const week = lastDays(data, now, 7);
  const max = Math.max(0.01, ...week.map((w) => w.usd));
  const first = Object.keys(data.days).sort()[0];
  const capped = overCap(data, now);

  const saveCap = () => {
    const v = Number(capText.replace(/[$,\s]/g, ''));
    if (!(v > 0) || v > 10000) {
      Alert.alert('금액을 확인해 주세요', '달러(USD) 숫자로 넣어 주세요. 예: 30');
      return;
    }
    setCapUsd(v);
    setCapText('');
    Alert.alert(
      '월 한도 저장',
      `이번 달 추정 사용료가 ${usd(v)}에 닿으면 그달 남은 기간은 고급 두뇌(Opus)를 쓰지 않고 기본 두뇌로만 답해요. 80%와 100%에서 대화로 한 번씩 알려 드려요.`,
    );
  };

  return (
    <Card>
      <Title>💵 사용료 (추정)</Title>
      <View style={{ gap: 2 }}>
        <Text style={{ color: t.text, fontSize: 15, fontWeight: '700' }}>
          오늘 {usd(d.usd)} · 이번 달 {usd(m.usd)}
        </Text>
        <Body muted>오늘: {split(d)}</Body>
        <Body muted>
          이번 달: {split(m)}
          {m.webSearches ? ` · 웹 검색 ${m.webSearches}번` : ''}
        </Body>
      </View>

      {/* 최근 7일 막대: 진한 부분이 고급 두뇌(Opus) 몫. */}
      <View style={{ gap: 5, marginTop: 4 }}>
        {week.map((w) => (
          <View key={w.day} style={styles.row}>
            <Text style={[styles.day, { color: t.subtext }]}>{w.day.slice(5).replace('-', '/')}</Text>
            <View style={[styles.track, { backgroundColor: t.accentSoft }]}>
              <View style={{ width: `${(w.usd / max) * 100}%`, height: '100%', flexDirection: 'row' }}>
                <View style={{ flex: w.usd > 0 ? w.opusUsd / w.usd : 0, backgroundColor: t.accent, opacity: 0.95 }} />
                <View style={{ flex: w.usd > 0 ? 1 - w.opusUsd / w.usd : 0, backgroundColor: t.accent, opacity: 0.4 }} />
              </View>
            </View>
            <Text style={[styles.amt, { color: t.text }]}>{w.usd > 0 ? usd(w.usd) : '-'}</Text>
          </View>
        ))}
        <Text style={{ color: t.subtext, fontSize: 12 }}>진한 막대 = 고급 두뇌(Opus), 옅은 막대 = 기본 두뇌(Haiku)</Text>
      </View>

      <View style={{ gap: 6, marginTop: 8 }}>
        <Text style={{ color: t.text, fontSize: 15, fontWeight: '700' }}>
          월 한도: {data.capUsd ? `${usd(data.capUsd)}${capped ? ' — 이번 달 도달(고급 두뇌 멈춤)' : ` · 남은 ${usd(Math.max(0, data.capUsd - m.usd))}`}` : '꺼짐'}
        </Text>
        <Body muted>정해 두면 이번 달 추정 사용료가 그 금액에 닿은 뒤로는 고급 두뇌를 쓰지 않고 기본 두뇌(아주 쌈)로만 답해요. 다음 달 1일(필리핀 시간)에 다시 풀려요.</Body>
        <Input value={capText} onChangeText={setCapText} placeholder="예: 30 (달러)" keyboardType="decimal-pad" />
        <Button label={data.capUsd ? '한도 바꾸기' : '한도 저장'} onPress={saveCap} disabled={!capText.trim()} />
        {data.capUsd ? <Button label="한도 끄기" variant="ghost" onPress={() => setCapUsd(null)} /> : null}
      </View>

      <Body muted>
        {first ? `이 폰에서 ${first}부터 적고 있어요. 그 전 사용분은 platform.claude.com → 사용량에서 보세요. ` : '다음 대화부터 적어요. '}
        공개 정가로 계산한 추정이라 콘솔 청구액과 조금 다를 수 있어요. 대화에서 &quot;이번 달 비용 얼마야?&quot;라고 물어도 알려 드려요. 말풍선을 꾹 누르면 &apos;이 답 비용&apos;도 볼 수 있어요.
      </Body>
    </Card>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  day: { width: 40, fontSize: 12 },
  track: { flex: 1, height: 10, borderRadius: 5, overflow: 'hidden' },
  amt: { width: 74, fontSize: 12, textAlign: 'right' },
});
