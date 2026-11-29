import { useNavigationContainerRef } from 'expo-router';
import { useCallback, useSyncExternalStore } from 'react';

/**
 * 루트 내비게이터가 동작할 준비가 됐는지(router.setParams 같은 호출이 먹는지). 앱이 꺼져 있다가 링크
 * (/chat?fill=…, ?voice=… 등)로 열리면 화면의 첫 useEffect가 내비게이터보다 먼저 돌아서, 그때 setParams를
 * 부르면 'Attempted to navigate before mounting the Root Layout' 오류가 난다. 준비되면('ready') true로 바뀐다.
 * (useRootNavigationState()?.key는 화면 안에서는 첫 렌더부터 차 있어서 이 신호로 쓸 수 없다.)
 */
export function useNavReady(): boolean {
  const nav = useNavigationContainerRef();
  const subscribe = useCallback((onChange: () => void) => nav.addListener('ready', onChange), [nav]);
  return useSyncExternalStore(subscribe, () => nav.isReady());
}
