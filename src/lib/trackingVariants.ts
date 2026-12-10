/**
 * 2026-12-10 #226 - 사진·대화 속 조회번호가 회사 기록과 다르게 적힌 경우의 후보 표기(순수 함수).
 * 예: 'DRY-2636M-C292' → 'DRY36-C292'(회사 기록), 'DRY2636-C292' …. 원래 표기는 빼고 순서대로(가능성 높은 것부터).
 */
export function trackingVariants(raw: string): string[] {
  const s = String(raw ?? '').toUpperCase().replace(/\s+/g, '').trim();
  if (!s) return [];
  const out: string[] = [];
  const add = (v: string) => {
    if (v && v !== s && !out.includes(v)) out.push(v);
  };
  const m = s.match(/^(DRY|FROZEN|FRZ|AIR)[-_]?(\d+)[A-Z]?[-_]?([A-Z]?\d+)$/);
  if (m) {
    const p = m[1] === 'FRZ' ? 'FROZEN' : m[1];
    const d = m[2];
    const c = m[3];
    if (d.length > 2) add(`${p}${d.slice(-2)}-${c}`);
    add(`${p}${d}-${c}`);
    if (d.length === 4) add(`${p}${d.slice(0, 2)}-${c}`);
  }
  add(s.replace(/[-_]/g, ''));
  return out.slice(0, 4);
}

/** 조회번호 끝의 화물 번호(예: 'C292') — 목록 검색어로 쓴다. 없으면 ''. */
export function cargoSuffix(raw: string): string {
  const m = String(raw ?? '').toUpperCase().match(/([A-Z]\d{2,})\s*$/);
  return m ? m[1] : '';
}

/** 회사 서버 quote 응답이 '화물을 못 찾음'인지(단가 미설정과 구분). */
export function quoteNotFound(text: string): boolean {
  try {
    const d = JSON.parse(text) as { found?: boolean; message?: string };
    return d.found === false && /찾지 못/.test(String(d.message ?? ''));
  } catch {
    return false;
  }
}
