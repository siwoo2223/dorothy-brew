import { useEffect, useState } from 'react';
import { Pressable, Switch, Text, View } from 'react-native';

import { MEET_LEAD_OPTIONS } from '../lib/meetingBrief';
import { armMeetingBriefs, meetingBriefSettings, setMeetingBriefSettings } from '../lib/meetingBriefStore';
import { useStore } from '../lib/store';
import { useTheme } from '../lib/theme';
import { Body, Card, Title } from './ui';

/** 설정 → 알림·자동 챙김: 약속 전 브리핑 켜기·몇 분 전. 지금 예약된 브리핑 수도 보여 준다. */
export function MeetingBriefCard() {
  const t = useTheme();
  const { state } = useStore();
  const [on, setOn] = useState(true);
  const [lead, setLead] = useState<number>(15);
  const [count, setCount] = useState<number | null>(null);

  useEffect(() => {
    let alive = true;
    meetingBriefSettings().then((s) => {
      if (!alive) return;
      setOn(s.on);
      setLead(s.lead);
    });
    armMeetingBriefs({ followups: state.followups, tasks: state.tasks }).then((n) => alive && setCount(n));
    return () => {
      alive = false;
    };
    // 화면을 열 때 한 번만(그 뒤 변화는 MeetingBriefSync가 맞춘다).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const apply = (next: { on?: boolean; lead?: number }) => {
    if (next.on !== undefined) setOn(next.on);
    if (next.lead !== undefined) setLead(next.lead);
    setCount(null);
    setMeetingBriefSettings(next).then(() => armMeetingBriefs({ followups: state.followups, tasks: state.tasks }).then(setCount));
  };

  return (
    <Card>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <View style={{ flex: 1 }}>
          <Title>📅 약속 전 브리핑</Title>
        </View>
        <Switch value={on} onValueChange={(v) => apply({ on: v })} trackColor={{ true: t.accent }} accessibilityLabel="약속 전 브리핑" />
      </View>
      <Body muted>
        구글 캘린더 약속 전에, 그 사람과 아직 열린 일(회신할 것·받을 것·미수·지난 통화·최근 메시지)을 알림으로 알려 드려요. 알림을 누르면 도로시가
        미팅에서 꺼낼 말까지 정리해요. 챙길 게 없는 약속은 조용히 넘어가요.
      </Body>
      {on ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
          {MEET_LEAD_OPTIONS.map((m) => {
            const active = lead === m;
            return (
              <Pressable
                key={m}
                onPress={() => apply({ lead: m })}
                accessibilityRole="radio"
                accessibilityState={{ selected: active }}
                style={[
                  { borderWidth: 1, borderRadius: 16, paddingHorizontal: 14, paddingVertical: 8, borderColor: active ? t.accent : t.border, backgroundColor: active ? t.accent : 'transparent' },
                  t.pixel && { borderRadius: 0, borderWidth: 2, borderColor: active ? t.accent : t.edge },
                ]}
              >
                <Text style={{ color: active ? t.accentText : t.text, fontFamily: t.bodyFont }}>{m}분 전</Text>
              </Pressable>
            );
          })}
        </View>
      ) : null}
      {on ? <Body muted>{count == null ? '일정 확인하는 중…' : count > 0 ? `앞으로 36시간 안에 브리핑 ${count}개가 예약돼 있어요.` : '지금은 브리핑할 약속이 없어요(구글 캘린더 연결이 필요해요).'}</Body> : null}
    </Card>
  );
}
