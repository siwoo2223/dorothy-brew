import { useColorScheme } from 'react-native';

import { useSkinPref } from './skin';
import { themeFor, type Theme } from './skins';

/**
 * Dorothy's design tokens. 2026-11: 크림 + 테라코타. 2026-12: 화면 스타일(스킨)을 고를 수 있게 — 기본은 도트
 * 'RPG 대화창'. 색표는 lib/skins.ts, 고른 스킨은 lib/skin.ts(설정 → 화면 꾸미기).
 */
export type { Theme };

export function useTheme(): Theme {
  const systemDark = useColorScheme() === 'dark';
  const { skin } = useSkinPref();
  return themeFor(skin, systemDark);
}
