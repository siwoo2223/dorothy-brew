// kf-project 자동 위키(kfSync.ts)의 순수 함수들: 민감한 항목 빼기, CSV → 표, 페이지 만들기, 바뀐 줄 세기, 요약 한 줄.
// 네트워크·RN 없이 테스트한다(tests/kfSyncText.test.ts).

/** 가린 자리에 넣는 글. */
export const MASK = '[가림]';
/** 자동 페이지 머리말과 본문을 나누는 줄. 이 줄 뒤가 본문이다. */
export const BODY_MARK = '<!-- 도로시 자동: 이 줄 아래가 본문 -->';
/** 원본이 없어진 페이지 맨 위에 붙이는 알림. */
export const GONE_NOTE = '> ⚠️ (원본 파일이 없어졌어요 — 이 페이지는 더 이상 갱신되지 않아요)';
export const TOC_NAME = '_목차.md';

// ── 민감한 낱말 ──
// 한글은 낱말 안에 있어도 잡는다. 영문 짧은 낱말(ID·PW·PIN·TIN·SSS)은 앞뒤에 영문·숫자가 붙으면 안 잡는다(idea, video).
const KO_WORDS = [
  '비밀\\s?번호', '비번', '패스워드', '암호(?!화)', '계좌', '아이디', '로그인', '카드\\s?번호', '주민\\s?(?:등록)?\\s?번호', '주민등록',
  '여권\\s?번호', '시크릿', '인증\\s?키', '인증\\s?번호', '핀\\s?번호', '보안\\s?코드', '토큰',
];
const EN_WORDS = [
  'password', 'passwd', 'passcode', 'pwd', 'pw', 'login', 'log-in', 'username', 'user\\s?name', 'user\\s?id', 'id', 'otp', 'pin',
  'cvv', 'cvc', 'tin', 'sss', 'api[\\s_-]?key', 'apikey', 'access[\\s_-]?key', 'token', 'secret', 'acct', 'iban',
];
// 영문 'account'·'card'·'passport'는 일반 문장에도 흔해서 줄에서는 번호를 뜻할 때만, 표 머리칸에서는 그 낱말만 있어도.
const EN_LINE_EXTRA = [
  '(?:bank\\s+)?account\\s*(?:no\\.?|number|#|:)', 'bank\\s+account', 'card\\s*(?:no\\.?|number|#)', 'credit\\s+card',
  'passport\\s*(?:no\\.?|number|#)',
];
const EN_HEAD_EXTRA = ['accounts?', 'card', 'passport'];

const enPart = (words: string[]) => `(?<![A-Za-z0-9])(?:${words.join('|')})(?![A-Za-z0-9])`;
const LINE_RE = new RegExp(`${KO_WORDS.join('|')}|${enPart([...EN_WORDS, ...EN_LINE_EXTRA])}`, 'i');
const HEAD_RE = new RegExp(`${KO_WORDS.join('|')}|카드|${enPart([...EN_WORDS, ...EN_LINE_EXTRA, ...EN_HEAD_EXTRA])}`, 'i');

/** 줄(또는 칸)에 민감한 낱말이 있나. */
export function isSensitiveText(s: string): boolean {
  return LINE_RE.test(s);
}

/** 표 머리칸이 민감한 열인가(계좌·카드·아이디·비밀번호 같은). */
export function isSensitiveHeader(s: string): boolean {
  return HEAD_RE.test(s.replace(/[*_`]/g, ''));
}

// ── 긴 숫자 가리기 ──
const NUM_RE = /\+?\d(?:[ -]?\d)*/g;

/** 전화번호 모양(필리핀 09·+63·63 9, 한국 010·+82, 지역번호 유선)이면 true. */
function isPhone(raw: string, digits: string): boolean {
  const s = raw.trim();
  if (/^\+63/.test(s)) return digits.length === 12;
  if (/^\+82/.test(s)) return digits.length >= 11 && digits.length <= 12;
  if (/^63[ -]?9/.test(s)) return digits.length === 12;
  if (digits.startsWith('09')) return digits.length === 11;
  if (digits.startsWith('010')) return digits.length === 11;
  // 지역번호가 붙은 유선 전화(02-1234-5678, 031 123 4567): 나눔표가 있는 꼴만.
  return /^0[1-9]\d?[ -]\d{3,4}[ -]\d{4}$/.test(s);
}

/** 10자리 이상 숫자(계좌·카드·신분증 번호 모양)를 [가림]으로. 전화번호·날짜는 둔다. */
export function maskNumbers(line: string): { text: string; removed: number } {
  let removed = 0;
  const text = line.replace(NUM_RE, (m) => {
    const digits = m.replace(/\D/g, '');
    if (digits.length < 10) return m;
    if (/^\d{4}-\d{2}-\d{2}$/.test(m)) return m;
    if (isPhone(m, digits)) return m;
    removed++;
    return MASK;
  });
  return { text, removed };
}

// ── 표 ──
const SEP_CELL = /^\s*:?-{1,}:?\s*$/;

/** '| a | b |' → ['a','b']. 앞에 \ 가 붙은 | 는 칸 나눔이 아니다. */
export function splitRow(line: string): string[] {
  let s = line.trim();
  if (s.startsWith('|')) s = s.slice(1);
  if (s.endsWith('|') && !s.endsWith('\\|')) s = s.slice(0, -1);
  const cells: string[] = [];
  let cur = '';
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '\\' && s[i + 1] === '|') {
      cur += '\\|';
      i++;
    } else if (s[i] === '|') {
      cells.push(cur.trim());
      cur = '';
    } else cur += s[i];
  }
  cells.push(cur.trim());
  return cells;
}

const isSepRow = (line: string) => line.includes('-') && /^[\s|:-]+$/.test(line) && splitRow(line).every((c) => SEP_CELL.test(c));
const joinRow = (cells: string[]) => `| ${cells.join(' | ')} |`;

/** 표 한 덩어리: 민감한 열을 통째로 빼고, 남은 칸도 낱말·긴 숫자를 가린다. */
function redactTable(lines: string[]): { lines: string[]; removed: number } {
  let removed = 0;
  const header = splitRow(lines[0]);
  const hasSep = lines.length > 1 && isSepRow(lines[1]);
  const drop = new Set(header.map((h, i) => (isSensitiveHeader(h) ? i : -1)).filter((i) => i >= 0));
  const keep = (cells: string[]) => cells.filter((_, i) => !drop.has(i));
  const out: string[] = [];
  for (let r = 0; r < lines.length; r++) {
    const cells = splitRow(lines[r]);
    if (r === 1 && hasSep) {
      const sep = keep(cells);
      if (sep.length) out.push(joinRow(sep));
      continue;
    }
    if (r > 0) for (const i of drop) if ((cells[i] ?? '').trim()) removed++;
    const kept = keep(cells).map((c) => {
      if (r > 0 && isSensitiveText(c)) {
        removed++;
        return MASK;
      }
      const m = maskNumbers(c);
      removed += m.removed;
      return m.text;
    });
    if (kept.length) out.push(joinRow(kept));
  }
  return { lines: out, removed };
}

const headingLevel = (line: string) => /^(#{1,6})\s/.exec(line)?.[1].length ?? 0;
const indentOf = (line: string) => /^\s*/.exec(line)?.[0].length ?? 0;
const isListItem = (line: string) => /^\s*(?:[-*+]|\d+[.)])\s/.test(line);
/** 아래 줄들을 이끄는 이름표 줄('계좌 정보:' 나 '**비밀번호**'). */
const isLabelLine = (line: string) => /:\s*$/.test(line) || /^\s*(?:[-*+]\s+)?\*\*[^*]+\*\*:?\s*$/.test(line);

/**
 * 민감한 항목 빼기. 표는 민감한 열을 통째로, 표 밖은 민감한 낱말이 든 줄을 통째로 뺀다.
 * 그 줄이 제목이면 그 절 전체를, 이름표 줄('… :')이면 빈 줄까지를, 목록 항목이면 그 아래 들여쓴 줄도 함께 뺀다.
 * 남은 글의 10자리 이상 숫자(계좌·카드 번호 모양)는 [가림]으로 바꾼다. removed = 뺀 줄·칸·가린 숫자 수.
 */
export function redactSensitive(text: string): { text: string; removed: number } {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const out: string[] = [];
  let removed = 0;
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const t = line.trim();
    // 표: '|'로 시작하는 줄 덩어리, 또는 '|'가 든 머리줄 + 구분줄(|---|).
    const pipeStart = t.startsWith('|');
    const bareTable = !pipeStart && t.includes('|') && i + 1 < lines.length && isSepRow(lines[i + 1].trim());
    if (pipeStart || bareTable) {
      const block: string[] = [line];
      let j = i + 1;
      while (j < lines.length && lines[j].trim() && (lines[j].trim().startsWith('|') || (bareTable && lines[j].includes('|')))) block.push(lines[j++]);
      const r = redactTable(block);
      out.push(...r.lines);
      removed += r.removed;
      i = j;
      continue;
    }
    if (t && isSensitiveText(line)) {
      removed++;
      let j = i + 1;
      const level = headingLevel(t);
      if (level) {
        while (j < lines.length && !(headingLevel(lines[j].trim()) && headingLevel(lines[j].trim()) <= level)) {
          if (lines[j].trim()) removed++;
          j++;
        }
      } else if (isLabelLine(line)) {
        while (j < lines.length && lines[j].trim() && !headingLevel(lines[j].trim())) {
          removed++;
          j++;
        }
      } else if (isListItem(line)) {
        const ind = indentOf(line);
        while (j < lines.length && lines[j].trim() && indentOf(lines[j]) > ind) {
          removed++;
          j++;
        }
      }
      i = j;
      continue;
    }
    const m = maskNumbers(line);
    out.push(m.text);
    removed += m.removed;
    i++;
  }
  return { text: out.join('\n').replace(/\n{3,}/g, '\n\n'), removed };
}

// ── CSV → 마크다운 표 ──

/** CSV 글을 줄·칸으로(따옴표 안의 쉼표·줄바꿈, "" 는 따옴표 하나). */
export function parseCsv(csv: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const s = csv.replace(/^﻿/, '');
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) {
      if (c === '"' && s[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"' && cell === '') quoted = true;
    else if (c === ',') {
      row.push(cell);
      cell = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += c;
  }
  if (cell !== '' || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim()));
}

const mdCell = (c: string) => c.replace(/\r?\n/g, '<br>').replace(/\|/g, '\\|').trim();

/** CSV(구글 시트 내보내기) → 마크다운 표. 첫 줄이 머리줄. */
export function csvToMarkdown(csv: string): string {
  const rows = parseCsv(csv);
  if (!rows.length) return '';
  const width = Math.max(...rows.map((r) => r.length));
  const pad = (r: string[]) => Array.from({ length: width }, (_, i) => mdCell(r[i] ?? ''));
  const [head, ...rest] = rows;
  return [joinRow(pad(head)), joinRow(Array.from({ length: width }, () => '---')), ...rest.map((r) => joinRow(pad(r)))].join('\n');
}

// ── 페이지 ──

/** 원본 파일 이름 → 위키 페이지 파일 이름 '<이름>.md'. */
export function pageNameFor(sourceName: string): string {
  const base = sourceName
    .normalize('NFC')
    .replace(/\.[A-Za-z][A-Za-z0-9]{0,4}$/, '')
    .replace(/[/\\:*?"<>|#^[\]]/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80)
    .trim();
  return `${base || '이름없음'}.md`;
}

export type PageInput = { sourcePath: string; date: string; body: string; removed: number };

/** 자동 페이지 전체 글: 머리말(원본·날짜·안내·뺀 개수) + 구분 줄 + 본문. */
export function buildPage(p: PageInput): string {
  const head = [
    `> 원본: \`${p.sourcePath}\``,
    `> 갱신: ${p.date} (도로시 자동)`,
    '> 이 페이지는 도로시가 하루 한 번 _원본/kf-project 에서 자동으로 만들어요. 여기서 고치면 다음 갱신 때 덮어써져요 — 원본을 고쳐 주세요.',
    ...(p.removed > 0 ? [`> 민감한 항목 ${p.removed}개를 뺐어요.`] : []),
  ];
  return `${head.join('\n')}\n\n${BODY_MARK}\n\n${p.body.trim()}\n`;
}

/** 도로시가 만든 자동 페이지인가. */
export function isAutoPage(page: string): boolean {
  return page.includes(BODY_MARK);
}

/** 자동 페이지에서 본문만(날짜가 든 머리말 빼고). 표시가 없으면 글 전체. */
export function pageBody(page: string): string {
  const s = page.replace(/\r\n?/g, '\n');
  const at = s.indexOf(BODY_MARK);
  return (at < 0 ? s : s.slice(at + BODY_MARK.length)).trim();
}

/** 원본이 없어진 페이지: 맨 위에 알림을 붙인다(이미 있으면 그대로). */
export function markGone(page: string): string {
  return page.includes(GONE_NOTE) ? page : `${GONE_NOTE}\n\n${page}`;
}

/** 줄 단위로 더해진·빠진 줄 수(빈 줄은 안 셈, 순서는 안 봄). */
export function diffCount(oldBody: string, newBody: string): { added: number; removed: number } {
  const count = (s: string) => {
    const m = new Map<string, number>();
    for (const l of s.replace(/\r\n?/g, '\n').split('\n')) {
      const k = l.trim();
      if (k) m.set(k, (m.get(k) ?? 0) + 1);
    }
    return m;
  };
  const a = count(oldBody);
  const b = count(newBody);
  let added = 0;
  let removed = 0;
  for (const [k, n] of b) added += Math.max(0, n - (a.get(k) ?? 0));
  for (const [k, n] of a) removed += Math.max(0, n - (b.get(k) ?? 0));
  return { added, removed };
}

/** wiki/kf-project/_목차.md 글. */
export function tocPage(pages: { name: string; gone?: boolean }[]): string {
  const list = [...pages].sort((a, b) => a.name.localeCompare(b.name));
  return [
    '# kf-project 목차 (도로시 자동)',
    '',
    '이 폴더의 페이지는 도로시가 하루 한 번 _원본/kf-project 에서 자동으로 만들어요. 고치려면 원본을 고쳐 주세요.',
    '',
    ...(list.length ? list.map((p) => `- [[${p.name.replace(/\.md$/, '')}]]${p.gone ? ' (원본 없어짐)' : ''}`) : ['(아직 페이지 없음)']),
    '',
  ].join('\n');
}

export type KfChange = { name: string; kind: 'new' | 'changed' | 'source_gone'; added?: number; removed?: number };

const SUMMARY_MAX = 300;

/** 바뀐 것 한 줄 요약(대화창에 올림). 바뀐 것도 못 읽은 것도 없으면 null. */
export function summaryLine(changes: KfChange[], failed: string[] = []): string | null {
  const part = (c: KfChange) => {
    const name = c.name.replace(/\.md$/, '');
    if (c.kind === 'new') return `${name}(새 페이지)`;
    if (c.kind === 'source_gone') return `${name}(원본 없어짐)`;
    const n = [c.added ? `+${c.added}줄` : '', c.removed ? `−${c.removed}줄` : ''].filter(Boolean).join(' ');
    return `${name}(${n || '고침'})`;
  };
  const fail = failed.length ? `읽지 못함: ${failed.slice(0, 3).join(', ')}${failed.length > 3 ? ` 외 ${failed.length - 3}개` : ''}` : '';
  if (!changes.length) return fail ? `📚 kf-project 위키: ${fail}` : null;
  const head = '📚 kf-project 위키 갱신: ';
  const tail = fail ? ` (${fail})` : '';
  const parts = changes.map(part);
  const line = (n: number) => `${head}${parts.slice(0, n).join(', ')}${n < parts.length ? ` 외 ${parts.length - n}개` : ''}${tail}`;
  let n = parts.length;
  while (n > 1 && line(n).length > SUMMARY_MAX) n--;
  return line(n);
}
