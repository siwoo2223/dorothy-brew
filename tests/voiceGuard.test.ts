import assert from 'node:assert/strict';
import { test } from 'node:test';

import { acceptRefinement, addQuestionMarks, correctionPairs } from '../src/lib/voiceGuard';

const INVENTED =
  '손팀장, 이번 주 마닐라행 부킹은 완료됐지? 출항일자 확인해서 윤사장님한테 바로 공유해 줘. 그리고 어제 도착한 냉동 컨테이너는 오늘 오전까지 입고 완료하고 통관사에 면장 서류 잘 전달해 줘.';

test('acceptRefinement: server text only when it fixes what the phone heard', () => {
  assert.equal(acceptRefinement('', INVENTED), null); // silence → invented sentence
  assert.equal(acceptRefinement('어', INVENTED), null);
  assert.equal(acceptRefinement('내일 사과나무 차량 업데이트', '내일 사과나무 출항 업데이트'), '내일 사과나무 출항 업데이트');
  assert.equal(acceptRefinement('이번 주 홈마트 출항일 언제야', ' 이번 주 홈마트 출항일 언제야? '), '이번 주 홈마트 출항일 언제야?');
  assert.notEqual(acceptRefinement('기나 글로벌 윤 사장님한테 연락해줘', '기나글로벌 윤사장님한테 연락해 줘.'), null);
  assert.equal(acceptRefinement('세부 냉동 박스 몇 개야 그리고 드라이도 같이 알려줘', '드라이도 같이 알려줘'), null); // cut recording
  assert.equal(acceptRefinement('오늘 환율 얼마야', '손팀장 부킹 완료됐지 면장 전달해줘'), null); // unrelated
  assert.equal(acceptRefinement('할 일 정리해줘', '할 일 정리해줘'), '할 일 정리해줘');
  assert.equal(acceptRefinement('출항 확인', ''), null);
});

test('correctionPairs: one or two swapped words only', () => {
  const pairs = (a: string, b: string) => correctionPairs(a, b).map((x) => `${x.from}→${x.to}`).join('|');
  assert.equal(pairs('내일 사과나무 차량 업데이트', '내일 사과나무 출항 업데이트'), '차량→출항');
  assert.equal(pairs('차량을 확인해 줘', '출항을 확인해 줘'), '차량→출항'); // shared particle removed
  assert.equal(pairs('손팀장한테 보내', '송팀장한테 보내'), '손팀장→송팀장');
  assert.equal(pairs('킹스 프드 견적 다시 만들어 줘', '킹스푸드 견적 다시 만들어 줘'), '킹스 프드→킹스푸드');
  assert.equal(pairs('차량 언제야 그리고 면제 보냈어', '출항 언제야 그리고 면장 보냈어'), '차량→출항|면제→면장');
  // Not corrections: spacing, punctuation, added words, a rewrite, numbers.
  assert.equal(pairs('손 팀장한테 보내', '손팀장한테 보내'), '');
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
    ['손팀장한테 면장 보내라고 해', '손팀장한테 면장 보내라고 해'],
    ['몇 시에 오는지 확인해', '몇 시에 오는지 확인해'],
    ['오늘은 바쁘니까', '오늘은 바쁘니까'],
    ['어떻게든 해', '어떻게든 해'],
    ['지금 가요', '지금 가요'],
    ['이미 물었어?', '이미 물었어?'],
    ['', ''],
  ];
  for (const [i, o] of CASES) assert.equal(addQuestionMarks(i), o, i);
});
