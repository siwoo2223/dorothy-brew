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

// ── 위키 페이지 쓰기(brain_note): 새 페이지 / 제목 아래 덧붙이기 / 한 군데 고치기 ──

/** 도로시가 위키에 쓰는 한 가지 일. 카드에서 [저장]을 눌러야만 실제로 써진다. */
export type NoteOp =
  /** wiki/<folder>/<title>.md 새 페이지. indexSection: 목차(index.md)에서 링크를 넣을 '## 제목'(없으면 안 넣음). */
  | { op: 'create'; folder: string; title: string; indexSection: string | null }
  /** 있는 페이지의 '## heading' 아래(없으면 끝)에 덧붙이기. */
  | { op: 'append'; path: string; heading: string | null }
  /** 있는 페이지에서 find 글을 한 군데만 바꾸기(정확히 한 번 나와야 함). */
  | { op: 'replace'; path: string; find: string }
  /** 스킬 파일 _스킬/<name>.md 만들기·통째로 바꾸기(skill_save). 카드 글 = 파일 전체(머리말 포함). */
  | { op: 'skill'; name: string; description: string };

/** 스킬 파일 이름(확장자 없이): 소문자·숫자·한글·하이픈만. 비면 'skill'. */
export function safeSkillName(name: string): string {
  const s = String(name ?? '')
    .trim()
    .toLowerCase()
    .replace(/\.md$/, '')
    .replace(/[^a-z0-9가-힣_-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[-_]+|-+$/g, '')
    .slice(0, 64);
  return s || 'skill';
}

/** 저장과 함께 목차의 '⚠️ 확인 필요'에서 지울 줄(이 낱말이 든 줄 하나). 없으면 null. */
export type NoteSave = NoteOp & { resolves: string | null };

/** 새 페이지 본문(위키 다른 페이지와 같은 머리말). body가 '# '로 시작하면 제목 줄을 또 붙이지 않는다. */
export function newPageMarkdown(title: string, body: string, date: string): string {
  const b = String(body ?? '').trim();
  return ['---', 'type: 노트', `updated: ${date}`, 'sources: [도로시 대화]', 'tags: []', '---', '', ...(/^#\s/.test(b) ? [] : [`# ${oneLine(title)}`, '']), b, ''].join('\n');
}

/** frontmatter의 updated: 날짜를 오늘로(없으면 그대로). */
export function touchUpdated(text: string, date: string): string {
  return text.replace(/^(---\s*\n[\s\S]*?\nupdated:\s*)([^\n]*)/, `$1${date}`);
}

/** 제목 아래(없으면 끝)에 여러 줄 덧붙이기. */
export function appendUnder(text: string, heading: string | null, add: string): string {
  const lines = String(add ?? '').replace(/\r\n/g, '\n').replace(/^\n+|\s+$/g, '');
  if (!lines) return text;
  const h = oneLine(heading).replace(/^#+\s*/, '');
  return h ? insertUnderHeading(text, h, lines) : appendLine(text, lines);
}

/** find 글을 한 군데만 바꾼다. 없거나 여러 번 나오면 한국어 오류. */
export function replaceOnce(text: string, find: string, repl: string): string {
  const f = String(find ?? '');
  if (!f.trim()) throw new Error('바꿀 글이 비어 있어요.');
  const first = text.indexOf(f);
  if (first < 0) throw new Error(`페이지에서 "${f.slice(0, 40)}"을(를) 찾지 못했어요(그사이 바뀌었을 수 있어요). 바꾸지 않았어요.`);
  if (text.indexOf(f, first + f.length) >= 0) throw new Error(`"${f.slice(0, 40)}"이(가) 페이지에 여러 번 있어 어느 것인지 몰라요. 바꾸지 않았어요.`);
  return text.slice(0, first) + repl + text.slice(first + f.length);
}

const CHECK_HEADING = /^##\s.*확인\s*필요/;

/** 목차의 '⚠️ 확인 필요' 아래 항목 줄들(앞의 '- ' 뺀 글). */
export function checkItems(indexText: string): string[] {
  const lines = indexText.replace(/\r\n/g, '\n').split('\n');
  const start = lines.findIndex((l) => CHECK_HEADING.test(l.trim()));
  if (start < 0) return [];
  const out: string[] = [];
  for (let i = start + 1; i < lines.length; i++) {
    if (/^#{1,2}\s/.test(lines[i])) break;
    const m = /^\s*-\s+(.*\S)/.exec(lines[i]);
    if (m) out.push(m[1]);
  }
  return out;
}

/** '⚠️ 확인 필요' 아래에서 key가 든 첫 줄을 지운다(못 찾으면 글 그대로). */
export function removeCheckItem(indexText: string, key: string): string {
  const k = oneLine(key);
  if (!k) return indexText;
  const lines = indexText.replace(/\r\n/g, '\n').split('\n');
  const start = lines.findIndex((l) => CHECK_HEADING.test(l.trim()));
  if (start < 0) return indexText;
  for (let i = start + 1; i < lines.length; i++) {
    if (/^#{1,2}\s/.test(lines[i])) break;
    if (/^\s*-\s/.test(lines[i]) && lines[i].includes(k)) {
      lines.splice(i, 1);
      return lines.join('\n');
    }
  }
  return indexText;
}

/** 위키 링크([[이름]])·마크다운 기호를 걷어 낸 읽기 쉬운 한 줄. */
export function plainWiki(s: string): string {
  return oneLine(String(s ?? '').replace(/\\([[\]#*_-])/g, '$1').replace(/\[\[([^\]|]+)(\|[^\]]+)?\]\]/g, '$1').replace(/\*\*/g, ''));
}

/** 카드 '저장할 곳' 줄. */
export function noteTarget(n: NoteSave): string {
  if (n.op === 'skill') return `_스킬/${safeSkillName(n.name)}.md 스킬 저장(같은 이름이 있으면 새 글로 바꿈)`;
  const where =
    n.op === 'create'
      ? `wiki/${n.folder}/${safeNoteName(n.title)}.md 새 페이지${n.indexSection ? ` + 목차(${n.indexSection})` : ''}`
      : n.op === 'append'
        ? `${n.path}${n.heading ? ` · '${n.heading}' 아래에 덧붙이기` : ' · 끝에 덧붙이기'}`
        : `${n.path} · "${oneLine(n.find).slice(0, 60)}" → 아래 글로 바꾸기`;
  return n.resolves ? `${where}\n+ 목차 '확인 필요'에서 "${oneLine(n.resolves).slice(0, 40)}" 줄 지움` : where;
}

/**
 * 하루 한 질문(사장님 알아가기): 확인 필요 항목이 없을 때 차례로 묻는 것들. 답은 위키 '사람/Leo-프로필'에 쌓는다.
 * 순서대로, 이미 물은 것은 건너뛴다(물은 번호는 폰에 기억).
 */
export const PROFILE_QUESTIONS = [
  '하루 중 언제 보고받는 게 제일 편하세요? (아침 몇 시, 저녁 몇 시 등)',
  '고객에게 견적을 보낼 때 꼭 지키는 원칙이 있으세요? (최소 마진, 할인 한도 등)',
  '가장 중요한 고객 3곳을 꼽는다면 어디예요? 이유도 한마디씩요.',
  '제가 절대 하면 안 되는 일이 있다면요? (예: 이런 말은 고객에게 하지 마)',
  '요즘 가장 신경 쓰이는 일(걱정거리)이 뭐예요?',
  '이번 달 회사 목표가 있으세요? (매출, 컨테이너 수, 신규 고객 등)',
  '보고는 짧게가 좋으세요, 자세히가 좋으세요? 숫자는 표가 편하세요?',
  '손팀장·양대리 등 팀원에게 제가 대신 챙겨 줬으면 하는 일이 있나요?',
  '돈 관련해서 제가 미리 알려 줬으면 하는 기준이 있나요? (예: 미수 ○일 넘으면 알림)',
  '개인적으로 챙겨야 할 날(가족 생일, 기념일 등)이 있으면 알려 주세요.',
  '거래처와 통화할 때 제가 미리 준비해 두면 좋은 게 뭐예요?',
  '내년에 꼭 이루고 싶은 것 하나만 꼽는다면요?',
] as const;
