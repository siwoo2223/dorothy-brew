/**
 * 폰 → 컴퓨터 '연결 코드' 암호(순수 함수, 암호 부품은 밖에서 받는다 → 폰(Hermes)·웹·node 시험에서 같은 코드).
 *
 * 약속(sync-contract v1):
 * - 코드: 23456789ABCDEFGHJKMNPQRSTUVWXYZ 중 8자, 화면엔 XXXX-XXXX. 입력은 대문자로, 띄어쓰기·대시는 뺀다.
 * - lookup = hex(sha256("dorothy-pair-v1:lookup:" + 코드))  ← 서버는 이것만 본다.
 * - key = PBKDF2-HMAC-SHA256(코드, "dorothy-pair-v1:key", 150000회, 32바이트)
 * - payload = base64(JSON {v:1, nonce:b64(12바이트), ct:b64(AES-256-GCM 암호문+태그)}), 평문은 설정 JSON.
 */

export const PAIR_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
export const PAIR_LEN = 8;
export const PAIR_ITERATIONS = 150000;
const LOOKUP_PREFIX = 'dorothy-pair-v1:lookup:';
const KEY_SALT = 'dorothy-pair-v1:key';

/** 밖에서 넣어 주는 암호 부품(앱은 @noble + expo-crypto, 시험은 같은 것 또는 node:crypto). */
export type PairPrimitives = {
  sha256: (data: Uint8Array) => Uint8Array;
  pbkdf2: (password: Uint8Array, salt: Uint8Array, iterations: number, length: number) => Promise<Uint8Array>;
  gcmEncrypt: (key: Uint8Array, nonce: Uint8Array, plaintext: Uint8Array) => Uint8Array;
  /** 태그가 안 맞으면 throw. */
  gcmDecrypt: (key: Uint8Array, nonce: Uint8Array, ciphertext: Uint8Array) => Uint8Array;
  randomBytes: (n: number) => Uint8Array;
};

// ───────────── UTF-8 · base64 · hex (Hermes에 TextDecoder가 없을 수 있어 직접) ─────────────

export function utf8Encode(s: string): Uint8Array {
  const out: number[] = [];
  for (let i = 0; i < s.length; i++) {
    let c = s.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length) {
      const d = s.charCodeAt(i + 1);
      if (d >= 0xdc00 && d <= 0xdfff) {
        c = 0x10000 + ((c - 0xd800) << 10) + (d - 0xdc00);
        i++;
      }
    }
    if (c < 0x80) out.push(c);
    else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 63));
    else if (c < 0x10000) out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    else out.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
  }
  return Uint8Array.from(out);
}

export function utf8Decode(b: Uint8Array): string {
  let s = '';
  for (let i = 0; i < b.length; ) {
    const c = b[i++];
    let cp: number;
    if (c < 0x80) cp = c;
    else if (c < 0xe0) cp = ((c & 31) << 6) | (b[i++] & 63);
    else if (c < 0xf0) cp = ((c & 15) << 12) | ((b[i++] & 63) << 6) | (b[i++] & 63);
    else cp = ((c & 7) << 18) | ((b[i++] & 63) << 12) | ((b[i++] & 63) << 6) | (b[i++] & 63);
    s += String.fromCodePoint(cp);
  }
  return s;
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

export function toBase64(b: Uint8Array): string {
  let s = '';
  for (let i = 0; i < b.length; i += 3) {
    const n = (b[i] << 16) | ((b[i + 1] ?? 0) << 8) | (b[i + 2] ?? 0);
    s += B64[(n >> 18) & 63] + B64[(n >> 12) & 63] + (i + 1 < b.length ? B64[(n >> 6) & 63] : '=') + (i + 2 < b.length ? B64[n & 63] : '=');
  }
  return s;
}

export function fromBase64(s: string): Uint8Array {
  const clean = String(s ?? '').replace(/[\s=]/g, '').replace(/-/g, '+').replace(/_/g, '/');
  if (/[^A-Za-z0-9+/]/.test(clean)) throw new Error('base64가 아니에요');
  const out: number[] = [];
  let buf = 0;
  let bits = 0;
  for (const ch of clean) {
    buf = (buf << 6) | B64.indexOf(ch);
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out.push((buf >> bits) & 255);
    }
  }
  return Uint8Array.from(out);
}

export const toHex = (b: Uint8Array): string => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');

// ───────────── 코드 ─────────────

/** 새 연결 코드(8자). 치우침이 없게 248 이상인 바이트는 버린다(31×8 = 248). */
export function makePairCode(randomBytes: (n: number) => Uint8Array): string {
  let code = '';
  while (code.length < PAIR_LEN) {
    for (const b of randomBytes(16)) {
      if (b >= 248) continue;
      code += PAIR_ALPHABET[b % PAIR_ALPHABET.length];
      if (code.length === PAIR_LEN) break;
    }
  }
  return code;
}

/** 입력을 코드 모양으로: 대문자, 띄어쓰기·대시 빼기. */
export function normalizePairCode(input: string): string {
  return String(input ?? '').toUpperCase().replace(/[\s\-–—_.]/g, '');
}

export function isPairCode(code: string): boolean {
  return code.length === PAIR_LEN && [...code].every((c) => PAIR_ALPHABET.includes(c));
}

/** 'ABCD2345' → 'ABCD-2345'. */
export function formatPairCode(code: string): string {
  const c = normalizePairCode(code);
  return c.length > 4 ? `${c.slice(0, 4)}-${c.slice(4)}` : c;
}

/** 입력한 코드가 왜 안 되는지(괜찮으면 null) — 사장님께 보일 한국어. */
export function pairCodeProblem(input: string): string | null {
  const c = normalizePairCode(input);
  if (!c) return '폰에 보이는 연결 코드 8자를 넣어 주세요.';
  if (c.length !== PAIR_LEN) return `코드는 8자예요(지금 ${c.length}자). 폰 화면의 코드를 다시 봐 주세요.`;
  if (!isPairCode(c)) return '코드에 없는 글자가 있어요. 숫자 0·1과 글자 O·I·L은 코드에 안 쓰여요.';
  return null;
}

// ───────────── 암호화 ─────────────

export function pairLookup(code: string, p: Pick<PairPrimitives, 'sha256'>): string {
  return toHex(p.sha256(utf8Encode(LOOKUP_PREFIX + normalizePairCode(code))));
}

export function pairKey(code: string, p: Pick<PairPrimitives, 'pbkdf2'>): Promise<Uint8Array> {
  return p.pbkdf2(utf8Encode(normalizePairCode(code)), utf8Encode(KEY_SALT), PAIR_ITERATIONS, 32);
}

/** 설정 묶음을 코드로 잠근다 → 서버에 맡길 payload(base64). */
export async function sealPairPayload(code: string, data: unknown, p: PairPrimitives): Promise<string> {
  const key = await pairKey(code, p);
  const nonce = p.randomBytes(12);
  const ct = p.gcmEncrypt(key, nonce, utf8Encode(JSON.stringify(data)));
  return toBase64(utf8Encode(JSON.stringify({ v: 1, nonce: toBase64(nonce), ct: toBase64(ct) })));
}

/** 서버에서 받은 payload를 코드로 연다. 코드가 틀렸거나 깨졌으면 throw. */
export async function openPairPayload(code: string, payload: string, p: PairPrimitives): Promise<unknown> {
  let env: { v?: unknown; nonce?: unknown; ct?: unknown };
  try {
    env = JSON.parse(utf8Decode(fromBase64(payload)));
  } catch {
    throw new Error('받은 내용을 읽지 못했어요.');
  }
  if (env?.v !== 1 || typeof env.nonce !== 'string' || typeof env.ct !== 'string') throw new Error('받은 내용의 형식이 달라요.');
  const key = await pairKey(code, p);
  let plain: Uint8Array;
  try {
    plain = p.gcmDecrypt(key, fromBase64(env.nonce), fromBase64(env.ct));
  } catch {
    throw new Error('코드가 맞지 않아 풀지 못했어요.');
  }
  return JSON.parse(utf8Decode(plain));
}
