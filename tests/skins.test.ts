// 화면 스타일(스킨)·도트 캐릭터: 색표 고르기, 반쪽 그림 뒤집기, 같은 색 칸 묶기, 저장값 읽기. 순수 함수.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { DEFAULT_SKIN_PREF, MASCOT_IDS, parseSkinPref, SKIN_IDS, spriteColors, spriteRows, spriteRuns, themeFor } from '../src/lib/skins';

test('캐릭터는 모두 16×16이고, 쓰인 글자마다 색이 있다', () => {
  for (const m of MASCOT_IDS) {
    if (m === 'none') continue;
    const rows = spriteRows(m);
    assert.equal(rows.length, 16, m);
    rows.forEach((r) => assert.equal(r.length, 16, `${m}: ${r}`));
    for (const skin of SKIN_IDS) {
      const pal = spriteColors(m, skin);
      for (const ch of rows.join('')) if (ch !== '.') assert.ok(pal[ch], `${m}/${skin}: '${ch}' 색 없음`);
    }
  }
});

test('반쪽 줄은 거울처럼 뒤집어 붙는다', () => {
  const row = spriteRows('girl')[0];
  assert.equal(row, [...row].reverse().join(''));
});

test('같은 색 칸은 한 막대로 묶이고, 칸 수는 그대로', () => {
  const runs = spriteRuns(['.aab', 'bb..'], { a: '#111', b: '#222' });
  assert.deepEqual(runs, [
    { x: 1, y: 0, w: 2, color: '#111' },
    { x: 3, y: 0, w: 1, color: '#222' },
    { x: 0, y: 1, w: 2, color: '#222' },
  ]);
  const rows = spriteRows('cat');
  const pal = spriteColors('cat', 'rpg');
  const cells = rows.join('').split('').filter((c) => c !== '.').length;
  assert.equal(spriteRuns(rows, pal).reduce((n, r) => n + r.w, 0), cells);
});

test('스킨 색표: RPG는 늘 어둡고 도트, 크림은 시스템 밝기를 따르고, 기본은 도트가 아님', () => {
  assert.equal(themeFor('rpg', false).dark, true);
  assert.equal(themeFor('rpg', false), themeFor('rpg', true));
  assert.equal(themeFor('cream', true).dark, true);
  assert.equal(themeFor('cream', false).pixel, true);
  assert.equal(themeFor('classic', false).pixel, false);
  assert.equal(themeFor('classic', false).font, undefined);
});

test('저장값 읽기: 처음(null)·깨진 값은 기본값', () => {
  assert.deepEqual(parseSkinPref(null), DEFAULT_SKIN_PREF);
  assert.deepEqual(parseSkinPref('{oops'), DEFAULT_SKIN_PREF);
  assert.deepEqual(parseSkinPref(JSON.stringify({ skin: 'green', mascot: 'cat' })), { skin: 'green', mascot: 'cat' });
});

test('저장값 읽기: 아는 칸만 살린다(없어진 스킨·모르는 캐릭터는 그 칸만 기본값)', () => {
  assert.deepEqual(parseSkinPref(JSON.stringify({ skin: 'pastel', mascot: 'dragon' })), { skin: 'pastel', mascot: DEFAULT_SKIN_PREF.mascot });
  assert.deepEqual(parseSkinPref(JSON.stringify({ skin: 'neon', mascot: 'bot' })), { skin: DEFAULT_SKIN_PREF.skin, mascot: 'bot' });
  assert.deepEqual(parseSkinPref('"rpg"'), DEFAULT_SKIN_PREF);
});
