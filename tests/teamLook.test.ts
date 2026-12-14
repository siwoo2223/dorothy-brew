// 비서 팀 캐릭터 데이터: 11팀 모두 모습·할 수 있는 것·시키는 말이 있고, 시키는 말은 그 팀 이름으로 시작(누르면 그 팀에 맡겨지게).
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { TEAM } from '../src/lib/team';
import { bubbleText, inkOf, moodCounts, moodOf, shade, TEAM_LOOK } from '../src/lib/teamLook';

test('11팀 모두 색·이름·할 수 있는 것·시키는 말', () => {
  for (const m of TEAM) {
    const look = TEAM_LOOK[m.id];
    assert.ok(look, m.id);
    assert.match(look.color, /^#[0-9A-F]{6}$/i, m.id);
    assert.match(look.soft, /^#[0-9A-F]{6}$/i, m.id);
    assert.ok(look.nickname && look.intro, m.id);
    assert.ok(look.can.length >= 3, m.id);
    assert.ok(look.ask.length >= 2, m.id);
    for (const q of look.ask) assert.ok(q.startsWith(`${m.name},`), `${m.id}: ${q}`);
  }
  assert.equal(new Set(Object.values(TEAM_LOOK).map((l) => l.nickname)).size, TEAM.length); // 이름 안 겹침
});

test('기분·말풍선·요약', () => {
  assert.equal(moodOf('active'), 'working');
  assert.equal(moodOf('waiting'), 'waiting');
  assert.equal(moodOf('idle'), 'idle');
  assert.equal(bubbleText({ status: 'active', items: [], autos: [{ id: 'a', name: 'x', on: true }] }), '일하는 중! ✨');
  assert.equal(bubbleText({ status: 'active', items: [], autos: [] }), '방금 보고했어요');
  assert.equal(bubbleText({ status: 'waiting', items: [{ id: '1', text: 'a', kind: 'task' }, { id: '2', text: 'b', kind: 'owe' }], autos: [] }), '할 일 2개 있어요');
  assert.equal(bubbleText({ status: 'idle', items: [], autos: [] }), '쿨쿨… 💤');
  assert.deepEqual(moodCounts([{ status: 'active' }, { status: 'idle' }, { status: 'idle' }]), { working: 1, waiting: 0, idle: 2 });
});

// 흰 바탕 대비(WCAG): 4.5 이상이면 작은 글자도 읽힘.
const lum = (hex: string) => {
  const n = parseInt(hex.slice(1), 16);
  const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
};
const onWhite = (hex: string) => 1.05 / (lum(hex) + 0.05);

test('팀 색 글자(보내기 ›)는 흰 바탕에서 읽힐 만큼 진함', () => {
  assert.equal(shade('#808080', 0), '#808080');
  assert.equal(shade('#000000', 1), '#ffffff');
  assert.ok(onWhite(TEAM_LOOK.finance.color) < 4.5); // 노랑 몸 색 그대로는 안 읽힘
  for (const [id, look] of Object.entries(TEAM_LOOK)) assert.ok(onWhite(inkOf(look.color)) >= 4.5, `${id}: ${inkOf(look.color)}`);
});
