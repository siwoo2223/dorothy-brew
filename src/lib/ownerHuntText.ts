/**
 * "이 박스 누구 거예요?" 자동 주인 찾기 - 순수 함수만(테스트용).
 *
 * 2026-12-13 사장님 요청: "카톡에서 한국지사가, 또는 kf물류가 문의를 하면 내 카톡 내용에서 바로바로
 * 찾을수 있게". 지켜보는 방(기본: 한국지사·KF물류)에 주인을 묻는 글이 오면, 그 글의 낱말·숫자(송장·
 * 전화 뒷번호)로 사장님 카톡 기록을 찾아 어느 고객 방에서 같은 말이 나왔는지 후보를 고른다.
 * 정답을 정하지 않는다 - 후보와 근거 글만 보여 주고, 답장은 사장님이 눌러야 나간다.
 */
import type { ChatLine } from './unidentifiedText';

export const DEFAULT_HUNT_ROOMS = ['한국지사', 'kf물류', '케이에프물류', 'kf logistics', 'kflogistics'];

/** 방 이름 비교용: 소문자 + 공백·기호 제거. */
export function normRoom(s: string): string {
  return String(s ?? '').toLowerCase().replace(/[\s_\-·.()[\]]+/g, '');
}

export function isWatchedRoom(room: string, rooms: string[]): boolean {
  const r = normRoom(room);
  return !!r && rooms.some((w) => {
    const k = normRoom(w);
    return k.length >= 2 && r.includes(k);
  });
}

/** 주인을 묻는 글인가(누구 거·주인·이름 없음·신원미상·어느 고객…). */
const ASK_RE = /누구\s*(꺼|거|것|껀|건|의|화물|물건|박스|짐)|누구\s*인지|주인|이름\s*(이\s*)?(없|안\s*적|미기재|누락)|이름없음|신원\s*미상|미확인\s*(화물|박스|입고)|어느\s*(고객|분|회사|업체)|누가\s*보낸|보낸\s*(사람|분)\s*(이|을|를)?\s*(모르|확인)|받는\s*(사람|분)\s*(이|을|를)?\s*(없|모르)|unknown\s*(owner|cargo|box)|who\s*(owns|sent)/i;

export function isOwnerQuestion(text: string): boolean {
  return ASK_RE.test(String(text ?? ''));
}

const STOP = new Set([
  '누구', '누구꺼', '누구거', '누구것', '누구껀', '누구건', '주인', '이름', '이름없음', '없는', '없어요', '없습니다', '신원미상', '미확인', '화물', '물건', '박스', '상자', '입고',
  '확인', '부탁', '부탁드려요', '부탁드립니다', '주세요', '해주세요', '알려', '알려주세요', '있나요', '인가요', '일까요', '건가요', '어느', '고객', '혹시', '오늘', '어제',
  '들어온', '들어왔어요', '들어왔습니다', '왔어요', '왔습니다', '사장님', '안녕하세요', '감사합니다', '택배', '창고', '김포', '대곶', '한국지사', '물류', '개', '사진',
  '송장', '운송장', '송장번호', '번호', '보낸', '사람', '분', '것', '거', '꺼', '이거', '이건', '저거', '그거', '이', '그', '저', '좀', '것같아요', '같아요', '같습니다', '입니다', '이에요', '예요',
]);

/** 한글 낱말 끝에 붙은 조사·어미를 가볍게 뗀다(김치는→김치, 라면이요→라면). */
function stripJosa(w: string): string {
  return w.replace(/(이요|이에요|예요|입니다|이랑|랑|하고|에서|으로|로|은|는|이|가|을|를|도|만|요)$/, '');
}

export type HuntTokens = { words: string[]; numbers: string[] };

/** 질문 글 → 찾을 낱말(2글자 이상)과 숫자(4자리 이상: 송장·전화 뒷번호·박스 번호). */
export function questionTokens(text: string): HuntTokens {
  const raw = String(text ?? '');
  const numbers = [...new Set((raw.match(/\d[\d-]{2,}\d/g) ?? []).map((n) => n.replace(/-/g, '')).filter((n) => n.length >= 4 && n.length <= 16))];
  const words = raw
    .toLowerCase()
    .replace(/\d[\d-]*\d|\d/g, ' ')
    .split(/[^a-z가-힣]+/)
    .map(stripJosa)
    .filter((w) => w.length >= 2 && !STOP.has(w));
  return { words: [...new Set(words)].slice(0, 8), numbers: numbers.slice(0, 4) };
}

export type OwnerCandidate = { room: string; app: string; score: number; time: number; text: string; hits: string[] };

/**
 * 찾은 글들을 방별로 점수 매긴다: 맞은 낱말 하나당 2점, 맞은 숫자 하나당 4점(송장·전화번호는 강한 근거).
 * 지켜보는 방(질문이 온 방) 자체는 뺀다. 방마다 가장 잘 맞는 글 하나.
 */
export function rankOwners(tokens: HuntTokens, lines: ChatLine[], excludeRooms: string[], max = 3): OwnerCandidate[] {
  const best = new Map<string, OwnerCandidate>();
  for (const l of lines) {
    if (!l.room || isWatchedRoom(l.room, excludeRooms)) continue;
    const low = String(l.text ?? '').toLowerCase();
    const digits = low.replace(/[\s-]/g, '');
    const hits = [...tokens.words.filter((w) => low.includes(w)), ...tokens.numbers.filter((n) => digits.includes(n))];
    if (!hits.length) continue;
    const score = hits.reduce((s, h) => s + (/^\d+$/.test(h) ? 4 : 2), 0);
    const key = `${l.app}|${l.room}`;
    const prev = best.get(key);
    if (!prev || score > prev.score || (score === prev.score && l.time > prev.time)) {
      best.set(key, { room: l.room, app: l.app, score, time: l.time, text: String(l.text ?? ''), hits });
    }
  }
  return [...best.values()].sort((a, b) => b.score - a.score || b.time - a.time).slice(0, max);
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

/** 찾은 결과 글(도로시 대화·도구 공용). unidLines: 신원미상 화물 중 관련 있어 보이는 줄. */
export function ownerReport(q: { room: string; text: string; time?: number }, tokens: HuntTokens, cands: OwnerCandidate[], unidLines: string[] = []): string {
  const head = `📦 ${q.room} 문의${q.time ? ` (${fmtTime(q.time)})` : ''}: "${clip(q.text, 90)}"`;
  const out = [head];
  const keys = [...tokens.words, ...tokens.numbers];
  if (!keys.length) {
    out.push('찾을 낱말(품목·이름·송장번호)이 글에 없어서 카톡 기록에서 찾지 못했어요. 사진으로 물어봤다면 "사진 봐줘"라고 해 주세요.');
  } else if (!cands.length) {
    out.push(`카톡 기록에서 '${keys.join("'·'")}'이(가) 나온 고객 방을 못 찾았어요.`);
  } else {
    out.push(`카톡 기록에서 찾은 후보 (찾은 말: ${keys.join('·')}):`);
    cands.forEach((c, i) => out.push(`${i + 1}. ${c.room} (${c.app}, ${fmtTime(c.time)}, 맞은 말 ${c.hits.join('·')}) "${clip(c.text, 70)}"`));
    out.push('후보는 추정이에요. 방에서 확인한 뒤 입고 화면에서 고객을 바꿔 주세요.');
  }
  if (unidLines.length) out.push('', '회사 시스템의 신원미상 화물 중 관련 있어 보이는 것:', ...unidLines.map((l) => `- ${l}`));
  return out.join('\n');
}

/** 답장 초안(사장님이 눌러야 나감). 후보가 없으면 null. */
export function ownerReplyDraft(cands: OwnerCandidate[]): string | null {
  if (!cands.length) return null;
  const c = cands[0];
  return `확인해 보니 ${c.room} 쪽 화물로 보여요. (${fmtTime(c.time)} 카톡: "${clip(c.text, 50)}") 한 번 더 확인 부탁드려요.`;
}
