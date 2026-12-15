import { useEffect, useState } from 'react';
import { Pressable, Switch, Text, View } from 'react-native';

import { incomingPost, runSongjang, setSongjang, songjangSettings, unclaimedList } from '../lib/songjangTask';
import { useTheme } from '../lib/theme';
import { Body, Card, Input, Title } from './ui';

const split = (v: string) => v.split(/[,\n]/).map((x) => x.trim()).filter(Boolean);

/** 설정 → 알림·자동 챙김(그리고 물류운영팀 화면): 송장방 박스 정리 켜기·방·답하는 사람·고객 코드 표·지금 확인. */
export function SongjangCard({ onChanged }: { onChanged?: () => void } = {}) {
  const t = useTheme();
  const [on, setOn] = useState(true);
  const [rooms, setRooms] = useState('');
  const [answerers, setAnswerers] = useState('');
  const [codes, setCodes] = useState('');
  const [left, setLeft] = useState(0);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    let alive = true;
    songjangSettings().then((s) => {
      if (!alive) return;
      setOn(s.on);
      setRooms(s.rooms.join(', '));
      setAnswerers(s.answerers.join(', '));
      setCodes(s.codes);
    });
    unclaimedList().then((l) => alive && setLeft(l.length));
    return () => {
      alive = false;
    };
  }, []);

  const toggle = (v: boolean) => {
    setOn(v);
    setNote('');
    setSongjang({ on: v })
      .then(() => onChanged?.())
      .catch(() => {});
  };
  const save = () => {
    setSongjang({ rooms: split(rooms), answerers: split(answerers), codes })
      .then(() => setNote('저장했어요.'))
      .catch(() => setNote('저장하지 못했어요.'));
  };

  const checkNow = () => {
    if (busy) return;
    setBusy(true);
    setNote('송장방을 확인하는 중…');
    runSongjang(incomingPost, { force: true })
      .then((r) => {
        if (!r) return setNote('꺼져 있어요.');
        setLeft(r.unclaimed);
        const bits = [
          r.cards ? `답 초안 ${r.cards}건을 대화에 올렸어요` : '',
          r.matched ? `주인 못 찾았던 박스 ${r.matched}건을 찾았어요` : '',
          r.skipped ? `이미 답이 나온 ${r.skipped}건은 건너뛰었어요` : '',
          r.closed ? `답이 나온 카드 ${r.closed}건을 닫아요` : '',
        ].filter(Boolean);
        setNote(bits.length ? `${bits.join(' · ')}.` : '지금은 답할 송장방 글이 없어요.');
      })
      .catch(() => setNote('확인하지 못했어요. 잠시 뒤 다시 눌러 주세요.'))
      .finally(() => setBusy(false));
  };

  const chip = [
    { borderWidth: 1, borderRadius: 16, paddingHorizontal: 14, paddingVertical: 8, borderColor: t.border, alignSelf: 'flex-start' as const },
    t.pixel && { borderRadius: 0, borderWidth: 2, borderColor: t.edge },
  ];

  return (
    <Card>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <View style={{ flex: 1 }}>
          <Title>📦 송장방 박스 정리</Title>
        </View>
        <Switch value={on} onValueChange={toggle} trackColor={{ true: t.accent }} accessibilityLabel="송장방 박스 정리" />
      </View>
      <Body muted>
        한국지사가 송장방에 &quot;어디 물건?&quot;·&quot;몇 차?&quot;를 묻거나 박스를 올리면, 어느 고객·지역·냉동/드라이/항공·몇 차인지 근거와 함께 답 초안을 올려요.
        라벨 코드(KF냉동 - 코드) → 송장번호 → 보내는 업체 → 고객방 발송 글 순서로 찾고, 근거가 약하면 &quot;확인 중이에요&quot;로 써요. [보내기]를 눌러야만 나가요(AI 사용료 없음).
      </Body>
      {left ? <Body muted>주인 못 찾은 박스 {left}개 — 고객이 고객방에 송장번호를 주면 다시 맞춰 카드를 올려요.</Body> : null}
      {on ? (
        <Pressable onPress={checkNow} accessibilityRole="button" style={chip} disabled={busy}>
          <Text style={{ color: t.text, fontFamily: t.bodyFont }}>지금 확인</Text>
        </Pressable>
      ) : null}
      {note ? <Body muted>{note}</Body> : null}
      <Pressable onPress={() => setOpen((v) => !v)} accessibilityRole="button" hitSlop={6}>
        <Text style={{ color: t.accent, fontSize: 13, fontFamily: t.bodyFont }}>{open ? '설정 접기 ‹' : '방·답하는 사람·고객 코드 설정 ›'}</Text>
      </Pressable>
      {open ? (
        <View style={{ gap: 6 }}>
          <Body muted>지켜볼 방(이름이 똑같은 방만, 쉼표로 구분)</Body>
          <Input value={rooms} onChangeText={setRooms} placeholder="송장방" />
          <Body muted>답하는 사람(이 사람이 뒤에 답하면 카드를 안 올리거나 닫아요). 사장님 카톡 이름도 넣어 두세요.</Body>
          <Input value={answerers} onChangeText={setAnswerers} placeholder="손팀장, 양대리" />
          <Body muted>고객 코드 표(줄마다 &apos;코드 = 고객 이름&apos;). 라벨에 코드만 적혀 있을 때 바로 그 고객으로 잡아요.</Body>
          <Input value={codes} onChangeText={setCodes} placeholder={'ABC = 고객 이름'} multiline style={{ minHeight: 80, textAlignVertical: 'top' }} />
          <Pressable onPress={save} accessibilityRole="button" style={chip}>
            <Text style={{ color: t.text, fontFamily: t.bodyFont }}>저장</Text>
          </Pressable>
        </View>
      ) : null}
    </Card>
  );
}
