// 비서 팀 도트 캐릭터: 11명(팀 10 + 팀장) × 기분 3가지가 모두 16×16이고, 모든 칸이 아는 색이며, 모자로 서로 구분된다.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { TEAM } from '../src/lib/team';
import { LEADER_LOOK, TEAM_LOOK, type Mood } from '../src/lib/teamLook';
import { MOOD_MARK, teamSpriteColors, teamSpriteRows, teamSpriteRuns, type SpriteId } from '../src/lib/teamSprite';

const IDS: SpriteId[] = [...TEAM.map((m) => m.id), 'leader'];
const MOODS: Mood[] = ['working', 'waiting', 'idle'];
const colorOf = (id: SpriteId) => (id === 'leader' ? LEADER_LOOK.color : TEAM_LOOK[id].color);

test('모두 16×16, 빈칸 말고는 다 색이 정해진 글자', () => {
  for (const id of IDS) {
    const pal = teamSpriteColors(id, colorOf(id));
    for (const mood of MOODS) {
      const rows = teamSpriteRows(id, mood);
      assert.equal(rows.length, 16, `${id}/${mood}`);
      rows.forEach((r, y) => {
        assert.equal(r.length, 16, `${id}/${mood} 줄 ${y}: ${r}`);
        for (const ch of r) assert.ok(ch === '.' || pal[ch], `${id}/${mood} 줄 ${y}: 모르는 글자 '${ch}'`);
      });
      assert.ok(teamSpriteRuns(id, colorOf(id), mood).length > 20, `${id}/${mood}`);
    }
  }
});

test('모자(0~3줄)가 모두 달라서 색이 같아도 누군지 보임', () => {
  const hats = IDS.map((id) => teamSpriteRows(id, 'idle').slice(0, 4).join('/'));
  assert.equal(new Set(hats).size, IDS.length);
});

test('기분마다 얼굴이 다르고, 몸 색은 팀 색', () => {
  const faces = MOODS.map((m) => teamSpriteRows('logistics', m).slice(5, 12).join('/'));
  assert.equal(new Set(faces).size, 3);
  assert.equal(teamSpriteColors('finance', '#F2B233').b, '#F2B233');
  assert.deepEqual(MOOD_MARK, { working: '♪', waiting: '!', idle: 'z' });
});
