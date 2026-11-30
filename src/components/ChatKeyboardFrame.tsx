/**
 * 화면 전체를 감싸 키보드가 올라오면 그만큼 아래를 비워 입력창(또는 고치는 칸)이 키보드 바로 위에 오게 한다.
 *
 * 키보드 높이는 안드로이드 기본 신호(lib/keyboardPad)로 받는다 — 내비게이션 바를 뺀 높이라, 화면 바닥이
 * 내비게이션 바 위에 있는 A 화면에서는 그대로 비우면 된다. 폰이 창 크기를 스스로 줄여 주는 경우(그만큼 이 틀의
 * 높이가 줄어듦)는 줄어든 만큼 덜 비운다. 애니메이션 없이 보통 레이아웃으로만 비운다.
 *
 * 빌드 307~318은 react-native-keyboard-controller(Reanimated)를 썼는데, 그 뒤로 대화 화면이 눌러야만 새로
 * 그려졌다(새 말풍선 자리에 빈칸, 맨 위에 멈춘 목록). 그 부품은 앱에서 뺐다.
 */
import { useState, type ReactNode } from 'react';
import type { GestureResponderEvent, LayoutChangeEvent } from 'react-native';
import { View } from 'react-native';

import { keyboardPad, useKeyboardHeight } from '../lib/keyboardPad';

type Props = {
  children: ReactNode;
  onTouchStart?: (e: GestureResponderEvent) => void;
  onTouchEnd?: (e: GestureResponderEvent) => void;
};

export function ChatKeyboardFrame({ children, onTouchStart, onTouchEnd }: Props) {
  const kb = useKeyboardHeight();
  // 키보드가 닫혀 있을 때의 이 틀 높이. 열린 뒤 높이가 줄었다면 폰이 그만큼 이미 올려 준 것.
  const [baseH, setBaseH] = useState(0);
  const [h, setH] = useState(0);
  const onLayout = (e: LayoutChangeEvent) => {
    const next = e.nativeEvent.layout.height;
    if (kb === 0) setBaseH(next);
    setH(next);
  };
  const shrink = kb > 0 && baseH > 0 && h > 0 ? baseH - h : 0;
  const pad = keyboardPad(kb, shrink);
  return (
    <View style={{ flex: 1, paddingBottom: pad }} onLayout={onLayout} onTouchStart={onTouchStart} onTouchEnd={onTouchEnd}>
      {children}
    </View>
  );
}
