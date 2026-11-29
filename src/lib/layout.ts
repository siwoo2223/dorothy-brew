/**
 * 화면 구성은 빌드 때 정한다(EXPO_PUBLIC_LAYOUT). 'a' = 대화가 홈(본앱 기본), 'b' = 오늘 피드 + 고정 입력창,
 * 'c' = 업무별 공간(도로시 v2). 값이 없거나 모르는 값이면 'a'.
 */
export type Layout = 'a' | 'b' | 'c';
export const LAYOUT: Layout = process.env.EXPO_PUBLIC_LAYOUT === 'c' ? 'c' : process.env.EXPO_PUBLIC_LAYOUT === 'b' ? 'b' : 'a';
