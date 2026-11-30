import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';

import { Button, Input } from './ui';
import { getNeverShare, setNeverShare } from '../lib/neverShare';
import { BUILTIN_NEVER_SHARE } from '../lib/sendCheck';
import { useTheme } from '../lib/theme';

/**
 * '고객에게 절대 안 보낼 것': 확인 카드가 보낼 글에서 이 말을 찾으면 빨간 경고를 띄우고 한 번 더 눌러야 보낸다
 * (대신 보내거나 아예 막지는 않음). 이 폰에만 저장. 기본 단어는 늘 함께 본다.
 */
export function NeverShareSection() {
  const t = useTheme();
  const [raw, setRaw] = useState('');
  const [saved, setSaved] = useState<string[]>([]);
  const [note, setNote] = useState('');

  useEffect(() => {
    getNeverShare()
      .then((l) => {
        setSaved(l);
        setRaw(l.join('\n'));
      })
      .catch(() => {});
  }, []);

  const save = async () => {
    try {
      const l = await setNeverShare(raw);
      setSaved(l);
      setRaw(l.join('\n'));
      setNote(l.length ? `저장했어요 (${l.length}개)` : '비웠어요 — 기본 단어만 봐요');
    } catch {
      setNote('저장하지 못했어요. 다시 눌러 주세요.');
    }
  };

  return (
    <View style={{ gap: 6, marginTop: 12 }}>
      <Text style={{ color: t.text, fontSize: 15, fontWeight: '700' }}>🔒 고객에게 절대 안 보낼 것</Text>
      <Text style={{ color: t.subtext, fontSize: 12, lineHeight: 18 }}>
        메일·카톡 확인 카드에서 이 말이 보이면 빨간 경고를 띄우고, [그래도 보내기]를 한 번 더 눌러야 보내져요. 한 줄에 하나씩(예: 콜로더 회사 이름, 내부 단가표 이름).
      </Text>
      <Text style={{ color: t.subtext, fontSize: 12 }}>늘 보는 기본 단어: {BUILTIN_NEVER_SHARE.join(', ')}</Text>
      <Input value={raw} onChangeText={setRaw} multiline placeholder="한 줄에 하나씩" style={{ minHeight: 70, textAlignVertical: 'top' }} />
      <Button label="저장" variant="ghost" onPress={save} disabled={raw.trim() === saved.join('\n')} />
      {!!note && <Text style={{ color: t.subtext, fontSize: 12 }}>{note}</Text>}
    </View>
  );
}
