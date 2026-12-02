/**
 * 폰에서 컴퓨터로 설정 옮기기(연결 코드). 순수 JS 암호(@noble)라 폰(Hermes)과 컴퓨터(웹)에서 똑같이 돈다.
 * 서버(dorothy_sync.php)는 잠긴 묶음만 10분 동안 맡아 두고, 한 번 꺼내 가면 지운다. 코드는 서버에 안 간다.
 */
import { gcm } from '@noble/ciphers/aes';
import { pbkdf2Async } from '@noble/hashes/pbkdf2';
import { sha256 } from '@noble/hashes/sha2';
import { getRandomBytes } from 'expo-crypto';

import { companyCall } from './company';
import { makePairCode, openPairPayload, pairLookup, sealPairPayload, type PairPrimitives } from './pairCrypto';
import { cleanPairSettings, type PairSettings } from './syncMerge';

export const SYNC_FILE = 'dorothy_sync.php';

function randomBytes(n: number): Uint8Array {
  try {
    return getRandomBytes(n);
  } catch {
    // 웹에서 모듈이 없을 때를 대비: 브라우저의 안전한 난수.
    const c = (globalThis as { crypto?: { getRandomValues?: (a: Uint8Array) => Uint8Array } }).crypto;
    if (!c?.getRandomValues) throw new Error('이 기기에서 안전한 난수를 만들 수 없어요.');
    return c.getRandomValues(new Uint8Array(n));
  }
}

export const noblePrimitives: PairPrimitives = {
  sha256: (d) => sha256(d),
  // 15만 번 반복은 폰에서 몇 초 걸린다: 비동기판(중간중간 화면에 양보)을 쓴다.
  pbkdf2: (pw, salt, c, dkLen) => pbkdf2Async(sha256, pw, salt, { c, dkLen, asyncTick: 20 }),
  gcmEncrypt: (key, nonce, pt) => gcm(key, nonce).encrypt(pt),
  gcmDecrypt: (key, nonce, ct) => gcm(key, nonce).decrypt(ct),
  randomBytes,
};

/** 저장된 회사 주소(…/dorothy_report.php)에서 같은 폴더의 다른 도로시 주소를 만든다. */
export function siblingUrl(companyUrl: string, file: string): string {
  const u = companyUrl.trim();
  return u.includes('dorothy_report.php') ? u.replace('dorothy_report.php', file) : u.replace(/[^/]*(\?.*)?$/, file);
}

/** 연결 코드를 만들어 설정 묶음을 잠가 서버에 맡긴다(회사 연결이 된 기기에서). */
export async function createPairing(settings: PairSettings): Promise<{ code: string; expiresAt: number }> {
  const code = makePairCode(randomBytes);
  const lookup = pairLookup(code, noblePrimitives);
  const payload = await sealPairPayload(code, settings, noblePrimitives);
  const r = await companyCall<{ expires_at?: number }>(SYNC_FILE, { params: { action: 'pair_put' }, body: { lookup, payload }, timeoutMs: 20000 });
  if (!r.ok) throw new Error(`연결 코드를 서버에 못 맡겼어요(${r.error || r.message || '알 수 없음'}).`);
  const expiresAt = Number(r.expires_at) ? Number(r.expires_at) * 1000 : Date.now() + 10 * 60_000;
  return { code, expiresAt };
}

/** 코드로 서버에서 설정 묶음을 받아 연다(아직 토큰이 없는 컴퓨터에서 — 회사 주소만 있으면 됨). */
export async function takePairing(companyUrl: string, code: string): Promise<PairSettings> {
  if (!/^https?:\/\//i.test(companyUrl.trim())) throw new Error('회사 주소는 https:// 로 시작해요. 폰의 설정 → 회사 현황 연결에 있는 주소를 그대로 넣어 주세요.');
  const lookup = pairLookup(code, noblePrimitives);
  const url = `${siblingUrl(companyUrl, SYNC_FILE)}${companyUrl.includes('?') ? '&' : '?'}action=pair_take`;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 20000);
  let res: Response;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({ lookup }),
      signal: ctrl.signal,
    });
  } catch {
    throw new Error('회사 서버에 연결할 수 없어요. 회사 주소와 인터넷을 확인해 주세요.');
  } finally {
    clearTimeout(timer);
  }
  const text = await res.text();
  let j: { ok?: boolean; error?: string; payload?: unknown } = {};
  try {
    j = JSON.parse(text);
  } catch {
    if (res.status === 404) throw new Error('회사 서버에 연결 기능(dorothy_sync.php)이 아직 없어요. 주소가 맞는지도 확인해 주세요.');
    throw new Error(`회사 서버 응답을 읽지 못했어요 (${res.status}).`);
  }
  if (res.status === 429 || j.error === 'too_many') throw new Error('코드를 너무 여러 번 틀렸어요. 15분쯤 뒤에 다시 해 주세요.');
  if (j.error === 'not_found' || res.status === 404) throw new Error('코드를 못 찾았어요. 10분이 지났거나 이미 쓴 코드일 수 있어요. 폰에서 새 코드를 만들어 주세요.');
  if (!j.ok || typeof j.payload !== 'string') throw new Error(`설정을 받지 못했어요(${j.error || res.status}).`);
  const data = cleanPairSettings(await openPairPayload(code, j.payload, noblePrimitives));
  if (!data) throw new Error('받은 설정에 회사 연결 정보가 없어요. 폰에서 회사 연결을 먼저 해 주세요.');
  return data;
}
