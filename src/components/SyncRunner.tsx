import { useEffect } from 'react';
import { AppState } from 'react-native';

import { setSyncChangeHook, useStore } from '../lib/store';
import { connectSync, flushOnBackground, loadSyncStatus, schedule } from '../lib/sync';

/**
 * 폰 ↔ 컴퓨터 동기화를 뒤에서 돌린다(화면 없음). 저장소를 다 읽은 뒤 시작:
 * 앱을 열 때·앞으로 돌아올 때 받아 맞추고, 대화·기억·할 일 등이 바뀌면 30초 모아서 올린다.
 * 회사 서버가 연결 안 됐거나 동기화를 껐으면 아무것도 안 한다.
 */
export function SyncRunner() {
  const { loaded, getState, heldKeys, actions, state } = useStore();
  const connected = !!state.companyUrl && !!state.companyToken;

  useEffect(() => {
    if (!loaded) return;
    connectSync({ getState, heldKeys, applySync: actions.applySync });
    setSyncChangeHook(() => schedule('change'));
    loadSyncStatus();
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') schedule('foreground');
      else if (s === 'background') flushOnBackground();
    });
    return () => {
      sub.remove();
      setSyncChangeHook(null);
      connectSync(null);
    };
    // getState·heldKeys는 매 렌더 새 함수지만 늘 같은 ref를 읽는다: 한 번만 건다.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded, actions]);

  // 처음 열 때, 그리고 회사 연결·동기화 켜기가 바뀌면(예: 폰에서 설정을 받아 온 직후) 바로 맞춘다.
  useEffect(() => {
    if (loaded && connected && state.syncOn) schedule('start');
  }, [loaded, connected, state.syncOn]);

  return null;
}
