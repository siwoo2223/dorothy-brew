// 킹스푸드 재고 엑셀 받기: 사무실 PC 도우미가 카톡 파일을 모아 두는 Leo-Brain raw/카카오톡/_파일/<날짜>/ 에서 재고 파일만 읽는다.
// 읽기만 한다. 계산·글은 kingsStock.ts(순수).
import * as brain from './brain';
import * as google from './google';
import { looksLikeStockFile, parseStockSheet, type Cell, type StockSheet } from './kingsStock';

const FILES_DIR = 'raw/카카오톡/_파일';
/** 살펴볼 날짜 폴더 수(최근 것부터)와 한 번에 받을 엑셀 수. */
const FOLDERS = 30;
const MAX_FILES = 12;
const TTL = 15 * 60_000;
let mem: { at: number; sheets: StockSheet[] } | null = null;

export async function loadKingsStock(force = false): Promise<StockSheet[]> {
  if (!force && mem && Date.now() - mem.at < TTL) return mem.sheets;
  const { email, files } = await brain.brainDatedSheets(FILES_DIR, FOLDERS);
  // 같은 파일이 여러 날 폴더에 있거나 '(2)' 사본이면 하나만. 최근 폴더 것부터.
  const seen = new Set<string>();
  const picks = files
    .filter((f) => looksLikeStockFile(f.name))
    .sort((a, z) => z.folder.localeCompare(a.folder) || z.name.normalize('NFC').localeCompare(a.name.normalize('NFC')))
    .filter((f) => {
      const key = f.name.normalize('NFC').replace(/\s*\(\d+\)(?=\.xlsx?$)/i, '').toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, MAX_FILES);
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const XLSX = require('xlsx');
  const sheets: StockSheet[] = [];
  let failed: unknown = null;
  for (const f of picks) {
    try {
      const wb = XLSX.read(await google.driveReadBase64(email, f.id), { type: 'base64' });
      const rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, raw: true, defval: null, blankrows: false }) as Cell[][];
      const s = parseStockSheet(rows, f.name.normalize('NFC'), f.folder);
      if (s) sheets.push(s);
    } catch (e) {
      failed = e; // 깨진 파일 하나 때문에 나머지를 버리지 않는다
    }
  }
  if (!sheets.length && failed) throw failed;
  mem = { at: Date.now(), sheets };
  return sheets;
}
