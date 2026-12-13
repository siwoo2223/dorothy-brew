/**
 * Claude API가 요청 본문을 "not valid JSON: unexpected end of hex escape"(400)로 거절하지 않게 하는 글 정리.
 * 원인: 이모지(서로게이트 쌍)가 slice로 반쪽만 남으면 JSON.stringify가 \udXXX 하나짜리를 쓰고, API는 이를 깨진 JSON으로 본다
 * (GitHub #263 예약 자동 전달이 매번 다른 위치에서 실패). 반쪽 글자와 탭·줄바꿈 외 제어 문자를 뺀다.
 */

/** 반쪽 이모지(짝 없는 서로게이트)와 탭·줄바꿈·CR 외 제어 문자를 뺀다. */
export function cleanText(s: string | undefined | null): string {
  if (!s) return '';
  let out = '';
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdbff) {
      const n = s.charCodeAt(i + 1);
      if (n >= 0xdc00 && n <= 0xdfff) {
        out += s[i] + s[i + 1];
        i++;
      }
      continue;
    }
    if (c >= 0xdc00 && c <= 0xdfff) continue;
    if ((c < 0x20 && c !== 0x09 && c !== 0x0a && c !== 0x0d) || c === 0x7f) continue;
    out += s[i];
  }
  return out;
}

/** 요청 본문 전체(객체·배열 안의 모든 글)를 cleanText로. 글이 아닌 값은 그대로. 바뀐 게 없으면 같은 객체를 돌려준다. */
export function cleanDeep<T>(v: T): T {
  if (typeof v === 'string') return cleanText(v) as unknown as T;
  if (Array.isArray(v)) {
    let changed = false;
    const out = v.map((x) => {
      const y = cleanDeep(x);
      if (y !== x) changed = true;
      return y;
    });
    return (changed ? out : v) as unknown as T;
  }
  if (v && typeof v === 'object' && Object.getPrototypeOf(v) === Object.prototype) {
    let changed = false;
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
      const y = cleanDeep(x);
      if (y !== x) changed = true;
      out[k] = y;
    }
    return (changed ? out : v) as T;
  }
  return v;
}

/** 이모지를 반으로 자르지 않는 slice(앞에서 n자 / 음수면 뒤에서 n자). */
export function safeSlice(s: string, n: number): string {
  const str = String(s ?? '');
  if (n >= 0) {
    if (str.length <= n) return str;
    let end = n;
    const c = str.charCodeAt(end - 1);
    if (c >= 0xd800 && c <= 0xdbff) end--;
    return str.slice(0, end);
  }
  if (str.length <= -n) return str;
  let start = str.length + n;
  const c = str.charCodeAt(start);
  if (c >= 0xdc00 && c <= 0xdfff) start++;
  return str.slice(start);
}
