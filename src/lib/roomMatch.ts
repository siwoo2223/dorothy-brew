/**
 * 2026-12-10 #241 - 방 이름 대조(순수 함수). 사진·말에서 읽은 방 이름이 실제 방 목록과 글자 하나라도 다르면
 * 카드를 띄우지 않고 가까운 후보를 보여 주기 위해 쓴다(예: 사진을 '끌통'으로 잘못 읽음 → 실제 '빨통' 후보).
 */

/** 비교용: 대소문자·띄어쓰기·문장부호·기호 무시. */
export const roomKey = (s: string) => String(s ?? '').normalize('NFC').toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, '');

/** 글자 단위 편집 거리(한글 음절 하나 = 한 글자). */
export function editDistance(a: string, b: string): number {
  const x = [...a];
  const y = [...b];
  if (!x.length) return y.length;
  if (!y.length) return x.length;
  let prev = Array.from({ length: y.length + 1 }, (_, j) => j);
  for (let i = 1; i <= x.length; i++) {
    const cur = [i];
    for (let j = 1; j <= y.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (x[i - 1] === y[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[y.length];
}

/**
 * 원하는 방 이름 → 똑같은 방(띄어쓰기·대소문자·문장부호만 다르면 같은 방) + 가까운 후보(최대 max).
 * 후보: 이름 일부가 겹치거나, 글자가 조금만 다른 것(거리 ≤ 글자 수의 1/3, 최소 1) — 가까운 순.
 */
export function matchRoom(rooms: string[], want: string, max = 5): { exact: string | null; candidates: string[] } {
  const list = [...new Set((Array.isArray(rooms) ? rooms : []).map((r) => String(r ?? '').trim()).filter(Boolean))];
  const k = roomKey(want);
  if (!k) return { exact: null, candidates: [] };
  const same = list.filter((r) => roomKey(r) === k);
  if (same.length === 1) return { exact: same[0], candidates: [] };
  if (same.length > 1) return { exact: null, candidates: same.slice(0, max) };
  const limit = Math.max(1, Math.floor([...k].length / 3));
  const scored = list
    .map((r) => {
      const rk = roomKey(r);
      const d = editDistance(k, rk);
      const part = rk.length > 1 && (rk.includes(k) || k.includes(rk));
      return { r, d, part };
    })
    .filter((s) => s.part || s.d <= limit)
    .sort((a, b) => a.d - b.d);
  return { exact: null, candidates: scored.slice(0, max).map((s) => s.r) };
}
