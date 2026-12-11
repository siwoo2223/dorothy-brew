// 2026-12-11 #245 피클식 비서: 가격 감시(③)·둘러보기 제안(⑥).
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { extractPrice, moneyText, priceVerdict, safeUrl } from '../src/lib/priceWatch';
import { buildSuggestions } from '../src/lib/suggestions';

test('extractPrice: JSON-LD lowPrice + priceCurrency를 먼저', () => {
  const html = '<script type="application/ld+json">{"offers":{"lowPrice":"3,450.00","priceCurrency":"PHP"}}</script><p>₱9,999</p>';
  assert.deepEqual(extractPrice(html), { amount: 3450, currency: 'PHP' });
});

test('extractPrice: meta 태그', () => {
  const html = '<meta property="og:price:amount" content="129000"><meta property="og:price:currency" content="KRW">';
  assert.deepEqual(extractPrice(html), { amount: 129000, currency: 'KRW' });
});

test('extractPrice: 보이는 글의 ₱·원·PHP 표시', () => {
  assert.deepEqual(extractPrice('<div>1박 <b>₱2,180</b> 세금 포함</div>'), { amount: 2180, currency: 'PHP' });
  assert.deepEqual(extractPrice('<span>45,900원</span>'), { amount: 45900, currency: 'KRW' });
  assert.deepEqual(extractPrice('Total PHP 1,050.50'), { amount: 1050.5, currency: 'PHP' });
});

test('extractPrice: 스크립트 안 숫자는 무시, 없으면 null', () => {
  assert.equal(extractPrice('<script>var p = "₱100";</script><div>가격은 로그인 후</div>'), null);
  assert.equal(extractPrice(''), null);
});

test('priceVerdict: 내려가면 알림, 오르거나 그대로면 알림 없음', () => {
  const w = { currency: 'PHP', first: 3000, last: 3000, target: null };
  assert.equal(priceVerdict(w, { amount: 2800, currency: 'PHP' }).alert, true);
  assert.match(priceVerdict(w, { amount: 2800, currency: 'PHP' }).note, /₱3,000 → ₱2,800/);
  assert.equal(priceVerdict(w, { amount: 3100, currency: 'PHP' }).alert, false);
  assert.equal(priceVerdict(w, { amount: 3000, currency: 'PHP' }).alert, false);
  assert.equal(priceVerdict(w, null).alert, false);
});

test('priceVerdict: 목표가 위면 아직 알림 없음, 통화가 다르면 비교 안 함(₱·₩ 섞지 않기)', () => {
  const w = { currency: 'PHP', first: 3000, last: 3000, target: 2500 };
  assert.equal(priceVerdict(w, { amount: 2800, currency: 'PHP' }).alert, false);
  assert.equal(priceVerdict(w, { amount: 2400, currency: 'PHP' }).alert, true);
  const v = priceVerdict(w, { amount: 50000, currency: 'KRW' });
  assert.equal(v.alert, false);
  assert.match(v.note, /통화가 바뀌어/);
});

test('safeUrl·moneyText', () => {
  assert.equal(safeUrl('javascript:alert(1)'), '');
  assert.equal(safeUrl('nope'), '');
  assert.equal(safeUrl('https://example.com/hotel?id=1'), 'https://example.com/hotel?id=1');
  assert.equal(moneyText({ amount: 1234.5, currency: 'PHP' }), '₱1,234.5');
  assert.equal(moneyText({ amount: 10, currency: 'SGD' }), 'SGD 10');
});

const NOW = Date.parse('2026-12-11T10:00:00+08:00');

test('buildSuggestions: 캘린더 생일·출장·검진·미팅 → 카드, 14일 밖·지난 일정은 빼기', () => {
  const s = buildSuggestions({
    events: [
      { id: 'a', title: '엄마 생일', start: '2026-12-13', allDay: true },
      { id: 'b', title: '세부 출장', start: '2026-12-15T08:00:00+08:00' },
      { id: 'c', title: '치과 검진', start: '2026-12-12T14:00:00+08:00' },
      { id: 'd', title: '거래처 미팅', start: '2026-12-11T15:00:00+08:00' },
      { id: 'e', title: '세부 출장', start: '2027-01-20T08:00:00+08:00' },
      { id: 'f', title: '점심', start: '2026-12-12T12:00:00+08:00' },
    ],
    tasks: [],
    followups: [],
    memories: [],
    now: NOW,
  });
  const ids = s.map((x) => x.id);
  assert.ok(ids.includes('cal:a') && ids.includes('cal:b') && ids.includes('cal:c') && ids.includes('cal:d'));
  assert.ok(!ids.includes('cal:e') && !ids.includes('cal:f'));
  const bday = s.find((x) => x.id === 'cal:a');
  assert.match(bday!.why, /모레/);
  assert.match(bday!.prompt, /확인받고/);
});

test('buildSuggestions: 회신 대기·기한 임박 할 일·기억 속 날짜, 도구 안내는 켜진 것만', () => {
  const s = buildSuggestions({
    events: [],
    tasks: [
      { id: 't1', title: '보험 갱신', dueAt: '2026-12-12T09:00:00+08:00', done: false },
      { id: 't2', title: '먼 일', dueAt: '2027-02-01T09:00:00+08:00', done: false },
    ],
    followups: [
      { id: 'f1', who: '김 대표', what: '견적 회신', done: false },
      { id: 'f2', who: '이 과장', what: '서류', done: false, direction: 'awaiting' },
    ],
    memories: [
      { id: 'm1', category: '가족', content: '아내 생일은 12월 20일' },
      { id: 'm2', category: '일', content: '3월 5일 결산' },
    ],
    now: NOW,
    aiCallOn: false,
    pcOn: true,
  });
  const ids = s.map((x) => x.id);
  assert.ok(ids.includes('fu:f1') && !ids.includes('fu:f2'));
  assert.ok(ids.includes('task:t1') && !ids.includes('task:t2'));
  assert.ok(ids.includes('mem:m1') && !ids.includes('mem:m2'));
  assert.ok(!ids.includes('tool:call') && ids.includes('tool:shop'));
  assert.ok(s.length <= 8);
});
