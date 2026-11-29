import { Redirect } from 'expo-router';

import { LAYOUT } from '../lib/layout';

/**
 * 앱의 첫 화면. A 화면(본앱 기본): 대화(/chat) — 도로시와의 대화 한 줄기가 곧 앱이고, 나머지는 왼쪽 서랍에.
 * B 화면: '오늘 피드'(/today). C 화면(도로시 v2): 자기 첫 화면(화물 탭).
 */
export default function Index() {
  return <Redirect href={LAYOUT === 'c' ? '/c-cargo' : LAYOUT === 'b' ? '/today' : '/chat'} />;
}
