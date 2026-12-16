// 팀 보고서 → 보관함 문서(파일로 보기). 사장님 기준(2026-12-15): 보고서는 대화 글이 아니라 파일(PDF·엑셀)로 본다.
// 순수 함수만 — 저장(actions.addDocument)·파일 만들기(documents.ts)는 부르는 쪽에서. 테스트에서 바로 부른다.
import type { SavedDoc } from './types';

/** id가 있으면 보관함에서 같은 id의 문서를 바꾼다(매일 갱신하는 파일). */
export type ReportDocInput = Omit<SavedDoc, 'id' | 'createdAt'> & { id?: string };

const isRow = (l: string) => /^\s*\|.*\|\s*$/.test(l);
const isSep = (l: string) => /^\s*\|?[\s:|-]+\|?\s*$/.test(l) && l.includes('-');
const cells = (l: string) => l.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim().replace(/\*\*([^*]+)\*\*/g, '$1'));

/** 마크다운 본문의 | 표 | 들을 [머리글, ...행]으로. 구분선(|---|)은 뺀다. */
export function markdownTables(md: string): string[][][] {
  const lines = String(md ?? '').replace(/\r/g, '').split('\n');
  const out: string[][][] = [];
  for (let i = 0; i < lines.length; ) {
    if (!isRow(lines[i])) { i++; continue; }
    const rows: string[][] = [];
    while (i < lines.length && isRow(lines[i])) {
      if (!isSep(lines[i])) rows.push(cells(lines[i]));
      i++;
    }
    if (rows.length >= 2) out.push(rows);
  }
  return out;
}

/**
 * 엑셀로 쓸 표 하나: 행이 가장 많은 표(같으면 앞의 것). 머리글보다 짧은 행은 빈칸으로 채운다.
 * 표가 없으면 null — 그 보고서는 PDF로만 본다.
 */
export function excelTable(md: string): { headers: string[]; rows: string[][] } | null {
  const best = markdownTables(md).reduce<string[][] | null>((a, t) => (!a || t.length > a.length ? t : a), null);
  if (!best) return null;
  const [headers, ...rows] = best;
  return { headers, rows: rows.map((r) => headers.map((_, i) => r[i] ?? '')) };
}

const ymd = (iso: string) => iso.slice(0, 10);

/**
 * 팀 보고서 → 보관함에 넣을 문서. PDF(본문 전체) + 표가 있으면 엑셀용 머리글·행도 같이 담아
 * 보관함에서 [PDF 열기]·[엑셀 열기] 둘 다 되게 한다. 빈 보고서·실패 보고서는 null(파일로 만들 게 없음).
 */
export function reportDoc(team: { emoji: string; name: string }, title: string, body: string, nowIso: string): ReportDocInput | null {
  const text = String(body ?? '').trim();
  if (text.length < 20) return null;
  const name = `${team.name} ${String(title ?? '').trim() || '보고서'} ${ymd(nowIso)}`.replace(/\s+/g, ' ').trim();
  const table = excelTable(text);
  return {
    kind: 'report',
    title: name,
    customer: team.name,
    format: 'pdf',
    content: `# ${team.emoji} ${name}\n\n${text}`,
    ...(table ? { headers: table.headers, rows: table.rows } : {}),
  };
}

/** 대화에 남길 링크 한 줄: 누르면 보관함에서 그 보고서가 펼쳐진다. */
export function reportFileLink(docId: string, hasExcel: boolean): string {
  return `[📄 보고서 파일로 보기 (PDF${hasExcel ? '·엑셀' : ''})](dorothy:/documents?code=${encodeURIComponent(docId)})`;
}
