// '🔎 도로시가 확인했어요' 줄(dorothy:/src?…)을 눌렀을 때 원래 앱의 그 대화·메일·전화를 연다.
// 메신저 방: 그 방 알림을 누른 것과 같은 동작(네이티브 openConversation) → 안 되면 그 메신저만 연다.
// 메일: 지메일(웹 주소 — 안드로이드는 지메일 앱이 있으면 앱으로). 부재중: 다이얼 화면에 번호만 채운다(걸지 않음).
// PC(웹)에서는 메일만 열리고, 방·전화는 '폰에서만 열 수 있어요'.
import { Alert, Linking, Platform, ToastAndroid } from 'react-native';

import { markExternalLaunch } from './appReturn';
import { phoneAppFor } from './sendRoute';
import { mailWebUrl, type SrcRef } from './srcLink';

/** 짧은 안내 한 줄(안드로이드는 토스트, PC는 브라우저 알림창). */
function notice(msg: string): void {
  try {
    if (Platform.OS === 'android') ToastAndroid.show(msg, ToastAndroid.SHORT);
    else if (Platform.OS === 'web' && typeof globalThis.alert === 'function') globalThis.alert(msg);
    else Alert.alert(msg);
  } catch {
    // 안내를 못 띄워도 앱은 계속.
  }
}

/** '카카오톡을', 'Telegram 앱을', '문자 앱을' — 받침에 맞춘 조사까지. */
export function appObject(app: string): string {
  const name = app === '문자' || !/[가-힣]$/.test(app) ? `${app} 앱` : app;
  const code = name.charCodeAt(name.length - 1) - 0xac00;
  return `${name}${code >= 0 && code <= 11171 && code % 28 !== 0 ? '을' : '를'}`;
}

// 네이티브 openConversation이 없는 옛 빌드에서라도 그 메신저는 열리게: 메신저 자체 주소(방까지는 못 감).
const APP_SCHEMES: Record<string, string> = {
  카카오톡: 'kakaotalk://',
  Telegram: 'tg://',
  Viber: 'viber://',
  WhatsApp: 'whatsapp://',
  LINE: 'line://',
};

export async function openSource(ref: SrcRef): Promise<void> {
  if (ref.kind === 'mail') {
    if (Platform.OS !== 'web') markExternalLaunch();
    await Linking.openURL(mailWebUrl(ref.id, ref.account)).catch(() => notice('지메일을 열지 못했어요'));
    return;
  }
  if (Platform.OS === 'web') {
    notice('폰에서만 열 수 있어요');
    return;
  }
  if (ref.kind === 'call') {
    markExternalLaunch();
    await Linking.openURL(`tel:${ref.number}`).catch(() => notice('전화 앱을 열지 못했어요'));
    return;
  }
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const inbox: typeof import('./inbox') = require('./inbox');
  // #232: 사무실 PC 카톡에서 본 방은 휴대폰 카카오톡(같은 계정)으로 연다 — '카카오톡(사무실 PC) 앱을 열지 못했어요'로 끝나지 않게.
  const app = phoneAppFor(ref.app);
  if (await inbox.openConversation(app, ref.room).catch(() => false)) return;
  const scheme = APP_SCHEMES[app];
  if (scheme) {
    markExternalLaunch();
    if (await Linking.openURL(scheme).then(() => true, () => false)) return;
  }
  notice(`${appObject(app)} 열지 못했어요`);
}
