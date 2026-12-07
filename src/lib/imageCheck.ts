/**
 * 사진을 Claude에 보내기 전에 크기·형식을 확인한다(순수 함수 — 대화창 사진·공유받은 사진·카메라 모드가 같이 쓴다).
 * 한도를 넘거나 못 읽는 형식이면 보내 봐야 그 턴 전체가 실패(400)하므로, 붙이지 않고 한 줄 이유만 돌려준다.
 */

/**
 * Claude's 5MB image limit is on the base64 text itself, so a bigger photo fails the whole turn (400).
 * A little is kept back for safety. Shared photos are already shrunk on the phone (ShareIntake.kt
 * re-encodes ones over 2000px or 3MB, and HEIC, as JPEG), so this only catches a photo that could not be
 * shrunk. The chat's own photo picker and the camera mode use the same cap.
 */
export const MAX_IMAGE_B64 = 5 * 1024 * 1024 - 64 * 1024;

/** Claude가 받는 사진의 가로·세로 한도(넘으면 요청이 거절된다). */
export const MAX_IMAGE_SIDE = 8000;

export type CheckedImage = { uri: string; base64: string; mediaType: string };

/**
 * The real image type from the base64 bytes — the photo picker often reports the wrong mimeType
 * (e.g. "image/png" for a JPEG screenshot), which makes the Claude API reject the upload (400).
 * Null for a format Claude can't read (HEIC, BMP …): labelled image/jpeg it would fail the turn.
 */
export function sniffMedia(b64: string): string | null {
  if (b64.startsWith('/9j/')) return 'image/jpeg';
  if (b64.startsWith('iVBORw0KGgo')) return 'image/png';
  if (b64.startsWith('R0lGOD')) return 'image/gif';
  if (b64.startsWith('UklGR')) return 'image/webp';
  return null;
}

/** HEIC/HEIF(아이폰·일부 갤럭시의 기본 사진 형식)인지: 파일 맨 앞 'ftyp' 상자의 브랜드로 본다. */
export function isHeic(b64: string): boolean {
  try {
    const head = atob(b64.slice(0, 16));
    return head.slice(4, 8) === 'ftyp' && /^(hei|hev|mif1|msf1)/.test(head.slice(8, 12));
  } catch {
    return false;
  }
}

/**
 * 사진 한 장을 붙여도 되는지 본다. 크기·형식이 안 맞으면 보내 봐야 그 턴 전체가 실패하므로, 붙이지 않고
 * 사장님께 보일 한 줄 이유만 돌려준다.
 */
export function checkImage(uri: string, base64: string, width?: number, height?: number): { img?: CheckedImage; note?: string } {
  if (base64.length > MAX_IMAGE_B64) return { note: '사진이 너무 커요(5MB 넘음). 화면을 캡처하거나 줄여서 보내 주세요.' };
  if ((width ?? 0) > MAX_IMAGE_SIDE || (height ?? 0) > MAX_IMAGE_SIDE) return { note: '사진 해상도가 너무 높아요(가로·세로 8000픽셀 넘음). 화면을 캡처하거나 나눠서 보내 주세요.' };
  const mediaType = sniffMedia(base64);
  if (!mediaType) return { note: isHeic(base64) ? 'HEIC 사진은 JPG로 바꿔서 보내 주세요' : '이 형식의 사진은 읽을 수 없어요. JPG·PNG로 바꿔서 보내 주세요.' };
  return { img: { uri, base64, mediaType } };
}

/**
 * 너무 큰 사진을 자동으로 줄일 때 차례로 쓰는 긴 변 길이(픽셀)·JPEG 품질. 첫 단계로 거의 다 되고,
 * 그래도 5MB를 넘는 사진(아주 복잡한 사진)만 다음 단계로 더 줄인다. Claude는 어차피 긴 변 ~1600px 안팎으로
 * 줄여 보므로 4000px이면 글자 캡처도 충분히 읽힌다.
 */
export const SHRINK_STEPS: readonly { side: number; quality: number }[] = [
  { side: 4000, quality: 0.8 },
  { side: 3000, quality: 0.7 },
  { side: 2000, quality: 0.6 },
];

/**
 * 가로·세로 비율을 지키며 긴 변이 maxSide 이하가 되는 크기. 이미 작으면 null(줄일 필요 없음).
 * 줄인 변은 최소 1픽셀(아주 가늘고 긴 캡처도 0이 되지 않게).
 */
export function fitLongSide(width: number, height: number, maxSide: number): { width: number; height: number } | null {
  if (!(width > 0) || !(height > 0) || !(maxSide > 0)) return null;
  const long = Math.max(width, height);
  if (long <= maxSide) return null;
  const k = maxSide / long;
  return width >= height
    ? { width: maxSide, height: Math.max(1, Math.round(height * k)) }
    : { width: Math.max(1, Math.round(width * k)), height: maxSide };
}

/** 그대로는 못 보내지만 앱이 줄이거나 JPG로 바꾸면 보낼 수 있는 사진인지(너무 큼·해상도 초과·HEIC). */
export function canShrink(base64: string, width?: number, height?: number): boolean {
  return base64.length > MAX_IMAGE_B64 || (width ?? 0) > MAX_IMAGE_SIDE || (height ?? 0) > MAX_IMAGE_SIDE || isHeic(base64);
}
