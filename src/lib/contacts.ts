import * as Contacts from 'expo-contacts';
import { Linking, Platform } from 'react-native';

import { markExternalLaunch } from './appReturn';

/**
 * The phone's contacts, used to turn a bare number (from an SMS or call log) into a name —
 * "김부장님한테 부재중" instead of "010-1234-5678한테 부재중". Read on demand and cached in memory
 * for the session; never sent anywhere except, with the rest of a summary, to Dorothy's brain when asked.
 */
export type Contact = { name: string; numbers: string[] };

let cache: Contact[] | null = null;
let numberMap: Map<string, string> | null = null;

/** Last 10 digits, so +82 10-1234-5678 and 010-1234-5678 match. */
function normalize(raw: string): string {
  const digits = (raw || '').replace(/\D/g, '');
  return digits.length > 10 ? digits.slice(-10) : digits;
}

export async function contactsGranted(): Promise<boolean> {
  if (Platform.OS === 'web') return false;
  const { status } = await Contacts.getPermissionsAsync();
  return status === 'granted';
}

export async function requestContacts(): Promise<boolean> {
  if (Platform.OS === 'web') return false;
  const { status } = await Contacts.requestPermissionsAsync();
  return status === 'granted';
}

let loading: Promise<Contact[]> | null = null;

/** Loads all contacts with phone numbers once and caches them. Empty when not permitted. */
export async function loadContacts(force = false): Promise<Contact[]> {
  if (cache && !force) return cache;
  // 여러 화면(줄)이 한꺼번에 불러도 연락처는 한 번만 읽는다.
  if (loading && !force) return loading;
  loading = readAllContacts().finally(() => {
    loading = null;
  });
  return loading;
}

async function readAllContacts(): Promise<Contact[]> {
  // 권한이 없으면 비워 두되 기억하지 않는다(나중에 허용하면 바로 읽히게).
  if (!(await contactsGranted())) return [];
  const out: Contact[] = [];
  let offset = 0;
  // Page through so very large address books all load.
  for (let guard = 0; guard < 200; guard++) {
    const { data, hasNextPage } = await Contacts.getContactsAsync({
      fields: [Contacts.Fields.PhoneNumbers],
      pageSize: 500,
      pageOffset: offset,
    });
    for (const c of data) {
      const numbers = (c.phoneNumbers ?? []).map((p) => p.number ?? '').filter(Boolean);
      if (c.name && numbers.length) out.push({ name: c.name, numbers });
    }
    if (!hasNextPage || !data.length) break;
    offset += data.length;
  }
  cache = out;
  numberMap = new Map();
  for (const c of out) for (const n of c.numbers) numberMap.set(normalize(n), c.name);
  return out;
}

/** The contact name for a number, or null. Call loadContacts() first (e.g. once before formatting a batch). */
export function nameFor(number?: string): string | null {
  if (!number || !numberMap) return null;
  return numberMap.get(normalize(number)) ?? null;
}

/** Prefixes "이름 (번호)" when the number is known, else the number alone. */
export function label(number?: string): string {
  const name = nameFor(number);
  return name ? `${name} (${number})` : number || '번호 없음';
}

/** Searches contacts by name or number, for Dorothy's "X 번호 뭐야?" lookups. */
export async function searchContacts(query: string, limit = 20): Promise<Contact[]> {
  const all = await loadContacts();
  const q = query.trim().toLowerCase();
  if (!q) return all.slice(0, limit);
  const qDigits = q.replace(/\D/g, '');
  return all
    .filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        (qDigits && c.numbers.some((n) => n.replace(/\D/g, '').includes(qDigits))),
    )
    .slice(0, limit);
}

export function formatContacts(list: Contact[]): string {
  return list.map((c) => `- ${c.name}: ${c.numbers.join(', ')}`).join('\n');
}

// ── 전화 걸기·문자 쓰기 '창만 띄우기' ──
// 도로시는 전화를 직접 걸거나 문자를 직접 보내지 않는다. 전화 앱(번호 입력됨)이나 문자 앱(받는 사람·내용
// 채워짐)을 열어 줄 뿐이고, 통화·보내기 버튼은 사장님이 직접 누른다.

/** 휴대폰에서만 전화·문자 앱을 띄울 수 있다(웹 미리보기 제외). */
export function canOpenPhoneApps(): boolean {
  return Platform.OS === 'android' || Platform.OS === 'ios';
}

/** 전화번호로 쓸 수 있게 숫자(맨 앞 + 허용)만 남긴다. 7자리 미만이면 ''. */
export function cleanNumber(raw: string): string {
  const t = (raw || '').trim();
  const plus = t.startsWith('+') ? '+' : '';
  const digits = t.replace(/\D/g, '');
  return digits.length >= 7 ? plus + digits : '';
}

export type PhoneMatch = { name: string; number: string };

/**
 * 이름이나 번호로 걸 번호를 찾는다. 글에 번호가 있으면 그 번호, 아니면 연락처에서 이름으로 찾는다
 * (띄어쓰기 무시, 이름이 같으면 그 사람만). 후보가 여러 개면 전부 돌려주고 고르는 건 사람이 한다.
 */
export async function resolvePhone(who: string): Promise<{ matches: PhoneMatch[]; contactsOff: boolean }> {
  const q = (who || '').trim();
  const direct = cleanNumber((q.match(/\+?\d[\d\s-]{5,}\d/) ?? [''])[0]);
  if (direct) return { matches: [{ name: nameFor(direct) ?? '', number: direct }], contactsOff: false };
  if (!q) return { matches: [], contactsOff: false };
  if (!(await contactsGranted().catch(() => false))) return { matches: [], contactsOff: true };
  const all = await loadContacts().catch(() => [] as Contact[]);
  const key = q.replace(/\s+/g, '').toLowerCase().replace(/(님|씨)$/, '');
  if (key.length < 1) return { matches: [], contactsOff: false };
  const nm = (c: Contact) => c.name.replace(/\s+/g, '').toLowerCase();
  let hits = all.filter((c) => nm(c) === key || nm(c) === `${key}님`);
  // 같은 이름이 없을 때만 '이름에 포함'으로 넓힌다(예: '김부장' → '김부장 KF'). 거꾸로(짧은 이름이 포함)는 엉뚱한 사람이 걸려 안 한다.
  if (!hits.length && key.length >= 2) hits = all.filter((c) => nm(c).includes(key));
  const out: PhoneMatch[] = [];
  const seen = new Set<string>();
  for (const c of hits) {
    for (const n of c.numbers) {
      const num = cleanNumber(n);
      const k = normalize(num);
      if (!num || seen.has(k)) continue;
      seen.add(k);
      out.push({ name: c.name, number: num });
    }
  }
  return { matches: out.slice(0, 8), contactsOff: false };
}

/** 전화 앱을 번호가 입력된 상태로 연다(걸지는 않는다). 열었으면 true. */
export async function openDialer(number: string): Promise<boolean> {
  const n = cleanNumber(number);
  if (!n || !canOpenPhoneApps()) return false;
  try {
    markExternalLaunch();
    await Linking.openURL(`tel:${n}`);
    return true;
  } catch {
    return false;
  }
}

/** 문자 앱을 받는 사람·내용이 채워진 상태로 연다(보내지는 않는다). 열었으면 true. */
export async function openSmsDraft(number: string, body = ''): Promise<boolean> {
  const n = cleanNumber(number);
  if (!n || !canOpenPhoneApps()) return false;
  const text = body.trim();
  try {
    markExternalLaunch();
    await Linking.openURL(text ? `sms:${n}?body=${encodeURIComponent(text)}` : `sms:${n}`);
    return true;
  } catch {
    return false;
  }
}
