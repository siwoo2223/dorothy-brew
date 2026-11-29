// Google Sheets the owner points Dorothy at. He pastes a sheet link in Settings once; the id and
// title are saved on the device, and the assistant can then read any tab of those sheets read-only
// (e.g. '2026 리스트', '지출'). We keep a short saved list rather than browsing all of Drive, so the
// Google scope stays minimal (spreadsheets.readonly) and Dorothy only sees sheets he chose.
import AsyncStorage from '@react-native-async-storage/async-storage';

import * as google from './google';

const KEY = 'dorothy.sheets';

export type SavedSheet = { id: string; title: string };

export async function listSheets(): Promise<SavedSheet[]> {
  try {
    const raw = await AsyncStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as SavedSheet[]) : [];
  } catch {
    return [];
  }
}

async function save(list: SavedSheet[]) {
  await AsyncStorage.setItem(KEY, JSON.stringify(list));
}

/** Adds a sheet from its link: resolves the id, fetches the title, stores it (deduped by id). */
export async function addSheet(link: string): Promise<SavedSheet> {
  const id = google.parseSpreadsheetId(link);
  if (!id) throw new Error('구글 시트 링크를 알아보지 못했어요. 시트 주소를 그대로 붙여넣어 주세요.');
  const meta = await google.getSpreadsheetMeta(id); // also verifies access with the current token
  const sheet: SavedSheet = { id, title: meta.title };
  const list = (await listSheets()).filter((s) => s.id !== id);
  await save([...list, sheet]);
  return sheet;
}

export async function removeSheet(id: string): Promise<void> {
  await save((await listSheets()).filter((s) => s.id !== id));
}

export type SheetReadOptions = {
  /** A1 범위(탭 안에서, 예: 'A1:H50' 또는 'A:D'). 주면 그 범위만 읽는다. */
  range?: string;
  /** 머리글 다음 데이터 줄 기준 0부터 몇 번째 줄부터(위에서부터 볼 때). */
  offset?: number;
  /** 최대 몇 줄(기본 200, 최대 500). */
  limit?: number;
  /** 맨 아래(최근 추가된 줄)부터 볼지. offset·keyword가 없으면 기본이 맨 아래. */
  tail?: boolean;
  /** 이 글자가 들어간 줄만(대소문자 무시). 컨테이너·고객명·B/L 번호 등으로 찾을 때. */
  keyword?: string;
};

export type SheetSlice = {
  header: string[];
  /** 고른 줄들과 각 줄의 실제 시트 행 번호(1부터, 머리글이 1행). */
  rows: { rowNumber: number; cells: string[] }[];
  /** 머리글을 뺀 전체 데이터 줄 수(검색이면 맞은 줄 수). */
  total: number;
  /** 보여 준 것보다 더 있는지(잘렸는지). */
  truncated: boolean;
  /** 잘렸을 때 어느 쪽이 빠졌는지: 'above' 위쪽(오래된 줄), 'below' 아래쪽, 'chars' 글자 수 한도. */
  cut?: 'above' | 'below' | 'chars';
};

const DEFAULT_LIMIT = 200;
const MAX_LIMIT = 500;
const MAX_CHARS = 40000;

/**
 * 시트 줄 고르기(순수 함수 — 테스트하기 쉽게 따로 뺐다). 첫 줄은 머리글로 늘 함께 준다.
 * 기본은 '맨 아래 200줄'(새 줄이 아래에 붙는 시트라서). keyword가 있으면 맞는 줄만, 많으면 가장 아래 것부터.
 * 글자 수가 너무 많으면 먼 쪽부터 덜어 내고 잘렸다고 표시한다.
 */
export function sliceSheetRows(values: string[][], opts: SheetReadOptions = {}, firstRowNumber = 1): SheetSlice {
  const header = values[0] ?? [];
  const data = values.slice(1).map((cells, i) => ({ rowNumber: firstRowNumber + 1 + i, cells }));
  const limit = Math.min(Math.max(Math.trunc(Number(opts.limit) || DEFAULT_LIMIT), 1), MAX_LIMIT);
  const kw = (opts.keyword ?? '').trim().toLowerCase();
  let pool = data;
  if (kw) pool = data.filter((r) => r.cells.some((c) => String(c ?? '').toLowerCase().includes(kw)));
  const total = pool.length;
  const hasOffset = opts.offset != null && Number.isFinite(Number(opts.offset)) && !opts.tail;
  let picked: typeof pool;
  let cut: SheetSlice['cut'];
  if (hasOffset) {
    const off = Math.max(0, Math.trunc(Number(opts.offset)));
    picked = pool.slice(off, off + limit);
    if (off + limit < total) cut = 'below';
    else if (off > 0) cut = 'above';
  } else {
    // 기본·tail·검색: 맨 아래(최근)부터 limit줄.
    picked = pool.slice(Math.max(0, total - limit));
    if (total > limit) cut = 'above';
  }
  // 글자 수 한도: 시트 아래쪽(최근)을 지키고, 반대쪽부터 덜어 낸다.
  const size = (r: { cells: string[] }) => r.cells.join(' | ').length + 8;
  let chars = header.join(' | ').length;
  for (const r of picked) chars += size(r);
  if (chars > MAX_CHARS) {
    const fromTop = !hasOffset; // 기본/tail: 위쪽(오래된 줄)을 덜어 냄, offset: 아래쪽을 덜어 냄
    const arr = [...picked];
    while (arr.length > 1 && chars > MAX_CHARS) {
      const removed = fromTop ? arr.shift()! : arr.pop()!;
      chars -= size(removed);
    }
    picked = arr;
    cut = 'chars';
  }
  return { header, rows: picked, total, truncated: picked.length < total, cut: picked.length < total ? cut ?? 'above' : undefined };
}

/** 탭 이름 + A1 범위를 시트 API 범위로("'탭'!A1:H50"). 범위에 이미 탭이 있으면 그대로. */
export function sheetRange(tab: string, range?: string): string {
  const r = (range ?? '').trim();
  if (!r) return tab;
  if (r.includes('!')) return r;
  return `'${tab.replace(/'/g, "''")}'!${r}`;
}

/** 범위의 첫 행 번호(예: 'A5:H50' → 5). 모르면 1. */
function firstRowOf(range?: string): number {
  const m = /!?\$?[A-Za-z]*\$?(\d+)/.exec((range ?? '').split('!').pop() ?? '');
  return m ? Math.max(1, Number(m[1])) : 1;
}

/**
 * Reads a saved sheet for the assistant. `name` picks the spreadsheet (title contains it); with one
 * saved sheet it is optional. `tab` picks the tab — left empty, it returns the list of tabs to choose.
 * 기본은 머리글 + 맨 아래 200줄. 전체 줄 수와 잘렸는지를 꼭 밝혀, 도로시가 '이게 전부'라고 오해하지 않게.
 * Returns plain text for Claude to read.
 */
export async function readForAssistant(name: string | undefined, tab: string | undefined, opts: SheetReadOptions = {}): Promise<string> {
  const saved = await listSheets();
  if (!saved.length) return '저장된 구글 시트가 없어요. 설정 → "구글 시트"에서 시트 링크를 먼저 추가해 주세요.';

  let sheet = saved.length === 1 ? saved[0] : undefined;
  if (name) {
    const n = name.trim();
    sheet = saved.find((s) => s.title === n) ?? saved.find((s) => s.title.includes(n) || n.includes(s.title)) ?? sheet;
  }
  if (!sheet) return `어느 시트인지 모르겠어요. 저장된 시트: ${saved.map((s) => s.title).join(', ')}. 이름을 알려 주세요.`;

  const meta = await google.getSpreadsheetMeta(sheet.id);
  if (!tab || !tab.trim()) {
    return `시트 "${meta.title}"의 탭 목록: ${meta.tabs.join(', ') || '(없음)'}. 어느 탭을 볼지 알려 주세요.`;
  }
  const want = tab.trim();
  const realTab = meta.tabs.find((t) => t === want) ?? meta.tabs.find((t) => t.includes(want) || want.includes(t)) ?? want;
  const range = opts.range?.trim() || '';
  const values = await google.readSheetValues(sheet.id, sheetRange(realTab, range));
  if (!values.length) return `"${meta.title}" / "${realTab}"${range ? ` (${range})` : ''}에 데이터가 없어요.`;
  // 범위를 주면 그 범위 첫 줄을 머리글로 보지 않을 수도 있지만, 대개 A1부터라 첫 줄을 머리글로 취급한다.
  const slice = sliceSheetRows(values, opts, firstRowOf(range));
  const head = slice.header.length ? `머리글(1행): ${slice.header.join(' | ')}` : '';
  const body = slice.rows.map((r) => `${r.rowNumber}행: ${r.cells.join(' | ')}`).join('\n');
  const what = opts.keyword?.trim() ? `"${opts.keyword.trim()}"가 들어간 줄 ${slice.total}개` : `데이터 ${slice.total}줄(머리글 제외)`;
  const shown = slice.rows.length ? `${slice.rows[0].rowNumber}~${slice.rows[slice.rows.length - 1].rowNumber}행 ${slice.rows.length}줄` : '0줄';
  let note = '';
  if (slice.truncated) {
    note =
      slice.cut === 'below'
        ? `\n⚠️ 잘림: 아래쪽에 ${slice.total - slice.rows.length}줄이 더 있어요. 더 보려면 offset을 늘려 다시 읽으세요.`
        : slice.cut === 'chars'
          ? `\n⚠️ 잘림: 내용이 너무 길어 ${slice.total - slice.rows.length}줄은 빼고 보여 줘요. range(열 좁히기)·keyword·offset으로 나눠 읽으세요.`
          : `\n⚠️ 잘림: 위쪽(오래된) ${slice.total - slice.rows.length}줄은 안 보여 줬어요. 필요하면 offset(0부터)이나 keyword로 다시 읽으세요.`;
  }
  return `시트 "${meta.title}" / 탭 "${realTab}"${range ? ` / 범위 ${range}` : ''}: ${what} 중 ${shown} 표시${note}\n${head}\n${body}`;
}
