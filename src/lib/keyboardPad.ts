/**
 * 키보드 높이를 안드로이드 기본 신호(react-native Keyboard)로만 받는다.
 *
 * 빌드 307~318은 react-native-keyboard-controller(안에서 Reanimated 애니메이션 엔진을 씀)로 키보드를 따라갔다.
 * 그 뒤로 대화 화면이 '화면을 한 번 눌러야' 새 말풍선·스크롤이 그려졌다(사장님 영상·사진). 키보드 처리에서
 * 그 부품을 통째로 빼고, 키보드가 다 열린/닫힌 뒤 한 번씩 오는 기본 신호만 쓴다(매 프레임 바꾸는 것 없음).
 */
import { useEffect, useState } from 'react';
import { Keyboard } from 'react-native';

/**
 * 아래를 얼마나 비울지. kb = 키보드 높이(안드로이드는 내비게이션 바를 뺀 값), shrink = 키보드가 열리며
 * 시스템이 이미 줄여 준 화면 높이(창 크기 조절 방식인 폰). 이미 줄어든 만큼은 또 비우지 않는다.
 */
export function keyboardPad(kb: number, shrink: number): number {
  if (!(kb > 0)) return 0;
  return Math.max(0, Math.round(kb - Math.max(0, shrink)));
}

/** 지금 키보드 높이(닫혀 있으면 0). 키보드가 다 열리거나 닫힌 뒤에만 바뀐다. */
export function useKeyboardHeight(): number {
  const [h, setH] = useState(() => (Keyboard.isVisible() ? (Keyboard.metrics()?.height ?? 0) : 0));
  useEffect(() => {
    const show = Keyboard.addListener('keyboardDidShow', (e) => setH(e.endCoordinates?.height ?? 0));
    const hide = Keyboard.addListener('keyboardDidHide', () => setH(0));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);
  return h;
}
