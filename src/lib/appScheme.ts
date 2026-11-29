import Constants from 'expo-constants';

/**
 * 이 앱의 딥링크 scheme(app.config.ts가 정한 첫 번째 것): 본앱 'dorothy', 도로시 v2 'dorothyv2'.
 * 위젯 같은 곳에서 'dorothy://'를 바로 쓰면 v2 위젯이 본앱을 열어 버리므로, 링크는 항상 여기서 만든다.
 */
export function appScheme(): string {
  const s = Constants.expoConfig?.scheme;
  const first = Array.isArray(s) ? s[0] : s;
  return typeof first === 'string' && first ? first : 'dorothy';
}

/** 'today' → 'dorothy://today' (v2면 'dorothyv2://today'). */
export function deepLink(path: string): string {
  return `${appScheme()}://${path.replace(/^\/+/, '')}`;
}
