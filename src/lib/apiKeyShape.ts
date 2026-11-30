/**
 * Claude API 키 모양 검사(네트워크 없이). 설정에서 키를 저장하기 전과 '키 확인' 때 쓴다.
 * 잘못된 종류의 키(구독 로그인 토큰·관리자 키·다른 회사 키)를 붙여 넣어 잘 되던 키를 덮어쓰는 일을 막는다.
 */

/** 키에는 띄어쓰기·줄바꿈이 없다 — 복사할 때 섞여 들어온 공백은 모두 뺀다. */
export function cleanApiKey(raw: string): string {
  return String(raw ?? '').replace(/\s+/g, '');
}

/** 문제가 없으면 null, 있으면 사장님께 보일 한국어 설명. */
export function apiKeyShapeProblem(raw: string): string | null {
  const key = cleanApiKey(raw);
  if (!key) return 'API 키가 아직 없어요.';
  if (/^sk-ant-oat/i.test(key)) {
    return '이건 Claude 구독(Claude Code)용 로그인 토큰이라 도로시에서는 못 써요. platform.claude.com → API Keys에서 만든 API 키(sk-ant-api로 시작)가 필요해요.';
  }
  if (/^sk-ant-admin/i.test(key)) return '이건 관리자(Admin) 키라 대화에 못 써요. platform.claude.com → API Keys에서 일반 API 키(sk-ant-api로 시작)를 만들어 주세요.';
  if (!/^sk-ant-/i.test(key)) return 'Claude API 키는 sk-ant-로 시작해요. 다른 키(구글·텔레그램 등)를 붙여 넣은 것 같아요.';
  if (key.length < 40) return '키가 너무 짧아요. 끝까지 다 복사됐는지 확인해 주세요.';
  return null;
}

/** 화면에 보일 가린 키: 'sk-ant-api03-…AbCd'. */
export function maskApiKey(raw: string): string {
  const key = cleanApiKey(raw);
  if (!key) return '';
  const head = key.match(/^sk-ant-[a-z]+\d*-/i)?.[0] ?? key.slice(0, 7);
  return `${head}…${key.slice(-4)}`;
}

/** Anthropic 오류 본문에서 사람이 읽을 이유만 꺼낸다(예: 'invalid x-api-key'). */
export function apiErrorReason(error: unknown): string {
  const e = error as { error?: { error?: { message?: unknown }; message?: unknown }; message?: unknown } | null;
  const inner = e?.error?.error?.message ?? e?.error?.message;
  if (typeof inner === 'string' && inner.trim()) return inner.trim().slice(0, 160);
  const msg = typeof e?.message === 'string' ? e.message : '';
  const m = msg.match(/"message"\s*:\s*"([^"]{1,160})"/);
  return m ? m[1] : '';
}
