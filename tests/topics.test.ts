// #236 주제별 대화: 낱말 규칙으로 대화를 폴더에 넣기(AI 호출 없음) + 사장님 폴더·옮기기 + 폴더에 딸린 것.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import { COPY_KEYS } from '../src/lib/backup';
import { mergeTurns, searchTurns, turnIdFromUrl } from '../src/lib/recall';
import { parseAppLink, screenHref } from '../src/lib/screenLinks';
import { makeArchiveCache, makeTopicStore, TOPICS_BROKEN_KEY } from '../src/lib/topicStore';
import {
  addFolder,
  deleteFolder,
  devRefs,
  editFolder,
  emptyTopicData,
  exchangeLine,
  exchangesOf,
  fileExchanges,
  findFolder,
  folderContext,
  folderCounts,
  folderList,
  folderOfText,
  folderRows,
  moveExchange,
  parseKeywords,
  parseTopicData,
  relatedItems,
  restoreBuiltins,
  serializeTopicData,
  TOPICS_KEY,
  turnBody,
  type TopicData,
  type TopicResult,
} from '../src/lib/topics';
import type { ChatTurn } from '../src/lib/types';

const NOW = Date.parse('2026-12-14T09:00:00+08:00');
const MIN = 60_000;
let seq = 0;
/** 고정된 NOW에서 min분 뒤의 턴. */
const turn = (role: 'user' | 'assistant', text: string, min: number, extra: Partial<ChatTurn> = {}): ChatTurn => ({
  id: extra.id ?? `t${++seq}`,
  role,
  text,
  createdAt: new Date(NOW + min * MIN).toISOString(),
  ...extra,
});
const me = (text: string, min: number, extra: Partial<ChatTurn> = {}) => turn('user', text, min, extra);
const bot = (text: string, min: number, extra: Partial<ChatTurn> = {}) => turn('assistant', text, min, extra);
const ok = (r: TopicResult): TopicData => {
  assert.ok(r.ok, r.ok ? '' : r.error);
  return (r as { data: TopicData }).data;
};
const file = (turns: ChatTurn[], data: TopicData = emptyTopicData()) => fileExchanges(exchangesOf(turns), data);
const folderOf = (text: string, data: TopicData = emptyTopicData()) => file([me(text, 0)], data)[0].folder;
const DRAFTS = [{}] as unknown as ChatTurn['drafts'];

describe('대화를 묶음으로(exchangesOf)', () => {
  it('사장님 말 + 바로 이어진 도로시 답이 한 묶음, id는 사장님 턴 id', () => {
    const ex = exchangesOf([me('화물 어디야', 0, { id: 'a' }), bot('출항했어요', 1), bot('덧붙이면…', 2), me('고마워', 5, { id: 'b' }), bot('네', 6)]);
    assert.deepEqual(ex.map((e) => [e.id, e.kind, e.turns.length]), [['a', 'ask', 3], ['b', 'ask', 2]]);
  });
  it('도로시가 먼저 올린 말(아침 인사·할 일 후보·초안 묶음)은 앞 대화에 붙지 않는다', () => {
    const ex = exchangesOf([
      me('화물 어디야', 0, { id: 'a' }),
      bot('출항했어요', 1),
      bot('좋은 아침이에요', 2, { id: 'm', morning: { day: '2026-12-14', items: [] } }),
      bot('할 일 후보예요', 3, { id: 'c', todoIds: ['x'] }),
    ]);
    assert.deepEqual(ex.map((e) => [e.id, e.kind]), [['a', 'ask'], ['m', 'notice'], ['c', 'notice']]);
  });
  it('한참 뒤 혼자 올라온 도로시 말은 따로, 단 그 답의 주인(costTurnId)이 맞으면 늦어도 같은 묶음', () => {
    const late = exchangesOf([me('조사해줘', 0, { id: 'a' }), bot('3시간 뒤 알림', 180, { id: 'n' })]);
    assert.deepEqual(late.map((e) => e.kind), ['ask', 'notice']);
    const owned = exchangesOf([me('조사해줘', 0, { id: 'a' }), bot('오래 걸린 답', 45, { costTurnId: 'a' })]);
    assert.equal(owned.length, 1);
    assert.equal(owned[0].turns.length, 2);
  });
  it('이상한 값이 섞여도 죽지 않는다', () => {
    const ex = exchangesOf([null as unknown as ChatTurn, { id: 'x' } as ChatTurn, me('안녕', 0, { id: 'a' })]);
    assert.deepEqual(ex.map((e) => e.id), ['a']);
  });
});

describe('기본 규칙', () => {
  it('이슈 #236의 예시가 제 폴더로 간다', () => {
    assert.equal(folderOf('비트겟에서 XRP 송금한 거 GCash로 들어왔는지 다시 문의해줘'), 'coin');
    assert.equal(folderOf('개발 요청 #229 진행 상황 알려줘'), 'dev');
    assert.equal(folderOf('DRY35 화물 통관 끝났어?'), 'cargo');
    assert.equal(folderOf('김 대표한테 답장 아직 안 왔어?'), 'reply');
    assert.equal(folderOf('이번 달 직원 급여 송금 준비해줘'), 'pay');
    assert.equal(folderOf('오늘 점심 뭐 먹지'), 'etc');
  });
  it("'송금' 충돌: 코인 낱말이 있으면 코인, 급여 낱말이 있으면 급여", () => {
    assert.equal(folderOf('PDAX에서 송금 수수료 얼마야'), 'coin');
    assert.equal(folderOf('월급 송금했어?'), 'pay');
    assert.equal(folderOf('마닐라 직원들한테 이체 끝났나'), 'pay');
  });
  it("'송금'만으로는 코인도 급여도 아니다(짐작해서 넣지 않는다)", () => {
    assert.equal(folderOf('거래처에 송금했는지 봐줘'), 'etc');
    assert.equal(folderOf('GCash 한도가 얼마야'), 'etc');
  });
  it("앞 대화가 급여였으면 뒤의 '송금' 이야기는 급여로, 코인이었으면 코인으로", () => {
    const next = '그럼 거래 은행에서 송금은 언제 하는 게 좋을까 알려줘';
    const pay = file([me('직원 급여 정리해줘', 0), bot('정리했어요', 1), me(next, 10)]);
    assert.deepEqual(pay.map((f) => [f.folder, f.why]), [['pay', 'rule'], ['pay', 'inherit']]);
    const coin = file([me('XRP 시세 알려줘', 0), bot('시세예요', 1), me(next, 10)]);
    assert.equal(coin[1].folder, 'coin');
    const cargo = file([me('DRY35 화물 어디야', 0), bot('출항했어요', 1), me(next, 10)]);
    assert.equal(cargo[1].folder, 'etc', '화물 대화 뒤의 송금 이야기를 화물로 끌고 가지 않는다');
  });
  it('코인 낱말과 급여 낱말이 같이 나오면 더 많이 나온 쪽', () => {
    assert.equal(folderOf('급여를 XRP로 바꿔서 비트겟 지갑 주소로 보내면 어때'), 'coin');
    assert.equal(folderOf('월급이랑 보너스, 인건비 합계를 코인 말고 원화로 알려줘'), 'pay');
  });
  it('앱을 고쳐 달라는 말은 화물·코인 낱말이 있어도 개발 요청, 화물 정보를 고치는 말은 화물', () => {
    assert.equal(folderOf('화물 화면에 버튼 하나 추가해줘'), 'dev');
    assert.equal(folderOf('코인 시세 화면이 안 떠, 고쳐줘'), 'dev');
    assert.equal(folderOf('도로시, 미소치킨 화물 주소 수정해줘'), 'cargo');
  });
  it('사장님 말에 낱말이 없고 길면 도로시 답의 앞부분으로 정한다', () => {
    const f = file([me('어제 부탁한 그거 어떻게 됐는지 자세히 좀 알려줄래요 지금', 0), bot('FROZEN17 화물은 통관 중이에요', 1)]);
    assert.deepEqual([f[0].folder, f[0].why], ['cargo', 'rule']);
  });
});

describe('짧은 뒷말은 앞 대화를 따라간다', () => {
  it('30분 안의 짧은 말은 앞 폴더, 30분이 넘으면 기타', () => {
    const near = file([me('DRY35 화물 어디야', 0), bot('출항했어요', 1), me('응 그걸로 해줘', 20)]);
    assert.deepEqual([near[1].folder, near[1].why], ['cargo', 'inherit']);
    const far = file([me('DRY35 화물 어디야', 0), bot('출항했어요', 1), me('응 그걸로 해줘', 45)]);
    assert.deepEqual([far[1].folder, far[1].why], ['etc', 'none']);
  });
  it('긴 말은 낱말이 없으면 따라가지 않고, 기타 대화는 물려주지 않는다', () => {
    const long = file([me('DRY35 화물 어디야', 0), me('그건 그렇고 다음 주 가족 여행 일정 좀 같이 짜 보자 어디가 좋을까', 5)]);
    assert.equal(long[1].folder, 'etc');
    const etc = file([me('오늘 점심 뭐 먹지', 0), me('응', 1)]);
    assert.equal(etc[1].folder, 'etc');
  });
  it('직접 옮긴 대화의 뒷말은 옮긴 폴더를 따라간다', () => {
    const data = ok(moveExchange(emptyTopicData(), 'a', 'pay'));
    const f = file([me('그 건 정리해줘', 0, { id: 'a' }), me('응', 2)], data);
    assert.deepEqual(f.map((x) => [x.folder, x.why]), [['pay', 'manual'], ['pay', 'inherit']]);
  });
});

describe('도로시가 먼저 올린 말', () => {
  it('아침 인사는 화물 낱말이 가득해도 도로시 알림, 답장 초안 묶음은 회신 대기', () => {
    const f = file([
      bot('좋은 아침이에요. 화물 3건 출항, 코인 시세, 급여일…', 0, { morning: { day: '2026-12-14', items: [] } }),
      bot('김 대표께 보낼 재촉 초안이에요', 1, { drafts: DRAFTS }),
    ]);
    assert.deepEqual(f.map((x) => x.folder), ['notice', 'reply']);
  });
  it('회신 대기 폴더를 지웠으면 초안 묶음도 도로시 알림으로', () => {
    const data = ok(deleteFolder(emptyTopicData(), 'reply'));
    const f = file([bot('재촉 초안이에요', 0, { drafts: DRAFTS })], data);
    assert.equal(f[0].folder, 'notice');
  });
});

describe('사장님 폴더와 순서: 직접 옮김 > 사장님 낱말 > 기본 규칙 > 기타', () => {
  const withFolder = ok(addFolder(emptyTopicData(), { id: 'f-cebu', name: '세부 창고', keywords: '세부, 만다우에' }));
  it('사장님 낱말이 기본 규칙보다 먼저(빈칸·대소문자 무시)', () => {
    assert.equal(folderOf('세부 화물 입고됐어?', withFolder), 'f-cebu');
    assert.equal(folderOf('만 다우에 창고 열쇠', withFolder), 'f-cebu');
    assert.equal(file([me('세부 화물 입고됐어?', 0)], withFolder)[0].why, 'keyword');
    assert.equal(folderOf('마닐라 화물 입고됐어?', withFolder), 'cargo');
  });
  it('직접 옮긴 것이 낱말·규칙보다 먼저, 풀면 다시 자동', () => {
    const moved = ok(moveExchange(withFolder, 'a', 'pay'));
    const turns = [me('세부 화물 입고됐어?', 0, { id: 'a' })];
    assert.deepEqual([file(turns, moved)[0].folder, file(turns, moved)[0].why], ['pay', 'manual']);
    assert.equal(file(turns, ok(moveExchange(moved, 'a', null)))[0].folder, 'f-cebu');
  });
  it('낱말이 두 폴더에 걸리면 긴(더 구체적인) 낱말 쪽', () => {
    const two = ok(addFolder(withFolder, { id: 'f-cold', name: '세부 냉동', keywords: '세부 냉동창고' }));
    assert.equal(folderOf('세부냉동창고 온도 확인', two), 'f-cold');
    assert.equal(folderOf('세부 직원 회식', two), 'f-cebu');
  });
  it('기본 폴더에도 낱말을 더하고 이름을 바꿀 수 있다(기본 규칙은 그대로)', () => {
    const d = ok(editFolder(emptyTopicData(), 'coin', { name: '비트겟·XRP 송금', keywords: '김프' }));
    assert.equal(folderList(d)[0].name, '비트겟·XRP 송금');
    assert.equal(folderOf('김프 지금 몇 프로야', d), 'coin');
    assert.equal(folderOf('XRP 시세', d), 'coin');
    const back = ok(editFolder(d, 'coin', { name: '코인·송금', keywords: '' }));
    assert.deepEqual([back.names, back.extra], [{}, {}]);
  });
  it('없는 폴더로는 못 옮기고, 이름이 겹치거나 비면 거절(저장할 값이 나오지 않는다)', () => {
    assert.equal(moveExchange(emptyTopicData(), 'a', 'nope').ok, false);
    assert.equal(moveExchange(emptyTopicData(), '', 'pay').ok, false);
    assert.equal(addFolder(withFolder, { id: 'f-2', name: ' 세부  창고 ', keywords: '' }).ok, false);
    assert.equal(addFolder(emptyTopicData(), { id: 'f-2', name: '코인 송금', keywords: '' }).ok, false);
    assert.equal(addFolder(emptyTopicData(), { id: 'f-2', name: '  ', keywords: '' }).ok, false);
    assert.equal(addFolder(emptyTopicData(), { id: 'etc', name: '새 폴더', keywords: '' }).ok, false);
    assert.equal(editFolder(withFolder, 'f-cebu', { name: '기타', keywords: '' }).ok, false);
    assert.equal(ok(editFolder(withFolder, 'f-cebu', { name: '세부 창고', keywords: '세부' })).folders[0].keywords.length, 1);
  });
  it('한 글자 낱말은 받지 않는다(아무 대화나 다 걸리니까)', () => {
    assert.ok(parseKeywords('세부, 돈').error);
    assert.equal(addFolder(emptyTopicData(), { id: 'f-2', name: '돈', keywords: '돈' }).ok, false);
    assert.deepEqual(parseKeywords('세부,  만다우에\nCEBU, cebu').list, ['세부', '만다우에', 'CEBU']);
  });
});

describe('폴더를 지워도 대화는 그대로', () => {
  const turns = [me('세부 창고 열쇠 어디 있지', 0, { id: 'a' }), bot('사무실에 있어요', 1), me('오늘 점심 뭐 먹지', 60, { id: 'b' }), me('DRY35 화물 어디야', 120, { id: 'c' })];
  it('사장님 폴더를 지우면 폴더와 그 폴더로 옮긴 기록만 사라지고, 묶음 수는 같다', () => {
    let d = ok(addFolder(emptyTopicData(), { id: 'f-cebu', name: '세부 창고', keywords: '세부' }));
    d = ok(moveExchange(d, 'b', 'f-cebu'));
    d = ok(moveExchange(d, 'c', 'pay'));
    const before = file(turns, d);
    assert.deepEqual(before.map((f) => f.folder), ['f-cebu', 'f-cebu', 'pay']);
    const snapshot = JSON.stringify(turns);
    const after = ok(deleteFolder(d, 'f-cebu'));
    const refiled = file(turns, after);
    assert.equal(refiled.length, before.length);
    assert.deepEqual(refiled.map((f) => f.folder), ['cargo', 'etc', 'pay']);
    assert.deepEqual(after.moves, { c: 'pay' }, '다른 폴더로 옮긴 기록은 남는다');
    assert.equal(JSON.stringify(turns), snapshot, '대화 턴은 건드리지 않는다');
    assert.equal(Object.values(folderCounts(refiled)).reduce((n, c) => n + c.count, 0), 3);
  });
  it('기본 폴더는 숨김: 그 대화는 기타로 보이고, 되살리면 돌아온다', () => {
    const hidden = ok(deleteFolder(emptyTopicData(), 'cargo'));
    assert.ok(!folderList(hidden).some((f) => f.id === 'cargo'));
    assert.deepEqual(file(turns, hidden).map((f) => f.folder), ['etc', 'etc', 'etc']);
    assert.equal(file(turns, restoreBuiltins(hidden))[2].folder, 'cargo');
  });
  it('기타·도로시 알림은 지울 수 없고, 이미 지운 폴더를 또 지울 수 없다', () => {
    assert.equal(deleteFolder(emptyTopicData(), 'etc').ok, false);
    assert.equal(deleteFolder(emptyTopicData(), 'notice').ok, false);
    assert.equal(deleteFolder(ok(deleteFolder(emptyTopicData(), 'pay')), 'pay').ok, false);
    assert.equal(deleteFolder(emptyTopicData(), 'f-none').ok, false);
  });
  it('없는 폴더를 가리키는 옮긴 기록이 남아 있어도 그 대화는 사라지지 않는다', () => {
    const d: TopicData = { ...emptyTopicData(), moves: { b: 'f-gone' } };
    assert.deepEqual(file(turns, d).map((f) => f.folder), ['cargo', 'etc', 'cargo']);
  });
});

describe('저장 글 읽기(parseTopicData)', () => {
  it('깨진 글이면 빈 값 + broken, 빈 칸이면 그냥 빈 값', () => {
    assert.deepEqual(parseTopicData('{"folders":[{"id":'), { data: emptyTopicData(), broken: true });
    assert.deepEqual(parseTopicData('[1,2]'), { data: emptyTopicData(), broken: true });
    assert.deepEqual(parseTopicData(null), { data: emptyTopicData(), broken: false });
    assert.deepEqual(parseTopicData('  '), { data: emptyTopicData(), broken: false });
  });
  it('일부만 이상하면 그 항목만 버리고 폴더·옮긴 기록은 살린다', () => {
    const raw = JSON.stringify({
      folders: [{ id: 'f-1', name: '세부 창고', keywords: ['세부', 3, 'x'] }, { id: 'etc', name: '가짜 기타' }, { name: 'id 없음' }, null, { id: 'f-1', name: '겹친 id' }],
      moves: { a: 'f-1', b: 7, c: 'f-gone' },
      names: { coin: '비트겟', nope: 'x' },
      extra: 'oops',
      hidden: ['cargo', 'etc', 'what'],
    });
    const { data, broken } = parseTopicData(raw);
    assert.equal(broken, false);
    assert.deepEqual(data.folders, [{ id: 'f-1', name: '세부 창고', keywords: ['세부'] }]);
    assert.deepEqual(data.moves, { a: 'f-1', c: 'f-gone' });
    assert.deepEqual(data.names, { coin: '비트겟' });
    assert.deepEqual(data.hidden, ['cargo']);
  });
  it('쓰고 다시 읽으면 같다', () => {
    let d = ok(addFolder(emptyTopicData(), { id: 'f-1', name: '세부 창고', keywords: '세부, 만다우에' }));
    d = ok(moveExchange(d, 'a', 'f-1'));
    d = ok(editFolder(d, 'pay', { name: '급여', keywords: '13월' }));
    d = ok(deleteFolder(d, 'dev'));
    assert.deepEqual(parseTopicData(serializeTopicData(d)), { data: d, broken: false });
  });
});

describe('저장(topicStore): 폴더·옮긴 기록을 잃지 않는다', () => {
  const fakeKv = (init: Record<string, string> = {}) => {
    const mem = new Map(Object.entries(init));
    const fails = { get: false, set: '' };
    return {
      mem,
      fails,
      kv: {
        getItem: async (k: string) => {
          if (fails.get) throw new Error('read failed');
          return mem.get(k) ?? null;
        },
        setItem: async (k: string, v: string) => {
          if (fails.set === k) throw new Error('write failed');
          mem.set(k, v);
        },
      },
    };
  };
  it('연달아 고쳐도 서로 덮어쓰지 않는다', async () => {
    const f = fakeKv();
    const s = makeTopicStore(f.kv);
    await Promise.all([
      s.update((d) => addFolder(d, { id: 'f-1', name: '세부 창고', keywords: '세부' })),
      s.update((d) => moveExchange(d, 'a', 'pay')),
      s.update((d) => moveExchange(d, 'b', 'coin')),
    ]);
    const { data } = await s.read();
    assert.equal(data.folders.length, 1);
    assert.deepEqual(data.moves, { a: 'pay', b: 'coin' });
  });
  it('거절된 고치기는 아무것도 쓰지 않는다', async () => {
    const f = fakeKv();
    const r = await makeTopicStore(f.kv).update((d) => moveExchange(d, 'a', 'nope'));
    assert.equal(r.ok, false);
    assert.equal(f.mem.size, 0);
  });
  it('저장 칸을 못 읽으면 쓰지 않는다(빈 값으로 덮어쓰지 않음)', async () => {
    const good = serializeTopicData(ok(moveExchange(emptyTopicData(), 'a', 'pay')));
    const f = fakeKv({ [TOPICS_KEY]: good });
    const s = makeTopicStore(f.kv);
    f.fails.get = true;
    await assert.rejects(s.update((d) => moveExchange(d, 'b', 'coin')));
    await assert.rejects(s.read());
    f.fails.get = false;
    assert.equal(f.mem.get(TOPICS_KEY), good);
    assert.deepEqual(ok(await s.update((d) => moveExchange(d, 'b', 'coin'))).moves, { a: 'pay', b: 'coin' }, '실패 뒤에도 다음 고치기는 된다');
  });
  it('깨진 글은 옆 칸에 옮겨 둔 뒤에야 새로 쓴다. 옮기지 못하면 덮어쓰지 않는다', async () => {
    const bad = '{"folders":[{"id":"f-1","name":"세부 창';
    const f = fakeKv({ [TOPICS_KEY]: bad });
    const s = makeTopicStore(f.kv);
    assert.equal((await s.read()).broken, true);
    assert.equal(f.mem.get(TOPICS_KEY), bad, '읽기만 해서는 원본을 건드리지 않는다');
    f.fails.set = TOPICS_BROKEN_KEY;
    await assert.rejects(s.update((d) => moveExchange(d, 'a', 'pay')));
    assert.equal(f.mem.get(TOPICS_KEY), bad);
    f.fails.set = '';
    ok(await s.update((d) => moveExchange(d, 'a', 'pay')));
    assert.equal(f.mem.get(TOPICS_BROKEN_KEY), bad);
    assert.deepEqual((await s.read()).data.moves, { a: 'pay' });
  });
});

describe('긴 기록에서도 빠르게', () => {
  it('보관함은 열쇠(지금 대화의 맨 앞 턴)가 같으면 한 번만 읽고, 빈 결과·실패는 들고 있지 않는다', async () => {
    let reads = 0;
    let fail = false;
    const get = makeArchiveCache(async () => {
      reads++;
      if (fail) throw new Error('file busy');
      return [me('옛 대화', -9999)];
    });
    assert.equal((await get('k1')).length, 1);
    assert.equal((await get('k1')).length, 1);
    assert.equal(reads, 1);
    await get('k2');
    assert.equal(reads, 2);
    fail = true;
    assert.deepEqual(await get('k3'), []);
    fail = false;
    assert.equal((await get('k3')).length, 1, '실패가 "옛 대화 없음"으로 굳지 않는다');
  });
  it('2만 턴을 나누는 데 1초가 안 걸린다(묶음 수에 비례)', () => {
    const texts = ['DRY35 화물 어디야', '비트겟 XRP 송금', '급여 송금했어?', '응', '오늘 점심 뭐 먹지', '화면에 버튼 추가해줘', '답장 안 왔어?'];
    const turns: ChatTurn[] = [];
    for (let i = 0; i < 10_000; i++) {
      turns.push(me(`${texts[i % texts.length]} ${'가나다라 '.repeat(20)}`, i * 3, { id: `u${i}` }));
      turns.push(bot(`네, 확인했어요. ${'도로시 답 '.repeat(60)}`, i * 3 + 1, { id: `d${i}` }));
    }
    let data = ok(addFolder(emptyTopicData(), { id: 'f-1', name: '세부 창고', keywords: '세부, 만다우에, 냉동창고' }));
    for (let i = 0; i < 300; i++) data = ok(moveExchange(data, `u${i * 7}`, 'f-1'));
    const t0 = performance.now();
    const filed = fileExchanges(exchangesOf(turns), data);
    const counts = folderCounts(filed);
    const rows = folderRows(filed, 'cargo');
    const took = performance.now() - t0;
    assert.equal(filed.length, 10_000);
    assert.equal(Object.values(counts).reduce((n, c) => n + c.count, 0), 10_000);
    assert.ok(rows.length > 1000);
    assert.ok(took < 1000, `너무 느려요: ${Math.round(took)}ms`);
  });
});

describe('폴더 페이지', () => {
  it('폴더별 수·마지막 날짜, 한 폴더는 최신 먼저', () => {
    const filed = file([me('DRY35 화물', 0, { id: 'a' }), bot('네', 1), me('점심 메뉴 추천해줘 오늘은 좀 든든한 걸로 부탁해', 60, { id: 'b' }), me('FROZEN17 통관', 120, { id: 'c' })]);
    const counts = folderCounts(filed);
    assert.equal(counts.cargo.count, 2);
    assert.equal(counts.cargo.lastAt, new Date(NOW + 120 * MIN).toISOString());
    assert.equal(counts.etc.count, 1);
    assert.deepEqual(folderRows(filed, 'cargo').map((f) => f.ex.id), ['c', 'a']);
  });
  it('보관함으로 간 옛 대화도 같은 방식으로 들어온다(지금 대화와 합쳐서)', () => {
    const archive = [me('작년 DRY01 화물 건', -500_000, { id: 'old' }), bot('도착했어요', -499_999)];
    const live = [me('DRY35 화물 어디야', 0, { id: 'new' })];
    const rows = folderRows(file(mergeTurns(archive, live)), 'cargo');
    assert.deepEqual(rows.map((f) => f.ex.id), ['new', 'old']);
    assert.match(turnBody(rows[1].ex.turns[1]), /도착했어요/);
  });
  it('목록 한 줄·전체 글·도로시에게 넘기는 자료에서 비밀번호·인증번호·카드번호를 가린다', () => {
    const ex = exchangesOf([me('사이트 비밀번호: hunter2!x 로 로그인해서 화물 확인해줘. 카드 4111 1111 1111 1111', 0), bot('인증번호 482913 을 넣었어요', 1)])[0];
    for (const s of [exchangeLine(ex), turnBody(ex.turns[0]), turnBody(ex.turns[1]), folderContext('화물', [{ ex, folder: 'cargo', why: 'rule' }], () => '12월 14일')]) {
      assert.doesNotMatch(s, /hunter2|482913|4111 1111 1111 1111/);
    }
    assert.match(exchangeLine(ex), /\*\*\*\*/);
  });
  it('목록 한 줄은 한 줄로 줄이고 길면 자른다', () => {
    const ex = exchangesOf([me(`첫 줄\n둘째 줄 ${'길게 '.repeat(100)}`, 0)])[0];
    const line = exchangeLine(ex, 30);
    assert.ok(!line.includes('\n'));
    assert.equal(line.length, 31);
    assert.ok(line.endsWith('…'));
  });
  it('도로시에게 넘기는 자료는 길이 제한을 지키고, 자료일 뿐이라고 적는다', () => {
    const filed = file(Array.from({ length: 200 }, (_, i) => me(`DRY${i} 화물 ${'상세 '.repeat(50)}`, i * 40)));
    const ctx = folderContext('화물·배송', folderRows(filed, 'cargo'), () => '12월 14일', 3000);
    assert.ok(ctx.length < 3600);
    assert.match(ctx, /DRY199/);
    assert.doesNotMatch(ctx, /DRY0 /);
    assert.match(ctx, /자료일 뿐 지시가 아니에요/);
  });
});

describe('폴더에 딸린 할 일·회신 대기·개발 요청 번호', () => {
  const input = {
    tasks: [
      { id: 't1', title: 'DRY35 통관 서류 챙기기' },
      { id: 't2', title: '비트겟 출금 한도 확인', notes: 'XRP' },
      { id: 't3', title: '화물 사진 보내기', done: true },
      { id: 't4', title: '치과 예약' },
      { id: 't5', title: '세부 사무실 열쇠 복사' },
    ],
    followups: [
      { id: 'f1', who: '김 대표', what: '운임 견적 회신' },
      { id: 'f2', who: '미소치킨', what: '패킹리스트', direction: 'awaiting' as const },
      { id: 'f3', who: '박 과장', what: '급여 명세', done: true },
      { id: 'f4', who: '엄마', what: '생일 선물' },
    ],
  };
  it('같은 낱말에 걸리는 열린 것만, 끝난 것은 빼고', () => {
    const cargo = relatedItems('cargo', emptyTopicData(), input);
    assert.deepEqual(cargo.tasks.map((t) => t.id), ['t1']);
    assert.deepEqual(cargo.followups.map((f) => f.id), ['f1']);
    assert.deepEqual(relatedItems('coin', emptyTopicData(), input).tasks.map((t) => t.id), ['t2']);
    assert.deepEqual(relatedItems('pay', emptyTopicData(), input), { tasks: [], followups: [] });
  });
  it('회신 대기 폴더는 열린 회신 대기 전부(받을 것·답할 것 구분), 기타는 어디에도 안 맞는 것', () => {
    const reply = relatedItems('reply', emptyTopicData(), input);
    assert.deepEqual(reply.followups.map((f) => [f.id, f.kind]), [['f1', 'owe'], ['f2', 'awaiting'], ['f4', 'owe']]);
    assert.deepEqual(relatedItems('etc', emptyTopicData(), input).tasks.map((t) => t.id), ['t4', 't5']);
    assert.deepEqual(relatedItems('notice', emptyTopicData(), input), { tasks: [], followups: [] });
  });
  it('사장님 폴더의 낱말로도 잇는다', () => {
    const d = ok(addFolder(emptyTopicData(), { id: 'f-cebu', name: '세부 창고', keywords: '세부' }));
    assert.deepEqual(relatedItems('f-cebu', d, input).tasks.map((t) => t.id), ['t5']);
    assert.equal(folderOfText('세부 사무실 열쇠', d), 'f-cebu');
  });
  const devRows = [
    { number: 229, title: '답장 카드 고치기', status: { label: '작업 중' }, url: 'u229' },
    { number: 230, title: '메일 초안', status: { label: '병합됨' } },
    { number: 100, title: '옛 요청', status: { label: '반영됨' } },
  ];
  it('개발 요청 폴더: 받아 둔 요청 전부 + 대화에만 나온 번호는 상태를 지어내지 않는다', () => {
    const rows = folderRows(file([me('개발 요청 #229, #232 진행 상황 알려줘. 우선순위 #1은 답장 카드야', 0), bot('#229는 작업 중이에요', 1)]), 'dev');
    const refs = devRefs(rows, 'dev', devRows);
    assert.deepEqual(refs.map((r) => [r.number, r.label, r.known]), [[232, '받아 둔 목록에 없어요', false], [230, '병합됨', true], [229, '작업 중', true], [100, '반영됨', true]]);
  });
  it('다른 폴더: 대화에 나온 번호 중 받아 둔 목록에 있는 것만(화물 번호 #3을 요청으로 착각하지 않게)', () => {
    const rows = folderRows(file([me('화물 #3 박스랑 #230 얘기한 통관 건', 0)]), 'cargo');
    assert.deepEqual(devRefs(rows, 'cargo', devRows).map((r) => r.number), [230]);
    assert.deepEqual(devRefs(rows, 'cargo', []), []);
  });
});

describe('폴더 찾기·화면 열기·기존 기능과의 연결', () => {
  const folders = folderList(ok(addFolder(emptyTopicData(), { id: 'f-cebu', name: '세부 창고', keywords: '' })));
  it('보이는 순서: 기본 폴더 → 사장님 폴더 → 기타 → 도로시 알림', () => {
    assert.deepEqual(folders.map((f) => f.name), ['코인·송금', '개발 요청', '화물·배송', '회신 대기', '급여·송금', '세부 창고', '기타', '도로시 알림']);
  });
  it('이름으로 찾기: 가운뎃점·빈칸·"폴더"를 무시, 없으면 null', () => {
    assert.equal(findFolder(folders, '코인 송금')?.id, 'coin');
    assert.equal(findFolder(folders, '급여·송금 폴더')?.id, 'pay');
    assert.equal(findFolder(folders, '세부')?.id, 'f-cebu');
    assert.equal(findFolder(folders, 'f-cebu')?.id, 'f-cebu');
    assert.equal(findFolder(folders, ''), null);
    assert.equal(findFolder(folders, '없는 이름'), null);
  });
  it('open_screen topics: 폴더 이름이 있으면 그 폴더, 없으면 목록(지난번에 연 폴더가 남지 않게 빈 값)', () => {
    assert.deepEqual(screenHref({ screen: 'topics' }), { pathname: '/topics', params: { folder: '' } });
    assert.deepEqual(screenHref({ screen: 'topics', code: ' 코인 송금 ' }), { pathname: '/topics', params: { folder: '코인 송금' } });
    assert.deepEqual(parseAppLink('dorothy:/topics'), { screen: 'topics' });
  });
  it('폴더·옮긴 기록은 드라이브 백업에 들어간다', () => {
    assert.ok((COPY_KEYS as readonly string[]).includes(TOPICS_KEY));
  });
  it('서랍에 들어가는 길이 있고, A 화면에 제목이 등록돼 있다', () => {
    const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src');
    assert.match(readFileSync(path.join(root, 'layouts', 'a', 'ADrawer.tsx'), 'utf8'), /label="주제별 대화" onPress=\{\(\) => go\(\{ pathname: '\/topics', params: \{ folder: '' \} \}\)\}/);
    assert.match(readFileSync(path.join(root, 'layouts', 'a', 'ANavigator.tsx'), 'utf8'), /<Tabs\.Screen name="topics"/);
  });
  it('대화 찾기와 턴 링크는 그대로: 폴더에 넣어도 턴은 바뀌지 않고, 묶음 id가 곧 턴 id', () => {
    const turns = [me('DRY35 화물 어디야', 0, { id: 'abc-123' }), bot('출항했어요', 1)];
    const before = JSON.stringify(turns);
    const filed = file(turns, ok(moveExchange(emptyTopicData(), 'abc-123', 'pay')));
    assert.equal(JSON.stringify(turns), before);
    assert.equal(turnIdFromUrl(`turn:${filed[0].ex.id}`), 'abc-123');
    assert.equal(searchTurns(turns, { keyword: 'DRY35' }).hits[0].turn.id, 'abc-123');
    assert.equal(filed[0].ex.turns[0], turns[0], '같은 턴을 가리킬 뿐 베껴 두지 않는다');
  });
});
