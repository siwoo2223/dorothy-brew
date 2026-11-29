/**
 * 서버(Gemini) 받아쓰기 결과를 받아들여도 되는지 판단한다.
 *
 * 문제였던 것: 소리가 거의 없는 녹음을 서버로 보내면, Gemini가 '자주 쓰는 용어' 힌트(손팀장·면장·미수금…)로
 * 그럴듯한 지시 문장을 통째로 지어냈고, 앱은 폰이 아무것도 못 들었어도 그 문장을 보냈다.
 *
 * 규칙: 폰 인식 초안(phone)이 있어야만 서버 결과를 쓴다. 서버 결과는 초안을 '고친' 것이어야 하므로
 * 길이가 비슷하고(지어낸 말이 붙거나, 녹음이 잘려 앞부분이 빠지지 않고) 글자 구성이 충분히 겹쳐야 한다.
 * 조건을 못 맞추면 null → 호출측은 폰 초안을 그대로 쓴다.
 */
export function acceptRefinement(phone: string, server: string): string | null {
  const p = norm(phone);
  const s = norm(server);
  if (!p || !s) return null;
  if (s === p) return server.trim();
  // 지어낸 말이 길게 붙었거나(2배+), 녹음 파일이 잘려 내용이 크게 빠졌으면(60% 미만) 버린다.
  if (s.length > p.length * 2 + 8) return null;
  if (s.length < p.length * 0.6) return null;
  return dice(p, s) >= 0.35 ? server.trim() : null;
}

/** 비교용: 공백·문장부호를 지우고 소문자로. 한글 음절은 그대로 둔다. */
function norm(t: string): string {
  return (t || '').toLowerCase().replace(/[\s.,!?~·…"'“”‘’()\[\]{}:;\-_/\\]+/g, '');
}

/** 글자 두 개씩 묶은 조각(bigram)의 겹침 정도(0~1). 한 글자뿐이면 글자 일치로 본다. */
function dice(a: string, b: string): number {
  if (a.length < 2 || b.length < 2) return a === b ? 1 : 0;
  const grams = (x: string) => {
    const m = new Map<string, number>();
    for (let i = 0; i < x.length - 1; i++) {
      const g = x.slice(i, i + 2);
      m.set(g, (m.get(g) ?? 0) + 1);
    }
    return m;
  };
  const A = grams(a);
  const B = grams(b);
  let overlap = 0;
  A.forEach((n, g) => {
    overlap += Math.min(n, B.get(g) ?? 0);
  });
  return (2 * overlap) / (a.length - 1 + (b.length - 1));
}
