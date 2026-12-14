// 폰 ↔ 컴퓨터 동기화: id로 합치기, 묘비(지움), 대화 순서·창, 설정 시각 비교, 비밀 빼기, 연결 코드 암호(약속 v1).
import assert from 'node:assert/strict';
import { createCipheriv, createDecipheriv, createHash, pbkdf2Sync, randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';

import {
  formatPairCode,
  fromBase64,
  isPairCode,
  makePairCode,
  normalizePairCode,
  openPairPayload,
  PAIR_ALPHABET,
  pairCodeProblem,
  pairLookup,
  sealPairPayload,
  toBase64,
  utf8Decode,
  utf8Encode,
  type PairPrimitives,
} from '../src/lib/pairCrypto';
import {
  blobHash,
  buildBlob,
  CHAT_SYNC,
  cleanBlob,
  cleanPairSettings,
  emptyTombstones,
  keepDraftMarks,
  mergeData,
  mergeList,
  mergeSettings,
  mergeTombs,
  pairSettingsOf,
  remapSummaryUpto,
  settingsBaseOf,
  syncSettingsOf,
  type SyncData,
  type SyncSettings,
} from '../src/lib/syncMerge';
import type { ChatTurn, Memory, Task } from '../src/lib/types';

const NOW = '2026-12-01T00:00:00.000Z';
const mem = (id: string, content = id, createdAt = '2026-11-01T00:00:00.000Z', updatedAt?: string): Memory => ({ id, category: '기타', content, createdAt, ...(updatedAt ? { updatedAt } : {}) });
const task = (id: string, over: Partial<Task> = {}): Task => ({ id, title: id, done: false, createdAt: '2026-11-01T00:00:00.000Z', ...over });
const turn = (id: string, createdAt: string, text = id): ChatTurn => ({ id, role: 'user', text, createdAt });

function data(over: Partial<SyncData> = {}): SyncData {
  return { chat: [], memories: [], tasks: [], followups: [], documents: [], journal: [], expenses: [], tombstones: emptyTombstones(), ...over };
}

const DEFAULTS: SyncSettings = {
  profile: { name: '', about: '' },
  workspaceId: '',
  autoUpgrade: true,
  pricing: { cbmOnce: 0, kgOnce: 0, cbmRegular: 0, kgRegular: 0, exportDecl: 0, koreaPickup: 0, phDelivery: 0, vatKoreaPct: 10, vatPhPct: 12, note: '', fclKrw: 0, fclVatIncluded: false, customerRates: [] },
  fxRooms: [],
  todoRooms: [],
  styleProfile: { guide: '', mirror: true, learnedAt: '' },
  serverBrain: { url: '', model: '' },
  briefingHour: null,
};

// ───────────── 목록 합치기 ─────────────

test('id로 합친다: 양쪽 새 항목은 모두, 같은 id는 더 최근에 고친 쪽(같으면 이 기기)', () => {
  const local = [mem('a', 'A-옛'), mem('b', 'B-이 기기', '2026-11-01T00:00:00.000Z', '2026-11-05T00:00:00.000Z'), mem('c')];
  const remote = [mem('a', 'A-새', '2026-11-01T00:00:00.000Z', '2026-11-03T00:00:00.000Z'), mem('b', 'B-원격', '2026-11-01T00:00:00.000Z', '2026-11-04T00:00:00.000Z'), mem('c', 'C-원격'), mem('d')];
  const out = mergeList(local, remote, []);
  assert.deepEqual(out.map((m) => `${m.id}:${m.content}`), ['a:A-새', 'b:B-이 기기', 'c:c', 'd:d']);
});

test('할 일: 원격이 이겨도 이 기기의 알림 번호는 지키고, 올리는 묶음에는 알림 번호가 없다', () => {
  const local = [task('t', { notificationId: 'n-local' })];
  const remote = [task('t', { done: true, updatedAt: '2026-11-02T00:00:00.000Z' })];
  const merged = mergeData(data({ tasks: local }), data({ tasks: remote }), NOW);
  assert.equal(merged.tasks[0].done, true);
  assert.equal(merged.tasks[0].notificationId, 'n-local');
  const blob = buildBlob(merged, DEFAULTS, {}, NOW);
  assert.equal('notificationId' in blob.tasks[0], false);
});

// ───────────── 묘비 ─────────────

test('한 기기에서 지운 것은 다른 기기에서도 지워진다', () => {
  const phone = data({ memories: [mem('a'), mem('b')], tasks: [task('x')], chat: [turn('c1', '2026-11-01T00:00:00.000Z')] });
  const pc = data({
    memories: [mem('b')],
    tasks: [],
    chat: [],
    tombstones: { ...emptyTombstones(), memories: [{ id: 'a', at: '2026-11-20T00:00:00.000Z' }], tasks: [{ id: 'x', at: '2026-11-20T00:00:00.000Z' }], chat: [{ id: 'c1', at: '2026-11-20T00:00:00.000Z' }] },
  });
  const merged = mergeData(phone, pc, NOW);
  assert.deepEqual(merged.memories.map((m) => m.id), ['b']);
  assert.deepEqual(merged.tasks, []);
  assert.deepEqual(merged.chat, []);
  assert.deepEqual(merged.tombstones.memories.map((t) => t.id), ['a']);
});

test('묘비보다 나중에 되살린(고친) 항목은 살아남고, 그 묘비는 버린다', () => {
  const local = data({ memories: [mem('a', 'a', '2026-11-01T00:00:00.000Z', '2026-11-25T00:00:00.000Z')] });
  const remote = data({ tombstones: { ...emptyTombstones(), memories: [{ id: 'a', at: '2026-11-20T00:00:00.000Z' }] } });
  const merged = mergeData(local, remote, NOW);
  assert.deepEqual(merged.memories.map((m) => m.id), ['a']);
  assert.deepEqual(merged.tombstones.memories, []);
});

test('60일 지난 묘비는 버린다, 같은 id는 늦은 시각 하나만', () => {
  const nowMs = Date.parse(NOW);
  const out = mergeTombs(
    [{ id: 'old', at: '2026-09-01T00:00:00.000Z' }, { id: 'x', at: '2026-11-01T00:00:00.000Z' }],
    [{ id: 'x', at: '2026-11-10T00:00:00.000Z' }],
    nowMs,
  );
  assert.deepEqual(out, [{ id: 'x', at: '2026-11-10T00:00:00.000Z' }]);
});

// ───────────── 대화 ─────────────

test('대화는 createdAt, 같으면 id 순으로 합친다', () => {
  const local = data({ chat: [turn('b', '2026-11-01T00:00:02.000Z'), turn('d', '2026-11-01T00:00:04.000Z')] });
  const remote = data({ chat: [turn('a', '2026-11-01T00:00:02.000Z'), turn('c', '2026-11-01T00:00:03.000Z'), turn('b', '2026-11-01T00:00:02.000Z')] });
  assert.deepEqual(mergeData(local, remote, NOW).chat.map((t) => t.id), ['a', 'b', 'c', 'd']);
});

test('초안 카드의 보냄·취소 표시는 합칠 때 되돌아가지 않는다(#230: 보낸 메일 카드가 다른 기기 변경에 덮여 되살아나지 않게)', () => {
  const at = '2026-11-30T00:00:00.000Z';
  const m = (id: string, over: object = {}) => ({ id, kind: 'gmail' as const, to: 'buyer@a.example', subject: 'Re: 문의', body: 'x', cat: 'chat' as const, ...over });
  const t = (drafts: object[], updatedAt: string): ChatTurn => ({ id: 't1', role: 'assistant', text: '카드', createdAt: at, updatedAt, drafts } as ChatTurn);
  const sentCard = m('c1', { status: 'sent', subject: 'Re: 문의 (수정)', mail: { from: 'me@kf.example', sentAt: '2026-11-30T01:00:00.000Z', note: '기존 메일에 답장으로 보냈어요' } });
  // 폰: 카드 1을 보냄(01:00). PC: 그걸 모른 채 카드 2를 취소(01:05, 더 최근) → PC 말이 통째로 이기지만 카드 1의 '보냄'은 남는다.
  const phone = [t([sentCard, m('c2')], '2026-11-30T01:00:00.000Z')];
  const pc = [t([m('c1'), m('c2', { status: 'cancelled' })], '2026-11-30T01:05:00.000Z')];
  const empty = { memories: [], tasks: [], followups: [], documents: [], journal: [], expenses: [], tombstones: emptyTombstones() };
  for (const [local, remote] of [[phone, pc], [pc, phone]]) {
    const out = mergeData({ ...empty, chat: local }, { chat: remote }, NOW).chat[0].drafts!;
    assert.deepEqual(out.map((d) => [d.id, d.status]), [['c1', 'sent'], ['c2', 'cancelled']]);
    assert.deepEqual(out[0], sentCard, '보낸 결과(도장)와 실제로 나간 제목이 따라온다');
  }
  // 보냄은 취소보다 앞선다(한쪽에서 취소, 다른 쪽에서 이미 보냄 → 보낸 것이 사실).
  const a = [t([m('c1', { status: 'cancelled' })], '2026-11-30T02:00:00.000Z')];
  const b = [t([sentCard], '2026-11-30T01:00:00.000Z')];
  assert.equal(mergeData({ ...empty, chat: a }, { chat: b }, NOW).chat[0].drafts![0].status, 'sent');
  // 바뀔 게 없으면 받은 말을 그대로 돌려준다(쓸데없이 다시 저장하지 않게).
  assert.equal(keepDraftMarks(phone, phone, [t([m('c1'), m('c2')], at)])[0], phone[0]);
});

test('이 기기 대화가 꽉 찼으면(보관함으로 옮긴 옛 대화) 그보다 오래된 원격 대화는 다시 들이지 않는다', () => {
  const at = (i: number) => new Date(Date.parse('2026-11-01T00:00:00.000Z') + i * 1000).toISOString();
  const local = data({ chat: Array.from({ length: CHAT_SYNC }, (_, i) => turn(`l${i}`, at(100 + i))) });
  const remote = data({ chat: [turn('old', at(5)), turn('new', at(100 + CHAT_SYNC + 1))] });
  const ids = mergeData(local, remote, NOW).chat.map((t) => t.id);
  assert.equal(ids.includes('old'), false);
  assert.equal(ids.at(-1), 'new');
  // 새 컴퓨터(대화 적음)는 원격 대화를 다 받는다.
  assert.deepEqual(mergeData(data(), remote, NOW).chat.map((t) => t.id), ['old', 'new']);
});

test('올리는 묶음의 대화는 최근 CHAT_SYNC개만', () => {
  const chat = Array.from({ length: CHAT_SYNC + 5 }, (_, i) => turn(`t${String(i).padStart(4, '0')}`, `2026-11-01T00:${String(Math.floor(i / 60)).padStart(2, '0')}:${String(i % 60).padStart(2, '0')}.000Z`));
  const blob = buildBlob(data({ chat }), DEFAULTS, {}, NOW);
  assert.equal(blob.chat.length, CHAT_SYNC);
  assert.equal(blob.chat[0].id, 't0005');
});

test('요약이 덮는 앞쪽 턴 수를 새 대화에 맞춘다', () => {
  const old = [turn('a', '1'), turn('b', '2'), turn('c', '3')];
  const next = [turn('z', '0'), turn('a', '1'), turn('b', '2'), turn('x', '2.5'), turn('c', '3')];
  assert.equal(remapSummaryUpto(old, 2, next), 3); // b가 이제 세 번째
  assert.equal(remapSummaryUpto(old, 2, [turn('a', '1'), turn('c', '3')]), 1); // b가 지워짐 → a까지
  assert.equal(remapSummaryUpto(old, 0, next), 0);
});

// ───────────── 설정 ─────────────

test('설정: 이 기기에서 바꾼 칸은 지금 시각으로, 원격이 더 최근이면 원격이 이긴다', () => {
  const base = settingsBaseOf({ ...DEFAULTS, fxRooms: ['환전방'] }, { fxRooms: '2026-11-01T00:00:00.000Z', todoRooms: '2026-11-01T00:00:00.000Z' });
  const local: SyncSettings = { ...DEFAULTS, fxRooms: ['환전방', '새 방'] }; // 이 기기에서 바꿈
  const remote = { settings: { fxRooms: ['원격 방'], todoRooms: ['할 일 방'] }, settingsAt: { fxRooms: '2026-11-10T00:00:00.000Z', todoRooms: '2026-11-10T00:00:00.000Z' } };
  const r = mergeSettings(local, base, remote, NOW, DEFAULTS);
  assert.deepEqual(r.values.fxRooms, ['환전방', '새 방']); // 지금(12/1) 바꾼 게 11/10보다 최근
  assert.equal(r.at.fxRooms, NOW);
  assert.deepEqual(r.take, { todoRooms: ['할 일 방'] }); // 이 기기에서 안 바꾼 칸은 원격
});

test('설정: 처음 맞출 때(기록 없음)는 원격 값이 기본값이 아니면 원격, 원격이 없으면 이 기기 값', () => {
  const local: SyncSettings = { ...DEFAULTS, workspaceId: 'wrkspc_local' };
  const remote = { settings: { profile: { name: '홍길동', about: '' }, workspaceId: '' }, settingsAt: {} };
  const r = mergeSettings(local, null, remote, NOW, DEFAULTS);
  assert.deepEqual(r.take, { profile: { name: '홍길동', about: '' } });
  assert.equal(r.values.workspaceId, 'wrkspc_local'); // 원격은 기본값('')이라 이 기기 값 유지
  assert.deepEqual(mergeSettings(local, null, null, NOW, DEFAULTS).take, {});
});

// ───────────── 묶음·비밀 ─────────────

test('계속 동기화되는 묶음에는 비밀(API 키·회사 토큰·서버 두뇌 키)이 없다', () => {
  const st = { ...DEFAULTS, serverBrain: { url: 'https://brain.example', model: 'm', key: 'SECRET-BRAIN' }, apiKey: 'sk-ant-SECRET', companyToken: 'TOKEN-SECRET' };
  const settings = syncSettingsOf(st);
  const text = JSON.stringify(buildBlob(data(), settings, {}, NOW));
  assert.equal(/SECRET/.test(text), false);
  assert.equal(text.includes('apiKey') || text.includes('companyToken'), false);
});

test('받은 묶음은 모양을 확인하고, 다시 만든 묶음과 지문이 같다(같은 내용을 두 번 올리지 않음)', () => {
  const d = data({ memories: [mem('a')], tasks: [task('t', { notificationId: 'n1' })], chat: [turn('c', '2026-11-01T00:00:00.000Z')] });
  const blob = buildBlob(d, DEFAULTS, { fxRooms: '' }, NOW);
  const back = cleanBlob(JSON.parse(JSON.stringify({ ...blob, memories: [...blob.memories, { nope: 1 }, null], at: 'later' })));
  assert.ok(back);
  assert.equal(back.memories.length, 1);
  assert.equal(blobHash(back), blobHash(blob));
  assert.equal(cleanBlob(null), null);
  assert.equal(cleanBlob([1, 2]), null);
});

test('페어링 설정: 회사 주소·토큰이 없으면 못 쓰고, 있으면 비밀까지 담는다', () => {
  assert.equal(cleanPairSettings({ apiKey: 'x' }), null);
  const st = { ...DEFAULTS, companyUrl: 'https://co.example/backend/api/dorothy_report.php', companyToken: 'tkn', apiKey: 'sk-ant-api03-x', model: 'opus', serverBrain: { url: 'u', model: 'm', key: 'k' } };
  const p = cleanPairSettings(JSON.parse(JSON.stringify(pairSettingsOf(st, '홍길동'))));
  assert.ok(p);
  assert.equal(p.companyToken, 'tkn');
  assert.equal(p.apiKey, 'sk-ant-api03-x');
  assert.deepEqual(p.serverBrain, { url: 'u', model: 'm', key: 'k' });
  assert.equal(p.companyOwner, '홍길동');
  assert.equal(p.model, 'opus');
});

// ───────────── 연결 코드 암호 ─────────────

const nodePrims: PairPrimitives = {
  sha256: (d) => new Uint8Array(createHash('sha256').update(d).digest()),
  pbkdf2: async (pw, salt, c, len) => new Uint8Array(pbkdf2Sync(pw, salt, c, len, 'sha256')),
  gcmEncrypt: (key, nonce, pt) => {
    const c = createCipheriv('aes-256-gcm', key, nonce);
    return new Uint8Array(Buffer.concat([c.update(pt), c.final(), c.getAuthTag()]));
  },
  gcmDecrypt: (key, nonce, ct) => {
    const d = createDecipheriv('aes-256-gcm', key, nonce);
    d.setAuthTag(ct.subarray(ct.length - 16));
    return new Uint8Array(Buffer.concat([d.update(ct.subarray(0, ct.length - 16)), d.final()]));
  },
  randomBytes: (n) => new Uint8Array(randomBytes(n)),
};

test('연결 코드: 8자, 정해진 글자만, 입력은 대문자·대시/띄어쓰기 무시', () => {
  for (let i = 0; i < 50; i++) {
    const c = makePairCode(nodePrims.randomBytes);
    assert.ok(isPairCode(c), c);
    assert.ok([...c].every((ch) => PAIR_ALPHABET.includes(ch)));
  }
  assert.equal(normalizePairCode(' ab2c-d3e4 '), 'AB2CD3E4');
  assert.equal(formatPairCode('ab2cd3e4'), 'AB2C-D3E4');
  assert.equal(pairCodeProblem('ab2c-d3e4'), null);
  assert.match(pairCodeProblem('AB2C-D3E') ?? '', /8자/);
  assert.match(pairCodeProblem('AB0C-D3E4') ?? '', /없는 글자/);
});

test('lookup = sha256("dorothy-pair-v1:lookup:" + 코드) 16진수', () => {
  const expect = createHash('sha256').update('dorothy-pair-v1:lookup:AB2CD3E4').digest('hex');
  assert.equal(pairLookup('ab2c-d3e4', nodePrims), expect);
  assert.match(expect, /^[0-9a-f]{64}$/);
});

test('UTF-8·base64 도구가 node와 같다(한글·이모지 포함)', () => {
  const s = '사장님 설정 ✅ 😀 abc';
  assert.deepEqual(Buffer.from(utf8Encode(s)), Buffer.from(s, 'utf8'));
  assert.equal(utf8Decode(new Uint8Array(Buffer.from(s, 'utf8'))), s);
  const bytes = new Uint8Array(randomBytes(37));
  assert.equal(toBase64(bytes), Buffer.from(bytes).toString('base64'));
  assert.deepEqual(Buffer.from(fromBase64(Buffer.from(bytes).toString('base64'))), Buffer.from(bytes));
});

test('잠그고 열기: 같은 코드면 열리고, 다른 코드면 못 연다', async () => {
  const settings = { companyUrl: 'https://co.example/x.php', companyToken: 't', profile: { name: '홍길동', about: '안녕' } };
  const payload = await sealPairPayload('AB2C-D3E4', settings, nodePrims);
  const env = JSON.parse(Buffer.from(payload, 'base64').toString('utf8'));
  assert.equal(env.v, 1);
  assert.equal(Buffer.from(env.nonce, 'base64').length, 12);
  assert.deepEqual(await openPairPayload('ab2cd3e4', payload, nodePrims), settings);
  await assert.rejects(openPairPayload('AB2CD3E5', payload, nodePrims), /코드가 맞지 않아/);
});

test('@noble(앱이 쓰는 것)과 node:crypto가 서로의 묶음을 연다(약속 v1 그대로)', async () => {
  const req = createRequire(import.meta.url);
  const load = async (spec: string) => import(pathToFileURL(req.resolve(spec)).href);
  const { gcm } = await load('@noble/ciphers/aes');
  const { pbkdf2Async } = await load('@noble/hashes/pbkdf2');
  const { sha256 } = await load('@noble/hashes/sha2');
  const noble: PairPrimitives = {
    sha256: (d) => sha256(d),
    pbkdf2: (pw, salt, c, dkLen) => pbkdf2Async(sha256, pw, salt, { c, dkLen }),
    gcmEncrypt: (key, nonce, pt) => gcm(key, nonce).encrypt(pt),
    gcmDecrypt: (key, nonce, ct) => gcm(key, nonce).decrypt(ct),
    randomBytes: nodePrims.randomBytes,
  };
  const code = 'XY23-ZW45';
  assert.equal(pairLookup(code, noble), pairLookup(code, nodePrims));
  const data = { apiKey: 'sk-ant-api03-test', note: '한글 ✅' };
  assert.deepEqual(await openPairPayload(code, await sealPairPayload(code, data, noble), nodePrims), data);
  assert.deepEqual(await openPairPayload(code, await sealPairPayload(code, data, nodePrims), noble), data);
});
