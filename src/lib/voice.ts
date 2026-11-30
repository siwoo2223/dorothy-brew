import { createAudioPlayer, setAudioModeAsync, type AudioPlayer } from 'expo-audio';
import * as Speech from 'expo-speech';

import { elevenConfigured, elevenTtsToFile } from './elevenlabs';
import type { ExpoSpeechRecognitionModule as RecognitionModule } from 'expo-speech-recognition';
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Platform } from 'react-native';

import { chunkSpeech, flushPartial, joinFinals } from './voiceGuard';

const LANG = 'ko-KR';

// The recognizer is a native module that Expo Go doesn't ship. Load it lazily so the rest of the
// app still runs there; voice input simply reports itself unavailable.
let recognizer: typeof RecognitionModule | null = null;
try {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  recognizer = require('expo-speech-recognition').ExpoSpeechRecognitionModule;
} catch {
  recognizer = null;
}

// Samsung phones often default to a recognizer that can't listen continuously and stops at once.
// Prefer Google's recognizer when it is installed.
const PREFERRED_SERVICES = ['com.google.android.googlequicksearchbox'];
let servicePackage: string | undefined;
function androidService(): string | undefined {
  if (servicePackage !== undefined || Platform.OS !== 'android' || !recognizer) return servicePackage || undefined;
  try {
    const available = recognizer.getSpeechRecognitionServices();
    servicePackage = PREFERRED_SERVICES.find((p) => available.includes(p)) ?? '';
  } catch {
    servicePackage = '';
  }
  return servicePackage || undefined;
}

export function voiceInputAvailable(): boolean {
  try {
    return !!recognizer?.isRecognitionAvailable();
  } catch {
    return false;
  }
}

let EMOJI: RegExp | null = null;
try {
  EMOJI = new RegExp('\\p{Extended_Pictographic}', 'gu');
} catch {
  EMOJI = null;
}

/** Turns a chat reply into something pleasant to hear: no markdown, links, or emoji. */
function forSpeech(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/[*_#>`~|]/g, '')
    .replace(/^\s*[-•]\s+/gm, '')
    .replace(EMOJI ?? /(?!)/g, '')
    .replace(/\s+\n/g, '\n')
    .trim();
}

// Which system voice reads replies aloud; set from the saved setting (see setSpeechVoice).
let speechVoice: string | undefined;
export function setSpeechVoice(identifier?: string) {
  speechVoice = identifier || undefined;
}

// How fast Dorothy speaks (1.0 = normal). Set from the saved setting.
let speechRate = 1.05;
export function setSpeechRate(rate?: number) {
  if (typeof rate === 'number' && rate > 0) speechRate = rate;
}

// ElevenLabs 고급 목소리 재생 상태. 켜져 있으면 speak()이 성우 목소리를 쓰고, 실패하면 폰 TTS로 되돌아간다.
let ttsPlayer: AudioPlayer | null = null;
let ttsSeq = 0; // 빠르게 여러 번 말하면 최신 것만 재생(이전 생성은 버린다)
let audioModeReady = false;
const TTS_CAP_MS = 3 * 60_000;
const TTS_STALL_MS = 3000;
const TTS_START_MS = 15_000;

async function ensureAudioMode() {
  if (audioModeReady) return;
  try { await setAudioModeAsync({ playsInSilentMode: true, interruptionMode: 'duckOthers' }); audioModeReady = true; } catch { /* noop */ }
}
function disposeTtsPlayer() {
  if (ttsPlayer) { try { ttsPlayer.remove(); } catch { /* noop */ } ttsPlayer = null; }
}

// 도로시가 지금 소리 내어 말하는 중인지. 화면에 '■ 그만'을 띄우고, 화면을 누르면 멈추게 하는 데 쓴다.
let speakingNow = false;
const speakingSubs = new Set<(on: boolean) => void>();
function setSpeakingNow(on: boolean) {
  if (speakingNow === on) return;
  speakingNow = on;
  speakingSubs.forEach((fn) => {
    try { fn(on); } catch { /* noop */ }
  });
}
/** 지금 도로시가 말하는 중인지(성우 목소리를 만드는 중 포함). */
export function isSpeaking(): boolean {
  return speakingNow;
}
function subscribeSpeaking(fn: () => void): () => void {
  const sub = () => fn();
  speakingSubs.add(sub);
  return () => { speakingSubs.delete(sub); };
}
/** 말하는 중인지 화면에서 쓰는 훅. */
export function useSpeaking(): boolean {
  return useSyncExternalStore(subscribeSpeaking, isSpeaking, isSpeaking);
}

/** 폰 TTS가 한 번에 읽을 수 있는 길이(안드로이드 약 4000자)보다 조금 짧게. */
function speechLimit(): number {
  const native = Number(Speech.maxSpeechInputLength);
  return Math.min(3900, Number.isFinite(native) && native > 200 ? native - 100 : 3900);
}

/**
 * 폰 기본 목소리로 읽는다. 너무 긴 글은 한 번에 넘기면 오류만 나고 끝 신호가 안 와서, 문장·줄 끝에서 나눠
 * 차례로 읽는다. 조각 사이에 새로 말하기 시작했거나 '그만'을 눌렀으면(ttsSeq가 바뀜) 이어 읽지 않는다.
 * onDone은 마지막 조각이 끝났을 때(또는 오류일 때) 한 번만.
 */
function speakPhone(clean: string, onDone?: () => void) {
  Speech.stop();
  const chunks = chunkSpeech(clean, speechLimit());
  const seq = ttsSeq;
  let ended = false;
  const end = () => {
    if (ended) return;
    ended = true;
    onDone?.();
  };
  const next = (i: number) => {
    if (seq !== ttsSeq) return;
    if (i >= chunks.length) { end(); return; }
    try {
      Speech.speak(chunks[i], { language: LANG, rate: speechRate, voice: speechVoice, onDone: () => next(i + 1), onError: end });
    } catch {
      end();
    }
  };
  next(0);
}

export function speak(text: string, onDone?: () => void) {
  stopSpeaking();
  const clean = forSpeech(text);
  if (!clean) { onDone?.(); return; }
  const seq = ++ttsSeq;
  setSpeakingNow(true);
  // 끝까지 말했을 때만 onDone. 그 사이 새로 말하기 시작했거나 '그만'으로 멈췄으면(seq가 바뀜) 부르지 않는다.
  const done = () => {
    if (seq !== ttsSeq) return;
    setSpeakingNow(false);
    onDone?.();
  };
  if (!elevenConfigured()) { speakPhone(clean, done); return; }

  (async () => {
    try {
      const uri = await elevenTtsToFile(clean);
      if (seq !== ttsSeq) return; // 그 사이 새 발화가 시작되면 이건 버린다
      await ensureAudioMode();
      if (seq !== ttsSeq) return;
      const player = createAudioPlayer({ uri });
      ttsPlayer = player;
      let finished = false;
      // 끝 신호(didJustFinish)를 못 받는 경우(전화가 와서 소리를 뺏김 등)에도 '말하는 중'이 남지 않게:
      // 길이를 알면 길이+5초, 아무리 길어도 3분, 재생하다 3초 넘게 멈춰 있으면(버퍼링 아님) 끝난 것으로 본다.
      let lenTimer: ReturnType<typeof setTimeout> | null = null;
      let watch: ReturnType<typeof setInterval> | null = null;
      const cap = setTimeout(() => finish(), TTS_CAP_MS);
      const finish = () => {
        if (finished) return;
        finished = true;
        clearTimeout(cap);
        if (lenTimer) clearTimeout(lenTimer);
        if (watch) clearInterval(watch);
        if (seq === ttsSeq) disposeTtsPlayer();
        done();
      };
      const armLength = (durationSec: number) => {
        if (lenTimer || !(durationSec > 0)) return;
        lenTimer = setTimeout(() => finish(), Math.min(durationSec * 1000 + 5000, TTS_CAP_MS));
      };
      player.addListener('playbackStatusUpdate', (s) => {
        if (s.didJustFinish) { finish(); return; }
        armLength(s.duration);
      });
      const startedAt = Date.now();
      let wasPlaying = false;
      let stalledSince = 0;
      watch = setInterval(() => {
        if (seq !== ttsSeq) { finish(); return; }
        let playing = false;
        let buffering = false;
        try { playing = player.playing; buffering = player.isBuffering; armLength(player.duration); } catch { finish(); return; }
        if (playing) { wasPlaying = true; stalledSince = 0; return; }
        if (buffering) { stalledSince = 0; return; }
        // 아직 한 번도 재생 안 됨: 시작을 조금 더 기다린다.
        if (!wasPlaying) { if (Date.now() - startedAt > TTS_START_MS) finish(); return; }
        if (!stalledSince) stalledSince = Date.now();
        else if (Date.now() - stalledSince > TTS_STALL_MS) finish();
      }, 1000);
      player.play();
    } catch {
      if (seq !== ttsSeq) return;
      speakPhone(clean, done); // ElevenLabs 실패 → 폰 기본 목소리로 자동 복귀
    }
  })();
}

export function stopSpeaking() {
  ttsSeq++; // 진행 중인 생성/재생 무효화
  Speech.stop();
  disposeTtsPlayer();
  setSpeakingNow(false);
}

/** Korean text-to-speech voices available on this phone, for letting the user pick Dorothy's voice. */
export async function listKoreanVoices(): Promise<{ identifier: string; name: string }[]> {
  try {
    const voices = await Speech.getAvailableVoicesAsync();
    return voices
      .filter((v) => v.language?.toLowerCase().startsWith('ko'))
      .map((v) => ({ identifier: v.identifier, name: v.name || v.identifier }));
  } catch {
    return [];
  }
}

/** Speaks a short sample with a given voice, so the user can hear it before choosing. */
export function previewVoice(identifier?: string) {
  Speech.stop();
  Speech.speak('안녕하세요, 저는 도로시예요. 이 목소리로 말할게요.', { language: LANG, rate: speechRate, voice: identifier || undefined });
}

type VoiceState = 'idle' | 'listening' | 'error';

// ── 인식기 주인 정하기 ───────────────────────────────────────────────────────────
// 음성 인식기는 폰에 하나뿐이다. 채팅·카메라 마이크, 목소리 등록, 통화 녹음 받아쓰기가 같은 인식기를
// 쓰고, 인식기 이벤트(result/end/error)에는 '누구 것'이라는 표시가 없다. 그래서 지금 주인(owner)과
// 차례 번호(token)를 두고, 각자 자기 차례의 이벤트만 받는다. 사람이 직접 누른 마이크가 항상 이긴다:
// 녹음 받아쓰기 중이면 그 작업을 멈추고(다음 백업 때 다시 함) 바로 듣는다. 녹음 받아쓰기는 마이크가
// 쓰는 중이면 시작하지 않는다(통화 소리가 사장님 메시지로, 사장님 말이 통화 요약으로 섞이던 문제).
type OwnerKind = 'mic' | 'file' | 'enroll';
type Owner = { kind: OwnerKind; token: number; since: number; alive: () => boolean; preempt?: () => void };
let owner: Owner | null = null;
let tokenSeq = 0;
// 'end'를 못 받아 주인이 안 풀리는 경우를 대비한 상한(이보다 오래된 마이크 주인은 없는 것으로 본다).
const OWNER_MAX_MS = 15 * 60 * 1000;

function claimRecognizer(kind: OwnerKind, alive: () => boolean, preempt?: () => void): number {
  const prev = owner;
  const token = ++tokenSeq;
  owner = { kind, token, since: Date.now(), alive, preempt };
  if (prev?.preempt) {
    try { prev.preempt(); } catch { /* noop */ }
  }
  return token;
}
function releaseRecognizer(token: number) {
  if (owner?.token === token) owner = null;
}
function ownsRecognizer(token: number): boolean {
  return owner?.token === token;
}

/** 채팅·카메라 마이크나 목소리 등록이 인식기를 쓰는 중인지(통화 녹음 받아쓰기는 이때 양보한다). */
export function micBusy(): boolean {
  const o = owner;
  if (!o || o.kind === 'file') return false;
  if (Date.now() - o.since > OWNER_MAX_MS) return false;
  try { return o.alive(); } catch { return false; }
}

// 회의 녹음(meeting.tsx) 중에는 음성 인식을 쉰다: 마이크를 둘이 같이 쓰면 한쪽 녹음이 소리 없이 비어 버린다.
let recorderHold = false;
/** 회의 녹음을 시작할 때 true(지금 듣는 것도 멈춤), 끝나면 false. */
export function holdMicForRecording(on: boolean): void {
  recorderHold = on;
  if (!on) return;
  const o = owner;
  if (o && o.kind !== 'file') {
    owner = null;
    try { o.preempt?.(); } catch { /* noop */ }
    try { recognizer?.abort(); } catch { /* noop */ }
  }
}

const BUSY_ERROR = 'RecognizerBusy';
function busyError(): Error {
  const e = new Error('마이크를 쓰는 중이라 녹음을 글로 바꾸지 못했어요. 잠시 후 다시 해 주세요.');
  e.name = BUSY_ERROR;
  return e;
}
/** transcribeAudioFile이 마이크에 양보해서 멈춘 경우(나중에 다시 하면 된다). */
export function isRecognizerBusyError(e: unknown): boolean {
  return e instanceof Error && e.name === BUSY_ERROR;
}

// 한 번 허락받으면 다시 묻지 않는다(권한을 끄면 안드로이드가 앱을 다시 시작하므로 안전). 길게 누르자마자 듣게.
let micPermission = false;
async function ensureMicPermission(): Promise<boolean> {
  if (micPermission || !recognizer) return micPermission;
  try {
    micPermission = !!(await recognizer.requestPermissionsAsync()).granted;
  } catch {
    micPermission = false;
  }
  return micPermission;
}

// 인식기가 잘 알아듣도록 미리 알려 줄 단어(회사 용어·이름·사장님이 고친 단어). 채팅 화면이 정해 준다.
let hints: string[] = [];
/** 받아쓰기 힌트 단어를 정한다(안드로이드 13+ EXTRA_BIASING_STRINGS, 회사 Gemini 다듬기에도 같은 목록). */
export function setVoiceHints(list: string[]) {
  hints = (Array.isArray(list) ? list : []).filter((w) => typeof w === 'string' && w.trim()).slice(0, 100);
}
export function voiceHints(): string[] {
  return hints;
}

type StartOptions = NonNullable<Parameters<NonNullable<typeof recognizer>['start']>[0]>;

/** 받아쓰기 자동 멈춤: 말이 끊긴 지 afterSpeechMs(아무 말도 없으면 silentMs) 지나면 멈추고 입력칸에 넣는다. */
export type IdleStop = { afterSpeechMs: number; silentMs: number };

// lastText/partial: some recognizers (seen on Samsung with Google's service) stream partial results
// but finish with an empty or missing final result, so the last partial is kept and used on 'end'.
type Session = {
  token: number;
  startedAt: number;
  error?: string;
  heardSpeech: boolean;
  lastHeardAt: number;
  lastText: string;
  /** 아직 확정(isFinal) 안 된 지금 문장. 끝날 때 버리지 않고 finals에 넣는다. */
  partial: string;
  delivered: boolean;
  quiet: boolean;
  record: boolean;
  pushToTalk: boolean;
  dictate: boolean;
  holding: boolean;
  finals: string[];
  audioUri: string | null;
  /** 이 훅이 지금 인식을 맡고 있다(아직 안 끝남). */
  started: boolean;
  /** 이번 인식기 시작의 'audiostart'를 받았다: 그 전에 오는 이벤트는 앞 세션이 남긴 것이라 버린다. */
  armed: boolean;
  cancelled: boolean;
  finished: boolean;
  /** 누르고 있는 동안 인식기가 멈춰 다시 시작한 횟수(녹음 파일이 덮어써지므로 1번 이상이면 서버 다듬기 안 함). */
  restarts: number;
  opts: StartOptions | null;
  stopTimer?: ReturnType<typeof setTimeout>;
  idleTimer?: ReturnType<typeof setInterval>;
};

function newSession(o: { quiet?: boolean; startedAt?: number; record?: boolean; pushToTalk?: boolean; dictate?: boolean } = {}): Session {
  // pushToTalk/holding/finals: in 꾹-눌러-말하기, nothing is sent until the finger is lifted; the
  // recognizer auto-finalizing on a pause just appends to `finals` (and we keep listening while held).
  // dictate: 탭으로 켜고 끄는 '받아쓰기'. pushToTalk처럼 모아 두었다가 멈출 때 한 번 전달하지만,
  // 바로 전송하지 않고 입력칸(draft)에 넣어 고칠 수 있게 한다.
  return {
    token: 0,
    startedAt: o.startedAt ?? Date.now(),
    error: undefined,
    heardSpeech: false,
    lastHeardAt: 0,
    lastText: '',
    partial: '',
    delivered: false,
    quiet: !!o.quiet,
    record: !!o.record,
    pushToTalk: !!o.pushToTalk,
    dictate: !!o.dictate,
    holding: false,
    finals: [],
    audioUri: null,
    started: false,
    armed: false,
    cancelled: false,
    finished: false,
    restarts: 0,
    opts: null,
  };
}

// Fixed path so each standby recording overwrites the last one (no buildup in the cache).
const VOICE_FILE = 'dorothy-standby.wav';

const RECOGNIZER_FAILURES = ['language-not-supported', 'service-not-allowed', 'client', 'busy', 'unknown', 'network'];

/** 손을 뗀 뒤 인식기의 마지막 결과를 기다리는 최대 시간. 넘으면 지금까지 들은 말로 바로 끝낸다. */
const RELEASE_GRACE_MS = 1500;
/** 이보다 짧게(길게 누르기가 잡힌 뒤) 누르고, 들린 말도 없으면 실수로 누른 것으로 보고 조용히 버린다. */
const SHORT_HOLD_MS = 600;
/** 누르고 있는 동안 인식기가 혼자 멈춰서 다시 시작하는 횟수 상한(고장 난 인식기에서 무한 반복 방지). */
const MAX_RESTARTS = 30;

/**
 * Silence settings. Sessions the recognizer ends on its own (standby, camera) wait through pauses so
 * Dorothy doesn't cut in. Sessions the person ends (꾹 누르기·받아쓰기) on Android 12 and below get no
 * override, so the library's own continuous values (10 min) apply instead of being cut to 2.5 s.
 */
function silenceOptions(userEnds: boolean): StartOptions['androidIntentOptions'] {
  if (userEnds && Platform.OS === 'android' && Number(Platform.Version) < 33) return undefined;
  return {
    EXTRA_SPEECH_INPUT_MINIMUM_LENGTH_MILLIS: 2000,
    EXTRA_SPEECH_INPUT_COMPLETE_SILENCE_LENGTH_MILLIS: 2500,
    EXTRA_SPEECH_INPUT_POSSIBLY_COMPLETE_SILENCE_LENGTH_MILLIS: 2000,
  };
}

// Recognizers spell the name several ways ("도로시야", "도로 시", "돌아시").
const WAKE_WORD = /(도\s?로\s?시|돌\s?로\s?시|돌아시|도로씨)(야|아|여)?[\s,.!?~]*/;

/**
 * Returns the request that follows the wake word ("도로시야 내일 일정 알려줘" → "내일 일정 알려줘"),
 * an empty string when only the name was said, or null when the wake word wasn't heard.
 */
export function extractWakeCommand(text: string): string | null {
  const match = WAKE_WORD.exec(text);
  if (!match) return null;
  return text.slice(match.index + match[0].length).trim();
}

/** How a listening session ended, so callers can tell a normal pause from a recognizer that keeps failing. */
export type SessionEnd = { error?: string; durationMs: number; heardSpeech: boolean };

/**
 * Speech recognition for the chat and camera screens. `onFinal` receives the finished sentence;
 * `transcript` shows what has been heard so far while the user is still talking.
 */
export function useVoiceInput(
  /** mode: 채팅 입력으로 말한 경우 'hold'(입력칸 길게 누르기) 또는 'dictate'(🎤 받아쓰기). 대기 모드 음성은 없음. */
  onFinal: (text: string, audioUri?: string | null, mode?: 'dictate' | 'hold') => void,
  onEnd?: (info: SessionEnd) => void,
  // When set and a session is started with { record: true }, the finished sentence is delivered
  // only if this returns true — used in standby to accept the owner's voice and ignore others.
  verifyAudio?: (audioUri: string | null, text: string) => Promise<boolean>,
) {
  const [state, setState] = useState<VoiceState>('idle');
  const [transcript, setTranscript] = useState('');
  const [error, setError] = useState('');
  const onFinalRef = useRef(onFinal);
  const onEndRef = useRef(onEnd);
  const verifyAudioRef = useRef(verifyAudio);
  useEffect(() => {
    onFinalRef.current = onFinal;
    onEndRef.current = onEnd;
    verifyAudioRef.current = verifyAudio;
  }, [onFinal, onEnd, verifyAudio]);

  const session = useRef<Session>(newSession({ startedAt: 0 }));

  /** 이 세션이 지금 이 훅의 세션이고, 인식기 주인이며, 아직 안 끝났는지. */
  const isLive = useCallback((cur: Session) => session.current === cur && cur.started && !cur.finished && ownsRecognizer(cur.token), []);

  /** 세션 정리(한 번만): 타이머를 끄고 인식기 주인을 내려놓는다. */
  const finishSession = useCallback((cur: Session) => {
    if (cur.finished) return;
    cur.finished = true;
    cur.started = false;
    cur.holding = false;
    if (cur.stopTimer) clearTimeout(cur.stopTimer);
    if (cur.idleTimer) clearInterval(cur.idleTimer);
    releaseRecognizer(cur.token);
    if (session.current === cur) setState((s) => (s === 'listening' ? 'idle' : s));
  }, []);

  /** 세션을 끝내고 모은 말을 한 번 전달한 뒤 onEnd를 부른다. */
  const deliverAndFinish = useCallback((cur: Session, uri: string | null) => {
    if (cur.finished) return;
    // 손을 떼서 끝났는지(아니면 인식기가 혼자 멈춘 것). 혼자 멈춘 꾹 누르기는 바로 보내지 않고 입력칸에 넣는다.
    const endedByUser = !cur.holding;
    cur.finals = flushPartial(cur.finals, cur.partial);
    cur.partial = '';
    const info: SessionEnd = { error: cur.error, heardSpeech: cur.heardSpeech, durationMs: cur.startedAt ? Date.now() - cur.startedAt : 0 };
    finishSession(cur);
    if (session.current === cur) setTranscript('');
    const end = () => onEndRef.current?.(info);
    if (cur.cancelled) { cur.delivered = true; end(); return; }
    // 꾹 눌러 말하기 / 받아쓰기: 모은 말 전체(확정 안 된 마지막 말 포함)를 한 번만 전달.
    if (cur.pushToTalk || cur.dictate) {
      const text = joinFinals(cur.finals);
      cur.delivered = true;
      // 폰이 아무 말도 못 들었으면 녹음 파일만으로는 절대 넘기지 않는다: 소리 없는 녹음을 서버로 보내면
      // Gemini가 용어 목록으로 문장을 지어냈고, 그게 사장님 메시지로 전송됐었다.
      // 녹음 파일은 다시 시작하면 덮어써져 앞부분이 없으므로, 한 번에 들은 경우만 서버 다듬기용으로 넘긴다.
      if (text) onFinalRef.current(text, cur.restarts === 0 ? uri : null, cur.pushToTalk && endedByUser ? 'hold' : 'dictate');
      else if (!cur.quiet) setError('잘 못 들었어요. 다시 말해 주세요.');
      end();
      return;
    }
    if (!cur.delivered && cur.lastText) {
      const text = cur.lastText;
      cur.delivered = true;
      const verify = verifyAudioRef.current;
      // In record mode the sentence was held back so the voiceprint could be checked here,
      // once the audio file is finalized (the 'audioend' event has fired by now).
      if (cur.record && verify) {
        verify(uri, text)
          .then((ok) => {
            if (ok) onFinalRef.current(text);
          })
          .catch(() => {})
          .finally(end);
        return;
      }
      onFinalRef.current(text);
    } else if (!cur.heardSpeech && !cur.error && !cur.quiet) {
      setError('잘 못 들었어요. 🎙️을 누르고 다시 말해 주세요.');
    }
    end();
  }, [finishSession]);

  /** 듣기를 그만 받고 마지막 결과를 기다렸다가 끝낸다. 결과가 늦으면 RELEASE_GRACE_MS 뒤 들은 말로 바로 끝낸다. */
  const stopGracefully = useCallback((cur: Session) => {
    if (!isLive(cur)) return;
    cur.holding = false;
    if (!cur.armed) {
      // 인식기가 막 멈췄거나(다시 시작하기 전) 아직 시작 전: 기다릴 결과가 없다.
      try { recognizer?.abort(); } catch { /* noop */ }
      deliverAndFinish(cur, null);
      return;
    }
    try { recognizer?.stop(); } catch { /* noop */ }
    if (cur.stopTimer) clearTimeout(cur.stopTimer);
    cur.stopTimer = setTimeout(() => {
      if (!isLive(cur)) return;
      try { recognizer?.abort(); } catch { /* noop */ }
      deliverAndFinish(cur, null);
    }, RELEASE_GRACE_MS);
  }, [isLive, deliverAndFinish]);

  /** 듣던 것을 버린다: 반쯤 들은 말도 보내지 않는다. */
  const cancelSession = useCallback((cur: Session) => {
    cur.cancelled = true;
    cur.holding = false;
    cur.delivered = true;
    if (session.current === cur) setTranscript('');
    if (!cur.started || cur.finished) return;
    if (ownsRecognizer(cur.token)) {
      try { recognizer?.abort(); } catch { /* noop */ }
    }
    deliverAndFinish(cur, null);
  }, [deliverAndFinish]);

  useEffect(() => {
    if (!recognizer) return;
    const subs = [
      recognizer.addListener('start', () => {
        const cur = session.current;
        if (isLive(cur) && cur.armed) setState('listening');
      }),
      recognizer.addListener('audiostart', (event) => {
        const cur = session.current;
        if (!isLive(cur)) return;
        cur.armed = true;
        if (event.uri) cur.audioUri = event.uri;
      }),
      recognizer.addListener('audioend', (event) => {
        const cur = session.current;
        if (isLive(cur) && cur.armed && event.uri) cur.audioUri = event.uri;
      }),
      recognizer.addListener('end', () => {
        const cur = session.current;
        if (!isLive(cur) || !cur.armed) return; // 남의 세션(녹음 받아쓰기·등록) 또는 앞 세션이 남긴 'end'
        cur.armed = false;
        // 아직 확정 안 된 마지막 말도 버리지 않는다(다시 시작하면 새 인식기가 처음부터 듣기 때문).
        cur.finals = flushPartial(cur.finals, cur.partial);
        cur.partial = '';
        // 꾹 눌러 말하기·받아쓰기: 손가락이 아직 눌려 있는데 인식기가 (잠깐의 침묵으로) 멈춘 것뿐이면,
        // 전송하지 말고 계속 듣는다. 이미 모은 말(finals)은 그대로 둔다.
        if ((cur.pushToTalk || cur.dictate) && cur.holding && !cur.error && !cur.cancelled && cur.opts && cur.restarts < MAX_RESTARTS) {
          const opts = cur.opts;
          cur.restarts++;
          setTimeout(() => {
            if (isLive(cur) && cur.holding) {
              try { recognizer!.start(opts); } catch { /* ignore busy */ }
            }
          }, 120);
          return;
        }
        deliverAndFinish(cur, cur.audioUri);
      }),
      recognizer.addListener('result', (event) => {
        const cur = session.current;
        if (!isLive(cur) || !cur.armed || cur.cancelled) return; // not our session (e.g. enrollment, call transcription)
        const text = event.results[0]?.transcript ?? '';
        const trimmed = text.trim();
        if (trimmed) { cur.heardSpeech = true; cur.lastHeardAt = Date.now(); setError(''); }
        // 꾹 눌러 말하기 / 받아쓰기: 전송하지 않고, 지금까지 모은 말 + 현재 말을 화면(입력칸)에만 보여준다.
        if (cur.pushToTalk || cur.dictate) {
          if (event.isFinal) {
            if (trimmed) { cur.finals.push(trimmed); cur.partial = ''; }
          } else {
            cur.partial = trimmed;
          }
          const live = [...cur.finals, cur.partial].filter(Boolean).join(' ').trim();
          cur.lastText = live;
          setTranscript(live);
          return;
        }
        if (trimmed) cur.lastText = trimmed;
        setTranscript(text);
        if (event.isFinal && trimmed && !cur.delivered) {
          if (cur.record) {
            // Hold the sentence; it is verified against the voiceprint and delivered on 'end',
            // once the recorded audio file is ready.
            cur.lastText = trimmed;
          } else {
            cur.delivered = true;
            setTranscript('');
            onFinalRef.current(trimmed);
            if (cur.finished || cur.cancelled) return; // 받는 쪽이 이 세션을 끝냈다(예: 깨우는 말 → 대답)
            // Continuous sessions keep going after a final result; start collecting the next sentence.
            cur.delivered = false;
            cur.lastText = '';
          }
        }
      }),
      recognizer.addListener('error', (event) => {
        const cur = session.current;
        if (!isLive(cur)) return; // not our session (e.g. enrollment)
        if (!cur.armed) {
          // 시작하기도 전에 온 오류는 앞 세션이 남긴 것. 단, 인식기 시작 자체가 실패하면 'audio-capture'가 온다.
          if (event.error !== 'audio-capture') return;
          cur.armed = true; // 뒤따라오는 'end'로 이 세션을 끝낸다
        }
        const silence = event.error === 'no-speech' || event.error === 'speech-timeout';
        // 꾹 누르고 있는 동안의 침묵은 오류가 아니다: 'end'에서 다시 듣는다(손을 떼기 전엔 끝내지 않음).
        if (silence && (cur.pushToTalk || cur.dictate) && cur.holding) return;
        cur.error = event.error;
        // If the preferred Google service misbehaves on this phone, use the phone's default next time.
        if (servicePackage && !cur.heardSpeech && RECOGNIZER_FAILURES.includes(event.error)) {
          servicePackage = '';
        }
        // Silence or a user cancel is not worth an error message.
        if (silence || event.error === 'aborted') {
          setState('idle');
          return;
        }
        // 파일 기반 받아쓰기(통화 녹음 등)가 지워진 파일을 읽다 나는 "File not found"는, 같은 음성
        // 모듈을 공유하는 입력창에서 빨간 오류로 뜰 일이 아니다(실제 마이크 입력과 무관). 조용히 넘긴다.
        const msg = `${event.message || ''} ${event.error || ''}`.toLowerCase();
        if (msg.includes('not found') || msg.includes('no such file') || msg.includes('enoent')) {
          setState('idle');
          return;
        }
        const permission = event.error === 'not-allowed' || event.error === 'service-not-allowed';
        // In standby (quiet) the loop silently restarts on every ending, so a transient recognizer
        // glitch (busy/client/network/server) must NOT flash a red error — only a hard permission
        // problem is worth surfacing. A phone that keeps failing is still caught by the standby
        // failure counter, which turns standby off with a clear message after a few tries.
        if (cur.quiet && !permission) {
          setState('idle');
          return;
        }
        setError(permission ? '마이크와 음성 인식 권한을 허용해 주세요.' : `음성 인식 오류: ${event.message || event.error}`);
        setState('error');
      }),
    ];
    return () => {
      subs.forEach((s) => s.remove());
      // 화면이 닫히면 듣던 것을 끝내고 인식기를 놓아준다(안 그러면 녹음 받아쓰기가 계속 양보만 한다).
      const cur = session.current;
      if (cur.started && !cur.finished) {
        cur.cancelled = true;
        if (ownsRecognizer(cur.token)) {
          try { recognizer?.abort(); } catch { /* noop */ }
        }
        finishSession(cur);
      }
    };
  }, [isLive, deliverAndFinish, finishSession]);

  /**
   * `continuous` keeps listening across pauses (Android 13+; also silences the start beep). `record` saves the
   * audio for the voiceprint check. `pushToTalk` holds everything until the finger lifts. `dictate` puts the
   * words in the input box; `idle` makes dictation stop by itself after a pause.
   */
  const start = useCallback(async (opts: { continuous?: boolean; quiet?: boolean; record?: boolean; pushToTalk?: boolean; dictate?: boolean; idle?: IdleStop } = {}) => {
    if (!recognizer) return;
    if (recorderHold) {
      if (!opts.quiet) {
        setError('회의 녹음 중이라 지금은 음성 입력을 쓸 수 없어요.');
        setState('error');
      }
      return;
    }
    stopSpeaking();
    const userEnds = !!opts.pushToTalk || !!opts.dictate;
    // In standby a failed restart is handled by the caller; don't flash an error for every retry.
    if (!opts.quiet || userEnds) setError('');
    setTranscript('');
    // 꾹 눌러 말하기·받아쓰기는 녹음도 해 둔다: 폰 결과를 바로 쓰고, 서버가 뒤에서 더 정확히 다듬을 수 있게.
    const record = !!opts.record || userEnds;
    const mine = newSession({ quiet: opts.quiet, record, pushToTalk: opts.pushToTalk, dictate: opts.dictate });
    session.current = mine;
    // 인식기를 가져온다: 녹음 받아쓰기·이전 듣기는 여기서 멈춘다.
    mine.token = claimRecognizer('mic', () => session.current === mine && mine.started && !mine.finished, () => {
      mine.cancelled = true;
      finishSession(mine);
    });
    mine.started = true;
    if (userEnds) mine.holding = true;
    if (!(await ensureMicPermission())) {
      finishSession(mine);
      if (session.current === mine) {
        setError('마이크와 음성 인식 권한을 허용해 주세요.');
        setState('error');
      }
      return;
    }
    // 권한을 묻는 사이에 손을 뗐거나(꾹 누르기) 취소됐거나 다른 세션이 시작됐으면, 듣기를 시작하지 않는다.
    // (그대로 시작하면 아무도 멈추지 않는 듣기가 남는다.)
    if (!isLive(mine) || mine.cancelled || (userEnds && !mine.holding)) {
      if (!mine.finished) deliverAndFinish(mine, null);
      return;
    }
    const vocab = hints.length ? [...hints] : undefined;
    const sro: StartOptions = {
      lang: LANG,
      interimResults: true,
      // 꾹 눌러 말하기·받아쓰기는 멈출 때까지 계속 들어야 하므로 항상 연속 모드.
      continuous: !!opts.continuous || userEnds,
      addsPunctuation: true,
      androidRecognitionServicePackage: androidService(),
      // 자주 쓰는 회사 용어·이름 쪽으로 알아듣게(안드로이드 13+, 인식기가 지원할 때).
      contextualStrings: vocab,
      androidIntentOptions: silenceOptions(userEnds),
      // Overwrites the same file each time, so recordings don't pile up in the cache.
      recordingOptions: record ? { persist: true, outputFileName: VOICE_FILE } : undefined,
    };
    mine.opts = sro;
    if (opts.dictate && opts.idle) {
      const idle = opts.idle;
      mine.idleTimer = setInterval(() => {
        if (!isLive(mine) || !mine.holding) {
          if (mine.idleTimer) clearInterval(mine.idleTimer);
          return;
        }
        const quietFor = Date.now() - (mine.lastHeardAt || mine.startedAt);
        if (quietFor >= (mine.heardSpeech ? idle.afterSpeechMs : idle.silentMs)) {
          if (mine.idleTimer) clearInterval(mine.idleTimer);
          stopGracefully(mine);
        }
      }, 500);
    }
    try {
      recognizer.start(sro);
    } catch {
      finishSession(mine);
      if (!mine.quiet) setError('음성 인식을 시작하지 못했어요. 다시 눌러 주세요.');
    }
  }, [isLive, finishSession, deliverAndFinish, stopGracefully]);

  const showError = useCallback((message: string) => {
    setError(message);
    setState('error');
  }, []);

  /** 꾹 눌러 말하기 시작(누르는 동안 녹음·대기, 전송 안 함). */
  const pushStart = useCallback(() => start({ pushToTalk: true }), [start]);
  /** 손을 뗐을 때: 더 듣지 말고 멈춰서 모은 말+녹음을 한 번 전달. 실수로 잠깐 누른 건 조용히 버린다. */
  const pushEnd = useCallback(() => {
    const cur = session.current;
    if (!cur.pushToTalk || !cur.started || cur.finished) return;
    if (!cur.heardSpeech && Date.now() - cur.startedAt < SHORT_HOLD_MS) {
      cur.quiet = true;
      cancelSession(cur);
      return;
    }
    stopGracefully(cur);
  }, [cancelSession, stopGracefully]);

  /** 받아쓰기 시작: 탭하면 말이 입력칸에 실시간으로 뜨고(전송 안 함), 다시 탭하면 멈춘다. */
  const dictateStart = useCallback((o: { idle?: IdleStop; quiet?: boolean } = {}) => start({ dictate: true, idle: o.idle, quiet: o.quiet }), [start]);
  /** 받아쓰기 멈춤: 모은 말을 입력칸(draft)에 한 번 넣는다(서버 왕복 없이 바로). */
  const dictateStop = useCallback(() => {
    const cur = session.current;
    if (cur.dictate && cur.started) stopGracefully(cur);
  }, [stopGracefully]);

  /** 빨간 ■: 지금 듣는 것이 무엇이든 멈춘다(받아쓰기·꾹 누르기는 들은 말을 입력칸에 넣고 끝). */
  const stopAny = useCallback(() => {
    const cur = session.current;
    if (!cur.started || cur.finished) return;
    if (cur.pushToTalk || cur.dictate) { stopGracefully(cur); return; }
    if (ownsRecognizer(cur.token)) {
      try { recognizer?.stop(); } catch { /* noop */ }
    }
  }, [stopGracefully]);

  const stop = useCallback(() => {
    const cur = session.current;
    if (cur.pushToTalk || cur.dictate) { stopGracefully(cur); return; }
    if (cur.started && ownsRecognizer(cur.token)) {
      try { recognizer?.stop(); } catch { /* noop */ }
    }
  }, [stopGracefully]);
  // A cancelled session must not send whatever was half-heard.
  const cancel = useCallback(() => cancelSession(session.current), [cancelSession]);

  return { state, transcript, error, start, stop, cancel, stopAny, showError, pushStart, pushEnd, dictateStart, dictateStop };
}

/**
 * Records one spoken phrase for voiceprint enrollment and resolves its saved audio file URI (or
 * null if nothing usable was captured). Drives the recognizer directly with its own listeners;
 * useVoiceInput ignores these events because it doesn't own the recognizer meanwhile.
 */
export function recordUtterance(fileName: string, maxMs = 6000): Promise<string | null> {
  return new Promise((resolve) => {
    if (!recognizer) return resolve(null);
    let uri: string | null = null;
    let heard = false;
    let done = false;
    let armed = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const subs: { remove: () => void }[] = [];
    const finishWith = (value: string | null) => {
      if (done) return;
      done = true;
      if (timer) clearTimeout(timer);
      subs.forEach((s) => s.remove());
      releaseRecognizer(token);
      resolve(value);
    };
    const token = claimRecognizer('enroll', () => !done, () => finishWith(null));
    const mine = () => ownsRecognizer(token) && armed;
    subs.push(
      recognizer.addListener('audiostart', (e) => {
        if (!ownsRecognizer(token)) return;
        armed = true;
        if (e.uri) uri = e.uri;
      }),
      recognizer.addListener('audioend', (e) => { if (mine() && e.uri) uri = e.uri; }),
      recognizer.addListener('result', (e) => {
        if (mine() && e.results[0]?.transcript?.trim()) heard = true;
      }),
      recognizer.addListener('end', () => { if (mine()) finishWith(heard ? uri : null); }),
      recognizer.addListener('error', (e) => {
        if (!ownsRecognizer(token) || (!armed && e.error !== 'audio-capture')) return;
        finishWith(e.error === 'no-speech' ? null : heard ? uri : null);
      }),
    );
    timer = setTimeout(() => { if (ownsRecognizer(token)) recognizer?.stop(); }, maxMs);
    ensureMicPermission()
      .then((ok) => {
        if (!ok) return finishWith(null);
        if (done || !ownsRecognizer(token)) return;
        recognizer!.start({ lang: LANG, interimResults: true, continuous: false, androidRecognitionServicePackage: androidService(), recordingOptions: { persist: true, outputFileName: fileName } });
      })
      .catch(() => finishWith(null));
  });
}

/**
 * Transcribes a saved audio file (e.g. a call recording — the recognizer decodes m4a/amr to PCM
 * internally). Returns the combined text, best-effort. Runs entirely on the recognizer, only while
 * no microphone session needs it: it refuses to start then, and stops (rejects) if one starts.
 */
export type TranscribeOptions = { sampleRate?: number; channels?: number; onDevice?: boolean; timeoutMs?: number };

function transcribeOnce(uri: string, opts: TranscribeOptions): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!recognizer) return resolve('');
    if (micBusy()) return reject(busyError());
    const parts: string[] = [];
    let done = false;
    let armed = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let hardTimer: ReturnType<typeof setTimeout> | undefined;
    const subs: { remove: () => void }[] = [];
    const settle = (fn: () => void) => {
      if (done) return;
      done = true;
      if (timer) clearTimeout(timer);
      if (hardTimer) clearTimeout(hardTimer);
      subs.forEach((s) => s.remove());
      releaseRecognizer(token);
      fn();
    };
    const finish = () => settle(() => resolve(parts.join(' ').replace(/\s+/g, ' ').trim()));
    // 마이크가 인식기를 가져가면(사장님이 말하기 시작) 이 작업은 여기서 멈춘다. 반쯤 들은 글은 버린다.
    const token = claimRecognizer('file', () => !done, () => settle(() => reject(busyError())));
    const mine = () => ownsRecognizer(token) && armed;
    subs.push(
      recognizer.addListener('audiostart', () => { if (ownsRecognizer(token)) armed = true; }),
      recognizer.addListener('result', (e) => {
        if (!mine()) return;
        const text = e.results[0]?.transcript?.trim();
        if (e.isFinal && text) parts.push(text);
      }),
      recognizer.addListener('end', () => { if (mine()) finish(); }),
      recognizer.addListener('error', (e) => {
        if (!ownsRecognizer(token) || (!armed && e.error !== 'audio-capture')) return;
        finish();
      }),
    );
    const limit = opts.timeoutMs ?? 240000;
    // 시간이 넘으면 '이 작업'의 인식만 멈춘다(그 사이 마이크가 가져갔으면 건드리지 않음).
    timer = setTimeout(() => { if (ownsRecognizer(token)) recognizer?.stop(); }, limit);
    hardTimer = setTimeout(() => {
      if (ownsRecognizer(token)) {
        try { recognizer?.abort(); } catch { /* noop */ }
      }
      finish();
    }, limit + 15000);
    recognizer
      .requestPermissionsAsync()
      .then((p) => {
        if (!p.granted) return finish();
        if (done || !ownsRecognizer(token)) return;
        recognizer!.start({
          lang: LANG,
          interimResults: false,
          continuous: true,
          // On-device avoids the "Server disconnected" error when streaming a file to the online service.
          requiresOnDeviceRecognition: opts.onDevice,
          // The file is decoded but not resampled, so the recognizer must be told the file's real rate.
          audioSource: { uri, sampleRate: opts.sampleRate, audioChannels: opts.channels },
        });
      })
      .catch(() => finish());
  });
}

/**
 * Transcribes a saved audio file. Tries on-device recognition first (reliable for streamed files),
 * then falls back to the online service. Needs the file's real sample rate (see audioInfo).
 * Throws (isRecognizerBusyError) when the microphone is in use or takes the recognizer meanwhile.
 */
export async function transcribeAudioFile(uri: string, opts: TranscribeOptions = {}): Promise<string> {
  const onDevice = await transcribeOnce(uri, { ...opts, onDevice: true });
  if (onDevice) return onDevice;
  return transcribeOnce(uri, { ...opts, onDevice: false });
}
