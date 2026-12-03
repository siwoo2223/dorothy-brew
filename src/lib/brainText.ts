// Leo-Brain(옵시디언 위키) 글 다루기 — 네트워크 없이 글만 바꾸는 부분(테스트용으로 따로 둔다).
// 드라이브 읽기·쓰기는 brain.ts가 한다.

/** _규칙모음.md 의 분류 제목들(이 중 하나 아래에 규칙 한 줄을 넣는다). */
export const RULE_SECTIONS = ['단가·견적', '통관·서류', '운송·배송', '거래처 응대', '작업 방식'] as const;
export type RuleSection = (typeof RULE_SECTIONS)[number];

/** 모델이 보낸 분류를 정해진 제목으로(모르면 '작업 방식'). */
export function ruleSection(v: unknown): RuleSection {
  const s = String(v ?? '').replace(/\s+/g, '').replace(/[·.,/]/g, '');
  for (const sec of RULE_SECTIONS) if (sec.replace(/\s+/g, '').replace(/[·.,/]/g, '') === s) return sec;
  if (/단가|견적|운임|가격/.test(s)) return '단가·견적';
  if (/통관|서류|면장|세관/.test(s)) return '통관·서류';
  if (/운송|배송|선적|항공|해운/.test(s)) return '운송·배송';
  if (/거래처|고객|응대/.test(s)) return '거래처 응대';
  return '작업 방식';
}

/**
 * `## heading` 섹션 끝(다음 `## ` 앞, 없으면 글 끝)에 한 줄을 넣는다. 그 섹션이 없으면 글 끝에 제목과 함께 붙인다.
 * 섹션 안 마지막 글 줄 바로 뒤에 넣고, 섹션 뒤 빈 줄은 그대로 둔다.
 */
export function insertUnderHeading(text: string, heading: string, line: string): string {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const start = lines.findIndex((l) => l.trim() === `## ${heading}`);
  if (start < 0) {
    const body = text.replace(/\s+$/, '');
    return `${body}\n\n## ${heading}\n${line}\n`;
  }
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i++) {
    if (/^#{1,2}\s/.test(lines[i])) {
      end = i;
      break;
    }
  }
  let at = end;
  while (at > start + 1 && lines[at - 1].trim() === '') at--;
  lines.splice(at, 0, line);
  const out = lines.join('\n');
  return out.endsWith('\n') ? out : `${out}\n`;
}

/** 글 끝에 한 줄 붙이기(마지막 줄바꿈 정리). */
export function appendLine(text: string, line: string): string {
  const body = text.replace(/\r\n/g, '\n').replace(/\s+$/, '');
  return `${body ? `${body}\n` : ''}${line}\n`;
}

/** 파일 이름에 못 쓰는 글자를 빼고 공백은 하이픈으로(CLAUDE.md 규칙: 한글 그대로, 공백 대신 하이픈). */
export function safeNoteName(title: string): string {
  const s = String(title ?? '')
    .replace(/[\\/:*?"<>|#^[\]]/g, ' ')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 60);
  return s || '교훈';
}

const oneLine = (v: unknown) => String(v ?? '').replace(/\s+/g, ' ').trim();

export type LessonInput = {
  /** 필리핀 날짜 YYYY-MM-DD */
  date: string;
  title: string;
  result: '실수' | '성공';
  situation: string;
  what: string;
  rule: string;
  /** 관련 위키 페이지 이름(없으면 빈 칸) */
  related?: string;
};

/** 교훈 노트 파일 이름: `2026-12-03-제목.md` */
export function lessonFileName(i: Pick<LessonInput, 'date' | 'title'>): string {
  return `${i.date}-${safeNoteName(i.title)}.md`;
}

/** _templates/교훈.md 와 같은 모양의 교훈 노트 본문. */
export function lessonMarkdown(i: LessonInput): string {
  const related = oneLine(i.related);
  return [
    '---',
    'type: 교훈',
    `updated: ${i.date}`,
    `result: ${i.result}`,
    `related: "${related ? `[[${related.replace(/^\[\[|\]\]$/g, '')}]]` : ''}"`,
    'sources: [도로시 대화]',
    'tags: []',
    '---',
    '',
    `# ${oneLine(i.title)}`,
    '',
    '## 상황',
    String(i.situation ?? '').trim(),
    '',
    `## ${i.result === '성공' ? '왜 잘됐나' : '무엇이 잘못됐나'}`,
    String(i.what ?? '').trim(),
    '',
    '## 다음부터 규칙 (한 줄)',
    `> ${oneLine(i.rule)}`,
    '',
  ].join('\n');
}

/** 확인 카드에 보일 미리보기(사장님이 [고치기]로 고칠 수 있는 부분). 저장할 때 다시 나눈다. */
export function lessonPreview(i: Pick<LessonInput, 'title' | 'situation' | 'what' | 'rule'>): string {
  return `제목: ${oneLine(i.title)}\n\n상황: ${String(i.situation ?? '').trim()}\n\n원인/이유: ${String(i.what ?? '').trim()}\n\n규칙: ${oneLine(i.rule)}`;
}

/** 카드에서 고친 미리보기를 다시 나눈다. 칸 이름이 지워졌으면 원래 값을 쓴다. */
export function parseLessonPreview(text: string, fallback: Pick<LessonInput, 'title' | 'situation' | 'what' | 'rule'>) {
  const grab = (label: string, next: string[]) => {
    const re = new RegExp(`(?:^|\\n)${label}:\\s*([\\s\\S]*?)(?=\\n\\s*(?:${next.join('|')}):|$)`);
    const m = re.exec(text);
    return m ? m[1].trim() : '';
  };
  const labels = ['제목', '상황', '원인/이유', '규칙'];
  return {
    title: oneLine(grab('제목', labels.slice(1))) || fallback.title,
    situation: grab('상황', labels.slice(2)) || fallback.situation,
    what: grab('원인/이유', labels.slice(3)) || fallback.what,
    rule: oneLine(grab('규칙', ['$^'])) || fallback.rule,
  };
}

/** 검색 결과에 붙일, 낱말이 든 줄 몇 개(없으면 첫 글 줄). */
export function matchingLines(text: string, keyword: string, max = 3): string[] {
  const kw = keyword.trim().toLowerCase();
  const lines = text.replace(/\r\n/g, '\n').split('\n').map((l) => l.trim());
  const body = lines.filter((l) => l && l !== '---' && !/^(type|updated|sources|tags|aliases|status|result|related):/.test(l));
  const hits = kw ? body.filter((l) => l.toLowerCase().includes(kw)) : [];
  return (hits.length ? hits : body.slice(0, 1)).slice(0, max).map((l) => (l.length > 160 ? `${l.slice(0, 159)}…` : l));
}

/** 경로 다듬기: 앞 슬래시·'Leo-Brain/'·백슬래시를 정리하고, .md 가 없으면 붙인다(폴더 이름만 준 경우 제외). */
export function normalizeBrainPath(p: string): string {
  let s = String(p ?? '').trim().replace(/\\/g, '/').replace(/^\/+/, '');
  s = s.replace(/^Leo-Brain\//i, '');
  s = s.replace(/^\[\[|\]\]$/g, '');
  if (s && !/\.[a-z0-9]+$/i.test(s)) s = `${s}.md`;
  return s;
}
