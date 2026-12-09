/**
 * 사진 바둑판 칸 크기(순수 함수). 주어진 폭 안에 칸이 꼭 맞게 들어가도록 정한다 — 칸들의 합이 폭을 넘으면
 * 오른쪽 사진이 잘린다(#193). 폭을 아직 모르면(처음 그릴 때) 휴대폰 말풍선 폭쯤으로 본다.
 */
export const GALLERY_GAP = 6;
/** 말풍선 안에 한 번에 보여 줄 최대 칸 수(넘으면 마지막 칸에 '+N', 눌러서 전체 화면으로 다 본다). */
export const GALLERY_MAX_TILES = 12;

export function galleryLayout(width: number, count: number): { cols: number; size: number; gap: number; shown: number } {
  const w = width > 0 ? width : 300;
  const n = Math.max(1, count);
  // 한두 장이면 크게, 많으면 폭에 따라 3~5칸.
  const want = w >= 560 ? 5 : w >= 420 ? 4 : 3;
  const cols = Math.min(n, want);
  const maxSize = n === 1 ? Math.min(w, 260) : 180;
  const size = Math.max(40, Math.min(maxSize, Math.floor((w - GALLERY_GAP * (cols - 1)) / cols)));
  return { cols, size, gap: GALLERY_GAP, shown: Math.min(count, GALLERY_MAX_TILES) };
}
