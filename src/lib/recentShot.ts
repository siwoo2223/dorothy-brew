// 클로드 앱처럼: 방금 찍은 스크린샷(또는 복사해 둔 사진)을 입력칸을 누르면 바로 붙일 수 있게 찾아 준다.
// 폰(안드로이드)에서만. 사진 권한이 없으면 찾지 않고 '권한 켜기'만 알려 준다. 사진은 사장님이 눌러야 붙는다.
import { Platform } from 'react-native';

/** 이 시간 안에 찍은 스크린샷만 제안한다. */
export const RECENT_SHOT_MS = 10 * 60 * 1000;

export type ShotAsset = { id: string; uri: string; filename: string; creationTime: number; width: number; height: number };

const isScreenshot = (a: { uri: string; filename: string }) => /screenshot|스크린샷|screen[_ -]?capture/i.test(`${a.filename} ${a.uri}`);

/** 최신 사진들 중 RECENT_SHOT_MS 안의 스크린샷 하나(이미 붙였거나 닫은 것 빼고). */
export function pickRecentShot(assets: ShotAsset[], now: number, skip: ReadonlySet<string>): ShotAsset | null {
  for (const a of assets) {
    // creationTime이 초 단위로 오는 기기도 있다.
    const t = a.creationTime < 1e12 ? a.creationTime * 1000 : a.creationTime;
    if (now - t > RECENT_SHOT_MS) return null; // 최신순이라 그 뒤는 더 오래됨
    if (skip.has(a.id) || !isScreenshot(a)) continue;
    return a;
  }
  return null;
}

export type ShotState =
  | { kind: 'none' }
  /** 사진 권한을 아직 안 물어봄(눌러서 켜기). */
  | { kind: 'askPermission' }
  /** '선택한 사진만' 허용이라 새 스크린샷을 못 봄. */
  | { kind: 'limited' }
  | { kind: 'shot'; asset: ShotAsset };

/* eslint-disable @typescript-eslint/no-require-imports */
const ml = (): typeof import('expo-media-library/legacy') => require('expo-media-library/legacy');
/* eslint-enable @typescript-eslint/no-require-imports */

export async function findRecentShot(skip: ReadonlySet<string>, now = Date.now()): Promise<ShotState> {
  if (Platform.OS !== 'android') return { kind: 'none' };
  try {
    const ML = ml();
    const perm = await ML.getPermissionsAsync(false, ['photo']);
    if (!perm.granted) return perm.canAskAgain ? { kind: 'askPermission' } : { kind: 'none' };
    if (perm.accessPrivileges === 'limited') return { kind: 'limited' };
    const page = await ML.getAssetsAsync({ first: 8, mediaType: ML.MediaType.photo, sortBy: [[ML.SortBy.creationTime, false]] });
    const asset = pickRecentShot(page.assets as ShotAsset[], now, skip);
    return asset ? { kind: 'shot', asset } : { kind: 'none' };
  } catch {
    return { kind: 'none' };
  }
}

export async function askShotPermission(): Promise<boolean> {
  if (Platform.OS !== 'android') return false;
  try {
    const r = await ml().requestPermissionsAsync(false, ['photo']);
    return r.granted && r.accessPrivileges !== 'limited';
  } catch {
    return false;
  }
}

/** 스크린샷 파일 → base64(첨부용). */
export async function readShot(asset: ShotAsset): Promise<string> {
  /* eslint-disable @typescript-eslint/no-require-imports */
  const FS: typeof import('expo-file-system/legacy') = require('expo-file-system/legacy');
  /* eslint-enable @typescript-eslint/no-require-imports */
  return FS.readAsStringAsync(asset.uri, { encoding: FS.EncodingType.Base64 });
}

/** 클립보드에 복사해 둔 사진(있으면). 폰에서만. */
export async function clipboardImage(): Promise<{ base64: string; width: number; height: number } | null> {
  if (Platform.OS === 'web') return null;
  try {
    /* eslint-disable @typescript-eslint/no-require-imports */
    const Clipboard: typeof import('expo-clipboard') = require('expo-clipboard');
    /* eslint-enable @typescript-eslint/no-require-imports */
    if (!(await Clipboard.hasImageAsync())) return null;
    const img = await Clipboard.getImageAsync({ format: 'jpeg', jpegQuality: 0.7 });
    if (!img?.data) return null;
    return { base64: img.data.replace(/^data:[^,]*,/, ''), width: img.size?.width ?? 0, height: img.size?.height ?? 0 };
  } catch {
    return null;
  }
}
