// Optional Gemini integration: turns a call recording's audio into a Korean summary (+ action items)
// in one call, so Dorothy can "remember" what a call was about. The key lives only on this device
// (SecureStore, like the Claude key) and the audio is sent to Google's Gemini API when the owner
// has turned this on. Free tier is generous; the model is cheap.
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

const KEY = 'dorothy.geminiApiKey';
// gemini-2.0-flash was retired (404); Google's own error points to the current flash model.
const MODEL = 'gemini-3.8-flash';
const ENDPOINT = (model: string, key: string) =>
  `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(key)}`;

async function getKey(): Promise<string> {
  try {
    const v = Platform.OS === 'web' ? await AsyncStorage.getItem(KEY) : await SecureStore.getItemAsync(KEY);
    return v ?? '';
  } catch {
    return '';
  }
}

export async function setGeminiKey(value: string): Promise<void> {
  const v = value.trim();
  if (Platform.OS === 'web') {
    if (v) await AsyncStorage.setItem(KEY, v); else await AsyncStorage.removeItem(KEY);
  } else {
    if (v) await SecureStore.setItemAsync(KEY, v); else await SecureStore.deleteItemAsync(KEY);
  }
}

export async function geminiConfigured(): Promise<boolean> {
  return !!(await getKey());
}

/** Last 4 chars for a "saved (…abcd)" hint, or '' when not set. */
export async function geminiKeyHint(): Promise<string> {
  const k = await getKey();
  return k ? k.slice(-4) : '';
}

// 끝의 '다음 할 일' 목록은 늘 같은 모양이다 — 도로시가 이 목록으로 할 일 후보를 만든다(callTodos.ts).
const PROMPT =
  '이 통화 녹음을 듣고 한국어로 정리해 줘. 녹음한 사람은 휴대폰 주인(사장님)이야. 형식:\n' +
  '1) 한 줄 요약\n' +
  '2) 핵심 내용 (불릿 2~5개)\n' +
  '3) 맨 끝에 항상 "다음 할 일" 제목을 쓰고, 사장님이 해야 할 일을 한 줄씩: "- 무엇을 · 누구에게(누구와) · 언제까지(들린 그대로, 없으면 기한 없음) · 화물/항차/B/L 번호(들렸으면)". ' +
  '상대가 하기로 한 일은 "- (상대) …"로 따로 적어. 할 일이 없으면 "- 없음" 한 줄.\n' +
  '녹음에 없는 내용은 지어내지 말고, 잘 안 들리는 부분은 "불명확"이라고 해. 사람 이름/숫자는 들린 그대로.';

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * One generateContent call with retry on transient errors (429 rate limit, 503 overload, 5xx, network).
 * Permanent errors (bad key, bad request) throw immediately. Returns the text, throwing on real failure.
 */
async function postGemini(bodyObj: unknown, attempts = 3): Promise<string> {
  const key = await getKey();
  if (!key) throw new Error('Gemini 키가 없어요. 설정에서 넣어 주세요.');
  let lastErr = '알 수 없는 오류';
  for (let a = 0; a < attempts; a++) {
    let res: Response | null = null;
    try {
      res = await fetch(ENDPOINT(MODEL, key), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(bodyObj),
      });
    } catch {
      lastErr = 'Gemini 서버에 연결할 수 없어요(인터넷 확인).';
      await sleep(1500 * (a + 1));
      continue;
    }
    const text = await res.text();
    if (res.ok) {
      let json: { candidates?: { content?: { parts?: { text?: string }[] } }[] };
      try { json = JSON.parse(text); } catch { throw new Error('Gemini 응답을 읽지 못했어요.'); }
      const out = (json.candidates?.[0]?.content?.parts ?? []).map((p) => p.text ?? '').filter(Boolean).join('\n').trim();
      if (!out) throw new Error('Gemini가 빈 요약을 돌려줬어요.');
      return out;
    }
    // Permanent — don't retry.
    if (res.status === 401 || res.status === 403) throw new Error('Gemini 키가 올바르지 않아요. 설정에서 다시 넣어 주세요.');
    if (res.status === 400) throw new Error('Gemini가 이 녹음을 처리하지 못했어요(형식/키 확인).');
    // Transient — back off and retry.
    if (res.status === 429 || res.status === 503 || res.status >= 500) {
      lastErr = res.status === 429 ? 'Gemini 무료 한도를 잠시 초과했어요.' : `Gemini 일시 오류 ${res.status}`;
      await sleep(2000 * (a + 1));
      continue;
    }
    throw new Error(`Gemini 오류 ${res.status}: ${text.slice(0, 160)}`);
  }
  throw new Error(`${lastErr} (재시도 ${attempts}회 실패)`);
}

/** Summarizes a call TRANSCRIPT (text) with Gemini — used when the audio was transcribed on-device
 * first (so formats like m4a that Gemini can't read directly still work). Throws on failure. */
export async function summarizeCallText(transcript: string): Promise<string> {
  const body = `${PROMPT}\n\n<통화_녹취>\n${transcript.slice(0, 20000)}\n</통화_녹취>`;
  return postGemini({ contents: [{ parts: [{ text: body }] }], generationConfig: { temperature: 0.2 } });
}

/** Sends the recording audio (base64) to Gemini and returns a Korean summary. Throws on failure. */
export async function summarizeCallAudio(base64: string, mimeType: string): Promise<string> {
  return postGemini({
    contents: [{ parts: [{ inline_data: { mime_type: mimeType, data: base64 } }, { text: PROMPT }] }],
    generationConfig: { temperature: 0.2 },
  });
}

/** 회의 녹음 정리(meetingAi.ts)가 같은 키·모델로 직접 부르게(긴 녹음은 Files API로 올린다). */
export const geminiApiKey = getKey;
export const GEMINI_MODEL = MODEL;
