/**
 * (보류·준비 중) 도로시가 대신 전화 걸기 (wave4 PB · P10). 코드는 있지만 기본은 꺼져 있다.
 *
 * 걸리려면 세 가지가 다 있어야 한다:
 *  1) 설정 → '대신 전화 (보류·준비 중)'를 사장님이 직접 켬(이 폰에 저장, 기본 꺼짐),
 *  2) ElevenLabs 키·에이전트 id·전화번호 id 를 넣어 회사 서버에 저장(backend/api/dorothy_call.php),
 *  3) 통화마다 확인 카드의 [전화 걸기]를 누름.
 * 서버도 필리핀 업무 번호(+63, 마닐라 업무시간 월~토 09~18시)·한국 번호(+82, 한국 업무시간 월~금 09~18시)·하루 5통만 받는다.
 * 한국 대표번호(15XX·16XX·18XX)는 해외에서 걸리지 않아 받지 않는다(대본 + 전화 앱 열기로 안내).
 *
 * 순수 함수(phNumber·krNumber·callNumber·manilaBusinessHours·kstBusinessHours·callScript)는 tests/aiCall.test.ts.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';

import { companyCall } from './company';
import { pushIncomingChat } from './incoming';

export const AI_CALL_KEY = 'dorothy.aiCall.enabled';
const FILE = 'dorothy_call.php';

export const AI_CALL_DISCLOSURE =
  'Hello, this is an AI assistant calling on behalf of the owner of KF Logistics in Manila. This call is transcribed. Is it okay if I continue?';

/** 한국 번호에 걸 때의 첫마디(한국어). */
export const AI_CALL_DISCLOSURE_KO =
  '안녕하세요, 마닐라 KF Logistics 대표님을 대신해 전화드린 AI 비서입니다. 이 통화는 글로 받아 적힙니다. 계속 말씀드려도 될까요?';

export type CallCountry = 'PH' | 'KR';

export async function aiCallEnabled(): Promise<boolean> {
  try {
    return (await AsyncStorage.getItem(AI_CALL_KEY)) === '1';
  } catch {
    return false;
  }
}

export async function setAiCallEnabled(on: boolean): Promise<void> {
  await AsyncStorage.setItem(AI_CALL_KEY, on ? '1' : '0');
}

/* ───────────── 순수 함수 ───────────── */

/** 필리핀 번호만 +63… 로(서버 dc_ph_number 와 같은 규칙). 무료전화(1800)·해외·짧은 번호는 ''. */
export function phNumber(s: string): string {
  let d = String(s ?? '').replace(/\D+/g, '');
  if (d.startsWith('63')) d = d.slice(2);
  else if (d.startsWith('0')) d = d.slice(1);
  if (d.startsWith('1800')) return '';
  if (/^9\d{9}$/.test(d) || /^2\d{8}$/.test(d) || /^[3-8]\d{8,9}$/.test(d)) return `+63${d}`;
  return '';
}

/** 한국 대표번호(15XX·16XX·18XX-XXXX, 8자리): 해외에서 걸리지 않는다. */
export function isKrSpecialNumber(s: string): boolean {
  let d = String(s ?? '').replace(/\D+/g, '');
  if (d.startsWith('82') && d.length === 10) d = d.slice(2);
  return /^1[568]\d{6}$/.test(d);
}

/**
 * 한국 번호만 +82… 로(서버와 같은 규칙). 휴대폰(010 등)·서울(02)·지역번호(031~064)·인터넷전화(070).
 * 대표번호(15XX·16XX·18XX)·짧은 번호·다른 나라는 ''.
 */
export function krNumber(s: string): string {
  const raw = String(s ?? '').trim();
  let d = raw.replace(/\D+/g, '');
  if (isKrSpecialNumber(raw)) return '';
  if (/^\+?\s*82/.test(raw) || d.startsWith('0082')) d = d.replace(/^(00)?82/, '');
  if (d.startsWith('0')) d = d.slice(1);
  if (/^1[016789]\d{7,8}$/.test(d) || /^2\d{7,8}$/.test(d) || /^[3-6][1-5]\d{7,8}$/.test(d) || /^70\d{8}$/.test(d)) return `+82${d}`;
  return '';
}

/**
 * 걸 번호와 나라. +82·0082 로 시작하거나 country 가 'KR' 이면 한국, 아니면 필리핀으로 본다
 * (0으로 시작하는 국내식 번호는 두 나라가 겹쳐서: 한국 휴대폰 010~019·070 만 한국으로 알아본다).
 * 걸 수 없으면 e164 '' 와 이유(kr_special: 한국 대표번호, bad: 모양이 틀림).
 */
export function callNumber(s: string, country?: CallCountry | null): { e164: string; country: CallCountry | null; reason?: 'kr_special' | 'bad' } {
  const raw = String(s ?? '').trim();
  const d = raw.replace(/\D+/g, '');
  const intlKr = /^\+\s*82/.test(raw) || d.startsWith('0082') || (d.startsWith('82') && d.length >= 11 && d.length <= 12);
  const intlPh = /^\+\s*63/.test(raw) || d.startsWith('0063');
  if (isKrSpecialNumber(raw) && !intlPh) return { e164: '', country: 'KR', reason: 'kr_special' };
  const krLocal = /^0(1[016789]|70)\d{7,8}$/.test(d);
  if (intlKr || (!intlPh && (country === 'KR' || krLocal))) {
    const e = krNumber(intlKr ? raw : `0${d.replace(/^0/, '')}`);
    return e ? { e164: e, country: 'KR' } : { e164: '', country: 'KR', reason: 'bad' };
  }
  const e = phNumber(intlPh ? raw.replace(/^\+?\s*(00)?/, '') : raw);
  return e ? { e164: e, country: 'PH' } : { e164: '', country: intlPh || country === 'PH' ? 'PH' : null, reason: 'bad' };
}

/** +82… 이면 'KR', 아니면 'PH'. */
export const countryOfE164 = (e164: string): CallCountry => (String(e164 ?? '').startsWith('+82') ? 'KR' : 'PH');

/** 한국 월~금 09:00~18:00(KST, UTC+9) 인가. */
export function kstBusinessHours(ms: number): boolean {
  const d = new Date(ms + 9 * 3600000); // UTC+9, 서머타임 없음
  const dow = d.getUTCDay(); // 0=일
  const hm = d.getUTCHours() * 60 + d.getUTCMinutes();
  return dow >= 1 && dow <= 5 && hm >= 9 * 60 && hm < 18 * 60;
}

/** 그 나라 업무시간인가. */
export const businessHoursFor = (country: CallCountry, ms: number) => (country === 'KR' ? kstBusinessHours(ms) : manilaBusinessHours(ms));
export const HOURS_LABEL: Record<CallCountry, string> = { PH: '마닐라 업무시간(월~토 09:00~18:00)', KR: '한국 업무시간(월~금 09:00~18:00 KST)' };

/** 마닐라 월~토 09:00~18:00 인가. */
export function manilaBusinessHours(ms: number): boolean {
  const d = new Date(ms + 8 * 3600000); // UTC+8, 서머타임 없음
  const dow = d.getUTCDay(); // 0=일
  const hm = d.getUTCHours() * 60 + d.getUTCMinutes();
  return dow !== 0 && hm >= 9 * 60 && hm < 18 * 60;
}

/** 확인 카드에 보일 통화 대본 미리보기. country 가 KR 이면 한국어 첫마디(없으면 필리핀·영어). */
export function callScript(c: { goal: string; may_say: string; must_not: string; country?: CallCountry }): string {
  const kr = c.country === 'KR';
  return [
    `첫마디(항상): "${kr ? AI_CALL_DISCLOSURE_KO : AI_CALL_DISCLOSURE}"`,
    `목적: ${c.goal}`,
    c.may_say ? `말해도 되는 것: ${c.may_say}` : '',
    `하면 안 되는 것: ${c.must_not ? `${c.must_not} / ` : ''}가격·결제·취소·계약 동의, 개인정보 주기. 상대가 원치 않으면 사과하고 끊기.`,
    kr
      ? '정보를 묻고 받아 적기만 해요. 통화는 받아 적혀요(첫마디에 AI라는 것과 받아 적는다는 것을 밝혀요).'
      : '정보를 묻고 받아 적기만 해요. 통화는 받아 적혀요(필리핀 RA 4200: 녹음은 모든 당사자 동의).',
  ]
    .filter(Boolean)
    .join('\n');
}

/* ───────────── 서버 ───────────── */

/** countries: 서버가 걸 수 있는 나라(예: ["PH","KR"]). 옛 서버는 없음(=필리핀만). */
export type AiCallStatus = {
  configured: boolean;
  key_hint: string | null;
  today: number;
  day_max: number;
  business_hours: boolean;
  hours: string;
  countries?: string[];
  hours_by_country?: Partial<Record<CallCountry, { label: string; open: boolean }>>;
};

export async function aiCallStatus(): Promise<AiCallStatus> {
  const r = await companyCall<AiCallStatus>(FILE, { params: { action: 'status' } });
  if (!r.ok) throw new Error(r.message || '대신 전화 상태를 못 읽었어요.');
  return r as AiCallStatus;
}

export async function aiCallConnect(k: { elevenlabs_key: string; agent_id: string; phone_number_id: string }): Promise<{ ok: boolean; message: string }> {
  const r = await companyCall<{ key_hint?: string }>(FILE, { body: { action: 'connect', ...k } });
  return r.ok ? { ok: true, message: `서버에 저장했어요(키 끝 ${r.key_hint ?? ''}). 전화는 걸지 않았어요.` } : { ok: false, message: r.message || '저장하지 못했어요.' };
}

export async function aiCallDisconnect(): Promise<boolean> {
  return !!(await companyCall(FILE, { body: { action: 'disconnect' } })).ok;
}

/** 확인 카드 [전화 걸기] 뒤에만. */
export async function placeAiCall(c: { to: string; goal: string; may_say: string; must_not: string; clientId: string; country?: CallCountry }): Promise<{ ok: boolean; message: string; id?: string }> {
  if (!(await aiCallEnabled())) return { ok: false, message: '대신 전화는 설정에서 꺼져 있어요(보류·준비 중). 전화를 걸지 않았어요.' };
  const r = await companyCall<{ id?: string; to?: string }>(FILE, {
    body: {
      action: 'place', to: c.to, country: c.country ?? countryOfE164(c.to), goal: c.goal, may_say: c.may_say, must_not: c.must_not,
      client_id: c.clientId.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 40),
    },
  });
  if (!r.ok || !r.id) {
    const err = (r as { error?: string }).error;
    if (err === 'kr_service_number') return { ok: false, message: r.message || '한국 대표번호(15XX·16XX·18XX)는 해외에서 걸리지 않아요. 전화를 걸지 않았어요.' };
    return { ok: false, message: r.message || '전화를 걸지 못했어요.' };
  }
  return { ok: true, id: r.id, message: `AI가 ${r.to ?? c.to}로 전화를 걸고 있어요(통화 id ${r.id}). 끝나면 받아 적은 글을 대화에 올려 드릴게요. 안 받거나 끊을 수 있어요.` };
}

export type CallLine = { who: string; text: string };

export async function aiCallResult(id: string): Promise<{ ok: boolean; status: string; lines: CallLine[]; summary: string; message?: string }> {
  const r = await companyCall<{ status?: string; lines?: CallLine[]; summary?: string }>(FILE, { params: { action: 'result', id } });
  if (!r.ok) return { ok: false, status: '', lines: [], summary: '', message: r.message };
  return { ok: true, status: r.status ?? '', lines: r.lines ?? [], summary: r.summary ?? '' };
}

/** 순수: 받아 적은 글 → 대화 글(줄 번호를 붙여, 정리할 때 줄을 인용하게). */
export function transcriptText(id: string, lines: CallLine[], summary: string): string {
  const body = lines.length ? lines.map((l, i) => `${i + 1}. ${l.who}: ${l.text}`).join('\n') : '(받아 적은 말이 없어요 — 안 받았거나 바로 끊겼을 수 있어요)';
  return `📞 대신 전화 결과 (통화 id ${id})\n${body}${summary ? `\n\n전화 서비스 요약(영어 원문, 확인 안 됨): ${summary}` : ''}\n\n한국어로 정리가 필요하면 "통화 결과 정리해줘"라고 하세요(줄 번호를 인용해 정리해요).`;
}

/** 통화가 끝날 때까지(최대 15분) 30초마다 보고, 끝나면 대화에 올린다(앱이 켜져 있는 동안만). */
export function followAiCall(id: string): void {
  const until = Date.now() + 15 * 60000;
  const timer = setInterval(async () => {
    if (Date.now() > until) {
      clearInterval(timer);
      return;
    }
    const r = await aiCallResult(id).catch(() => null);
    if (!r?.ok || !/done|failed/i.test(r.status)) return;
    clearInterval(timer);
    await pushIncomingChat({ id: `pc-${id}`, role: 'assistant', text: transcriptText(id, r.lines, r.summary), createdAt: new Date().toISOString() });
  }, 30000);
}
