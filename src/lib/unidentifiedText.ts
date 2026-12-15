/**
 * 신원미상("이름없음") 화물 ↔ 카톡 글 맞추기 - 순수 함수만(테스트용).
 *
 * 2026-12-13 사장님 요청: "카카오톡에 올라가는 고객별 주문목록을 보고 매칭이 되면 확인을 할수
 * 있게". 회사 서버(dorothy_unidentified.php)의 이름없음 품목마다, 입고 전후 카톡 글 중 품목 낱말·
 * 박스 수가 맞는 방을 후보로 보여 준다. 정답을 정하지 않는다 - 사장님·직원이 확인하고 입고 화면에서
 * 고객을 바꾼다. 사진만 온 카톡(주문서 사진 등)은 글이 없어 맞출 수 없으니 방별로 따로 모아 보여 준다.
 */

export type UnidItem = {
  item_id: number;
  voyage: string;
  mode?: string;
  received_date?: string;
  created_at?: string;
  content?: string;
  qty?: number | null;
  weight_kg?: number | null;
  box_no?: string;
  note?: string;
  photos?: string[];
  board?: { posted?: boolean; hidden?: boolean };
};

export type ChatLine = { time: number; app: string; room: string; sender: string; text: string };

export type Candidate = { room: string; app: string; score: number; time: number; sender: string; text: string; hits: string[] };

/** 품목 글에서 흔해서 맞춰 봐야 뜻이 없는 낱말. */
const STOP = new Set([
  '박스', '상자', '개', '기타', '택배', '물건', '화물', '입고', '포장', '일반', '드라이', '냉동', '냉장', '항공', '이름없음',
  'box', 'boxes', 'pcs', 'etc', 'item', 'items',
]);

/** 사진·동영상만 보냈다는 알림 글(카톡 알림 미리보기). */
const PHOTO_RE = /^(사진|이미지|동영상|photo|image|video)(\s*\d+\s*장)?(을|를)?(\s*보냈습니다\.?)?$|사진\s*\d*\s*장?을?\s*보냈습니다|sent (a )?(photo|picture|image)/i;

export function isPhotoOnly(text: string): boolean {
  return PHOTO_RE.test(String(text ?? '').trim());
}

/** 품목 글 → 맞춰 볼 낱말(2글자 이상, 흔한 말 제외, 소문자). */
export function itemTokens(content: string): string[] {
  const words = String(content ?? '')
    .toLowerCase()
    .split(/[^0-9a-z가-힣]+/)
    .map((w) => w.replace(/(\d+)(개|박스|box|ea|kg)$/, ''))
    .filter((w) => w.length >= 2 && !/^\d+$/.test(w) && !STOP.has(w));
  return [...new Set(words)];
}

/** 'YYYY-MM-DD HH:MM:SS'(서버) → ms. 못 읽으면 NaN. */
export function serverTimeMs(s: string | undefined): number {
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/.exec(String(s ?? ''));
  if (!m) return NaN;
  return new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]).getTime();
}

const DAY = 86_400_000;

/** 품목 글·메모·박스 번호에 적힌 택배 송장번호(10~14자리, 하이픈·띄어쓰기 허용). 전화번호(01x…)는 뺀다. */
export function itemTrackingNos(it: Pick<UnidItem, 'content' | 'note' | 'box_no'>): string[] {
  const text = [it.content, it.note, it.box_no].filter(Boolean).join(' ');
  const out: string[] = [];
  for (const m of text.matchAll(/(?<!\d)\d[\d\s-]{8,20}\d(?!\d)/g)) {
    const no = m[0].replace(/[\s-]+/g, '');
    if (/^\d{10,14}$/.test(no) && !/^01[016789]\d{7,8}$/.test(no) && !out.includes(no)) out.push(no);
  }
  return out;
}

/**
 * 품목 하나에 맞는 카톡 방 후보(방마다 가장 잘 맞는 글 하나, 점수 높은 순, 최대 max개).
 * 점수: 품목 낱말 하나당 2점 + 박스 수가 "N박스/N개/N box"로 나오면 1점 + 품목·메모의 택배 송장번호가 글에 있으면 6점(2026-12-15).
 * 낱말·송장번호가 하나도 안 맞으면 후보 아님. 기간: 입고 14일 전 ~ 3일 후 (입고 시각을 모르면 기간 제한 없음).
 */
export function matchItem(item: UnidItem, lines: ChatLine[], max = 3): Candidate[] {
  const tokens = itemTokens(item.content ?? '');
  const nos = itemTrackingNos(item);
  if (!tokens.length && !nos.length) return [];
  const at = serverTimeMs(item.created_at);
  const from = Number.isFinite(at) ? at - 14 * DAY : -Infinity;
  const to = Number.isFinite(at) ? at + 3 * DAY : Infinity;
  const qty = item.qty && item.qty > 0 ? item.qty : 0;
  const qtyRe = qty ? new RegExp(`(^|[^0-9])${qty}\\s*(박스|상자|개|box|ctn|ea)`, 'i') : null;
  const best = new Map<string, Candidate>();
  for (const l of lines) {
    if (l.time < from || l.time > to) continue;
    const text = String(l.text ?? '');
    const low = text.toLowerCase();
    const digits = low.replace(/[\s-]/g, '');
    const noHits = nos.filter((n) => digits.includes(n));
    const hits = [...tokens.filter((t) => low.includes(t)), ...noHits.map((n) => `송장 ${n}`)];
    if (!hits.length) continue;
    const score = (hits.length - noHits.length) * 2 + noHits.length * 6 + (qtyRe && qtyRe.test(text) ? 1 : 0);
    const key = `${l.app}|${l.room}`;
    const prev = best.get(key);
    if (!prev || score > prev.score || (score === prev.score && l.time > prev.time)) {
      best.set(key, { room: l.room, app: l.app, score, time: l.time, sender: l.sender, text, hits });
    }
  }
  return [...best.values()].sort((a, b) => b.score - a.score || b.time - a.time).slice(0, max);
}

export type PhotoRoom = { room: string; app: string; count: number; last: number };

/** 사진만 온 카톡을 방별로 모은다(최근 순). */
export function photoRooms(lines: ChatLine[]): PhotoRoom[] {
  const m = new Map<string, PhotoRoom>();
  for (const l of lines) {
    if (!isPhotoOnly(l.text)) continue;
    const key = `${l.app}|${l.room}`;
    const p = m.get(key) ?? { room: l.room, app: l.app, count: 0, last: 0 };
    p.count += 1;
    p.last = Math.max(p.last, l.time);
    m.set(key, p);
  }
  return [...m.values()].sort((a, b) => b.last - a.last);
}

function fmtTime(ms: number): string {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getMonth() + 1}/${d.getDate()} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

function clip(s: string, n: number): string {
  const t = String(s ?? '').replace(/\s+/g, ' ').trim();
  return Array.from(t).length > n ? Array.from(t).slice(0, n).join('') + '…' : t;
}

function itemHead(it: UnidItem): string {
  const parts = [it.voyage || '?'];
  if (it.received_date) parts.push(`${it.received_date} 입고`);
  const what = [it.content?.trim(), it.qty ? `${it.qty}박스` : ''].filter(Boolean).join(' ');
  if (what) parts.push(what);
  if (it.box_no) parts.push(`번호 ${it.box_no}`);
  const photos = it.photos?.length ?? 0;
  parts.push(photos ? `사진 ${photos}장` : '사진 없음');
  parts.push(it.board?.posted ? (it.board.hidden ? '게시판 숨김' : '게시판 올라감') : '게시판 아직');
  return `[화물 ${it.item_id}] ${parts.join(' · ')}`;
}

/** 도로시(모델)와 위키 페이지에 같이 쓰는 정리 글. */
export function unidentifiedReport(items: UnidItem[], lines: ChatLine[], opts: { photoDays?: number; now?: number } = {}): string {
  if (!items.length) return '지금 "이름없음"(신원미상)으로 들어온 화물이 없어요.';
  const out: string[] = [`신원미상(이름없음) 화물 ${items.length}건`];
  let matched = 0;
  for (const it of items) {
    out.push('', itemHead(it));
    if (it.note?.trim()) out.push(`  메모: ${clip(it.note, 80)}`);
    const cands = matchItem(it, lines);
    if (!cands.length) {
      out.push(itemTokens(it.content ?? '').length || itemTrackingNos(it).length ? '  카톡에서 맞는 글 못 찾음' : '  품목 글이 없어 카톡과 맞춰 볼 수 없음');
      continue;
    }
    matched += 1;
    for (const c of cands) {
      out.push(`  → 후보: ${c.room} (${c.app}, ${fmtTime(c.time)}, 맞은 말: ${c.hits.join('·')}) "${clip(c.text, 70)}"`);
    }
  }
  const now = opts.now ?? Date.now();
  const since = now - (opts.photoDays ?? 7) * DAY;
  const pr = photoRooms(lines.filter((l) => l.time >= since));
  out.push('', `카톡 후보가 있는 화물: ${matched}/${items.length}건 (후보는 추정이에요. 방에서 확인한 뒤 입고 화면에서 고객을 바꿔 주세요.)`);
  if (pr.length) {
    out.push('', `사진만 온 카톡방 (최근 ${opts.photoDays ?? 7}일, 주문서 사진일 수 있음 - 글이 없어 자동으로 못 맞춤):`);
    for (const p of pr.slice(0, 15)) out.push(`  - ${p.room} (${p.app}) 사진 ${p.count}번, 마지막 ${fmtTime(p.last)}`);
    if (pr.length > 15) out.push(`  … 외 ${pr.length - 15}개 방`);
  }
  return out.join('\n');
}
