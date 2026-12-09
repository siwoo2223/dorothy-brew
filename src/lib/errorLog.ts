// 작은 오류 기록장: 저장 실패·백그라운드 작업 실패처럼 화면에 바로 안 보이는 오류를 최근 50개만 남긴다.
// 버그 신고(건의·버그 신고 화면)에 함께 실어 보내거나, 개발자가 원인을 찾을 때 쓴다.
// React 없이도 돌아가야 한다(백그라운드 작업에서도 부름) — AsyncStorage만 쓴다. 절대 throw하지 않는다.
import AsyncStorage from '@react-native-async-storage/async-storage';

import { logEvent } from './serverLog';

const KEY = 'dorothy.errorLog';
const MAX = 50;

export type ErrorEntry = { at: string; where: string; message: string };

// 쓰기를 한 줄로 세워(직렬화) 동시에 여러 오류가 와도 서로 덮어쓰지 않게 한다.
let chain: Promise<void> = Promise.resolve();

/** 비밀(키·토큰)이 오류 문구에 섞여 있으면 가린다. 버그 신고로 밖에 나갈 수 있으므로. */
function redact(s: string): string {
  return s
    .replace(/sk-ant-[A-Za-z0-9_-]+/g, 'sk-ant-***')
    // GitHub 토큰(개발 요청 연결): 오류 기록은 개발 요청 글에 실려 GitHub에 올라갈 수 있다.
    .replace(/github_pat_[A-Za-z0-9_]+/g, 'github_pat_***')
    .replace(/\bgh[pousr]_[A-Za-z0-9]{20,}/g, 'gh*_***')
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer ***')
    .replace(/([?&](?:key|token|access_token|refresh_token)=)[^&\s]+/gi, '$1***')
    .replace(/ya29\.[A-Za-z0-9._-]+/g, 'ya29.***');
}

function messageOf(err: unknown): string {
  if (err instanceof Error) return err.message || err.name || 'Error';
  if (typeof err === 'string') return err;
  try {
    return JSON.stringify(err) ?? String(err);
  } catch {
    return String(err);
  }
}

/**
 * 오류 한 건을 기록한다(최근 50개 유지). 어디서(where) 무엇이(err) 잘못됐는지. 기다릴 필요 없고 절대 실패하지 않는다.
 * 다른 모듈에서도 그냥 부르면 된다: logError('backup.auto', e)
 */
export function logError(where: string, err: unknown): void {
  let entry: ErrorEntry;
  try {
    entry = { at: new Date().toISOString(), where: String(where).slice(0, 80), message: redact(messageOf(err)).slice(0, 500) };
  } catch {
    return;
  }
  if (__DEV__) console.warn(`[도로시 오류] ${entry.where}: ${entry.message}`);
  // 회사 서버 기록장에도(영구 보관·검색). 회사 미연결이면 폰 대기 줄에만 쌓였다가 연결 뒤 올라간다.
  try {
    logEvent(entry.where, 'error', entry.message);
  } catch {
    // 기록장이 안 돼도 여기 기록은 계속
  }
  chain = chain.then(async () => {
    try {
      const raw = await AsyncStorage.getItem(KEY);
      let list: ErrorEntry[] = [];
      try {
        const parsed = raw ? JSON.parse(raw) : [];
        if (Array.isArray(parsed)) list = parsed;
      } catch {
        // 깨진 기록장은 새로 시작
      }
      list.push(entry);
      await AsyncStorage.setItem(KEY, JSON.stringify(list.slice(-MAX)));
    } catch {
      // 저장소 자체가 안 되면 더 할 수 있는 게 없다
    }
  });
}

/** 최근 오류 기록(오래된 것 → 최신 순). 읽지 못하면 빈 목록. */
export async function readErrorLog(): Promise<ErrorEntry[]> {
  await chain.catch(() => {});
  try {
    const raw = await AsyncStorage.getItem(KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? (parsed as ErrorEntry[]) : [];
  } catch {
    return [];
  }
}

/** 오류 기록을 비운다. */
export async function clearErrorLog(): Promise<void> {
  await chain.catch(() => {});
  await AsyncStorage.removeItem(KEY).catch(() => {});
}
