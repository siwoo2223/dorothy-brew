/**
 * 택배 조회(CJ대한통운, 조회만) — GitHub #206/#207.
 *
 * 회사 서버 backend/api/dorothy_parcel.php(?action=track&carrier=cj&no=…)가 CJ 공식 배송조회 화면을 대신 읽어
 * {events:[{time,place,stage}](오래된 것→최신), latest, cached, fetched_at, url} 을 돌려준다(번호마다 10분 캐시).
 * 이 파일은 그걸 부르고, 도로시 도구(parcel_track) 결과 글로 바꾼다. 값은 서버가 준 그대로만 쓴다.
 *
 * 순수 함수(normalizeParcelNo·shortTime·parcelText)는 tests/parcel.test.ts. 실제 송장번호는 테스트에 쓰지 않는다(저장소 공개).
 */
import { companyCall } from './company';

export type ParcelEvent = { time: string; place: string; stage: string };
export type ParcelResult = {
  ok: boolean;
  error?: string;
  message?: string;
  carrier?: string;
  no?: string;
  events?: ParcelEvent[];
  latest?: ParcelEvent;
  cached?: boolean;
  fetched_at?: string;
  url?: string;
};

const FILE = 'dorothy_parcel.php';
export const CJ_PHONE = '1588-1255';
export const cjTrackingUrl = (no: string) => `https://trace.cjlogistics.com/next/tracking.html?wblNo=${encodeURIComponent(no)}`;

/** 하이픈·띄어쓰기를 뺀 숫자만. CJ는 10~12자리 — 아니면 null. */
export function normalizeParcelNo(raw: string | null | undefined): string | null {
  const s = String(raw ?? '').trim().replace(/[\s\-‐-―−－]+/g, '');
  return /^\d{10,12}$/.test(s) ? s : null;
}

/** '2026-12-03 15:10:22' → '12/3 15:10'. 다른 모양이면 받은 그대로(지어내지 않음). */
export function shortTime(t: string | null | undefined): string {
  const s = String(t ?? '').trim();
  const m = s.match(/^\d{4}-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/);
  return m ? `${Number(m[1])}/${Number(m[2])} ${m[3]}:${m[4]}` : s;
}

const orDash = (s: string | undefined) => (s && s.trim() ? s.trim() : '(정보 없음)');

/** 도로시 도구 결과 글: 세 줄 요약 + 최근 처리 최대 5건(최신 먼저) + 공식 주소. 실패면 서버 이유 그대로. */
export function parcelText(r: ParcelResult, askedNo = ''): string {
  if (!r.ok) {
    if (r.error === 'bad_number') {
      return `송장번호 "${askedNo}" 형식이 맞지 않음(CJ는 숫자 10~12자리). 조회하지 않았음. 사장님께 송장번호를 다시 알려 달라고 할 것(번호를 짐작해서 고치지 말 것).`;
    }
    if (r.error === 'unsupported_carrier') return `${r.message || '지금은 CJ대한통운 송장만 조회할 수 있어요.'} (조회하지 않았음)`;
    const no = r.no || askedNo;
    const url = r.url || (no ? cjTrackingUrl(no) : '');
    const msg = r.message || `조회 결과를 가져오지 못했어요(${r.error || '이유 모름'}). 공식 배송조회: ${url} · 고객센터 ${CJ_PHONE}`;
    return `${msg}\n(조회 실패 — 위치를 짐작해서 말하지 말고, 이 이유·공식 조회 링크·고객센터 ${CJ_PHONE}를 그대로 전할 것)`;
  }
  const events = r.events ?? [];
  const latest = r.latest ?? events[events.length - 1];
  const lines = [
    `현재 위치: ${orDash(latest?.place)}`,
    `최근 처리: ${latest?.time ? shortTime(latest.time) : '(정보 없음)'}`,
    `배송 단계: ${orDash(latest?.stage)}`,
  ];
  const recent = events.slice(-5).reverse();
  if (recent.length) {
    lines.push('', `최근 처리 기록(최신 먼저, ${recent.length}/${events.length}건):`);
    for (const e of recent) lines.push(`- ${shortTime(e.time) || '(시각 없음)'} · ${e.place || '(장소 없음)'} · ${e.stage || '(단계 없음)'}`);
  }
  lines.push('', `${r.carrier || 'CJ대한통운'} 송장 ${r.no || askedNo} · ${r.cached ? '10분 안에 조회해 둔 결과' : '방금 조회'}${r.fetched_at ? ` (${r.fetched_at})` : ''} · 공식 배송조회: ${r.url || cjTrackingUrl(r.no || askedNo)}`);
  return lines.join('\n');
}

/** 회사 서버로 조회. 연결 실패·토큰 거절도 같은 실패 모양으로 돌려준다(공식 주소·고객센터 포함). */
export async function trackParcel(no: string, carrier = 'cj'): Promise<ParcelResult> {
  const n = normalizeParcelNo(no);
  if (!n) return { ok: false, error: 'bad_number', message: '송장번호 형식이 맞지 않아요(CJ는 숫자 10~12자리). 번호를 다시 알려 주세요.' };
  try {
    const r = await companyCall<ParcelResult>(FILE, { params: { action: 'track', carrier: carrier || 'cj', no: n }, timeoutMs: 25000 });
    if (typeof r?.ok !== 'boolean') throw new Error('회사 서버 응답 모양이 달라요.');
    return r as ParcelResult;
  } catch (e) {
    const why = e instanceof Error ? e.message : String(e);
    const url = cjTrackingUrl(n);
    return { ok: false, error: 'server', no: n, url, message: `조회 결과를 가져오지 못했어요(${why}). 공식 배송조회: ${url} · 고객센터 ${CJ_PHONE}` };
  }
}
