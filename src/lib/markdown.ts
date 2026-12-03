/**
 * Pure Markdown helpers for Dorothy's replies (no React here, so they can be checked with plain node).
 * - parseBlocks: text → blocks (headings, lists, joined paragraphs, quotes, rules, code, | tables |).
 * - parseInline: one paragraph → styled spans (**bold**, `code`, [label](url), bare URLs).
 * - plainText: a reply as clean text for 📋 copy / 글자 선택 / 보내기 (no ** or | --- | marks).
 * - tableWidths: column widths for a table so every row lines up.
 */

export type Seg = { text: string; bold?: boolean; code?: boolean; url?: string };

export type Align = 'left' | 'right' | 'center' | null;

export type Block =
  | { t: 'space' }
  | { t: 'h'; level: number; text: string }
  | { t: 'li'; marker: string; ordered: boolean; indent: number; text: string }
  | { t: 'p'; text: string }
  | { t: 'quote'; text: string }
  | { t: 'hr' }
  | { t: 'code'; lang: string; text: string }
  | { t: 'table'; header: string[] | null; rows: string[][]; align: Align[] };

/** 맨 URL을 보기 좋은 탭 라벨로. 지도·길안내 링크는 "지도/길안내 열기"로 바꿔 누르기 쉽게 한다. */
export function linkLabel(url: string): string {
  if (/waze\.com|waze:\/\//.test(url)) return '🚗 Waze로 길안내';
  if (/google\.[^/]*\/maps|maps\.app\.goo\.gl|maps\.google|goo\.gl\/maps/.test(url)) {
    return /\/dir\/|[?&]destination=/.test(url) ? '🗺️ 구글맵 길안내' : '🗺️ 지도에서 열기';
  }
  const bare = url.replace(/^https?:\/\//, '').replace(/\/$/, '');
  return bare.length > 40 ? bare.slice(0, 38) + '…' : bare;
}

const INLINE_RE = /(\*\*([^*]+)\*\*)|(`([^`]+)`)|(\[([^\]]+)\]\(([^)]+)\))|(https?:\/\/[^\s<>)\]]+)/g;

/** Splits text into styled spans (**bold**, `code`, [label](url), and bare http(s) URLs). */
export function parseInline(s: string): Seg[] {
  const segs: Seg[] = [];
  // 마지막 대안: 맨 URL(http/https)도 탭 가능한 링크로. ( ) 같은 괄호·공백 앞까지만.
  const re = new RegExp(INLINE_RE.source, 'g');
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s))) {
    if (m.index > last) segs.push({ text: s.slice(last, m.index) });
    if (m[2] != null) segs.push({ text: m[2], bold: true });
    else if (m[4] != null) segs.push({ text: m[4], code: true });
    else if (m[6] != null) segs.push({ text: m[6], url: m[7] });
    else if (m[8] != null) segs.push({ text: linkLabel(m[8]), url: m[8] });
    last = re.lastIndex;
  }
  if (last < s.length) segs.push({ text: s.slice(last) });
  return segs.length ? segs : [{ text: s }];
}

// ───────────────────────── block parsing ─────────────────────────

const FENCE = /^\s*```\s*([\w+-]*)\s*$/;
const FENCE_OPEN = /^\s*```/;
const HEADING = /^\s*(#{1,6})\s+(.*)$/;
const HR = /^\s*([-*_])(\s*\1){2,}\s*$/;
const QUOTE = /^\s*>\s?(.*)$/;
const BULLET = /^(\s*)[-•*]\s+(.*)$/;
const NUMBERED = /^(\s*)(\d{1,3})[.)]\s+(.*)$/;

const isPipeRow = (l: string) => /^\s*\|/.test(l) && l.trim().length > 1;
/** | --- | :---: | ---: | — the line under a table's header. */
const isSep = (l: string) => l.includes('|') && /^\s*\|?(\s*:?-+:?\s*\|)*\s*:?-+:?\s*\|?\s*$/.test(l);

/** One table line → its cells ("| a | b |" → ["a","b"]); \| stays a literal pipe, <br> becomes a line break. */
export function splitRow(line: string): string[] {
  let s = line.trim();
  if (s.startsWith('|')) s = s.slice(1);
  if (s.endsWith('|') && !s.endsWith('\\|')) s = s.slice(0, -1);
  const cells: string[] = [];
  let cur = '';
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === '\\' && s[i + 1] === '|') {
      cur += '|';
      i++;
    } else if (ch === '|') {
      cells.push(cur);
      cur = '';
    } else {
      cur += ch;
    }
  }
  cells.push(cur);
  return cells.map((c) => c.replace(/<br\s*\/?>/gi, '\n').trim());
}

function sepAlign(line: string): Align[] {
  return splitRow(line).map((c) => {
    const l = c.startsWith(':');
    const r = c.endsWith(':');
    return l && r ? 'center' : r ? 'right' : l ? 'left' : null;
  });
}

const MAX_COLS = 12;

function toTable(group: string[]): Block | null {
  const sepIdx = group.findIndex(isSep);
  const align = sepIdx >= 0 ? sepAlign(group[sepIdx]) : [];
  const rowsRaw = group.filter((l) => !isSep(l)).map(splitRow);
  if (!rowsRaw.length) return null;
  const cols = Math.min(MAX_COLS, Math.max(...rowsRaw.map((r) => r.length)));
  // A lone "| 메모" line is just text, not a table.
  if (rowsRaw.length === 1 && cols < 2) return null;
  const pad = (r: string[]) => {
    const out = r.slice(0, cols);
    while (out.length < cols) out.push('');
    return out;
  };
  const rows = rowsRaw.map(pad);
  const hasHeader = sepIdx === 1;
  const al: Align[] = [];
  for (let c = 0; c < cols; c++) al.push(align[c] ?? null);
  return { t: 'table', header: hasHeader ? rows[0] : null, rows: hasHeader ? rows.slice(1) : rows, align: al };
}

/** Splits a reply into blocks. Consecutive plain lines become ONE paragraph so a long-press selection can span them. */
export function parseBlocks(text: string): Block[] {
  const lines = (text || '').replace(/\r/g, '').split('\n').map((l) => l.replace(/\s+$/, ''));
  const blocks: Block[] = [];
  const n = lines.length;
  let i = 0;
  let para: string[] = [];
  const flush = () => {
    if (para.length) blocks.push({ t: 'p', text: para.join('\n') });
    para = [];
  };

  while (i < n) {
    const line = lines[i];

    if (line.trim() === '') {
      flush();
      // 빈 줄이 여러 개여도 간격은 하나만.
      if (blocks.length && blocks[blocks.length - 1].t !== 'space') blocks.push({ t: 'space' });
      i++;
      continue;
    }

    // ``` 코드 블록: 닫는 ``` 까지(없으면 끝까지 — 아직 쓰는 중인 답) 글자 그대로.
    const oneLine = line.match(/^\s*```(.+?)```\s*$/);
    if (oneLine) {
      flush();
      blocks.push({ t: 'code', lang: '', text: oneLine[1].trim() });
      i++;
      continue;
    }
    if (FENCE_OPEN.test(line)) {
      flush();
      const lang = (line.match(FENCE)?.[1] ?? line.trim().slice(3).trim()).slice(0, 20);
      const body: string[] = [];
      i++;
      while (i < n && !FENCE.test(lines[i])) {
        body.push(lines[i]);
        i++;
      }
      i++; // closing fence
      while (body.length && body[body.length - 1].trim() === '') body.pop();
      if (body.length) blocks.push({ t: 'code', lang, text: body.join('\n') });
      continue;
    }

    // 표: "| a | b |" 줄이 이어지거나, "a | b" 다음 줄이 |---| 인 경우.
    const lead = isPipeRow(line);
    if (lead || (line.includes('|') && i + 1 < n && isSep(lines[i + 1]))) {
      const group: string[] = [];
      let j = i;
      while (j < n && lines[j].trim() && (lead ? isPipeRow(lines[j]) || isSep(lines[j]) : lines[j].includes('|'))) {
        group.push(lines[j]);
        j++;
      }
      const table = toTable(group);
      if (table) {
        flush();
        blocks.push(table);
        i = j;
        continue;
      }
    }

    if (HR.test(line)) {
      flush();
      blocks.push({ t: 'hr' });
      i++;
      continue;
    }

    const heading = line.match(HEADING);
    if (heading) {
      flush();
      blocks.push({ t: 'h', level: Math.min(3, heading[1].length), text: heading[2].replace(/\s+#+\s*$/, '') });
      i++;
      continue;
    }

    if (QUOTE.test(line)) {
      flush();
      const body: string[] = [];
      while (i < n && lines[i].trim() && QUOTE.test(lines[i])) {
        body.push(lines[i].match(QUOTE)![1]);
        i++;
      }
      blocks.push({ t: 'quote', text: body.join('\n') });
      continue;
    }

    const bullet = line.match(BULLET);
    if (bullet) {
      flush();
      blocks.push({ t: 'li', marker: '•', ordered: false, indent: indentOf(bullet[1]), text: bullet[2] });
      i++;
      continue;
    }

    const numbered = line.match(NUMBERED);
    if (numbered) {
      flush();
      blocks.push({ t: 'li', marker: `${numbered[2]}.`, ordered: true, indent: indentOf(numbered[1]), text: numbered[3] });
      i++;
      continue;
    }

    para.push(line);
    i++;
  }
  flush();
  while (blocks.length && blocks[blocks.length - 1].t === 'space') blocks.pop();
  while (blocks.length && blocks[0].t === 'space') blocks.shift();
  return blocks;
}

function indentOf(ws: string): number {
  const w = ws.replace(/\t/g, '    ').length;
  return Math.min(3, Math.floor(w / 2));
}

// ───────────────────────── plain text (copy / select / share) ─────────────────────────

/** Inline marks removed: **굵게** → 굵게, `코드` → 코드, [라벨](주소) → 라벨 (주소). 대화 출처 링크(turn:)·앱 화면 링크(dorothy:)는 라벨만. */
export function stripInline(s: string): string {
  return s
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_m, label: string, url: string) =>
      /^(turn:|dorothy(v2)?:)/.test(url.trim()) ? label : label.trim() === url.trim() ? url : `${label} (${url})`,
    );
}

/**
 * Dorothy's reply as clean text to copy or send (KakaoTalk, 문자 …): the ```chart/```image blocks and
 * the ⚠️ prefix are dropped, Markdown marks are removed, and a table becomes "a | b" lines without |---|.
 */
export function plainText(raw: string): string {
  const body = (raw || '').replace(/```(chart|image)\s*\n[\s\S]*?```/g, '').replace(/^\s*⚠️\s*/, '');
  const out: string[] = [];
  for (const b of parseBlocks(body)) {
    switch (b.t) {
      case 'space':
        out.push('');
        break;
      case 'h':
      case 'p':
      case 'quote':
        out.push(stripInline(b.text));
        break;
      case 'li':
        out.push(`${'  '.repeat(b.indent)}${b.marker} ${stripInline(b.text)}`);
        break;
      case 'hr':
        out.push('');
        break;
      case 'code':
        out.push(b.text);
        break;
      case 'table':
        for (const r of b.header ? [b.header, ...b.rows] : b.rows) {
          out.push(r.map((c) => stripInline(c).replace(/\n/g, ' ')).join(' | '));
        }
        break;
    }
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

// ───────────────────────── table layout ─────────────────────────

/** Rough on-screen width of one line of text at a font size (Hangul/CJK ≈ 1em, Latin/digits ≈ 0.6em). */
export function textWidth(s: string, size: number): number {
  let w = 0;
  for (const ch of s) {
    const c = ch.codePointAt(0) ?? 0;
    const wide =
      (c >= 0x1100 && c <= 0x115f) || // 한글 자모
      (c >= 0x2e80 && c <= 0xa4cf) || // CJK·한글 호환 자모
      (c >= 0xac00 && c <= 0xd7a3) || // 한글 음절
      (c >= 0xf900 && c <= 0xfaff) ||
      (c >= 0xfe30 && c <= 0xfe4f) ||
      (c >= 0xff00 && c <= 0xff60) || // 전각 문자
      (c >= 0xffe0 && c <= 0xffe6);
    if (wide) w += 1.0;
    else if (c >= 0x1f000) w += 1.25; // emoji
    else if (c === 0xfe0f || c === 0x200d) w += 0; // emoji variation selector / joiner
    else if (c >= 0x2000) w += 0.9; // symbols like ₱ → ✓
    else w += /[A-Z@%#&]/.test(ch) ? 0.68 : 0.58;
  }
  return w * size;
}

/**
 * One width per column (px) so all rows line up: the longest line in the column, clamped so a long
 * cell wraps instead of making one column huge. With `fit`, widths shrink to fit that total (used
 * when the message is drawn as an image, where nothing can scroll sideways): text columns give way
 * first (they wrap between words), number columns last (a wrapped amount is hard to read).
 */
export function tableWidths(rows: string[][], size: number, opts: { pad?: number; min?: number; max?: number; fit?: number; rigid?: boolean[] } = {}): number[] {
  const pad = opts.pad ?? 18;
  const min = opts.min ?? 44;
  const max = opts.max ?? 210;
  const cols = rows.reduce((m, r) => Math.max(m, r.length), 0);
  const widths: number[] = [];
  for (let c = 0; c < cols; c++) {
    let w = 0;
    for (const r of rows) {
      for (const line of stripInline(r[c] ?? '').split('\n')) w = Math.max(w, textWidth(line, size));
    }
    widths.push(Math.round(Math.min(max, Math.max(min, w + pad))));
  }
  // 표 테두리·칸 사이 선(칸마다 1px + 바깥 2px)만큼 빼고 맞춘다.
  const fit = opts.fit ? opts.fit - (cols + 2) : opts.fit;
  if (!fit || !widths.length) return widths;
  const total = widths.reduce((a, b) => a + b, 0);
  if (total <= fit) return widths;
  // ① 글 열만 줄여 본다(열마다 최소 56).
  const rigid = widths.map((_, c) => !!opts.rigid?.[c]);
  const fixed = widths.reduce((a, w, c) => a + (rigid[c] ? w : 0), 0);
  const flex = total - fixed;
  const flexMin = 56;
  const flexCount = rigid.filter((r) => !r).length;
  if (flexCount && fixed + flexCount * flexMin <= fit) {
    const room = fit - fixed;
    const shrunk = widths.map((w, c) => (rigid[c] ? w : Math.max(Math.min(w, flexMin), Math.floor((w * room) / flex))));
    if (shrunk.reduce((a, b) => a + b, 0) <= fit) return shrunk;
  }
  // ② 그래도 넘치면 모두 같은 비율로.
  const floor = Math.min(min, Math.floor(fit / widths.length));
  return widths.map((w) => Math.max(floor, Math.floor((w * fit) / total)));
}

/** Columns whose body cells are all numbers/amounts (empty cells ignored) — drawn right-aligned and not squeezed. */
export function numericColumns(rows: string[][], cols: number): boolean[] {
  const out: boolean[] = [];
  for (let c = 0; c < cols; c++) {
    const vals = rows.map((r) => (r[c] ?? '').trim()).filter(Boolean);
    out.push(vals.length > 0 && vals.every(isNumericCell));
  }
  return out;
}

/** Natural width (px) of the widest table in a reply, or 0 — lets the 🖼️ 이미지 card grow to show it whole. */
export function widestTable(text: string, size: number): number {
  let best = 0;
  for (const b of parseBlocks(text)) {
    if (b.t !== 'table') continue;
    const all = b.header ? [b.header, ...b.rows] : b.rows;
    best = Math.max(best, tableWidths(all, size).reduce((a, w) => a + w, 0) + 2);
  }
  return best;
}

/** A cell that is just a number/amount (₱1,200 · 12% · -3.5) reads better right-aligned. */
export function isNumericCell(s: string): boolean {
  const v = stripInline(s).trim();
  return v.length > 0 && v.length <= 24 && /^[-+−(]?\s*(php|krw|usd|[₱₩$€¥])?\s*[-+−]?\d[\d,]*(\.\d+)?\s*(%|원|페소|php|krw|usd|cbm|kg|개|박스|건)?\)?$/i.test(v);
}
