/**
 * sendRoute.ts 에 끼우는 실제 길들(휴대폰 알림 답장 · 사무실 PC 카톡 줄 · 공유 화면).
 * 화면·대화 두뇌는 sendKakaoCard 만 부른다. '멈춘 카드' 표시 저장소는 sendUnsure.ts.
 */
import { Platform, Share } from 'react-native';

import { companyConfigured } from './company';
import * as inbox from './inbox';
import { officeRooms, officeSend } from './officePc';
import { runKakaoSend, type RouteCard, type SendResult, type SendRouteDeps } from './sendRoute';
import { unsureMarks } from './sendUnsure';
import { followOfficeSend } from './watches';

/** 사무실 PC 상태 읽기는 이만큼만 기다린다(읽기뿐이라 끊어도 안전). 줄에 넣는 호출에는 시간 제한을 따로 두지 않는다. */
const ROOMS_WAIT_MS = 8000;
const LAST_APP_SINCE_MS = 7 * 24 * 60 * 60 * 1000;

// 멈춘 카드 표시 저장소는 sendUnsure.ts(백그라운드도 읽는 가벼운 모듈). 예전 자리에서도 쓸 수 있게 다시 내보낸다.
export { unsureStore } from './sendUnsure';

/** 그 이름의 방에 휴대폰 알림을 마지막으로 보낸 메신저 이름(최근 7일. 모르면 null). 확인 카드를 만들 때 카드에 적어 둔다. */
export async function lastAppOf(room: string): Promise<string | null> {
  const list = await inbox.getMessages(Date.now() - LAST_APP_SINCE_MS, 3000).catch(() => []);
  let last: inbox.InboxMessage | null = null;
  for (const m of Array.isArray(list) ? list : []) if (m && m.conversation === room && (!last || m.time >= last.time)) last = m;
  return last && typeof last.app === 'string' && last.app ? last.app : null;
}

/** 사장님이 멈춘 카드의 [나갔어요]·[안 나갔어요]를 눌렀을 때: 멈춤 표시를 지운다(못 지우면 던진다). */
export const clearUnsure = (id: string): Promise<void> => unsureMarks.clear(id);

function withTimeout<T>(p: Promise<T>, ms: number, why: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(why)), ms);
    p.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (e) => {
        clearTimeout(timer);
        reject(e);
      },
    );
  });
}

const realDeps = (): SendRouteDeps => ({
  repliableRooms: (maxAgeMs) => inbox.repliableRooms(maxAgeMs),
  lastAppOf: (room) => lastAppOf(room),
  // 네이티브가 일부러 돌려준 {ok:false}만 '안 됨'. 호출 자체가 깨지면 던져서(나갔는지 모름) 길 이어 가기를 멈추게 한다.
  replyToRoom: (room, text) => inbox.replyToRoomStrict(room, text),
  companyOn: () => companyConfigured(),
  officeRooms: (q) => withTimeout(officeRooms(q), ROOMS_WAIT_MS, '응답이 늦어요'),
  officeSend: (room, text, clientId) => officeSend(room, text, clientId),
  followOfficeSend: () => followOfficeSend(),
  shareToKakao: (text) => inbox.shareToKakao(text),
  systemShare: async (text) => {
    // 휴대폰은 공유창이 뜨면 된 것(닫힐 때까지 기다리지 않는다). PC(웹)는 브라우저가 못 열면 실패.
    if (Platform.OS === 'web') return Share.share({ message: text }).then(() => true, () => false);
    Share.share({ message: text }).catch(() => {});
    return true;
  },
  unsure: unsureMarks,
});

/** 확인 카드의 [보내기]를 누른 뒤(인증번호·빨간 경고 검사를 지난 뒤)에만 부른다. */
export function sendKakaoCard(card: RouteCard): Promise<SendResult> {
  return runKakaoSend(card, realDeps());
}
