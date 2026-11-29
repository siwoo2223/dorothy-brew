import AsyncStorage from '@react-native-async-storage/async-storage';
import * as BackgroundTask from 'expo-background-task';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

import { mineOwnerFacts, mineOwnerStyle } from './assistant';
import * as company from './company';
import { logError } from './errorLog';
import * as google from './google';
import * as inbox from './inbox';
import { peekIncoming } from './incoming';
import { readDismissedKeys, readQueuedContents } from './memoryReview';
import { memoryKey } from './recall';
import { PROACTIVE_TASK } from './proactiveTask';
import type { AppState } from './store';

/**
 * "먼저 알려주기"와 다른 백그라운드 일(사장님 자동 파악·말투 학습·통화 녹음 올리기·드라이브 백업)을 위한
 * 주기 작업의 등록/해제와, 설정 화면에서도 쓰는 '지금 파악/학습' 함수들. 실제 백그라운드 실행 코드와
 * TaskManager.defineTask는 proactiveTask.ts에 있다(index.js가 맨 먼저 불러, 앱이 꺼진 뒤에도 정의되게).
 * Android가 대략 15~30분마다 알아서 돌린다(정확한 시각은 아님).
 */
const ENABLED_KEY = 'dorothy.proactive';
const API_KEY = 'dorothy.anthropicApiKey';

export async function isProactiveEnabled(): Promise<boolean> {
  const raw = await AsyncStorage.getItem(ENABLED_KEY);
  return raw ? JSON.parse(raw) : false;
}

/** '먼저 알려주기'를 켜고 끈다. 주기 작업은 다른 백그라운드 일이 남아 있으면 계속 둔다. */
export async function setProactive(enabled: boolean): Promise<void> {
  await AsyncStorage.setItem(ENABLED_KEY, JSON.stringify(enabled));
  await ensureProactiveRegistered();
}

/**
 * 주기 작업이 필요한지: 먼저 알려주기, 사장님 자동 파악·말투 학습·아침 브리핑 미리 만들기(Claude 키가 있을 때),
 * 통화 녹음 자동 백업, 드라이브 백업(구글 연결) 중 하나라도 켜져 있으면.
 */
export async function backgroundWanted(): Promise<boolean> {
  const [pro, self, style, rec, brief] = await Promise.all([
    AsyncStorage.getItem(ENABLED_KEY).catch(() => null),
    AsyncStorage.getItem('dorothy.selfProfile').catch(() => null),
    AsyncStorage.getItem('dorothy.styleLearn').catch(() => null),
    AsyncStorage.getItem('dorothy.rec.enabled').catch(() => null),
    AsyncStorage.getItem('dorothy.briefingHour').catch(() => null),
  ]);
  if (pro === 'true' || rec === 'true') return true;
  const hasKey = !!(Platform.OS === 'web' ? '' : await SecureStore.getItemAsync(API_KEY).catch(() => ''));
  // 아침 브리핑을 켰으면 알림 전에 미리 만들어 두고 2주치 알림을 채우려고 돈다.
  if (hasKey && (self !== 'false' || style !== 'false' || !!brief)) return true;
  return (await google.connectedEmails().catch(() => [] as string[])).length > 0;
}

/** 앱을 열 때마다 등록 상태를 맞춘다(OS가 지웠어도 다시 등록, 다 꺼졌으면 해제). */
export async function ensureProactiveRegistered(): Promise<void> {
  if (Platform.OS === 'web') return;
  try {
    if (await backgroundWanted()) await BackgroundTask.registerTaskAsync(PROACTIVE_TASK, { minimumInterval: 30 });
    else await BackgroundTask.unregisterTaskAsync(PROACTIVE_TASK);
  } catch (e) {
    logError('bg.register', e);
  }
}

/**
 * 사장(사용자)이 말로 알려주지 않아도, 최근 메시지·통화 상대·회사 활동패턴을 보고 '사장에 대한 새 사실'을
 * 스스로 뽑아 (아직 저장하지 않고) 돌려준다. 백그라운드 자동 파악과 설정의 '지금 바로 파악' 버튼이 함께 쓴다.
 * 이미 기억에 있는 것은 제외한다. 폰 연결·회사 연결이 하나도 없으면 빈 배열.
 */
export async function profileOwnerNow(state: AppState): Promise<{ category: string; content: string }[]> {
  if (!state.apiKey || state.model === 'local') return [];
  const since = Date.now() - 14 * 24 * 60 * 60 * 1000; // 최근 2주
  const status = await inbox.inboxStatus();
  const [messages, calls] = await Promise.all([
    status.messages ? inbox.getMessages(since, 300) : Promise.resolve([]),
    status.calls ? inbox.getCalls(since, 80) : Promise.resolve([]),
  ]);
  const memRaw = await AsyncStorage.getItem('dorothy.memories');
  const stored: { content: string }[] = memRaw ? JSON.parse(memRaw) : [];
  // 백그라운드가 찾아 두고 앱이 아직 합치지 않은 것(받은 함)도 '이미 아는 것'으로 친다.
  const pending = await peekIncoming<{ id: string; content: string }>('memories').then((b) => b.items).catch(() => []);
  // 확인을 기다리는 것도 '이미 아는 것'(같은 걸 또 묻지 않게).
  const queued = (await readQueuedContents()).map((content) => ({ content }));
  const mem: { content: string }[] = [...(Array.isArray(stored) ? stored : []), ...pending, ...queued];
  const known = mem.map((m) => `- ${m.content}`).join('\n') || '(없음)';
  const msgBlob = messages.length ? inbox.formatMessages(messages.slice(-150), 6000) : '';
  const callBlob = calls
    .slice(-40)
    .map((c) => `${c.type === 'missed' ? '[부재중] ' : ''}${c.name || c.number || ''}`.trim())
    .filter(Boolean)
    .join(', ');
  let patternBlob = '';
  try { if (await company.loadCompanyConfig()) patternBlob = await company.fetchCompanyPattern().catch(() => ''); } catch { /* 회사 미연결은 그냥 넘어감 */ }
  if (!msgBlob && !callBlob && !patternBlob) return [];
  const ctx =
    `<이미_아는_사실>\n${known}\n</이미_아는_사실>\n\n` +
    (msgBlob ? `<최근_메시지>\n${msgBlob}\n</최근_메시지>\n\n` : '') +
    (callBlob ? `<최근_통화상대>\n${callBlob}\n</최근_통화상대>\n\n` : '') +
    (patternBlob ? `<회사_활동패턴>\n${patternBlob.slice(0, 2500)}\n</회사_활동패턴>` : '');
  const facts = await mineOwnerFacts(state, ctx).catch(() => []);
  // 사장님이 '아니에요'로 버린 사실도 다시 내밀지 않는다.
  const existing = new Set([...mem.map((m) => memoryKey(String(m.content ?? ''))), ...(await readDismissedKeys())]);
  return facts.filter((f) => f.content && !existing.has(memoryKey(f.content)));
}

/**
 * 사장님의 '말투·성격'을 학습한다. 사장님이 실제로 쓴 글만 재료로 쓴다: (1) 도로시에게 직접 쓴 말,
 * (2) 사장님이 보낸 문자(SMS sent). 받은 메시지(남의 말투)는 섞지 않는다. 이전 설명서가 있으면 보완한다.
 * 결과는 "사장님처럼 쓰는 법" 설명서 문자열(없으면 ''). 설정의 '지금 학습'과 백그라운드 자동 학습이 함께 쓴다.
 */
export async function learnOwnerStyleNow(state: AppState): Promise<string> {
  if (!state.apiKey || state.model === 'local') return '';
  const since = Date.now() - 60 * 24 * 60 * 60 * 1000; // 최근 2달

  // 1) 사장님이 도로시에게 직접 쓴 말 — 가장 확실한 본인 글. 메모리의 chat을 먼저, 없으면 저장소에서.
  let mine: { text: string }[] = (state.chat ?? []).filter((c) => c.role === 'user' && c.text?.trim());
  if (!mine.length) {
    try {
      const raw = await AsyncStorage.getItem('dorothy.chat');
      const chat: { role: string; text: string }[] = raw ? JSON.parse(raw) : [];
      mine = chat.filter((c) => c.role === 'user' && c.text?.trim());
    } catch { /* ignore */ }
  }
  const chatBlob = mine
    .slice(-60)
    .map((c) => `- ${c.text.replace(/\s+/g, ' ').trim().slice(0, 300)}`)
    .join('\n');

  // 2) 사장님이 보낸 문자(SMS sent) — 본인이 밖으로 쓴 글.
  let smsBlob = '';
  try {
    const status = await inbox.inboxStatus();
    if (status.sms) {
      const sms = await inbox.getSms(since, 200);
      smsBlob = sms
        .filter((s) => s.type === 'sent' && s.body?.trim() && s.body.trim().length > 1)
        .slice(-60)
        .map((s) => `- ${s.body.replace(/\s+/g, ' ').trim().slice(0, 300)}`)
        .join('\n');
    }
  } catch { /* ignore */ }

  if (!chatBlob && !smsBlob) return '';

  let prev = '';
  try {
    prev = state.styleProfile?.guide || '';
    if (!prev) {
      const raw = await AsyncStorage.getItem('dorothy.styleProfile');
      prev = raw ? (JSON.parse(raw).guide ?? '') : '';
    }
  } catch { /* ignore */ }

  const ctx =
    (chatBlob ? `<도로시에게_쓴_말>\n${chatBlob}\n</도로시에게_쓴_말>\n\n` : '') +
    (smsBlob ? `<보낸_문자>\n${smsBlob}\n</보낸_문자>` : '');
  return (await mineOwnerStyle(state, ctx, prev).catch(() => '')).trim();
}
