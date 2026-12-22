import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  type BrainMap,
  expandWord,
  frontList,
  isMapTarget,
  joinMap,
  keepWords,
  mapChanges,
  mapPage,
  pagesNeedingWords,
  parseWords,
  searchMap,
  splitMap,
} from '../src/lib/brainMap';

const PAGE_SEA = `---
type: 단가
updated: 2026-11-02
tags: [운임]
---
# 해운 한국-마닐라
## 드라이
- 드라이 ₩200,000/CBM
## 냉동
- 냉동은 별도 견적
`;

const PAGE_EOMUK = `# 어묵 원가
- 입구상품이라 운임 예외
- 현지 ₱매입
`;

function makeMap(): BrainMap {
  return {
    rootId: 'r',
    builtAt: 1,
    pages: {
      'wiki/단가/해운-한국-마닐라.md': mapPage('wiki/단가/해운-한국-마닐라.md', 'a', 't1', PAGE_SEA),
      'wiki/단가/어묵.md': mapPage('wiki/단가/어묵.md', 'b', 't1', PAGE_EOMUK),
      'wiki/교훈/드라이-운임.md': mapPage('wiki/교훈/드라이-운임.md', 'c', 't1', '# 드라이 운임\n- 드라이는 CBM 기준\n'),
    },
  };
}

test('mapPage: 앞 속성은 빼고 제목·소제목을 뽑는다', () => {
  const p = mapPage('wiki/단가/해운-한국-마닐라.md', 'a', 't1', PAGE_SEA);
  assert.equal(p.title, '해운 한국-마닐라');
  assert.deepEqual(p.headings, ['해운 한국-마닐라', '드라이', '냉동']);
  assert.ok(!p.text.includes('updated:'));
  assert.ok(p.text.includes('₩200,000/CBM'));
});

test('mapPage: 제목이 없으면 파일 이름', () => {
  assert.equal(mapPage('wiki/거래처/다래정.md', 'x', '', '- 세부 거래처').title, '다래정');
});

test('isMapTarget: wiki .md 만, log.md·raw 는 뺀다', () => {
  assert.equal(isMapTarget('wiki/단가/어묵.md'), true);
  assert.equal(isMapTarget('wiki/log.md'), false);
  assert.equal(isMapTarget('raw/카톡.txt'), false);
  assert.equal(isMapTarget('CLAUDE.md'), false);
});

test('mapChanges: 수정 시각이 바뀐 것·새것만 다시 읽고, 없어진 것은 지운다', () => {
  const map = makeMap();
  const { stale, removed } = mapChanges(map, [
    { path: 'wiki/단가/해운-한국-마닐라.md', id: 'a', modifiedTime: 't1' }, // 그대로
    { path: 'wiki/단가/어묵.md', id: 'b', modifiedTime: 't2' }, // 고쳐짐
    { path: 'wiki/거래처/새거래처.md', id: 'd', modifiedTime: 't1' }, // 새것
    { path: 'wiki/log.md', id: 'l', modifiedTime: 't9' }, // 대상 아님
  ]);
  assert.deepEqual(stale.map((f) => f.path).sort(), ['wiki/거래처/새거래처.md', 'wiki/단가/어묵.md']);
  assert.deepEqual(removed, ['wiki/교훈/드라이-운임.md']);
});

test('mapChanges: 지도가 없으면 전부 읽는다', () => {
  const { stale } = mapChanges(null, [{ path: 'wiki/a.md', id: '1', modifiedTime: 't' }]);
  assert.equal(stale.length, 1);
});

test('searchMap: 본문 낱말로 찾고 맞는 줄을 준다', () => {
  const hits = searchMap(makeMap(), ['냉동']);
  assert.equal(hits[0].path, 'wiki/단가/해운-한국-마닐라.md');
  assert.ok(hits[0].lines.some((l) => l.includes('냉동')));
});

test('searchMap: 띄어쓰기가 달라도 찾는다', () => {
  assert.equal(searchMap(makeMap(), ['어묵원가'])[0]?.path, 'wiki/단가/어묵.md');
});

test('searchMap: 같은 점수면 교훈이 먼저, 이름·제목에 맞으면 더 위', () => {
  const hits = searchMap(makeMap(), ['드라이']);
  assert.deepEqual(
    hits.map((h) => h.path),
    ['wiki/교훈/드라이-운임.md', 'wiki/단가/해운-한국-마닐라.md'],
  );
});

test('searchMap: 모든 낱말이 맞는 페이지가 없으면 일부 맞는 것을 준다', () => {
  const hits = searchMap(makeMap(), ['어묵', '없는말']);
  assert.equal(hits[0].path, 'wiki/단가/어묵.md');
  assert.equal(hits[0].matched, 1);
});

test('searchMap: 아무것도 없으면 빈 배열', () => {
  assert.deepEqual(searchMap(makeMap(), ['컨테이너수익']), []);
  assert.deepEqual(searchMap(makeMap(), []), []);
});

const BAGGAGE = `---
type: 운송
tags: [항공, 수하물]
aliases: [위탁 수하물, 체크인 짐]
---
# 위탁 수하물 크기·무게 제한
- 가로+세로+높이 합 203cm 이하
- 1개당 32kg 이하
`;

test('frontList: [a, b] 한 줄과 - 목록 둘 다', () => {
  assert.deepEqual(frontList('aliases: [포유, "AERO K"]\ntype: x', 'aliases'), ['포유', 'AERO K']);
  assert.deepEqual(frontList('tags:\n  - 항공\n  - #COB\ntype: x', 'tags'), ['항공', 'COB']);
  assert.deepEqual(frontList('type: x', 'aliases'), []);
});

test('mapPage: aliases·tags 를 다른 이름으로 남긴다', () => {
  const p = mapPage('wiki/운송/위탁-수하물-제한.md', 'z', 't', BAGGAGE);
  assert.deepEqual(p.aliases, ['위탁 수하물', '체크인 짐', '항공', '수하물']);
  assert.ok(!p.text.includes('aliases'));
});

test('searchMap: 페이지 다른 이름(aliases)으로 찾는다', () => {
  const map = makeMap();
  map.pages['wiki/운송/위탁-수하물-제한.md'] = mapPage('wiki/운송/위탁-수하물-제한.md', 'z', 't', BAGGAGE);
  assert.equal(searchMap(map, ['체크인'])[0]?.path, 'wiki/운송/위탁-수하물-제한.md');
});

test('searchMap: 비슷한 말 묶음으로 찾는다 — "짐 중량" → 수하물·무게 페이지', () => {
  const map = makeMap();
  map.pages['wiki/운송/위탁-수하물-제한.md'] = mapPage('wiki/운송/위탁-수하물-제한.md', 'z', 't', '# 위탁 수하물 크기·무게 제한\n- 1개당 32kg 이하\n');
  const hits = searchMap(map, ['짐', '중량']);
  assert.equal(hits[0]?.path, 'wiki/운송/위탁-수하물-제한.md');
  assert.equal(hits[0].matched, 2);
  assert.ok(hits[0].lines.some((l) => l.includes('무게') || l.includes('kg')));
});

test('searchMap: 그대로 맞는 페이지가 비슷한 말로 맞는 페이지보다 위', () => {
  const map = makeMap();
  map.pages['wiki/a.md'] = mapPage('wiki/a.md', '1', 't', '# 가격표\n- 가격 정리');
  const hits = searchMap(map, ['가격']);
  assert.equal(hits[0].path, 'wiki/a.md');
});

test('searchMap: AI 낱말(words)로 찾는다', () => {
  const map = makeMap();
  map.pages['wiki/단가/어묵.md'] = { ...map.pages['wiki/단가/어묵.md'], words: ['kamaboko', '부산어묵'] };
  assert.equal(searchMap(map, ['kamaboko'])[0]?.path, 'wiki/단가/어묵.md');
});

test('expandWord: 묶음에 있으면 비슷한 말, 없으면 그 말만', () => {
  assert.ok(expandWord('짐').includes('수하물'));
  assert.deepEqual(expandWord('다래정'), ['다래정']);
});

test('keepWords·pagesNeedingWords: 바뀐 페이지는 옛 낱말을 쓰되 다시 만들 대상', () => {
  const old = { ...mapPage('wiki/a.md', '1', 't1', '# A'), words: ['x'], wordsFor: 't1' };
  const next = keepWords(mapPage('wiki/a.md', '1', 't2', '# A2'), old);
  assert.deepEqual(next.words, ['x']);
  const map: BrainMap = { rootId: 'r', builtAt: 0, pages: { 'wiki/a.md': next, 'wiki/b.md': { ...mapPage('wiki/b.md', '2', 't', '# B'), words: ['y'], wordsFor: 't' } } };
  assert.deepEqual(pagesNeedingWords(map).map((p) => p.path), ['wiki/a.md']);
});

test('parseWords: 모르는 경로·이상한 값은 버린다', () => {
  const raw = '답: {"wiki/a.md": ["짐", "짐", 3, "baggage"], "wiki/모름.md": ["x"], "wiki/b.md": "틀림"}';
  assert.deepEqual(parseWords(raw, ['wiki/a.md', 'wiki/b.md']), { 'wiki/a.md': ['짐', 'baggage'] });
  assert.deepEqual(parseWords('없음', ['wiki/a.md']), {});
});

test('splitMap·joinMap: 나눠 저장했다 다시 합치면 같다, 묶음이 빠지면 null', () => {
  const map = { ...makeMap(), v: 2 };
  const { head, parts } = splitMap(map, 300);
  assert.ok(parts.length >= 2);
  assert.deepEqual(joinMap(head, parts), map);
  assert.equal(joinMap(head, parts.slice(1)), null);
  assert.equal(joinMap(head, [null, ...parts.slice(1)]), null);
});
