import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text } from 'react-native';

import { OCR_NOTE, OCR_TAG, looksGarbled } from '../lib/officeInbox';
import { findOriginal, type OriginalTarget } from '../lib/originalLookup';
import { useTheme } from '../lib/theme';

/**
 * 2026-12-10 #224·#229 - 답장 초안 위 회색 '상대 원문' 칸. quote가 있으면 그대로, 없고 target이 있으면 이 폰 기록·메일에서
 * 찾아 보여 준다(찾는 중 → 원문 또는 '원문 없음'). 길면 눌러서 접기/펼치기.
 * #271 - 사무실 PC 글자 인식으로 깨진 원문이면: target이 있으면 이 폰 기록에서 다시 찾아 깨지지 않은 쪽을 쓰고,
 * 그래도 깨져 있으면 표시는 떼고 '일부 틀릴 수 있음' 안내를 아래에 단다.
 */
export function OriginalQuote({ quote, target, label = '상대 원문' }: { quote?: string; target?: OriginalTarget; label?: string }) {
  const t = useTheme();
  const quoted = String(quote ?? '').trim();
  const quotedBad = !!quoted && (quoted.includes(OCR_TAG.trim()) || looksGarbled(quoted));
  const given = quotedBad && target ? '' : quoted;
  const key = !given && target ? `${target.kind}|${target.room ?? ''}|${target.to ?? ''}|${target.threadId ?? ''}` : '';
  // 찾은 결과는 그 대상(key)과 함께 둔다 — 대상이 바뀌면 다시 '찾는 중'.
  const [lookup, setLookup] = useState<{ key: string; text: string } | null>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!key || !target) return;
    let alive = true;
    findOriginal(target).then((q) => {
      if (alive) setLookup({ key, text: q });
    });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const looked = lookup?.key === key ? lookup.text : null;
  // 다시 찾은 것도 깨졌거나 없으면, 처음 받은 원문(깨진 것)이라도 보여 준다.
  const relooked = quotedBad && target && looked !== null && (!looked || looksGarbled(looked) || looked.includes(OCR_TAG.trim())) ? quoted : looked;
  const raw: string | null = given ? given : !key ? '' : relooked;
  const bad = !!raw && (raw.includes(OCR_TAG.trim()) || looksGarbled(raw));
  const found = raw === null ? null : raw.split(OCR_TAG.trim()).join('').replace(/^ +/gm, '');
  const text = found === null ? '원문 찾는 중…' : found || '원문 없음';
  const long = !!found && (found.split('\n').length > 2 || found.length > 90);
  return (
    <Pressable
      onPress={() => long && setOpen((v) => !v)}
      disabled={!long}
      accessibilityRole={long ? 'button' : undefined}
      accessibilityLabel={long ? `${label} ${open ? '접기' : '펼치기'}` : undefined}
      style={[styles.box, { borderColor: t.border, backgroundColor: t.bg }]}
    >
      <Text style={{ color: t.subtext, fontSize: 12, fontWeight: '700', fontFamily: t.font }}>
        {label}
        {long ? (open ? ' ▲' : ' ▼') : ''}
      </Text>
      <Text selectable style={{ color: t.subtext, fontSize: 13, lineHeight: 19, fontFamily: t.bodyFont }} numberOfLines={open ? undefined : 2}>
        {text}
      </Text>
      {bad ? <Text style={{ color: t.subtext, fontSize: 11, lineHeight: 16, fontFamily: t.bodyFont }}>⚠️ {OCR_NOTE}</Text> : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  box: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 8, gap: 2 },
});
