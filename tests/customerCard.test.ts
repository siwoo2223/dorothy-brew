// 거래처 한 장: 한 거래처의 미수·화물·열린 일·통화·메시지·약속·문서 고르기. 순수 함수.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { customerAsk, customerCard } from '../src/lib/customerCard';

const NOW = Date.parse('2026-12-10T12:00:00+08:00');
const iso = (ms: number) => new Date(ms).toISOString();
const ship = (over: Record<string, unknown>) =>
  ({ trackingNo: 'T1', customer: '미소치킨', voyageCode: 'DRY35', status: '선적', daysInStatus: 2, items: '닭', boxes: 3, lines: 3, cbm: 1, weightKg: 10, unpaid: false, departureDate: '2026-12-01', ...over }) as never;

test('미수: 통화별 따로(₱·₩ 안 더함), 영문 이름으로도 찾음', () => {
  const c = customerCard({
    name: 'Miso Chicken',
    receivables: [
      { customerId: 7, name: '미소치킨', nameEn: 'Miso Chicken', oldestDays: 40, byCurrency: [
        { currency: 'PHP', aging: { total: 120000 } },
        { currency: 'KRW', aging: { total: 500000 } },
        { currency: 'USD', aging: { total: 0 } },
      ] },
    ] as never,
    now: NOW,
  });
  assert.deepEqual(c.owed.map((o) => o.text), ['₱120,000', '₩500,000']);
  assert.equal(c.oldestDays, 40);
  assert.equal(c.customer?.id, 7);
  assert.equal(c.empty, false);
});

test('화물: 진행 중 먼저(최근 출항 순), 배송완료는 미입금만, 장부 이름이 달라도 거래처로 묶음', () => {
  const c = customerCard({
    name: 'Miso',
    receivables: [{ customerId: 1, name: '미소치킨', nameEn: 'Miso Chicken', oldestDays: 1, byCurrency: [] }] as never,
    shipments: [
      ship({ trackingNo: 'A', status: '배송완료', unpaid: false }),
      ship({ trackingNo: 'B', status: '배송완료', unpaid: true, departureDate: '2026-11-01' }),
      ship({ trackingNo: 'C', status: '입고', departureDate: '2026-12-05' }),
      ship({ trackingNo: 'D', status: '선적', departureDate: '2026-12-08', customer: 'Miso Chicken' }),
      ship({ trackingNo: 'E', customer: '다른고객' }),
    ],
    now: NOW,
  });
  assert.deepEqual(c.shipments.map((s) => s.trackingNo), ['D', 'C', 'B']);
});

test('열린 일: 회신할 것·받을 것·할 일을 나누고, 끝난 것은 뺌', () => {
  const c = customerCard({
    name: '김 대표',
    followups: [
      { id: '1', who: '김대표', what: '견적 회신', done: false, createdAt: iso(NOW) },
      { id: '2', who: '박과장', what: 'B/L', done: false, direction: 'awaiting', createdAt: iso(NOW), via: { kind: 'kakao', to: '김대표 단톡' } },
      { id: '3', who: '김대표', what: '끝남', done: true, createdAt: iso(NOW) },
    ] as never,
    tasks: [
      { id: 't1', title: '김대표 샘플 보내기', done: false, createdAt: iso(NOW) },
      { id: 't2', title: '창고 청소', done: false, createdAt: iso(NOW) },
    ] as never,
    now: NOW,
  });
  assert.deepEqual(c.owe.map((f) => f.id), ['1']);
  assert.deepEqual(c.awaiting.map((f) => f.id), ['2']);
  assert.deepEqual(c.tasks.map((x) => x.id), ['t1']);
});

test('연락: 최근 통화 첫 줄(머리줄 건너뜀), 메시지 최신 3개, 지난 약속은 빼고 다가올 2개', () => {
  const c = customerCard({
    name: '김대표',
    calls: [
      { name: '통화 녹음 김대표_241201_101500.m4a', summary: '요약:\n- 단가 인상 얘기', at: '2026-12-01T10:15:00+08:00' },
      { name: '통화 녹음 김대표_241205_101500.m4a', summary: '## 요약\n샘플 다음 주 발송', at: '2026-12-05T10:15:00+08:00' },
      { name: '통화 녹음 이사장_241206_101500.m4a', summary: '다른 사람', at: '2026-12-06T10:15:00+08:00' },
    ],
    messages: [1, 2, 3, 4].map((i) => ({ time: NOW - i * 1000, conversation: '김대표', sender: '김대표', text: `m${i}` })),
    events: [
      { title: '김대표 미팅', start: '2026-12-09T10:00:00+08:00' },
      { title: '김대표 저녁', start: '2026-12-12T19:00:00+08:00' },
      { title: '김대표 골프', start: '2026-12-11T07:00:00+08:00' },
      { title: '김대표 3번째', start: '2026-12-20T07:00:00+08:00' },
    ],
    now: NOW,
  });
  assert.deepEqual(c.lastCall, { day: '12/05', line: '샘플 다음 주 발송' });
  assert.deepEqual(c.messages.map((m) => m.text), ['m1', 'm2', 'm3']);
  assert.deepEqual(c.events.map((e) => e.title), ['김대표 골프', '김대표 저녁']);
});

test('문서는 최근 3개, 기록이 없으면 empty, 빈 입력에도 멈추지 않음', () => {
  const docs = [1, 2, 3, 4].map((i) => ({ id: `d${i}`, kind: 'quote', title: `견적 ${i}`, customer: '미소치킨', format: 'pdf', createdAt: `2026-12-0${i}T00:00:00Z` }));
  const c = customerCard({ name: '미소치킨', documents: docs as never, now: NOW });
  assert.deepEqual(c.docs.map((d) => d.id), ['d4', 'd3', 'd2']);
  assert.equal(customerCard({ name: '없는사람', now: NOW }).empty, true);
  assert.equal(customerCard({ name: '', now: NOW }).empty, true);
  assert.match(customerAsk('미소치킨'), /^미소치킨 거래처/);
});
