import {
  AudioQuality,
  IOSOutputFormat,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  useAudioRecorder,
  type RecordingOptions,
  type RecordingStatus,
} from 'expo-audio';
import * as Haptics from 'expo-haptics';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, BackHandler, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import * as FileSystem from 'expo-file-system/legacy';

import { companyConfigured } from '../lib/company';
import { logError } from '../lib/errorLog';
import { geminiConfigured } from '../lib/gemini';
import { formatManila } from '../lib/manilaTime';
import { processMeeting } from '../lib/meetingAi';
import {
  ackConsent,
  adoptAudio,
  audioExists,
  consentAcked,
  markRecording,
  putMeeting,
  readInterruptedRecording,
  setRecordingActive,
  type Meeting,
} from '../lib/meetings';
import { clock, durationLabel, estimateDurationSec, toManilaIso } from '../lib/meetingText';
import { ensureNotificationPermission } from '../lib/notifications';
import { useStore } from '../lib/store';
import { useTheme } from '../lib/theme';
import { holdMicForRecording } from '../lib/voice';

/**
 * 🎙️ 회의 녹음(전체 화면). 큰 시계·소리 크기 막대·일시정지/계속·끝내기. 녹음 중에는 화면이 꺼지지 않게 하고,
 * 알림 권한이 있으면(안드로이드) 화면을 꺼도 '녹음 중' 알림과 함께 계속 녹음한다(expo-audio 백그라운드 녹음).
 * 끝내면 제목(선택)을 묻고 저장한 뒤 정리(meetingAi.ts)를 시작해 회의 기록 화면으로 간다.
 * 녹음 파일은 AAC(ADTS)라 앱이 도중에 꺼져도 그때까지가 남고, 다음에 이 화면에서 살릴 수 있다.
 */

/** 말소리엔 16kHz·모노·32kbps면 충분하다(1시간 ≈ 14MB). Gemini도 16kHz로 줄여 듣는다. */
const BIT_RATE = 32000;
const OPTIONS: RecordingOptions = {
  extension: '.aac',
  sampleRate: 16000,
  numberOfChannels: 1,
  bitRate: BIT_RATE,
  isMeteringEnabled: true,
  // 캐시가 아니라 앱 문서 폴더에(녹음 도중 시스템이 지우지 않게).
  directory: 'document',
  android: { outputFormat: 'aac_adts', audioEncoder: 'aac' },
  ios: { extension: '.m4a', outputFormat: IOSOutputFormat.MPEG4AAC, audioQuality: AudioQuality.MEDIUM },
  web: { mimeType: 'audio/webm', bitsPerSecond: BIT_RATE },
};
/** 너무 긴 녹음은 정리가 실패하기 쉬워 4시간에서 스스로 끝내고 저장한다. */
const MAX_MS = 4 * 3600_000;
const BARS = 28;
const KEEP_TAG = 'meeting';

type Phase = 'idle' | 'starting' | 'recording' | 'paused' | 'naming' | 'saving';
type Session = { uri: string; startedAtMs: number; durationMs: number; note?: string };
type Interrupted = { uri: string; startedAt: string; bytes: number; bitRate: number };

const CONSENT_TEXT =
  '필리핀에서는 대화를 녹음할 때 참석자 모두의 동의가 필요할 수 있어요(도청 방지법 RA 4200). ' +
  '녹음을 시작하기 전에 참석자에게 녹음한다고 알리고 괜찮은지 물어봐 주세요. 한국 등 다른 나라 규칙은 또 다를 수 있어요.\n' +
  '(법률 자문은 아니에요. 정확한 건 변호사에게 확인해 주세요.)';

const tap = () => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});

function resetAudioMode() {
  setAudioModeAsync({ playsInSilentMode: true, interruptionMode: 'duckOthers', allowsRecording: false, allowsBackgroundRecording: false }).catch(() => {});
}

export default function MeetingScreen() {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const { getState } = useStore();

  const [consent, setConsent] = useState<'unknown' | 'need' | 'ok'>('unknown');
  const [phase, setPhaseState] = useState<Phase>('idle');
  const phaseRef = useRef<Phase>('idle');
  const setPhase = useCallback((p: Phase) => {
    phaseRef.current = p;
    setPhaseState(p);
  }, []);
  const [elapsed, setElapsed] = useState(0);
  const [levels, setLevels] = useState<number[]>(() => Array(BARS).fill(0));
  const [liveRecording, setLiveRecording] = useState(true);
  const [background, setBackground] = useState(false);
  const [title, setTitle] = useState('');
  /** 제목을 묻는 창에 보일 녹음 길이(초). */
  const [namedSec, setNamedSec] = useState(0);
  const [interrupted, setInterrupted] = useState<Interrupted | null>(null);
  const session = useRef<Session | null>(null);
  /** 우리가 끝내는 중인지(알림줄 '멈춤'·오류로 밖에서 끝난 것과 구분). */
  const stopping = useRef(false);

  // useAudioRecorder는 처음 받은 듣는 함수를 계속 쓴다: 최신 처리는 ref로 부른다.
  const onStatusRef = useRef<(s: RecordingStatus) => void>(() => {});
  const recorder = useAudioRecorder(OPTIONS, (s) => onStatusRef.current(s));

  useEffect(() => {
    consentAcked().then((ok) => setConsent(ok ? 'ok' : 'need'));
  }, []);

  // 정리할 수단이 없으면 녹음 전에 알려 둔다(녹음 자체는 키 없이도 저장된다).
  const [engineHint, setEngineHint] = useState('');
  useFocusEffect(
    useCallback(() => {
      let alive = true;
      geminiConfigured()
        .catch(() => false)
        .then((has) => {
          if (!alive) return;
          setEngineHint(
            has
              ? ''
              : companyConfigured()
                ? 'Gemini 키가 없어서 지금은 20분 안쪽 녹음만 회사 서버로 정리돼요. 긴 회의는 설정 → 통화 녹음 백업에서 Gemini 무료 키를 넣어 주세요.'
                : '녹음을 정리하려면 Gemini 무료 키가 필요해요(설정 → 통화 녹음 백업). 녹음은 키 없이도 저장되고, 키를 넣은 뒤 정리할 수 있어요.',
          );
        });
      return () => {
        alive = false;
      };
    }, []),
  );

  // 지난번에 저장하지 못하고 끝난 녹음이 있으면 살릴 수 있게(이 화면이 쉬고 있을 때만 본다).
  useFocusEffect(
    useCallback(() => {
      if (phaseRef.current !== 'idle') return;
      let alive = true;
      readInterruptedRecording().then((r) => {
        if (alive) setInterrupted(r);
      });
      return () => {
        alive = false;
      };
    }, []),
  );

  /** 녹음이 끝난 뒤(우리가 끝냈든 밖에서 끝났든): 화면 켜 두기·마이크 양보를 풀고 제목을 묻는다. */
  const afterStop = useCallback(
    async (note?: string) => {
      void Promise.resolve(deactivateKeepAwake(KEEP_TAG)).catch(() => {});
      holdMicForRecording(false);
      setRecordingActive(false);
      resetAudioMode();
      const s = session.current;
      let bytes = 0;
      if (s && (await audioExists(s.uri))) {
        try {
          const info = await FileSystem.getInfoAsync(s.uri);
          bytes = info.exists && 'size' in info ? (info.size ?? 0) : 0;
        } catch {
          bytes = 0;
        }
      }
      if (!s || bytes < 2048) {
        // 너무 짧거나(1초 안쪽) 파일이 없다: 살릴 게 없다.
        if (s) await FileSystem.deleteAsync(s.uri, { idempotent: true }).catch(() => {});
        await markRecording(null);
        session.current = null;
        setPhase('idle');
        Alert.alert('녹음이 저장되지 않았어요', '녹음이 너무 짧거나 마이크가 막혀 있었어요. 다시 눌러 녹음해 주세요.');
        return;
      }
      if (!s.durationMs) s.durationMs = estimateDurationSec(bytes, BIT_RATE) * 1000;
      s.note = note;
      setTitle('');
      setNamedSec(s.durationMs / 1000);
      setPhase('naming');
    },
    [setPhase],
  );

  // 알림줄의 'Stop'·녹음 오류·저장 공간 부족으로 밖에서 끝났을 때: 그때까지 녹음한 걸 살린다.
  const onStatus = useCallback(
    (st: RecordingStatus) => {
      if (!st.isFinished || stopping.current) return;
      if (phaseRef.current !== 'recording' && phaseRef.current !== 'paused') return;
      stopping.current = true;
      if (st.hasError && st.error) logError('meeting.recorder', st.error);
      void afterStop(st.hasError ? '녹음이 중간에 멈췄어요. 그때까지 녹음한 것만 저장돼요.' : undefined);
    },
    [afterStop],
  );
  useEffect(() => {
    onStatusRef.current = onStatus;
  }, [onStatus]);

  /** 녹음을 준비한다. bg = 화면을 꺼도 계속(안드로이드는 '녹음 중' 알림이 뜬다). */
  const prepare = useCallback(
    async (bg: boolean): Promise<boolean> => {
      try {
        await setAudioModeAsync({ playsInSilentMode: true, interruptionMode: 'duckOthers', allowsRecording: true, allowsBackgroundRecording: bg });
        await recorder.prepareToRecordAsync();
        recorder.record();
        return true;
      } catch (e) {
        logError(`meeting.prepare${bg ? '.bg' : ''}`, e);
        // 준비까지만 되고 시작이 실패했으면 정리해 둔다(다시 준비할 수 있게).
        await recorder.stop().catch(() => {});
        return false;
      }
    },
    [recorder],
  );

  const finish = useCallback(async () => {
    if (phaseRef.current !== 'recording' && phaseRef.current !== 'paused') return;
    stopping.current = true;
    setPhase('saving');
    const s = session.current;
    try {
      const st = recorder.getStatus();
      if (s) s.durationMs = Math.max(s.durationMs, st.durationMillis || 0);
    } catch {
      // 길이는 마지막으로 본 값
    }
    try {
      await recorder.stop();
    } catch (e) {
      logError('meeting.stop', e);
    }
    await afterStop();
  }, [recorder, afterStop, setPhase]);

  const start = useCallback(async () => {
    if (phaseRef.current !== 'idle') return;
    tap();
    setPhase('starting');
    stopping.current = false;
    try {
      const perm = await requestRecordingPermissionsAsync();
      if (!perm.granted) {
        setPhase('idle');
        Alert.alert('마이크 권한이 필요해요', '휴대폰 설정 → 애플리케이션 → 도로시 → 권한에서 마이크를 허용해 주세요.');
        return;
      }
      // 화면을 꺼도 녹음이 이어지려면 '녹음 중' 알림을 띄울 수 있어야 한다(안드로이드 13+는 알림 권한).
      let bg = Platform.OS === 'ios' || (Platform.OS === 'android' && (await ensureNotificationPermission().catch(() => false)));
      holdMicForRecording(true); // 대기 모드·받아쓰기가 마이크를 같이 쓰지 않게
      let ok = await prepare(bg);
      if (!ok && bg) {
        bg = false; // 백그라운드 녹음이 안 되는 폰·빌드: 화면을 켜 둔 채로 녹음한다
        ok = await prepare(false);
      }
      if (!ok) throw new Error('녹음을 시작하지 못했어요. 다른 앱이 마이크를 쓰고 있지 않은지 확인하고 다시 눌러 주세요.');
      const startedAtMs = Date.now();
      const uri = recorder.uri ?? '';
      session.current = { uri, startedAtMs, durationMs: 0 };
      if (uri) await markRecording({ uri, startedAt: toManilaIso(startedAtMs), bitRate: BIT_RATE });
      setRecordingActive(true);
      activateKeepAwakeAsync(KEEP_TAG).catch(() => {});
      setBackground(bg);
      setElapsed(0);
      setLevels(Array(BARS).fill(0));
      setInterrupted(null);
      setPhase('recording');
    } catch (e) {
      holdMicForRecording(false);
      setRecordingActive(false);
      resetAudioMode();
      setPhase('idle');
      Alert.alert('녹음을 시작하지 못했어요', e instanceof Error ? e.message : String(e));
    }
  }, [prepare, recorder, setPhase]);

  // 녹음하는 동안만 시계·소리 크기를 읽는다(쉬는 동안엔 돌지 않게).
  useEffect(() => {
    if (phase !== 'recording' && phase !== 'paused') return;
    const id = setInterval(() => {
      let st;
      try {
        st = recorder.getStatus();
      } catch {
        return;
      }
      const s = session.current;
      if (s) s.durationMs = Math.max(s.durationMs, st.durationMillis || 0);
      const ms = s?.durationMs ?? 0;
      setElapsed(ms);
      setLiveRecording(!!st.isRecording);
      const db = typeof st.metering === 'number' ? st.metering : -160;
      const lv = st.isRecording ? Math.max(0.04, Math.min(1, (db + 55) / 50)) : 0;
      setLevels((prev) => [...prev.slice(1), lv]);
      if (ms >= MAX_MS && phaseRef.current === 'recording') void finish();
    }, 160);
    return () => clearInterval(id);
  }, [phase, recorder, finish]);

  // 화면이 사라지면(앱 구성 바뀜 등) 붙잡고 있던 것을 푼다. 녹음 파일은 남아 다음에 살릴 수 있다.
  useEffect(
    () => () => {
      if (phaseRef.current === 'recording' || phaseRef.current === 'paused') {
        void Promise.resolve(deactivateKeepAwake(KEEP_TAG)).catch(() => {});
        holdMicForRecording(false);
        setRecordingActive(false);
      }
    },
    [],
  );

  const pause = () => {
    tap();
    try {
      recorder.pause();
      setPhase('paused');
    } catch (e) {
      logError('meeting.pause', e);
    }
  };
  const resume = () => {
    tap();
    try {
      recorder.record();
      setPhase('recording');
    } catch (e) {
      logError('meeting.resume', e);
      Alert.alert('다시 시작하지 못했어요', '■ 끝내기를 눌러 지금까지 녹음한 것을 저장해 주세요.');
    }
  };

  const askFinish = () => {
    Alert.alert('녹음을 끝낼까요?', '끝내면 제목을 묻고 저장한 뒤 정리를 시작해요.', [
      { text: '계속 녹음', style: 'cancel' },
      { text: '끝내기', onPress: () => void finish() },
    ]);
  };

  const save = async (name: string) => {
    const s = session.current;
    if (!s || phaseRef.current !== 'naming') return;
    setPhase('saving');
    const id = `m${s.startedAtMs.toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    const startedAt = toManilaIso(s.startedAtMs);
    const moved = await adoptAudio(s.uri, id);
    // 옮긴 자리로 표시도 바꿔 둔다(저장 직전에 앱이 꺼져도 살릴 수 있게).
    await markRecording({ uri: moved.uri, startedAt, bitRate: BIT_RATE });
    s.uri = moved.uri;
    const durationSec = Math.round(s.durationMs / 1000) || estimateDurationSec(moved.bytes, BIT_RATE);
    const meeting: Meeting = {
      id,
      title: name.trim().slice(0, 80),
      startedAt,
      durationSec,
      audioUri: moved.uri,
      audioBytes: moved.bytes,
      status: 'processing',
      stage: '준비 중',
      recNote: s.note,
      updatedAt: new Date().toISOString(),
    };
    if (!(await putMeeting(meeting).catch(() => false))) {
      setPhase('naming');
      Alert.alert('저장하지 못했어요', '휴대폰 저장 공간을 확인하고 다시 눌러 주세요. 녹음 파일은 그대로 있어요.');
      return;
    }
    await markRecording(null);
    session.current = null;
    void processMeeting(id, getState());
    setPhase('idle');
    setElapsed(0);
    router.navigate({ pathname: '/meetings', params: { id } });
  };

  const discard = () => {
    Alert.alert('녹음을 버릴까요?', '버린 녹음은 되살릴 수 없어요.', [
      { text: '취소', style: 'cancel' },
      {
        text: '버리기',
        style: 'destructive',
        onPress: async () => {
          const s = session.current;
          if (s) await FileSystem.deleteAsync(s.uri, { idempotent: true }).catch(() => {});
          await markRecording(null);
          session.current = null;
          setPhase('idle');
          setElapsed(0);
        },
      },
    ]);
  };

  /** 지난번에 끊긴 녹음을 살린다: 제목을 묻고 평소처럼 저장·정리. */
  const recover = (r: Interrupted) => {
    const at = Date.parse(r.startedAt);
    session.current = {
      uri: r.uri,
      startedAtMs: Number.isNaN(at) ? Date.now() : at,
      durationMs: estimateDurationSec(r.bytes, r.bitRate) * 1000,
      note: '녹음이 중간에 끊겨 그때까지 녹음된 것만 있어요(길이는 어림값).',
    };
    setInterrupted(null);
    setTitle('');
    setNamedSec(estimateDurationSec(r.bytes, r.bitRate));
    setPhase('naming');
  };
  const dropInterrupted = (r: Interrupted) => {
    Alert.alert('끊긴 녹음을 버릴까요?', '버린 녹음은 되살릴 수 없어요.', [
      { text: '취소', style: 'cancel' },
      {
        text: '버리기',
        style: 'destructive',
        onPress: async () => {
          await FileSystem.deleteAsync(r.uri, { idempotent: true }).catch(() => {});
          await markRecording(null);
          setInterrupted(null);
        },
      },
    ]);
  };

  const close = () => {
    if (router.canGoBack()) router.back();
    else router.navigate('/');
  };

  // 안드로이드 뒤로 가기: 녹음 중이면 바로 나가지 않고 물어본다.
  useFocusEffect(
    useCallback(() => {
      const sub = BackHandler.addEventListener('hardwareBackPress', () => {
        const p = phaseRef.current;
        if (p === 'recording' || p === 'paused') {
          Alert.alert('녹음 중이에요', '녹음을 끝내고 저장할까요?', [
            { text: '계속 녹음', style: 'cancel' },
            { text: '끝내고 저장', onPress: () => void finish() },
          ]);
          return true;
        }
        return p === 'starting' || p === 'saving' || p === 'naming';
      });
      return () => sub.remove();
    }, [finish]),
  );

  const recording = phase === 'recording' || phase === 'paused';
  const sec = elapsed / 1000;
  const statusLine =
    phase === 'starting'
      ? '마이크 준비 중…'
      : phase === 'saving'
        ? '저장하는 중…'
        : phase === 'paused'
          ? '❚❚ 일시정지'
          : phase === 'recording'
            ? liveRecording
              ? '● 녹음 중'
              : '● 녹음이 잠시 멈췄어요 — 이 화면을 켜 두면 이어져요'
            : '회의·미팅·통화 옆 대화를 녹음해요';
  const tip = recording
    ? background
      ? '화면을 꺼도 녹음은 계속돼요(알림줄에 녹음 표시). 다 끝나면 ■를 누르세요.'
      : '녹음 중에는 화면을 켜 두세요. 다른 앱으로 가면 녹음이 잠시 멈춰요.'
    : '휴대폰을 테이블 가운데에 두면 잘 들려요. 끝나면 도로시가 받아쓰고 결정 사항·할 일을 정리해요.';

  return (
    <View style={[styles.root, { backgroundColor: t.bg, paddingTop: insets.top + 6, paddingBottom: Math.max(insets.bottom, 12) }]}>
      <View style={styles.top}>
        <Pressable
          onPress={recording ? askFinish : close}
          disabled={phase === 'starting' || phase === 'saving'}
          hitSlop={10}
          accessibilityLabel={recording ? '녹음 끝내기' : '닫기'}
          style={[styles.topBtn, { borderColor: t.border }]}
        >
          <Text style={{ color: t.text, fontSize: 16, fontWeight: '800' }}>✕</Text>
        </Pressable>
        <Text style={{ color: t.text, fontSize: 17, fontWeight: '800', flex: 1, textAlign: 'center' }}>🎙️ 회의 녹음</Text>
        <Pressable
          onPress={() => router.navigate('/meetings')}
          disabled={recording || phase === 'starting' || phase === 'saving'}
          hitSlop={10}
          accessibilityLabel="회의 기록 보기"
          style={[styles.topBtn, { borderColor: t.border, width: undefined, paddingHorizontal: 12, opacity: recording ? 0.35 : 1 }]}
        >
          <Text style={{ color: t.text, fontSize: 13, fontWeight: '700' }}>기록</Text>
        </Pressable>
      </View>

      <ScrollView contentContainerStyle={styles.body} bounces={false}>
        {consent === 'need' ? (
          <View style={[styles.card, { backgroundColor: t.card, borderColor: t.border }]}>
            <Text style={{ color: t.text, fontSize: 17, fontWeight: '800' }}>녹음 전에 알려 주세요</Text>
            <Text style={{ color: t.text, fontSize: 15, lineHeight: 22 }}>{CONSENT_TEXT}</Text>
            <Pressable
              onPress={async () => {
                await ackConsent();
                setConsent('ok');
              }}
              accessibilityRole="button"
              style={({ pressed }) => [styles.primary, { backgroundColor: t.accent, opacity: pressed ? 0.85 : 1 }]}
            >
              <Text style={{ color: t.accentText, fontSize: 16, fontWeight: '800' }}>알겠어요</Text>
            </Pressable>
          </View>
        ) : (
          <>
            {interrupted && phase === 'idle' && (
              <View style={[styles.card, { backgroundColor: t.card, borderColor: t.warn }]}>
                <Text style={{ color: t.text, fontSize: 15, fontWeight: '700' }}>지난 녹음이 저장되지 않고 끝났어요</Text>
                <Text style={{ color: t.subtext, fontSize: 13 }}>
                  {formatManila(interrupted.startedAt)} 시작 · 약 {durationLabel(estimateDurationSec(interrupted.bytes, interrupted.bitRate))}
                </Text>
                <View style={{ flexDirection: 'row', gap: 8 }}>
                  <Pressable onPress={() => recover(interrupted)} style={[styles.smallBtn, { backgroundColor: t.accent }]}>
                    <Text style={{ color: t.accentText, fontWeight: '800' }}>저장하고 정리</Text>
                  </Pressable>
                  <Pressable onPress={() => dropInterrupted(interrupted)} style={[styles.smallBtn, { backgroundColor: t.dangerSoft }]}>
                    <Text style={{ color: t.danger, fontWeight: '700' }}>버리기</Text>
                  </Pressable>
                </View>
              </View>
            )}

            <Text style={[styles.timer, { color: t.text }]} accessibilityLabel={`녹음 시간 ${durationLabel(sec)}`}>
              {clock(sec)}
            </Text>
            <Text style={{ color: phase === 'recording' && liveRecording ? t.danger : t.subtext, fontSize: 15, fontWeight: '700', textAlign: 'center' }}>{statusLine}</Text>

            <View style={styles.meter} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
              {levels.map((lv, i) => (
                <View key={i} style={[styles.bar, { height: 6 + lv * 70, backgroundColor: phase === 'recording' ? t.accent : t.border }]} />
              ))}
            </View>

            <Text style={{ color: t.subtext, fontSize: 13, lineHeight: 19, textAlign: 'center', paddingHorizontal: 8 }}>{tip}</Text>
            {!!engineHint && !recording && (
              <Text style={{ color: t.warn, fontSize: 12, lineHeight: 18, textAlign: 'center', paddingHorizontal: 8 }}>{engineHint}</Text>
            )}
          </>
        )}
      </ScrollView>

      {consent === 'ok' && (
        <View style={styles.controls}>
          {phase === 'idle' || phase === 'starting' ? (
            <View style={{ alignItems: 'center', gap: 8 }}>
              <Pressable
                onPress={start}
                disabled={phase === 'starting'}
                accessibilityRole="button"
                accessibilityLabel="녹음 시작"
                style={({ pressed }) => [styles.bigBtn, { backgroundColor: t.danger, opacity: phase === 'starting' ? 0.6 : 1, transform: [{ scale: pressed ? 0.96 : 1 }] }]}
              >
                {phase === 'starting' ? <ActivityIndicator color="#fff" /> : <View style={styles.dot} />}
              </Pressable>
              <Text style={{ color: t.text, fontSize: 15, fontWeight: '700' }}>녹음 시작</Text>
              <Pressable onPress={() => Alert.alert('녹음 동의 안내', CONSENT_TEXT)} hitSlop={8}>
                <Text style={{ color: t.subtext, fontSize: 12, textDecorationLine: 'underline' }}>녹음 동의 안내</Text>
              </Pressable>
            </View>
          ) : recording ? (
            <View style={styles.row}>
              <View style={{ alignItems: 'center', gap: 6, width: 96 }}>
                <Pressable
                  onPress={phase === 'paused' ? resume : pause}
                  accessibilityRole="button"
                  accessibilityLabel={phase === 'paused' ? '녹음 계속' : '일시정지'}
                  style={({ pressed }) => [styles.sideBtn, { backgroundColor: t.card, borderColor: t.border, opacity: pressed ? 0.8 : 1 }]}
                >
                  <Text style={{ color: t.text, fontSize: 22, fontWeight: '800' }}>{phase === 'paused' ? '▶' : '❚❚'}</Text>
                </Pressable>
                <Text style={{ color: t.subtext, fontSize: 12, fontWeight: '700' }}>{phase === 'paused' ? '계속' : '일시정지'}</Text>
              </View>
              <View style={{ alignItems: 'center', gap: 6, width: 110 }}>
                <Pressable
                  onPress={() => void finish()}
                  accessibilityRole="button"
                  accessibilityLabel="녹음 끝내기"
                  style={({ pressed }) => [styles.bigBtn, { backgroundColor: t.danger, transform: [{ scale: pressed ? 0.96 : 1 }] }]}
                >
                  <View style={styles.square} />
                </Pressable>
                <Text style={{ color: t.text, fontSize: 13, fontWeight: '800' }}>끝내기</Text>
              </View>
              <View style={{ width: 96 }} />
            </View>
          ) : (
            <ActivityIndicator color={t.accent} />
          )}
        </View>
      )}

      <Modal visible={phase === 'naming'} transparent animationType="fade" statusBarTranslucent onRequestClose={() => void save(title)}>
        <View style={[styles.modalWrap, { paddingTop: insets.top + 56 }]}>
          <View style={[styles.card, { backgroundColor: t.card, borderColor: t.border, width: '100%', maxWidth: 420 }]}>
            <Text style={{ color: t.text, fontSize: 17, fontWeight: '800' }}>회의 제목 (선택)</Text>
            <Text style={{ color: t.subtext, fontSize: 13 }}>
              {durationLabel(namedSec)} 녹음했어요. 제목을 붙이면 나중에 찾기 쉬워요.
            </Text>
            <TextInput
              value={title}
              onChangeText={setTitle}
              placeholder="예: 담당자 부킹 회의"
              placeholderTextColor={t.subtext}
              maxLength={80}
              autoFocus
              returnKeyType="done"
              onSubmitEditing={() => void save(title)}
              style={[styles.input, { color: t.text, borderColor: t.border, backgroundColor: t.bg }]}
            />
            <Pressable onPress={() => void save(title)} style={({ pressed }) => [styles.primary, { backgroundColor: t.accent, opacity: pressed ? 0.85 : 1 }]}>
              <Text style={{ color: t.accentText, fontSize: 16, fontWeight: '800' }}>{title.trim() ? '저장하고 정리' : '제목 없이 저장하고 정리'}</Text>
            </Pressable>
            <Pressable onPress={discard} hitSlop={8} style={{ alignSelf: 'center', paddingVertical: 4 }}>
              <Text style={{ color: t.danger, fontSize: 13, fontWeight: '700' }}>녹음 버리기</Text>
            </Pressable>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, paddingHorizontal: 16 },
  top: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44 },
  topBtn: { width: 40, height: 40, borderRadius: 20, borderWidth: StyleSheet.hairlineWidth, alignItems: 'center', justifyContent: 'center' },
  body: { flexGrow: 1, justifyContent: 'center', gap: 16, paddingVertical: 16 },
  card: { borderRadius: 20, borderWidth: 1, padding: 16, gap: 10 },
  timer: { fontSize: 60, fontWeight: '300', textAlign: 'center', fontVariant: ['tabular-nums'], letterSpacing: 1 },
  meter: { height: 84, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4 },
  bar: { width: 5, borderRadius: 3 },
  controls: { paddingTop: 8, paddingBottom: 8, alignItems: 'center' },
  row: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'center', gap: 4 },
  bigBtn: { width: 84, height: 84, borderRadius: 42, alignItems: 'center', justifyContent: 'center', elevation: 3 },
  sideBtn: { width: 64, height: 64, borderRadius: 32, borderWidth: StyleSheet.hairlineWidth, alignItems: 'center', justifyContent: 'center', marginTop: 10 },
  dot: { width: 30, height: 30, borderRadius: 15, backgroundColor: '#fff' },
  square: { width: 28, height: 28, borderRadius: 5, backgroundColor: '#fff' },
  primary: { borderRadius: 16, paddingVertical: 14, alignItems: 'center' },
  smallBtn: { borderRadius: 12, paddingHorizontal: 14, paddingVertical: 9 },
  modalWrap: { flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', alignItems: 'center', paddingHorizontal: 16 },
  input: { borderWidth: 1, borderRadius: 14, paddingHorizontal: 14, paddingVertical: 12, fontSize: 16 },
});
