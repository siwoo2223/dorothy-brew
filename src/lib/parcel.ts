/**
 * 택배 조회(조회만) — GitHub #206/#207, 택배사 확장 #251 ②.
 *
 * 회사 서버 backend/api/dorothy_parcel.php(?action=track&carrier=코드&no=…)가 택배사 공식 배송조회를 대신 읽어
 * {carrier(이름), carrier_code, events:[{time,place,stage}](오래된 것→최신), latest, cached, fetched_at, url} 을 돌려준다(번호마다 10분 캐시).
 * 택배사 코드: cj·hanjin·lotte·logen·epost, auto(=서버가 번호로 찾아봄, 기본). 실패 글(message)에는 그 택배사 고객센터 번호가 들어 있다.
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
  carrier_code?: string;
  /** auto 로 찾았을 때 true, tried = 서버가 해 본 택배사 코드들. */
  auto?: boolean;
  tried?: string[];
  /** auto 실패 때 서버가 준 후보(그 번호 모양에 맞는 택배사들). */
  candidates?: { carrier_code?: string; carrier?: string; url?: string; phone?: string }[];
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

export type CarrierCode = 'cj' | 'hanjin' | 'lotte' | 'logen' | 'epost';
export const CARRIER_CODES: CarrierCode[] = ['cj', 'hanjin', 'lotte', 'logen', 'epost'];

/** 서버가 답을 못 줄 때(회사 서버 연결 실패 등)만 쓰는 택배사 이름·공식 고객센터. 평소엔 서버 글을 그대로 쓴다. */
export const CARRIERS: Record<CarrierCode, { name: string; phone: string }> = {
  cj: { name: 'CJ대한통운', phone: CJ_PHONE },
  hanjin: { name: '한진택배', phone: '1588-0011' },
  lotte: { name: '롯데택배', phone: '1588-2121' },
  logen: { name: '로젠택배', phone: '1588-9988' },
  epost: { name: '우체국택배', phone: '1588-1300' },
};

/** 'CJ'·'한진'·'hanjin'·null → 택배사 코드. 모르거나 비었으면 'auto'(서버가 찾아봄). */
export function carrierCode(v: unknown): CarrierCode | 'auto' {
  const s = String(v ?? '').trim().toLowerCase();
  if ((CARRIER_CODES as string[]).includes(s)) return s as CarrierCode;
  if (/cj|대한통운/.test(s)) return 'cj';
  if (/한진/.test(s)) return 'hanjin';
  if (/롯데|lotte/.test(s)) return 'lotte';
  if (/로젠/.test(s)) return 'logen';
  if (/우체국|epost|우편/.test(s)) return 'epost';
  return 'auto';
}

/** 하이픈·띄어쓰기를 뺀 숫자만. 10~14자리(택배사마다 다름: CJ 10~12·한진 12/14·롯데 10~13·로젠 10~11·우체국 13) — 아니면 null. */
export function normalizeParcelNo(raw: string | null | undefined): string | null {
  const s = String(raw ?? '').trim().replace(/[\s\-‐-―−－]+/g, '');
  return /^\d{10,14}$/.test(s) ? s : null;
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
      return `송장번호 "${askedNo}" 형식이 맞지 않음(숫자 10~14자리). 조회하지 않았음. 사장님께 송장번호를 다시 알려 달라고 할 것(번호를 짐작해서 고치지 말 것).`;
    }
    if (r.error === 'unsupported_carrier') return `${r.message || '그 택배사는 아직 조회할 수 없어요(CJ대한통운·한진·롯데·로젠·우체국만).'} (조회하지 않았음)`;
    const no = r.no || askedNo;
    const known = CARRIERS[carrierCode(r.carrier_code) as CarrierCode];
    const url = r.url || (no && carrierCode(r.carrier_code) === 'cj' ? cjTrackingUrl(no) : '');
    const msg =
      r.message ||
      `조회 결과를 가져오지 못했어요(${r.error || '이유 모름'}).${url ? ` 공식 배송조회: ${url}` : ''}${known ? ` · ${known.name} 고객센터 ${known.phone}` : ''}`;
    const tail = known
      ? '이 이유·공식 조회 링크·고객센터 번호를 그대로 전할 것'
      : '이 이유를 그대로 전하고, 택배사를 모르면 어느 택배사인지 사장님께 여쭤볼 것(고객센터 번호를 짐작해서 말하지 말 것)';
    const cands = (r.candidates ?? []).filter((c) => c && (c.carrier || c.carrier_code));
    const candText = cands.length
      ? `\n자동으로 못 찾음 — 이 번호일 수 있는 택배사:\n${cands.map((c) => `- ${c.carrier || c.carrier_code}${c.phone ? ` · 고객센터 ${c.phone}` : ''}${c.url ? ` · ${c.url}` : ''}`).join('\n')}`
      : '';
    return `${msg}${candText}\n(조회 실패 — 위치를 짐작해서 말하지 말고, ${cands.length ? '어느 택배사인지 사장님께 여쭤본 뒤 그 택배사로 다시 조회하거나 위 후보의 링크·고객센터를 그대로 전할 것' : tail})`;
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
  const code = carrierCode(r.carrier_code ?? r.carrier);
  const name = r.carrier || (code !== 'auto' ? CARRIERS[code].name : '택배사');
  const url = r.url || (code === 'cj' ? cjTrackingUrl(r.no || askedNo) : '');
  lines.push('', `${name}${r.auto ? '(자동으로 찾음)' : ''} 송장 ${r.no || askedNo} · ${r.cached ? '10분 안에 조회해 둔 결과' : '방금 조회'}${r.fetched_at ? ` (${r.fetched_at})` : ''}${url ? ` · 공식 배송조회: ${url}` : ''}`);
  return lines.join('\n');
}

/** 회사 서버로 조회. 연결 실패·토큰 거절도 같은 실패 모양으로 돌려준다(택배사를 알면 공식 주소·고객센터 포함). */
export async function trackParcel(no: string, carrier: string = 'auto'): Promise<ParcelResult> {
  const n = normalizeParcelNo(no);
  if (!n) return { ok: false, error: 'bad_number', message: '송장번호 형식이 맞지 않아요(숫자 10~14자리). 번호를 다시 알려 주세요.' };
  const code = carrierCode(carrier);
  try {
    // auto 는 서버 자동 찾기(택배사 이름·코드는 답에 실려 온다). 택배사 이름을 넘겨 받아도 코드로 바꿔 보낸다.
    const r = await companyCall<ParcelResult>(FILE, { params: { action: 'track', carrier: code, no: n }, timeoutMs: 30000 });
    if (typeof r?.ok !== 'boolean') throw new Error('회사 서버 응답 모양이 달라요.');
    return r as ParcelResult;
  } catch (e) {
    const why = e instanceof Error ? e.message : String(e);
    if (code === 'auto') {
      return { ok: false, error: 'server', no: n, message: `조회 결과를 가져오지 못했어요(${why}). 어느 택배사인지 알면 그 택배사 앱·사이트에서도 볼 수 있어요.` };
    }
    const c = CARRIERS[code];
    const url = code === 'cj' ? cjTrackingUrl(n) : undefined;
    return {
      ok: false, error: 'server', carrier: c.name, carrier_code: code, no: n, url,
      message: `조회 결과를 가져오지 못했어요(${why}).${url ? ` 공식 배송조회: ${url}` : ''} · ${c.name} 고객센터 ${c.phone}`,
    };
  }
}
