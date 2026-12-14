// 화물 진행 안내: 단계 읽기, 연결된 거래처만, 한 번만, 묶기, 규칙집. 순수 함수.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { CustomerLink } from '../src/lib/customerLinks';
import type { Shipment } from '../src/lib/homeSummary';
import { approvalGroups } from '../src/lib/approvals';
import { mergeNoticed, noticeStage, noticeText, pickNotices } from '../src/lib/shipNotice';
import type { Rule } from '../src/lib/rules';

const NOW = Date.parse('2026-12-12T11:00:00+08:00');
const S = (trackingNo: string, customer: string, status: string, daysInStatus: number | null = 0, extra: Partial<Shipment> = {}): Shipment => ({
  trackingNo, customer, status, daysInStatus, voyageCode: 'MNL2412', items: '생활용품', boxes: 3, lines: null, cbm: 1, weightKg: 50, unpaid: false, departureDate: '2026-12-11', ...extra,
});
const link = (customer: string, room: string): CustomerLink => ({ customer, kakaoRooms: [room], emails: [], phones: [], updatedAt: '' });
const links = [link('한빛상사', '한빛상사 김대리'), link('미소치킨', '미소치킨')];

test('noticeStage: 서버 상태 이름 → 단계', () => {
  assert.equal(noticeStage('출항'), 'departed');
  assert.equal(noticeStage('입항'), 'arrived');
  assert.equal(noticeStage('도착'), 'arrived');
  assert.equal(noticeStage('통관·서류'), 'customs');
  assert.equal(noticeStage('배송중'), 'delivering');
  assert.equal(noticeStage('배송완료'), 'delivered');
  assert.equal(noticeStage('입고'), 'in');
  assert.equal(noticeStage('입고마감'), null);
  assert.equal(noticeStage('배송준비중'), null);
  assert.equal(noticeStage(''), null);
});

test('pickNotices: 하루 안에 바뀐 것만, 연결된 거래처만, 한 거래처는 한 글로', () => {
  const r = pickNotices({
    shipments: [S('A1', '한빛상사', '출항'), S('A2', '한빛상사', '출항', 1), S('B1', '미소치킨', '배송완료', 3), S('C1', '새거래처', '입항')],
    noticed: {},
    links,
    rules: [],
    now: NOW,
  });
  assert.equal(r.groups.length, 1);
  assert.equal(r.groups[0].room, '한빛상사 김대리');
  assert.deepEqual(r.groups[0].items.map((i) => i.shipment.trackingNo), ['A1', 'A2']);
  assert.deepEqual(r.unlinked, ['새거래처']);
  assert.ok(r.marks.C1, '방이 없어도 같은 화물을 매번 다시 보지 않게 적는다');
  assert.equal(r.marks.B1, undefined); // 3일 전 변화는 안내 안 함
});

test('pickNotices: 같은 단계는 한 번만, 다음 단계는 다시', () => {
  const noticed = { A1: { stage: 'departed' as const, at: NOW - 86_400_000 } };
  assert.equal(pickNotices({ shipments: [S('A1', '한빛상사', '출항')], noticed, links, rules: [], now: NOW }).groups.length, 0);
  assert.equal(pickNotices({ shipments: [S('A1', '한빛상사', '입항')], noticed, links, rules: [], now: NOW }).groups.length, 1);
});

test('pickNotices: 규칙집에 그 거래처 안내 금지가 있으면 건너뜀', () => {
  const rules: Rule[] = [{ id: 'r', kind: 'never', text: '미소치킨에는 배송 연락 하지 말 것', updatedAt: '' }];
  const r = pickNotices({ shipments: [S('B1', '미소치킨', '배송중')], noticed: {}, links, rules, now: NOW });
  assert.equal(r.groups.length, 0);
  assert.deepEqual(r.ruled, ['미소치킨']);
});

test('pickNotices: 한도를 넘은 거래처는 다음에 다시(안내함으로 안 적음)', () => {
  const r = pickNotices({ shipments: [S('A1', '한빛상사', '출항'), S('B1', '미소치킨', '출항')], noticed: {}, links, rules: [], now: NOW, max: 1 });
  assert.equal(r.groups.length, 1);
  assert.equal(r.marks.B1, undefined);
});

test('noticeText: 조회번호·출항일·항차, 금액 없음', () => {
  const text = noticeText('한빛상사', [{ shipment: S('A1', '한빛상사', '출항'), stage: 'departed' }]);
  assert.match(text, /A1 \(생활용품, 3박스\): 배가 출항했어요\(12\/11 출항, 항차 MNL2412\)/);
  assert.match(text, /^안녕하세요, 한빛상사님/);
  assert.doesNotMatch(text, /[₱₩]|원\b/);
});

test('mergeNoticed: 45일 지난 기록은 지운다', () => {
  const m = mergeNoticed({ old: { stage: 'in', at: NOW - 50 * 86_400_000 }, keep: { stage: 'in', at: NOW - 86_400_000 } }, { add: { stage: 'departed', at: NOW } }, NOW);
  assert.deepEqual(Object.keys(m).sort(), ['add', 'keep']);
});

test('결재함: 진행 안내 초안은 받을 것 없이도 보인다', () => {
  const g = approvalGroups(
    {
      chat: [{ id: 't', role: 'assistant', text: '🚢', createdAt: new Date(NOW - 60_000).toISOString(), drafts: [{ id: 'd', kind: 'kakao', room: '미소치킨', text: '안내', who: '미소치킨', cat: 'notice', quote: 'B1 → 배송 완료' }] }],
      followups: [],
      todoCandidates: [],
      memoryQueue: [],
    } as unknown as Parameters<typeof approvalGroups>[0],
    NOW,
  );
  assert.equal(g.drafts.length, 1);
  assert.equal(g.drafts[0].nudge, false);
  assert.equal(g.drafts[0].originalLabel, '화물 상태');
});
