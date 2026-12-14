// 워드프레스 연결(설정 → 📝 워드프레스 연결)과 블로그 글 확인 카드가 쓰는 기기 쪽 배선: 연결 정보 보관, 연결 테스트, 올리기.
// 규칙·요청 모양·검사는 모두 wordpressLogic.ts(순수, 테스트됨)에 있다.
//
// 보안: 앱 비밀번호는 이 기기의 보안 저장소(SecureStore)에만 있고, 화면에는 끝 4자리만 보인다. 오류 기록·채팅·백업에 넣지 않는다
// (backup.ts 는 정해진 칸만 복사하고 이 파일의 칸은 거기 없다). 올리기는 사장님이 카드의 버튼을 누른 뒤에만 한다.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { fetch as expoFetch } from 'expo/fetch';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

import { getNeverShare } from './neverShare';
import {
  hostOf,
  planSave,
  prepareNaverPaste,
  runWpPublish,
  wpTest,
  type LedgerEntry,
  type WpCreds,
  type WpFetch,
  type WpMode,
  type WpPostAction,
  type WpResult,
  type WpTestResult,
} from './wordpressLogic';

export type { WpMode, WpPostAction, WpResult, WpTestResult } from './wordpressLogic';
export { NAVER_WRITE_URL, proposeWpPost, publicWarnings } from './wordpressLogic';

const SITE_KEY = 'dorothy.wpSite';
const USER_KEY = 'dorothy.wpUser';
const PASS_KEY = 'dorothy.wpAppPassword';
const LEDGER_KEY = 'dorothy.wpLedger';

let cache: WpCreds | null = null;

async function readCreds(): Promise<WpCreds> {
  if (cache) return cache;
  let site = '';
  let user = '';
  let password = '';
  try {
    site = ((await AsyncStorage.getItem(SITE_KEY)) ?? '').trim();
    user = ((await AsyncStorage.getItem(USER_KEY)) ?? '').trim();
    password = ((Platform.OS === 'web' ? await AsyncStorage.getItem(PASS_KEY) : await SecureStore.getItemAsync(PASS_KEY)) ?? '').trim();
  } catch {
    // 못 읽으면 연결 안 된 것으로 본다.
  }
  cache = { site, user, password };
  return cache;
}

export type WpInfo = { site: string; user: string; /** 앱 비밀번호 끝 4자리(없으면 ''). */ hint: string; connected: boolean };

/** 화면에 보일 연결 상태. 비밀번호는 끝 4자리만 나간다. */
export async function getWpInfo(): Promise<WpInfo> {
  const c = await readCreds();
  return { site: c.site, user: c.user, hint: c.password ? c.password.slice(-4) : '', connected: !!(c.site && c.user && c.password) };
}

export async function wpConnected(): Promise<boolean> {
  return (await getWpInfo()).connected;
}

/** 설정 카드의 [저장]. 돌려주는 값: 안 됐으면 이유, 됐으면 null. 비밀번호 칸을 비우면 저장된 것을 그대로 둔다(주소가 바뀌면 다시 받아야 함). */
export async function saveWp(input: { site: string; user: string; password: string }): Promise<string | null> {
  const prev = await readCreds();
  const plan = planSave({ site: prev.site, hasPassword: !!prev.password }, input);
  if (!plan.ok) return plan.error;
  await AsyncStorage.setItem(SITE_KEY, plan.site);
  await AsyncStorage.setItem(USER_KEY, plan.user);
  if (plan.password) {
    if (Platform.OS === 'web') await AsyncStorage.setItem(PASS_KEY, plan.password);
    else await SecureStore.setItemAsync(PASS_KEY, plan.password);
  }
  cache = { site: plan.site, user: plan.user, password: plan.password ?? prev.password };
  return null;
}

/** 연결 끊기: 주소·사용자 이름·앱 비밀번호를 이 기기에서 지운다(이미 올린 글은 그대로). */
export async function disconnectWp(): Promise<void> {
  cache = { site: '', user: '', password: '' };
  await AsyncStorage.multiRemove([SITE_KEY, USER_KEY]);
  if (Platform.OS === 'web') await AsyncStorage.removeItem(PASS_KEY);
  else await SecureStore.deleteItemAsync(PASS_KEY);
}

// 기기에서는 expo/fetch 를 쓴다: redirect 'manual' 을 지켜서, 주소가 다른 곳으로 넘겨도 따라가지 않는다.
const wpFetch: WpFetch = (url, init) =>
  (Platform.OS === 'web' ? (globalThis.fetch as unknown as WpFetch) : (expoFetch as unknown as WpFetch))(url, init);

const ledger = {
  read: async (): Promise<LedgerEntry[]> => {
    const v: unknown = JSON.parse((await AsyncStorage.getItem(LEDGER_KEY)) ?? '[]');
    return Array.isArray(v) ? (v as LedgerEntry[]) : [];
  },
  write: async (list: LedgerEntry[]) => {
    await AsyncStorage.setItem(LEDGER_KEY, JSON.stringify(list));
  },
};

const connectedCreds = async (): Promise<WpCreds | null> => {
  const c = await readCreds();
  return c.site && c.user && c.password ? c : null;
};

/** [연결 테스트]: 글은 만들지 않고 주소·로그인·권한만 본다. */
export async function testWp(): Promise<WpTestResult> {
  return wpTest(await connectedCreds(), { fetch: wpFetch });
}

export type PublishOpts = {
  /** 카드에서 '그래도'로 확인한 빨간 경고 코드. */
  acked?: readonly string[];
  /** 카드가 받아 둔 거래처 이름(공개 글에 있으면 경고). */
  names?: readonly string[];
  /** 인증번호 검사(assistant.otpBlocked — 이 파일이 assistant 를 불러오면 서로 물려서 카드가 넘겨준다). */
  otp: (text: string) => Promise<string | null>;
};

/** 카드의 [게시](publish)·[초안으로만 올리기](draft). 사장님이 누른 그때만 부른다. */
export async function publishWpPost(a: WpPostAction, mode: WpMode, opts: PublishOpts): Promise<WpResult> {
  return runWpPublish(a, mode, opts.acked, await connectedCreds(), { fetch: wpFetch, ledger, now: () => Date.now(), otp: opts.otp, neverShare: getNeverShare, names: opts.names });
}

/** 카드의 [네이버 블로그에 붙여넣기]: 검사를 지난 글만 돌려준다(복사와 글쓰기 화면 열기는 카드가, 게시는 사장님이 네이버에서). */
export async function naverPaste(a: WpPostAction, opts: PublishOpts) {
  return prepareNaverPaste(a, opts.acked, { otp: opts.otp, neverShare: getNeverShare, names: opts.names, secret: (await readCreds()).password });
}

/** 카드의 '올라갈 곳' 한 줄(비밀번호는 넣지 않는다). */
export function wpDestination(info: WpInfo | null): string {
  if (!info || !info.connected) return '워드프레스: 아직 연결 안 됨 (설정 → 📝 워드프레스 연결)';
  return `워드프레스 · ${hostOf(info.site) || info.site} (계정 ${info.user})`;
}
