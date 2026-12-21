import assert from 'node:assert/strict';
import { test } from 'node:test';

import { ALL_ROOM, roomLabel, validRoomId } from '../src/lib/rooms';
import { TEAM } from '../src/lib/team';
import { joinAnswers, MAX_PICKS, memberTask, moderatorInput, moderatorSystem, parseModeration } from '../src/lib/teamModerator';

test('전체 팀방은 쓸 수 있는 방이고 이름이 보인다', () => {
  assert.equal(validRoomId(ALL_ROOM), true);
  assert.equal(roomLabel(ALL_ROOM), '👥 전체 팀방');
});

test('사회자 지시에 모든 팀 id가 들어간다', () => {
  const sys = moderatorSystem();
  for (const m of TEAM) assert.ok(sys.includes(`- ${m.id}:`), m.id);
});

test('사회자 답에서 팀과 질문을 고른다', () => {
  const picks = parseModeration('{"teams":[{"id":"logistics","ask":"이번 주 도착 화물"},{"id":"finance","ask":"미수 고객"}]}', '원문');
  assert.deepEqual(picks?.map((p) => [p.member.id, p.ask]), [['logistics', '이번 주 도착 화물'], ['finance', '미수 고객']]);
});

test('앞뒤 말이 붙어도 JSON만 읽는다', () => {
  const picks = parseModeration('고릅니다:\n```json\n{"teams":[{"id":"research","ask":"x"}]}\n```', '원문');
  assert.deepEqual(picks?.map((p) => p.member.id), ['research']);
});

test('모르는 팀·같은 팀 두 번은 빼고 최대 3팀', () => {
  const ids = ['logistics', 'nobody', 'logistics', 'finance', 'sales', 'kingsfood'];
  const picks = parseModeration(JSON.stringify({ teams: ids.map((id) => ({ id, ask: id })) }), '원문');
  assert.deepEqual(picks?.map((p) => p.member.id), ['logistics', 'finance', 'sales']);
  assert.equal(picks?.length, MAX_PICKS);
});

test('질문이 비면 사장님 말을 그대로 넘긴다', () => {
  assert.equal(parseModeration('{"teams":[{"id":"sales"}]}', '새 고객 찾아줘')?.[0].ask, '새 고객 찾아줘');
});

test('빈 목록은 도로시가 답할 말, 못 읽으면 null', () => {
  assert.deepEqual(parseModeration('{"teams":[]}', '안녕'), []);
  assert.equal(parseModeration('모르겠어요', '안녕'), null);
  assert.equal(parseModeration('{"teams":', '안녕'), null);
  assert.equal(parseModeration('{"team":[]}', '안녕'), null);
});

test('사회자 입력: 앞 대화는 최근 6줄만, 지금 말이 끝에 붙어 있으면 한 번만', () => {
  const turns = Array.from({ length: 9 }, (_, i) => ({ role: (i % 2 ? 'assistant' : 'user') as 'user' | 'assistant', text: `말${i}` }));
  const input = moderatorInput('지금 말', [...turns, { role: 'user', text: '지금 말' }]);
  assert.ok(!input.includes('말2'));
  assert.ok(input.includes('말3') && input.includes('말8'));
  assert.equal(input.split('지금 말').length - 1, 1);
  assert.equal(moderatorInput('처음', []), '<now>\n처음\n</now>');
});

test('답 합치기: 한 팀은 머리줄 + 답, 여러 팀은 팀별 제목', () => {
  const [a, b] = parseModeration('{"teams":[{"id":"logistics","ask":"q"},{"id":"finance","ask":"q"}]}', '')!;
  assert.equal(joinAnswers([a], ['답A']), '👥 🚢 물류운영팀이 답해요\n\n답A');
  const both = joinAnswers([a, b], ['답A', '']);
  assert.ok(both.startsWith('👥 🚢 물류운영팀 · 💰 정산팀이 답해요'));
  assert.ok(both.includes('### 💰 정산팀\n(답 없음)'));
});

test('첨부 글이 있으면 팀에게 원래 글도 넘기고, 사회자에게는 앞부분만', () => {
  assert.equal(memberTask('단가 비교', '비교해줘'), '단가 비교');
  const withFile = '비교해줘\n<첨부파일 name="JK.xlsx">품목,단가</첨부파일>';
  assert.ok(memberTask('단가 비교', withFile).endsWith(withFile));
  assert.ok(moderatorInput('가'.repeat(5000), []).length < 1600);
});
