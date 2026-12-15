import { router } from 'expo-router';
import { Linking, Pressable, Text, View } from 'react-native';

import { CONFIDENCE_LABEL, type SongjangInfo } from '../lib/songjang';
import { useTheme } from '../lib/theme';

/**
 * 송장방 답장 초안 위에 붙는 근거 칸(2026-12-15): 확실도 · 근거(출처·날짜·글 조각) · 후보(누르면 초안이 그 고객 답으로 바뀜) ·
 * 송장번호(조회) · 보내는 업체(연락처가 글에 있을 때만 물어볼 문자). 보내기는 아래 확인 카드의 [보내기]로만.
 */
export function SongjangEvidence({ info, text, onPick }: { info: SongjangInfo; text: string; onPick: (draft: string) => void }) {
  const t = useTheme();
  const tone = info.confidence === 'high' ? t.accent : info.confidence === 'mid' ? '#C77700' : t.subtext;
  const chip = (active: boolean) => [
    { borderWidth: 1, borderRadius: 14, paddingHorizontal: 10, paddingVertical: 6, borderColor: active ? t.accent : t.border, backgroundColor: active ? t.accentSoft : 'transparent' },
    t.pixel && { borderRadius: 0, borderWidth: 2 },
  ];
  const small = { color: t.subtext, fontSize: 12, fontFamily: t.bodyFont, lineHeight: 17 };
  return (
    <View style={{ gap: 6, paddingHorizontal: 4, marginBottom: 4 }}>
      <Text style={{ color: tone, fontSize: 13, fontWeight: '800', fontFamily: t.bodyFont }}>
        {info.confidence === 'high' ? '✅' : info.confidence === 'mid' ? '🟡' : '⚪'} 확실도: {CONFIDENCE_LABEL[info.confidence]}
        {info.confidence !== 'high' ? ' — 스티커 전에 확인해 주세요' : ''}
      </Text>
      {info.evidence.length ? (
        <View style={{ gap: 2 }}>
          {info.evidence.map((e, i) => (
            <Text key={i} style={small}>
              · {e.src}
              {e.when ? ` ${e.when}` : ''}
              {e.where ? ` · ${e.where}` : ''}: {e.quote}
            </Text>
          ))}
        </View>
      ) : (
        <Text style={small}>· 맞는 근거를 못 찾았어요(라벨 코드·송장번호·업체·고객방 발송 글 모두 확인).</Text>
      )}
      {info.photos ? <Text style={small}>📷 사진만 올라옴 {info.photos}장 — 직접 확인해 주세요.</Text> : null}
      {info.candidates.length ? (
        <View style={{ gap: 4 }}>
          <Text style={small}>후보를 누르면 답이 그 고객으로 바뀌어요:</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
            {info.candidates.map((c) => (
              <Pressable key={c.name} onPress={() => onPick(c.draft)} accessibilityRole="button" accessibilityLabel={`${c.name}으로 답 바꾸기`} style={chip(text === c.draft)}>
                <Text style={{ color: t.text, fontSize: 13, fontFamily: t.bodyFont }}>
                  {c.name} <Text style={{ color: t.subtext, fontSize: 11 }}>({c.why})</Text>
                </Text>
              </Pressable>
            ))}
          </View>
        </View>
      ) : null}
      {info.tracking.map((tr) => (
        <Pressable
          key={tr.no}
          accessibilityRole="link"
          hitSlop={6}
          onPress={() => (tr.url ? Linking.openURL(tr.url).catch(() => {}) : router.navigate({ pathname: '/chat', params: { ask: `택배 송장번호 ${tr.no} 조회해 줘` } }))}
        >
          <Text style={{ color: t.accent, fontSize: 13, fontFamily: t.bodyFont }}>
            🚚 송장번호 {tr.no}
            {tr.carrier ? ` (${tr.carrier})` : ''} — 배송 조회 ›
          </Text>
        </Pressable>
      ))}
      {info.sender ? (
        <View style={{ gap: 2 }}>
          <Text style={small}>
            🏷️ 보내는 업체: {info.sender.name}
            {info.sender.phone ? ` · ${info.sender.phone}` : ' · 연락처는 글에 없어요'}
          </Text>
          {info.sender.phone && info.sender.ask ? (
            <Pressable
              accessibilityRole="button"
              hitSlop={6}
              onPress={() => Linking.openURL(`sms:${info.sender!.phone!.replace(/[^\d+]/g, '')}?body=${encodeURIComponent(info.sender!.ask!)}`).catch(() => {})}
            >
              <Text style={{ color: t.accent, fontSize: 13, fontFamily: t.bodyFont }}>✉️ 업체에 어느 화주 것인지 묻는 문자 쓰기(문자 앱에서 보내기) ›</Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}
