/**
 * Word(.docx) document.xml → plain text Dorothy can read. Tables (<w:tbl>/<w:tr>/<w:tc>) become
 * Markdown table rows, so a quote or invoice laid out as a table keeps its columns instead of
 * coming out as one flattened list of words. Pure string work (no React/Expo), so node can check it.
 */

/** Pulls the inner XML of each top-level <w:TAG> element (TAG = tbl | tr | tc), honouring nesting. */
function topLevel(xml: string, tag: 'tbl' | 'tr' | 'tc'): { start: number; end: number; inner: string; open: string }[] {
  const re = new RegExp(`<(/?)w:${tag}(?=[\\s>/])[^>]*>`, 'g');
  const out: { start: number; end: number; inner: string; open: string }[] = [];
  let depth = 0;
  let start = -1;
  let innerStart = -1;
  let open = '';
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml))) {
    const closing = m[1] === '/';
    if (!closing && m[0].endsWith('/>')) continue; // <w:tc/> — empty, nothing inside
    if (!closing) {
      if (depth === 0) {
        start = m.index;
        innerStart = re.lastIndex;
        open = m[0];
      }
      depth++;
    } else if (depth > 0) {
      depth--;
      if (depth === 0) out.push({ start, end: re.lastIndex, inner: xml.slice(innerStart, m.index), open });
    }
  }
  return out;
}

/** Text of one paragraph run sequence: tabs/line breaks become spaces inside a table cell. */
function cellText(xml: string): string {
  const paras = xml
    .replace(/<w:tcPr\b[^>]*>[\s\S]*?<\/w:tcPr>/g, '')
    .split(/<\/w:p>/)
    .map((p) => p.replace(/<w:(tab|br|cr)\b[^>]*\/>/g, ' ').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim())
    .filter(Boolean);
  return paras.join(' ').replace(/\|/g, '\\|');
}

/** A nested table inside a cell, flattened to one line ("a · b / c · d"). */
function flatTable(tblXml: string): string {
  return topLevel(tblXml, 'tr')
    .map((tr) => topLevel(tr.inner, 'tc').map((tc) => cellText(tc.inner)).filter(Boolean).join(' · '))
    .filter(Boolean)
    .join(' / ');
}

/** One <w:tbl> → Markdown table lines (first row = header). Empty rows are dropped. */
export function tableToMarkdown(tblInner: string): string {
  const rows: string[][] = [];
  for (const tr of topLevel(tblInner, 'tr')) {
    const cells: string[] = [];
    for (const tc of topLevel(tr.inner, 'tc')) {
      // 칸 속 표는 한 줄로 풀어 둔다.
      let inner = tc.inner;
      const nested = topLevel(inner, 'tbl');
      for (let k = nested.length - 1; k >= 0; k--) {
        const n = nested[k];
        inner = inner.slice(0, n.start) + `<w:p>${flatTable(n.inner).replace(/</g, '&lt;')}</w:p>` + inner.slice(n.end);
      }
      cells.push(cellText(inner));
      // 가로로 합친 칸(gridSpan)은 빈 칸을 채워 열을 맞춘다. (칸 자신의 tcPr만 본다 — 속 표의 것 말고)
      const pr = /^\s*<w:tcPr\b[^>]*>([\s\S]*?)<\/w:tcPr>/.exec(tc.inner)?.[1] ?? '';
      const span = Number(/<w:gridSpan\s+w:val="(\d+)"/.exec(pr)?.[1] ?? 1);
      for (let s = 1; s < Math.min(span, 12); s++) cells.push('');
    }
    if (cells.some((c) => c.trim())) rows.push(cells);
  }
  if (!rows.length) return '';
  const cols = Math.max(...rows.map((r) => r.length));
  // 한 열짜리 표는 보통 글상자 — 표로 만들지 않고 줄글로.
  if (cols < 2) return rows.map((r) => r[0]).join('\n');
  const line = (r: string[]) => {
    const full = r.slice();
    while (full.length < cols) full.push('');
    return `| ${full.join(' | ')} |`;
  };
  return [line(rows[0]), `|${' --- |'.repeat(cols)}`, ...rows.slice(1).map(line)].join('\n');
}

function decode(s: string): string {
  return s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_m, h: string) => safeChar(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_m, d: string) => safeChar(Number(d)))
    .replace(/&amp;/g, '&'); // 마지막에: "&amp;lt;" 가 "<" 로 두 번 풀리지 않게
}

function safeChar(code: number): string {
  try {
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
  } catch {
    return '';
  }
}

/** document.xml → text, with tables as Markdown rows. */
export function docxXmlToText(xml: string): string {
  let body = (xml || '')
    // 필드 코드(PAGE, HYPERLINK …)·변경 추적으로 지운 글자·탭 위치 설정·글상자의 옛 형식 사본은 본문이 아니다.
    .replace(/<w:instrText\b[^>]*>[\s\S]*?<\/w:instrText>/g, '')
    .replace(/<w:delText\b[^>]*>[\s\S]*?<\/w:delText>/g, '')
    .replace(/<w:tabs>[\s\S]*?<\/w:tabs>/g, '')
    .replace(/<mc:Fallback>[\s\S]*?<\/mc:Fallback>/g, '')
    .replace(/<w:p\b[^>]*\/>/g, '\n');

  const tables = topLevel(body, 'tbl');
  for (let k = tables.length - 1; k >= 0; k--) {
    const tb = tables[k];
    const md = tableToMarkdown(tb.inner);
    // 표 글자 속 '<' 는 아래 태그 지우기에 걸리지 않게 잠시 엔티티로 둔다(cellText가 태그는 이미 지움).
    body = body.slice(0, tb.start) + `\n\n${md.replace(/</g, '&lt;')}\n\n` + body.slice(tb.end);
  }

  return decode(
    body
      .replace(/<\/w:p>/g, '\n')
      .replace(/<w:tab\b[^>]*\/>/g, '\t')
      .replace(/<w:(br|cr)\b[^>]*\/>/g, '\n')
      .replace(/<[^>]+>/g, ''),
  )
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
