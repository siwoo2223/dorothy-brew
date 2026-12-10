import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Body, Button, Card, Input, Title } from './ui';
import { inboxSupported } from '../lib/inbox';
import { useTheme } from '../lib/theme';
import { readAdRooms, saveAdRooms } from '../lib/waitingTask';

/**
 * 2026-12-10 #222 - "광고방 제외 목록": 여기 적은 방(이름 일부)은 회신 대기·'도로시가 확인했어요' 요약·답장 초안에서 뺀다.
 * 이름에 '%'·'월,목 1회' 같은 광고 표기가 있거나 사진·프로필만 반복 전달된 방은 적지 않아도 저절로 빠진다.
 * 이 폰에만 저장(방 이름만, 메시지 원문은 저장하지 않음).
 */
export function AdRoomCard() {
  const t = useTheme();
  const [rooms, setRooms] = useState<string[]>([]);
  const [input, setInput] = useState('');

  useEffect(() => {
    readAdRooms().then(setRooms).catch(() => {});
  }, []);

  if (!inboxSupported()) return null;

  const save = (next: string[]) => saveAdRooms(next).then(setRooms).catch(() => {});
  const add = (r: string) => {
    const v = r.trim();
    if (v && !rooms.includes(v)) save([...rooms, v]);
    setInput('');
  };
  const remove = (r: string) => save(rooms.filter((x) => x !== r));

  return (
    <Card>
      <Title>🚫 광고방 제외 목록</Title>
      <Body muted>
        여기 적은 방은 회신 대기·&apos;도로시가 확인했어요&apos;·답장 초안에서 빠져요. 방 이름에 &apos;%&apos;나 &apos;월,목 1회&apos; 같은 광고 표기가 있거나 사진·프로필만 반복해서 온 방은 적지 않아도 저절로 빠져요.
      </Body>

      <View style={styles.wrap}>
        {rooms.length === 0 ? (
          <Body muted>아직 직접 넣은 방이 없어요.</Body>
        ) : (
          rooms.map((r) => (
            <Pressable key={r} onPress={() => remove(r)} style={[styles.chip, { backgroundColor: t.accentSoft, borderColor: t.accent }]}>
              <Text style={{ color: t.accent, fontWeight: '700' }}>{r}</Text>
              <Text style={{ color: t.accent, fontWeight: '700' }}> ✕</Text>
            </Pressable>
          ))
        )}
      </View>

      <Input value={input} onChangeText={setInput} placeholder="방 이름(일부) 입력 후 추가" autoCapitalize="none" onSubmitEditing={() => add(input)} />
      <Button label="방 추가" variant="ghost" onPress={() => add(input)} disabled={!input.trim()} />
      <Body muted>방 이름을 누르면 목록에서 빠져요. 이미 올라온 초안은 그대로 두고, 다음 확인부터 적용돼요.</Body>
    </Card>
  );
}

const styles = StyleSheet.create({
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 7 },
});
