/**
 * 킹스푸드 재고 엑셀 읽기(순수 계산): 임과장이 카톡으로 보내는 두 가지 파일을 표로 바꾸고 보고서 글을 만든다.
 *  ① '재고리스트'(판매용): 지금 파는 품목·박스단가·유통기한. 재고 수량 칸은 없고, 품절되면 줄이 통째로 빠진다
 *     → 앞 파일과 견줘 빠진 품목 = 품절(추정), 새로 생긴 품목 = 재입고·신규.
 *  ② '재고현황'(이카운트 출력): 재고수량(낱개 — 박스 아님)·입수량·출고단가·입고단가.
 * 파일 받기는 kingsStockData.ts. 네트워크·저장소 없음 → tests/kingsStock.test.ts.
 *
 * 지키는 것: 파일 날짜를 늘 같이 적는다(오래된 재고를 지금 것처럼 말하지 않게). 파일에 통화 표시가 없어 금액에 ₱·₩를 붙이지 않는다.
 */

export type Cell = string | number | boolean | null | undefined;
export type StockItem = {
  name: string;
  category: string;
  maker: string;
  /** 한 박스에 든 낱개 수. */
  perBox: number | null;
  boxPrice: number | null;
  /** 유통기한 중 가장 이른 날 YYYY-MM-DD. 제조일만 적혔으면 null. */
  expiry: string | null;
  /** 유통기한 칸 원문(글로 적힌 것만). */
  expiryNote: string;
  /** 재고(낱개). '재고현황' 파일에만 있다. */
  pieces: number | null;
  /** 낱개 출고단가·입고단가('재고현황'만). */
  sellEach: number | null;
  buyEach: number | null;
};
export type StockSheet = { kind: 'list' | 'count'; date: string; file: string; items: StockItem[] };

const DAY = 86_400_000;
const pad = (n: number) => String(n).padStart(2, '0');
const text = (v: Cell) => String(v ?? '').replace(/\s+/g, ' ').trim();
const num = (v: Cell): number | null => {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  const t = text(v).replace(/,/g, '');
  return t && /^-?\d+(\.\d+)?$/.test(t) ? Number(t) : null;
};

function ymd(y: number, m: number, d: number): string | null {
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d ? `${y}-${pad(m)}-${pad(d)}` : null;
}
const dayMs = (iso: string) => Date.parse(`${iso}T00:00:00Z`);
export const daysBetween = (from: string, to: string) => Math.round((dayMs(to) - dayMs(from)) / DAY);

/** 유통기한 칸 → 가장 이른 날. 엑셀 날짜 숫자, '2027-05-20 / 2027-06-21', '28-01-19(5),27-6-21(5)'. '…제조'(만든 날)는 유통기한이 아니다. */
export function parseExpiry(v: Cell): string | null {
  if (typeof v === 'number') {
    if (v < 40000 || v > 60000) return null; // 2009~2064년 밖이면 날짜가 아님
    const d = new Date(Math.round(v - 25569) * DAY);
    return ymd(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
  }
  const t = text(v);
  if (!t) return null;
  const out: string[] = [];
  for (const m of t.matchAll(/(?<!\d)(\d{4}|\d{2})[-./](\d{1,2})[-./](\d{1,2})(?!\d)(\s*제조)?/g)) {
    if (m[4]) continue;
    const iso = ymd(m[1].length === 2 ? 2000 + Number(m[1]) : Number(m[1]), Number(m[2]), Number(m[3]));
    if (iso) out.push(iso);
  }
  return out.sort()[0] ?? null;
}

/** 파일 날짜: 첫 줄의 '2026.12.10'·'2026/12/09'·'12월 03일' → 파일 이름 앞 '1210'·'11.30' → 받은 폴더 날짜. 해가 없으면 받은 날 기준. */
export function sheetDate(firstRow: string, file: string, folderDate: string): string {
  const full = /(20\d{2})[./-]\s*(\d{1,2})[./-]\s*(\d{1,2})/.exec(firstRow);
  if (full) {
    const iso = ymd(Number(full[1]), Number(full[2]), Number(full[3]));
    if (iso) return iso;
  }
  const md = /(\d{1,2})\s*월\s*(\d{1,2})\s*일/.exec(firstRow) ?? /^(\d{2})[.\-_]?(\d{2})(?!\d)/.exec(file.trim());
  if (md) {
    const year = Number(folderDate.slice(0, 4));
    const iso = ymd(year, Number(md[1]), Number(md[2]));
    // 받은 날보다 한참 뒤면 지난해 파일이다(1월에 받은 '1230 재고').
    if (iso) return daysBetween(folderDate, iso) > 7 ? (ymd(year - 1, Number(md[1]), Number(md[2])) ?? folderDate) : iso;
  }
  return folderDate;
}

/** 시트 줄들 → 재고표. 우리가 아는 두 모양이 아니면 null(이름만 비슷한 다른 엑셀). */
export function parseStockSheet(rows: Cell[][], file: string, folderDate: string): StockSheet | null {
  const heads = rows.slice(0, 6).map((r) => r.map((c) => text(c).replace(/\s/g, '')));
  const at = heads.findIndex((h) => h.some((c) => c.startsWith('품목명')) && h.includes('제조사'));
  if (at < 0) return null;
  const col = (...starts: string[]) => heads[at].findIndex((c) => starts.some((s) => c.startsWith(s)));
  const c = {
    name: col('품목명'), category: col('분류'), maker: col('제조사'), perBox: col('입수량'),
    qty: col('재고수량'), expiry: col('유통기한'), boxPrice: col('박스단가', '단가'), sell: col('출고단가'), buy: col('입고단가'),
  };
  const kind = c.qty >= 0 ? 'count' : c.expiry >= 0 ? 'list' : null;
  if (!kind) return null;
  const cell = (r: Cell[], i: number) => (i >= 0 ? r[i] : null);
  const items = new Map<string, StockItem>();
  for (const r of rows.slice(at + 1)) {
    const name = text(cell(r, c.name));
    if (!name || items.has(name)) continue;
    const raw = cell(r, c.expiry);
    items.set(name, {
      name,
      category: text(cell(r, c.category)),
      maker: text(cell(r, c.maker)),
      perBox: num(cell(r, c.perBox)),
      boxPrice: num(cell(r, c.boxPrice)),
      expiry: parseExpiry(raw),
      expiryNote: typeof raw === 'string' ? text(raw) : '',
      pieces: num(cell(r, c.qty)),
      sellEach: num(cell(r, c.sell)),
      buyEach: num(cell(r, c.buy)),
    });
  }
  if (!items.size) return null;
  const top = rows.slice(0, at).flat().map(text).join(' ');
  return { kind, date: sheetDate(top, file, folderDate), file, items: [...items.values()] };
}

/** 이름이 재고 파일처럼 보이는 엑셀인가(받아 볼 후보 고르기). 맥에서 올린 한글(NFD)도 맞춘다. */
export function looksLikeStockFile(name: string): boolean {
  const n = name.normalize('NFC');
  return /\.xlsx?$/i.test(n) && /재고/.test(n);
}

export type StockDiff = { gone: StockItem[]; added: StockItem[]; price: { item: StockItem; before: number; after: number }[] };
export function diffLists(prev: StockSheet, now: StockSheet): StockDiff {
  const a = new Map(prev.items.map((x) => [x.name, x]));
  const b = new Map(now.items.map((x) => [x.name, x]));
  return {
    gone: prev.items.filter((x) => !b.has(x.name)),
    added: now.items.filter((x) => !a.has(x.name)),
    price: now.items.flatMap((x) => {
      const p = a.get(x.name)?.boxPrice;
      return p != null && x.boxPrice != null && p !== x.boxPrice ? [{ item: x, before: p, after: x.boxPrice }] : [];
    }),
  };
}

/** 할인·운임·VAT 같은 장부용 줄(진짜 물건이 아님). */
const notGoods = (x: StockItem) => /^기타/.test(x.category) || !x.category;
const n0 = (v: number) => v.toLocaleString('en-US', { maximumFractionDigits: 2 });
const boxes = (x: StockItem) => (x.pieces == null ? '' : x.perBox && x.perBox > 1 ? `${n0(x.pieces)}개(약 ${n0(Math.floor((x.pieces / x.perBox) * 10) / 10)}박스)` : `${n0(x.pieces)}개`);

export type StockReportOpts = { today: string; query?: string; expiryDays?: number; max?: number };

/** 재고 보고 글. sheets는 순서 상관없음 — 가장 새 재고리스트 2개(날짜가 다른 것)와 가장 새 재고현황 1개를 쓴다. */
export function stockText(sheets: StockSheet[], opts: StockReportOpts): string {
  const newest = (k: StockSheet['kind']) => sheets.filter((s) => s.kind === k).sort((a, z) => z.date.localeCompare(a.date));
  const lists = newest('list');
  const now = lists[0] ?? null;
  const prev = now ? (lists.find((s) => s.date < now.date) ?? null) : null;
  const count = newest('count')[0] ?? null;
  if (!now && !count) return '킹스푸드 재고 엑셀을 찾지 못함(최근 받은 카톡 파일에 재고리스트·재고현황 없음). 재고를 지어내지 말고, 임과장이 보낸 최신 재고 파일을 이 대화방에 올려 달라고 할 것.';
  const max = opts.max ?? 25;
  const days = opts.expiryDays ?? 60;
  const age = (d: string) => {
    const n = daysBetween(d, opts.today);
    return n <= 0 ? '오늘 자료' : `${n}일 전 자료${n >= 3 ? ' ⚠️ 지금 재고와 다를 수 있음' : ''}`;
  };
  const cut = <T>(list: T[], f: (x: T) => string) => [...list.slice(0, max).map((x) => `- ${f(x)}`), ...(list.length > max ? [`- …외 ${list.length - max}개`] : [])];
  const out: string[] = ['킹스푸드 재고(카톡으로 받은 엑셀 기준 — 파일에 통화 표시가 없어 금액에 ₱·₩를 붙이지 않음)'];
  if (now) out.push(`- 재고리스트: ${now.file} · ${now.date} (${age(now.date)}) · 파는 품목 ${now.items.length}개`);
  if (count) out.push(`- 재고현황(수량): ${count.file} · ${count.date} (${age(count.date)})`);

  const q = text(opts.query).toLowerCase();
  if (q) {
    const words = q.split(' ');
    const hit = (x: StockItem) => words.every((w) => `${x.name} ${x.maker} ${x.category}`.toLowerCase().includes(w));
    const byCount = new Map((count?.items ?? []).map((x) => [x.name, x]));
    const inList = (now?.items ?? []).filter(hit);
    const seen = new Set(inList.map((x) => x.name));
    const goneNow = prev && now ? diffLists(prev, now).gone.filter(hit) : [];
    const onlyCount = (count?.items ?? []).filter((x) => hit(x) && !seen.has(x.name));
    out.push(`\n"${opts.query}" 찾기`);
    if (!inList.length && !onlyCount.length && !goneNow.length) out.push('- 맞는 품목 없음(이름을 짧게 바꿔 다시 찾아볼 것)');
    out.push(
      ...cut(inList, (x) => {
        const c = byCount.get(x.name);
        return [x.name, x.boxPrice != null ? `박스 ${n0(x.boxPrice)}` : '', x.expiry ? `유통기한 ${x.expiry}` : x.expiryNote, c ? `재고 ${boxes(c)}(${count!.date})` : ''].filter(Boolean).join(' · ');
      }),
    );
    if (onlyCount.length && now) out.push('재고현황에만 있음(재고리스트에는 없음)');
    out.push(...cut(onlyCount, (x) => `${x.name} · 재고 ${boxes(x)}(${count!.date})`));
    if (goneNow.length) out.push(`재고리스트에서 빠짐(${prev!.date} → ${now!.date}, 품절 추정)`, ...cut(goneNow, (x) => x.name));
    return out.join('\n');
  }

  if (now) {
    const dated = now.items.filter((x) => x.expiry).sort((a, z) => a.expiry!.localeCompare(z.expiry!));
    const soon = dated.filter((x) => daysBetween(opts.today, x.expiry!) <= days);
    out.push(`\n⏰ 유통기한 ${days}일 안: ${soon.length}개 (유통기한이 적힌 품목 ${dated.length}개 중, 안 적힌 품목 ${now.items.length - dated.length}개는 모름)`);
    out.push(...cut(soon, (x) => {
      const d = daysBetween(opts.today, x.expiry!);
      return `${x.name} · ${x.expiry} (${d < 0 ? `${-d}일 지남` : `${d}일 남음`})`;
    }));
    if (!soon.length && dated[0]) out.push(`- 가장 이른 것: ${dated[0].name} · ${dated[0].expiry}`);
    if (prev) {
      const d = diffLists(prev, now);
      out.push(`\n🚫 목록에서 빠진 품목(${prev.date} → ${now.date}, 품절 추정): ${d.gone.length}개`, ...cut(d.gone, (x) => x.name));
      out.push(`\n🆕 새로 들어온 품목: ${d.added.length}개`, ...cut(d.added, (x) => x.name));
      out.push(`\n💱 박스단가 바뀐 품목: ${d.price.length}개`);
      out.push(...cut(d.price, (x) => {
        const r = x.after / x.before;
        return `${x.item.name} · ${n0(x.before)} → ${n0(x.after)}${r >= 1.8 || r <= 0.55 ? ' ⚠️ 크게 바뀜(입력 실수인지 확인)' : ''}`;
      }));
    } else out.push('\n견줄 앞 재고리스트가 없어 품절·단가 변화는 계산하지 못함.');
  }
  if (count) {
    const goods = count.items.filter((x) => !notGoods(x) && x.pieces != null);
    const low = goods.filter((x) => x.pieces! <= Math.max(1, x.perBox ?? 1)).sort((a, z) => a.pieces! / (a.perBox || 1) - z.pieces! / (z.perBox || 1));
    out.push(`\n📉 한 박스 이하로 남은 품목(${count.date} 수량): ${low.length}개`, ...cut(low, (x) => `${x.name} · ${boxes(x)}`));
    const loss = goods.filter((x) => x.sellEach != null && x.buyEach != null && x.sellEach > 0 && x.buyEach > x.sellEach);
    if (loss.length) out.push(`\n🔻 출고단가가 입고단가보다 낮은 품목(낱개, ${count.date}): ${loss.length}개`, ...cut(loss, (x) => `${x.name} · 입고 ${n0(x.buyEach!)} > 출고 ${n0(x.sellEach!)}`));
  }
  return out.join('\n');
}
