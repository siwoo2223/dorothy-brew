import assert from 'node:assert/strict';
import { test } from 'node:test';

import { type BrainMap, isMapTarget, mapChanges, mapPage, searchMap } from '../src/lib/brainMap';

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
