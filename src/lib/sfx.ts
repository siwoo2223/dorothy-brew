import { createAudioPlayer, type AudioPlayer } from 'expo-audio';

import { getSkinPref } from './skin';
import { isSpeaking } from './voice';

/**
 * 8비트 효과음(assets/sounds, scripts/make-sfx.mjs로 만든 사각파 소리).
 * 설정 → 화면 꾸미기의 '효과음'이 켜져 있고, 도트 스타일일 때만 낸다(예전 모습을 고른 사람에겐 조용히).
 * 도로시가 소리 내어 읽는 중엔 내지 않는다(말을 끊거나 대기 모드 마이크가 삑 소리를 듣지 않게).
 */
export type Sfx = 'send' | 'receive' | 'done' | 'levelup';

const SOURCES: Record<Sfx, number> = {
  send: require('../../assets/sounds/send.wav'),
  receive: require('../../assets/sounds/receive.wav'),
  done: require('../../assets/sounds/done.wav'),
  levelup: require('../../assets/sounds/levelup.wav'),
};

// 소리마다 플레이어 하나를 만들어 두고 되감아 다시 튼다(누를 때마다 새로 만들면 늦고 메모리가 샌다).
const players: Partial<Record<Sfx, AudioPlayer>> = {};

export function playSfx(name: Sfx) {
  const pref = getSkinPref();
  if (!pref.sound || pref.skin === 'classic' || isSpeaking()) return;
  try {
    let p = players[name];
    if (!p) {
      p = createAudioPlayer(SOURCES[name]);
      p.volume = 0.6;
      players[name] = p;
    }
    p.seekTo(0).catch(() => {});
    p.play();
  } catch {
    // 효과음은 덤: 실패해도 아무 일 없던 것처럼.
  }
}
