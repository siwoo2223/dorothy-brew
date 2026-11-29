import { Redirect } from 'expo-router';

import { LAYOUT } from '../lib/layout';

/**
 * 앱의 첫 화면. B 화면(기본 도로시): '오늘 피드'(/today) — 오늘 볼 것이 중요한 순서로 카드에 쌓여 있고,
 * 대화는 아래 고정 입력창에서 연다. C 화면(도로시 v2)은 자기 첫 화면으로 보낸다.
 */
export default function Index() {
  return <Redirect href={LAYOUT === 'c' ? '/c-cargo' : '/today'} />;
}
