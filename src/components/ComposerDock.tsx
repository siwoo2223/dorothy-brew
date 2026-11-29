import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import type { BottomTabBarProps } from 'expo-router/js-tabs';
import { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useKeyboardState } from 'react-native-keyboard-controller';

import { handOffToChat, type DraftHandoff } from '../lib/draftHandoff';
import { useStore } from '../lib/store';
import { useTheme } from '../lib/theme';
import { setVoiceHints, useVoiceInput, voiceInputAvailable } from '../lib/voice';
import { buildVoiceVocab, loadVoiceVocab, peopleNames } from '../lib/voiceVocab';

/** 이 화면들에서는 입력창을 띄우지 않는다(대화는 자기 입력창이 있고, 카메라·회의 녹음은 전체 화면). */
const NO_DOCK = new Set(['chat', 'camera', 'meeting']);
/** 누른 채 왼쪽으로 이만큼 밀면 듣기를 취소한다(대화 입력칸과 같은 값). */
const SLIDE_CANCEL_PX = 80;
/** 손잡이·입력칸을 위로 이만큼 밀면 대화가 열린다. */
const SWIPE_UP_PX = 28;

const tap = () => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});

/** 대화 화면을 연다. 넘길 게 있으면 우체통(draftHandoff)에 먼저 넣는다(대화 화면이 입력칸에만 넣는다). */
function openChat(h?: DraftHandoff) {
  if (h) handOffToChat(h);
  router.navigate('/chat');
}

const clock = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

/**
 * B 화면의 '아래 고정 입력창': 대화가 아닌 모든 화면 아래에 붙는다(탭 막대 자리를 대신 쓴다).
 * - 짧게 누르기: 대화가 열리고 키보드가 뜬다.
 * - 길게 누르기(0.4초): 그 자리에서 듣기 시작 → 손을 떼면 들은 말이 대화 입력칸에 들어간다(보내지 않음).
 *   누른 채 왼쪽으로 밀면 취소.
 * - 손잡이를 위로 밀거나 누르기: 대화가 열린다.
 * - ＋: 대화가 열리며 첨부 메뉴, 🎤: 대화가 열리며 받아쓰기.
 * 키보드가 다른 입력칸에 떠 있으면 숨는다. 대화 화면에서는 휴대폰 아래 버튼 높이만큼 빈칸만 둔다.
 */
export function ComposerDock({ state, insets }: BottomTabBarProps) {
  const t = useTheme();
  const { state: app } = useStore();
  const route = state.routes[state.index]?.name ?? '';
  const keyboard = useKeyboardState((k) => k.isVisible);
  const hidden = NO_DOCK.has(route) || keyboard;
  const [canListen] = useState(() => voiceInputAvailable());

  // 길게 눌러 말하기: holding = 손가락이 눌려 있음, ptt = 이 입력창이 시작한 듣기가 진행 중.
  const [holding, setHolding] = useState(false);
  const [ptt, setPtt] = useState(false);
  const holdRef = useRef(false);
  const startAt = useRef(0);
  const touch0 = useRef({ x: 0, y: 0 });
  const swiped = useRef(false);
  const [elapsed, setElapsed] = useState(0);
  // 마이크 오류(권한 등)는 잠깐만 보여 준다: 5초 지난 오류는 숨긴다(다음에 길게 누르면 다시 보임).
  const [staleErr, setStaleErr] = useState('');

  useEffect(() => {
    loadVoiceVocab().catch(() => {});
  }, []);

  const voice = useVoiceInput(
    (text, audioUri, mode) => {
      const said = text.trim();
      if (!mode || !said) return;
      // 들은 말은 대화 입력칸으로만 보낸다(보내기는 사장님이 ↑로).
      openChat({ text: said, audioUri: audioUri ?? null, fromVoice: true });
    },
    () => setPtt(false),
  );
  const listening = voice.state === 'listening';
  const active = ptt && (holding || listening);

  // 듣는 동안 0:06 같은 시간 표시를 갱신한다.
  useEffect(() => {
    if (!active) return;
    const id = setInterval(() => setElapsed(Date.now() - startAt.current), 500);
    return () => clearInterval(id);
  }, [active]);

  useEffect(() => {
    if (!voice.error) return;
    const err = voice.error;
    const id = setTimeout(() => setStaleErr(err), 5000);
    return () => clearTimeout(id);
  }, [voice.error]);
  const errShown = voice.error && voice.error !== staleErr ? voice.error : '';

  // 누르는 도중 입력창이 사라지면(다른 화면으로 넘어감·키보드) 손을 뗀 것으로 처리한다(듣기가 안 끝나는 것 방지).
  useEffect(() => {
    if (hidden && holdRef.current) {
      holdRef.current = false;
      setHolding(false);
      voice.pushEnd();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hidden]);

  const cancelHold = () => {
    if (!holdRef.current) return;
    holdRef.current = false;
    setHolding(false);
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => {});
    voice.cancel();
    setPtt(false);
  };

  const startHold = () => {
    if (swiped.current) return;
    if (!canListen) {
      openChat({ focus: true });
      return;
    }
    if (listening) return;
    tap();
    // 받아쓰기 힌트(배운 단어·이름·회사 용어)를 인식기에 알려 둔다(대화 화면과 같은 목록).
    setVoiceHints(buildVoiceVocab({ name: app.profile?.name, people: peopleNames(app.followups, app.todoCandidates) }));
    holdRef.current = true;
    startAt.current = Date.now();
    setElapsed(0);
    setStaleErr('');
    setHolding(true);
    setPtt(true);
    voice.pushStart();
  };

  if (route === 'camera' || route === 'meeting' || keyboard) return null;
  if (hidden) return <View style={{ height: insets.bottom, backgroundColor: t.bg }} />;

  const hint = errShown
    ? errShown
    : active && holding
      ? '🎙️ 듣고 있어요 · 손 떼면 대화 입력칸에 · ← 밀면 취소'
      : active
        ? '✍️ 받아쓰는 중…'
        : '';

  return (
    <View style={[styles.dock, { backgroundColor: t.bg, borderTopColor: t.border, paddingBottom: 8 + insets.bottom }]}>
      {/* 손잡이: 위로 밀거나 누르면 대화가 열린다. */}
      <View
        style={styles.grabZone}
        onStartShouldSetResponder={() => true}
        onResponderGrant={(e) => {
          touch0.current = { x: e.nativeEvent.pageX, y: e.nativeEvent.pageY };
          swiped.current = false;
        }}
        onResponderMove={(e) => {
          if (!swiped.current && e.nativeEvent.pageY - touch0.current.y < -SWIPE_UP_PX) {
            swiped.current = true;
            openChat();
          }
        }}
        onResponderRelease={() => {
          if (!swiped.current) openChat();
          swiped.current = false;
        }}
        accessibilityRole="button"
        accessibilityLabel="대화 열기"
      >
        <View style={[styles.grab, { backgroundColor: t.border }]} />
      </View>
      {!!hint && (
        <View style={styles.hintRow}>
          <Text numberOfLines={1} style={{ flex: 1, color: errShown ? t.danger : t.accent, fontSize: 12, fontWeight: '600' }}>
            {hint}
          </Text>
          {active && holding ? <Text style={{ color: t.subtext, fontSize: 12 }}>{clock(elapsed)}</Text> : null}
        </View>
      )}
      <View style={[styles.pill, { backgroundColor: t.card, borderColor: active ? t.accent : t.border }]}>
        <Pressable
          onPress={() => {
            tap();
            openChat({ attach: true });
          }}
          disabled={active}
          accessibilityLabel="첨부"
          style={[styles.round, { backgroundColor: t.bg, opacity: active ? 0.4 : 1 }]}
        >
          <Text style={{ fontSize: 22, color: t.text, marginTop: -2 }}>＋</Text>
        </Pressable>
        <Pressable
          style={styles.field}
          onPressIn={(e) => {
            touch0.current = { x: e.nativeEvent.pageX, y: e.nativeEvent.pageY };
            swiped.current = false;
          }}
          onPress={() => {
            if (swiped.current) return;
            openChat({ focus: true });
          }}
          onLongPress={startHold}
          delayLongPress={400}
          onTouchMove={(e) => {
            const dx = e.nativeEvent.pageX - touch0.current.x;
            const dy = e.nativeEvent.pageY - touch0.current.y;
            if (holdRef.current) {
              // 누른 채 왼쪽으로 밀면 취소(들은 말은 버림).
              if (dx < -SLIDE_CANCEL_PX) cancelHold();
              return;
            }
            // 아직 듣기 전에 위로 밀면 대화를 연다.
            if (!swiped.current && dy < -SWIPE_UP_PX * 1.5 && Math.abs(dy) > Math.abs(dx)) {
              swiped.current = true;
              openChat();
            }
          }}
          onPressOut={() => {
            if (!holdRef.current) return;
            holdRef.current = false;
            setHolding(false);
            voice.pushEnd();
          }}
          // 말하는 동안 손가락이 조금 움직여도 끊기지 않게. 왼쪽으로 크게 밀면 취소된다.
          pressRetentionOffset={{ top: 200, bottom: 120, left: 120, right: 120 }}
          accessibilityRole="button"
          accessibilityLabel={canListen ? '짧게 누르면 대화 입력, 길게 누르면 말하기' : '대화 입력'}
        >
          <Text numberOfLines={1} style={{ color: active && voice.transcript ? t.text : t.subtext, fontSize: 15 }}>
            {active
              ? voice.transcript || (holding ? '듣고 있어요…' : '받아쓰는 중…')
              : canListen
                ? '도로시에게 · 길게 누르면 말하기'
                : '도로시에게 메시지…'}
          </Text>
        </Pressable>
        {active ? (
          <Pressable
            onPress={() => {
              tap();
              holdRef.current = false;
              setHolding(false);
              voice.stopAny();
            }}
            accessibilityLabel="듣기 멈춤"
            style={[styles.round, { backgroundColor: t.danger }]}
          >
            <View style={{ width: 13, height: 13, borderRadius: 3, backgroundColor: '#fff' }} />
          </Pressable>
        ) : canListen ? (
          <Pressable
            onPress={() => {
              tap();
              // 대화가 열리며 바로 받아쓰기(말이 멈추면 저절로 끝나고, 들은 말은 입력칸에만 들어간다).
              router.navigate({ pathname: '/chat', params: { voice: '1' } });
            }}
            accessibilityLabel="받아쓰기"
            style={[styles.round, { backgroundColor: t.bg, borderWidth: StyleSheet.hairlineWidth, borderColor: t.border }]}
          >
            <Text style={{ fontSize: 18 }}>🎤</Text>
          </Pressable>
        ) : (
          <Pressable onPress={() => openChat({ focus: true })} accessibilityLabel="대화 열기" style={[styles.round, { backgroundColor: t.accent }]}>
            <Text style={{ color: t.accentText, fontSize: 18, fontWeight: '800', marginTop: -1 }}>↑</Text>
          </Pressable>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  dock: { borderTopWidth: StyleSheet.hairlineWidth, paddingHorizontal: 10 },
  grabZone: { height: 18, alignItems: 'center', justifyContent: 'center' },
  grab: { width: 38, height: 4, borderRadius: 2 },
  hintRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 8, paddingBottom: 6 },
  pill: { flexDirection: 'row', alignItems: 'center', gap: 6, borderWidth: StyleSheet.hairlineWidth, borderRadius: 28, paddingHorizontal: 6, paddingVertical: 5 },
  field: { flex: 1, minHeight: 42, justifyContent: 'center', paddingHorizontal: 6 },
  round: { width: 42, height: 42, borderRadius: 21, alignItems: 'center', justifyContent: 'center' },
});
