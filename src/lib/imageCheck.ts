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
