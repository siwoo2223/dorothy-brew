import assert from 'node:assert/strict';
import { test } from 'node:test';

import { acceptRefinement, addQuestionMarks, chunkSpeech, correctionPairs, flushPartial, joinFinals } from '../src/lib/voiceGuard';

const INVENTED =
  '박팀장, 이번 주 마닐라행 부킹은 완료됐지? 출항일자 확인해서 이사장님한테 바로 공유해 줘. 그리고 어제 도착한 냉동 컨테이너는 오늘 오전까지 입고 완료하고 통관사에 면장 서류 잘 전달해 줘.';

test('acceptRefinement: server text only when it fixes what the phone heard', () => {
  assert.equal(acceptRefinement('', INVENTED), null); // silence → invented sentence
  assert.equal(acceptRefinement('어', INVENTED), null);
  assert.equal(acceptRefinement('내일 사과나무 차량 업데이트', '내일 사과나무 출항 업데이트'), '내일 사과나무 출항 업데이트');
  assert.equal(acceptRefinement('이번 주 다라마트 출항일 언제야', ' 이번 주 다라마트 출항일 언제야? '), '이번 주 다라마트 출항일 언제야?');
  assert.notEqual(acceptRefinement('가나 상사 이 사장님한테 연락해줘', '가나상사 이사장님한테 연락해 줘.'), null);
  assert.equal(acceptRefinement('세부 냉동 박스 몇 개야 그리고 드라이도 같이 알려줘', '드라이도 같이 알려줘'), null); // cut recording
  assert.equal(acceptRefinement('오늘 환율 얼마야', '박팀장 부킹 완료됐지 면장 전달해줘'), null); // unrelated
  assert.equal(acceptRefinement('할 일 정리해줘', '할 일 정리해줘'), '할 일 정리해줘');
  assert.equal(acceptRefinement('출항 확인', ''), null);
});

test('correctionPairs: one or two swapped words only', () => {
  const pairs = (a: string, b: string) => correctionPairs(a, b).map((x) => `${x.from}→${x.to}`).join('|');
  assert.equal(pairs('내일 사과나무 차량 업데이트', '내일 사과나무 출항 업데이트'), '차량→출항');
  assert.equal(pairs('차량을 확인해 줘', '출항을 확인해 줘'), '차량→출항'); // shared particle removed
  assert.equal(pairs('박팀장한테 보내', '방팀장한테 보내'), '박팀장→방팀장');
  assert.equal(pairs('가나 상싸 견적 다시 만들어 줘', '가나상사 견적 다시 만들어 줘'), '가나 상싸→가나상사');
  assert.equal(pairs('차량 언제야 그리고 면제 보냈어', '출항 언제야 그리고 면장 보냈어'), '차량→출항|면제→면장');
  // Not corrections: spacing, punctuation, added words, a rewrite, numbers.
  assert.equal(pairs('박 팀장한테 보내', '박팀장한테 보내'), '');
  assert.equal(pairs('노스 포트 반입마감 언제야', '노스포트 반입마감 언제야'), '');
  assert.equal(pairs('출항 확인', '내일 출항 확인'), '');
  assert.equal(pairs('출항 확인해', '출항 확인해?'), '');
  assert.equal(pairs('오늘 날씨 어때', '내일 출항 스케줄 알려줘'), '');
  assert.equal(pairs('3시에 와', '4시에 와'), '');
  assert.equal(pairs('', '출항'), '');
});

test('addQuestionMarks: only clear questions get a "?"', () => {
  const CASES: [string, string][] = [
    ['내일 출항 언제야', '내일 출항 언제야?'],
    ['내일 출항 언제야.', '내일 출항 언제야?'],
    ['견적 얼마야', '견적 얼마야?'],
    ['출항 됩니까', '출항 됩니까?'],
    ['입고 있나요', '입고 있나요?'],
    ['내일 출항 확인해 줘. 그리고 언제 도착해', '내일 출항 확인해 줘. 그리고 언제 도착해?'],
    ['박팀장한테 면장 보내라고 해', '박팀장한테 면장 보내라고 해'],
    ['몇 시에 오는지 확인해', '몇 시에 오는지 확인해'],
    ['오늘은 바쁘니까', '오늘은 바쁘니까'],
    ['어떻게든 해', '어떻게든 해'],
    ['지금 가요', '지금 가요'],
    ['이미 물었어?', '이미 물었어?'],
    ['', ''],
  ];
  for (const [i, o] of CASES) assert.equal(addQuestionMarks(i), o, i);
});

test('flushPartial / joinFinals: the unconfirmed last words are never dropped', () => {
  // Session ends with only a partial (some Samsung recognizers never send a final).
  assert.deepEqual(flushPartial([], '내일 출항 언제야'), ['내일 출항 언제야']);
  assert.equal(joinFinals(flushPartial([], '내일 출항 언제야')), '내일 출항 언제야?');
  // A final plus a trailing partial.
  assert.equal(joinFinals(flushPartial(['박팀장한테 면장 보내'], '  그리고 견적 얼마야 ')), '박팀장한테 면장 보내 그리고 견적 얼마야?');
  // Empty / whitespace partial adds nothing; the input list is not changed.
  const finals = ['출항 확인해 줘'];
  assert.deepEqual(flushPartial(finals, ''), ['출항 확인해 줘']);
  assert.deepEqual(flushPartial(finals, '   '), ['출항 확인해 줘']);
  assert.deepEqual(finals, ['출항 확인해 줘']);
  // Hold-restart: finals collected before the recognizer restarted stay, new ones append.
  let kept = flushPartial(['첫 문장'], '둘째');
  kept = flushPartial(kept, '셋째 문장');
  assert.equal(joinFinals(kept), '첫 문장 둘째 셋째 문장');
  assert.equal(joinFinals([]), '');
});

test('chunkSpeech: long text is split on sentence or line boundaries under the limit', () => {
  const sentence = '오늘 들어온 화물은 모두 정리됐고 내일 출항 일정도 확인했어요. ';
  const text = sentence.repeat(Math.ceil(4500 / sentence.length));
  assert.ok(text.length >= 4500);
  const chunks = chunkSpeech(text, 3900);
  assert.ok(chunks.length >= 2);
  for (const c of chunks) {
    assert.ok(c.length <= 3900, `chunk ${c.length}`);
    assert.ok(c.endsWith('.'), 'ends on a sentence boundary');
  }
  assert.equal(chunks.join(' ').replace(/\s+/g, ' '), text.trim().replace(/\s+/g, ' '));
  // Newline boundary.
  const lines = Array.from({ length: 30 }, (_, i) => `${i + 1}번 항목 확인`).join('\n');
  for (const c of chunkSpeech(lines, 50)) assert.ok(c.length <= 50 && !c.startsWith('\n'));
  // No boundary at all → hard cut, nothing lost.
  const solid = '가'.repeat(120);
  assert.equal(chunkSpeech(solid, 50).join(''), solid);
  // Short text is one chunk; empty is none.
  assert.deepEqual(chunkSpeech('안녕하세요.'), ['안녕하세요.']);
  assert.deepEqual(chunkSpeech('   '), []);
});
