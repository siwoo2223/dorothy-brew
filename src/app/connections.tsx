import { router, useFocusEffect, useNavigation, type Href } from 'expo-router';
import { useCallback, useLayoutEffect, useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';

import { Body, Button, Card, Title } from '../components/ui';
import { aiCallEnabled } from '../lib/aiCall';
import { companyConfigured } from '../lib/company';
import * as google from '../lib/google';
import { inboxStatus } from '../lib/inbox';
import { openPhoneControlSettings, phoneControlEnabled, phoneControlSupported } from '../lib/phoneControl';
import { pcState } from '../lib/pcRemote';
import { readPriceWatches } from '../lib/priceWatch';
import { useTheme } from '../lib/theme';
import { getWpInfo } from '../lib/wordpress';

type Row = { icon: string; name: string; what: string; on: boolean | null; status: string; href?: Href; action?: string; onPress?: () => void; note?: string };

/**
 * 앱·서비스 연결(#245 ⑤): 도로시가 쓰는 연결을 한곳에서 본다. 켜기·끄기는 각 설정 화면에서 한다.
 * 쿠팡·트립닷컴처럼 전용 연결이 없는 서비스는 사무실 PC 브라우저로(단계마다 확인 카드) 한다고 정직하게 적는다.
 */
export default function ConnectionsScreen() {
  const t = useTheme();
  const navigation = useNavigation();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [loading, setLoading] = useState(false);

  useLayoutEffect(() => {
    navigation.setOptions({ title: '앱·서비스 연결' });
  }, [navigation]);

  const load = useCallback(async () => {
    setLoading(true);
    const company = companyConfigured();
    const [emails, inbox, pc, callOn, prices] = await Promise.all([
      google.connectedEmails().catch(() => [] as string[]),
      inboxStatus().catch(() => null),
      company ? pcState().catch(() => null) : Promise.resolve(null),
      aiCallEnabled().catch(() => false),
      readPriceWatches().catch(() => []),
    ]);
    const pcSeen = pc?.agent.lastSeenSec;
    const wpOn = await getWpInfo().then((i) => i.connected).catch(() => false);
    setRows([
      { icon: '🔵', name: '구글', what: 'Gmail·캘린더·드라이브', on: emails.length > 0, status: emails.length ? `계정 ${emails.length}개 연결` : '연결 안 됨', href: '/settings', action: '설정에서 연결' },
      { icon: '🏢', name: '회사 서버', what: '화물·미수금·감시·택배 조회', on: company, status: company ? '연결됨' : '연결 안 됨', href: '/settings', action: '설정에서 연결' },
      {
        icon: '💬',
        name: '휴대폰 알림 읽기',
        what: '카톡·바이버·문자 답장 초안',
        on: inbox ? inbox.messages : null,
        status: !inbox || !inbox.supported ? '이 기기에선 안 돼요' : inbox.messages ? '켜짐' : '꺼짐',
        href: '/settings',
        action: '설정에서 켜기',
      },
      {
        icon: '🖥️',
        name: '사무실 PC 원격',
        what: '쇼핑 주문·예약 대행(브라우저)',
        on: pc ? pc.enabled && !pc.stopped : company ? false : null,
        status: !company ? '회사 서버가 먼저 필요해요' : !pc ? '상태를 못 읽었어요' : pc.stopped ? '중지됨' : pc.enabled ? `켜짐${pcSeen != null ? ` · PC ${pcSeen < 120 ? '접속 중' : '최근 접속 없음'}` : ''}` : '꺼짐',
        href: '/pc',
        action: 'PC 원격 화면',
      },
      {
        icon: '📱',
        name: '휴대폰 화면 대신 조작',
        what: '쿠팡·라자다 같은 다른 앱을 도로시가 대신 보고 눌러 줌',
        on: phoneControlSupported() ? phoneControlEnabled() : null,
        status: !phoneControlSupported() ? '이 기기(빌드)에선 안 돼요' : phoneControlEnabled() ? '켜짐 — 누를 때마다 확인 카드' : '꺼짐',
        note: phoneControlSupported()
          ? '접근성 설정 → 설치된 앱 → ‘도로시 화면 대신 조작’을 켜면, 도로시가 다른 앱 화면의 글·버튼을 읽고 누르기·글 넣기·넘기기·앱 열기를 할 수 있어요. 무엇을 할지 대화의 확인 카드에 먼저 보여 드리고 [실행]을 눌러야만 한 동작씩 해요. 은행·결제·지갑·OTP 앱과 비밀번호 칸은 건드리지 않아요. 켜 두면 GCash·Maya가 열리지 않아 그 앱을 열 때 스스로 꺼져요(다시 켜야 해요).'
          : undefined,
        onPress: phoneControlSupported() ? openPhoneControlSettings : undefined,
        action: phoneControlSupported() ? (phoneControlEnabled() ? '접근성 설정 열기(끄기)' : '접근성 설정 열기(켜기)') : undefined,
      },
      { icon: '📞', name: '대신 전화', what: 'AI가 대신 통화(필리핀·한국 번호, 한국 1588 같은 대표번호는 안 됨)', on: callOn, status: callOn ? '켜짐 — 걸 때마다 확인 카드' : '꺼짐(보류·준비 중)', href: '/settings', action: '설정에서 켜기' },
      { icon: '📝', name: '워드프레스', what: '블로그 글을 확인 카드에서 눌러 홈페이지에 게시', on: wpOn, status: wpOn ? '연결됨 — 올릴 때마다 확인 카드' : '연결 안 됨', href: '/settings', action: '설정에서 연결' },
      { icon: '💸', name: '가격 감시', what: '숙소·항공·상품 가격 내려가면 알림', on: prices.length > 0, status: prices.length ? `${prices.length}개 감시 중` : '대화에서 "이 페이지 가격 내려가면 알려줘"' },
      { icon: '📦', name: '택배 조회', what: 'CJ대한통운·한진·롯데·로젠·우체국 배송 위치', on: company, status: company ? '사용 가능' : '회사 서버가 먼저 필요해요' },
      { icon: '🔎', name: '웹 검색', what: '최신 정보·시세 찾기', on: true, status: '항상 사용 가능' },
    ]);
    setLoading(false);
  }, []);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );

  return (
    <ScrollView contentContainerStyle={{ padding: 16, gap: 12 }} refreshControl={<RefreshControl refreshing={loading} onRefresh={load} />}>
      <Card>
        <Title>🔌 연결된 앱·서비스</Title>
        <Body muted>도로시가 대신 일할 때 쓰는 연결이에요. 켜기·끄기는 각 설정 화면에서 해요.</Body>
      </Card>
      {rows?.map((r) => (
        <Card key={r.name}>
          <View style={styles.row}>
            <Text style={styles.icon}>{r.icon}</Text>
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={{ color: t.text, fontSize: 15, fontWeight: '700' }}>{r.name}</Text>
              <Text style={{ color: t.subtext, fontSize: 12 }}>{r.what}</Text>
              <Text style={{ color: r.on ? t.accent : t.subtext, fontSize: 12, fontWeight: '600' }}>
                {r.on ? '● ' : '○ '}
                {r.status}
              </Text>
            </View>
          </View>
          {!!r.note && <Body muted>{r.note}</Body>}
          {!!r.onPress && !!r.action && <Button label={r.action} variant="ghost" onPress={r.onPress} />}
          {!r.onPress && !!r.href && !!r.action && <Button label={r.action} variant="ghost" onPress={() => router.navigate(r.href as Href)} />}
        </Card>
      ))}
      <Card>
        <Title>전용 연결이 없는 서비스</Title>
        <Body muted>
          쿠팡·네이버 쇼핑·다이소·트립닷컴·아고다·정부24·캐치테이블·요기요·통신사·항공사·보험사는 도로시 전용 연결이 없어요. 대신 사무실 PC 브라우저(또는 ‘휴대폰 화면 대신 조작’을 켠 이 휴대폰의 앱)에 사장님이 직접 로그인해 두시면, 도로시가 화면을 보며 한 동작씩 확인 카드를 띄워 진행해요. 쿠팡 주문 조회도 이렇게 화면을 보고 알려 드려요(조회만).
        </Body>
        <Body muted>비밀번호·OTP·인증번호는 도로시가 입력하지 않고, 결제·예약 확정 직전에는 항목·금액을 보여 드린 뒤 사장님이 눌러야만 진행해요.</Body>
      </Card>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  icon: { fontSize: 24 },
});
