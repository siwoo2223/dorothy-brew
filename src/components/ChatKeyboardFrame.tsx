/**
 * 대화 화면 전체를 감싸 키보드가 올라오면 그만큼 아래를 비워 입력창이 키보드 바로 위에 붙게 한다.
 *
 * A 화면(본앱): 대화 화면의 바닥은 늘 '화면 바닥 − 안드로이드 내비게이션 바(insets.bottom)'에 있다(ANavigator의
 * sceneStyle). 그래서 화면 위치를 재지 않고 '키보드 높이 − insets.bottom'만큼만 비운다. 빌드 301~305에서는
 * KeyboardAvoidingView(automaticOffset)가 화면 위치를 잘못 재서 덜 비워, 키보드가 입력창을 가렸다.
 * 키보드 높이는 내비게이션 바까지 포함한 값이다(_layout의 KeyboardProvider navigationBarTranslucent).
 * B·C 화면은 그대로 둔다.
 */
import type { ReactNode } from 'react';
import type { GestureResponderEvent } from 'react-native';
import { KeyboardAvoidingView, useReanimatedKeyboardAnimation } from 'react-native-keyboard-controller';
import Reanimated, { useAnimatedStyle } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { LAYOUT } from '../lib/layout';

type Props = {
  children: ReactNode;
  onTouchStart?: (e: GestureResponderEvent) => void;
  onTouchEnd?: (e: GestureResponderEvent) => void;
};

/** 키보드 높이(내비게이션 바 포함)에서 화면 아래 여백을 뺀 만큼 비운다. 음수면 0. */
export function keyboardGap(keyboardHeight: number, bottomInset: number): number {
  'worklet';
  return Math.max(0, keyboardHeight - bottomInset);
}

function AFrame({ children, onTouchStart, onTouchEnd }: Props) {
  const insets = useSafeAreaInsets();
  // height: 키보드가 열린 만큼의 음수(닫히면 0), 키보드 애니메이션을 따라 매 프레임 바뀐다.
  const { height } = useReanimatedKeyboardAnimation();
  const bottom = insets.bottom;
  const pad = useAnimatedStyle(() => ({ paddingBottom: keyboardGap(-height.value, bottom) }), [bottom]);
  return (
    <Reanimated.View style={[{ flex: 1 }, pad]} onTouchStart={onTouchStart} onTouchEnd={onTouchEnd}>
      {children}
    </Reanimated.View>
  );
}

export function ChatKeyboardFrame(props: Props) {
  if (LAYOUT === 'a') return <AFrame {...props} />;
  // automaticOffset measures where the screen sits (below the header), so no hand-tuned offset is needed.
  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding" automaticOffset onTouchStart={props.onTouchStart} onTouchEnd={props.onTouchEnd}>
      {props.children}
    </KeyboardAvoidingView>
  );
}
