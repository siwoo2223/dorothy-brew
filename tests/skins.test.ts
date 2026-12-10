// 화면 스타일(스킨)·도트 캐릭터: 색표 고르기, 반쪽 그림 뒤집기, 같은 색 칸 묶기, 저장값 읽기. 순수 함수.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { DEFAULT_SKIN_PREF, isSleepyHour, MASCOT_IDS, moodForReply, parseSkinPref, SKIN_IDS, spriteColors, spriteRows, spriteRuns, spriteSvg, themeFor, type Mood } from '../src/lib/skins';

const MOODS: Mood[] = ['idle', 'think', 'happy', 'oops', 'sleepy'];

test('캐릭터는 모두 16×16이고, 쓰인 글자마다 색이 있다', () => {
  for (const m of MASCOT_IDS) {
    if (m === 'none') continue;
    for (const mood of MOODS) {
      const rows = spriteRows(m, mood);
      assert.equal(rows.length, 16, `${m}/${mood}`);
      rows.forEach((r) => assert.equal(r.length, 16, `${m}/${mood}: ${r}`));
      for (const skin of SKIN_IDS) {
        const pal = spriteColors(m, skin);
        for (const ch of rows.join('')) if (ch !== '.') assert.ok(pal[ch], `${m}/${mood}/${skin}: '${ch}' 색 없음`);
      }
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
  assert.deepEqual(parseSkinPref(JSON.stringify({ skin: 'green', mascot: 'cat', typing: false, sound: false })), { skin: 'green', mascot: 'cat', typing: false, sound: false });
});

test('저장값 읽기: 예전 버전(글자·소리 칸 없음)은 둘 다 켜짐, 이상한 값도 켜짐', () => {
  assert.deepEqual(parseSkinPref(JSON.stringify({ skin: 'green', mascot: 'cat' })), { skin: 'green', mascot: 'cat', typing: true, sound: true });
  assert.deepEqual(parseSkinPref(JSON.stringify({ skin: 'green', mascot: 'cat', typing: 'no', sound: 0 })), { skin: 'green', mascot: 'cat', typing: true, sound: true });
});

test('표정: 기본이 아닌 표정은 얼굴 줄이 실제로 달라지고, 몸·머리는 그대로', () => {
  for (const m of MASCOT_IDS) {
    if (m === 'none') continue;
    const base = spriteRows(m);
    for (const mood of MOODS.filter((x) => x !== 'idle')) {
      const rows = spriteRows(m, mood);
      assert.notDeepEqual(rows, base, `${m}/${mood} 표정이 기본과 같음`);
      assert.deepEqual(rows.slice(0, 7), base.slice(0, 7), `${m}/${mood} 머리가 바뀜`);
      assert.deepEqual(rows.slice(12), base.slice(12), `${m}/${mood} 몸이 바뀜`);
    }
  }
});

test('표정 고르기: 오류는 앗, 끝냈다는 말은 해냈어요, 밤 0~5시는 졸림', () => {
  assert.equal(moodForReply('⚠️ 인터넷이 끊겼어요'), 'oops');
  assert.equal(moodForReply('✅ 할 일 등록했어요'), 'happy');
  assert.equal(moodForReply('김 대표님께 보냈어요.'), 'happy');
  assert.equal(moodForReply('오늘 날씨는 맑아요'), 'idle');
  assert.equal(moodForReply(undefined as unknown as string), 'idle');
  assert.equal(isSleepyHour(2), true);
  assert.equal(isSleepyHour(6), false);
  assert.equal(isSleepyHour(23), false);
});

test('위젯용 SVG: 16×16 화면에 칸마다 사각형', () => {
  const svg = spriteSvg('girl', 'rpg', 'happy');
  assert.match(svg, /^<svg [^>]*viewBox="0 0 16 16"/);
  assert.equal((svg.match(/<rect /g) ?? []).length, spriteRuns(spriteRows('girl', 'happy'), spriteColors('girl', 'rpg')).length);
});

test('저장값 읽기: 아는 칸만 살린다(없어진 스킨·모르는 캐릭터는 그 칸만 기본값)', () => {
  assert.deepEqual(parseSkinPref(JSON.stringify({ skin: 'pastel', mascot: 'dragon' })), { ...DEFAULT_SKIN_PREF, skin: 'pastel' });
  assert.deepEqual(parseSkinPref(JSON.stringify({ skin: 'neon', mascot: 'bot' })), { ...DEFAULT_SKIN_PREF, mascot: 'bot' });
  assert.deepEqual(parseSkinPref('"rpg"'), DEFAULT_SKIN_PREF);
});
