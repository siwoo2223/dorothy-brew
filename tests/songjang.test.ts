import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  analyze,
  answeredBy,
  buildCustomers,
  cardInfo,
  classify,
  customersForCode,
  extractFacts,
  groupTriggers,
  isSongjangRoom,
  josaRo,
  matchUnclaimed,
  nextRound,
  parseCodeTable,
  parseCustomerRoom,
  parseDayFile,
  photoToMsg,
  recentShippers,
  routeDraft,
  toUnclaimed,
  trackingNumbers,
  type SjMsg,
} from '../src/lib/songjang';
import type { ChatLine } from '../src/lib/unidentifiedText';
import type { KfVoyage } from '../src/lib/schedulePlan';

// 가짜 이름만 쓴다(공개 저장소).
const T0 = new Date(2026, 11, 15, 10, 0).getTime();
const MIN = 60_000;
const DAY = 86_400_000;
const ANS = ['손팀장', '양대리'];
const msg = (text: string, dt = 0, sender = '지사직원'): SjMsg => ({ time: T0 + dt, room: '송장방', app: '카카오톡(사무실 PC)', sender, text, via: 'phone' });
const line = (room: string, text: string, dt = -DAY): ChatLine => ({ time: T0 + dt, app: '카카오톡', room, sender: '고객', text });

const ROOMS = [
  { room: 'KF - 가나상회 (마닐라)', app: '카카오톡' },
  { room: 'KF - 다라식당 (세부)', app: '카카오톡' },
  { room: 'KF - ABX', app: '카카오톡' },
  { room: 'KF 손팀장', app: '카카오톡' },
];
const customers = buildCustomers({ rooms: ROOMS, codes: parseCodeTable('ABX = 에이비엑스\nQQ: 다라식당') });
const VOY: KfVoyage[] = [
  { code: 'DRY39', mode: 'DRY', departure: '2026-12-22' },
  { code: 'REF20', mode: 'FROZEN', departure: '2026-12-29' },
  { code: 'AIR50', mode: 'AIR', departure: '2026-12-16' },
];

describe('송장방: 방·글 종류', () => {
  it('matches the room exactly (no fuzzy)', () => {
    assert.equal(isSongjangRoom('송장방', ['송장방']), true);
    assert.equal(isSongjangRoom(' 송장 방 ', ['송장방']), true);
    assert.equal(isSongjangRoom('송장방2', ['송장방']), false);
    assert.equal(isSongjangRoom('KF 송장방 공지', ['송장방']), false);
  });

  it('detects questions, answers, photos, inbound posts', () => {
    assert.equal(classify('어디 물건인가요?'), 'question');
    assert.equal(classify('지역?'), 'question');
    assert.equal(classify('몇 차로 할까요'), 'question');
    assert.equal(classify('이름없음 박스 1개'), 'question');
    assert.equal(classify('가나상회로 잡아주세요'), 'answer');
    assert.equal(classify('이건 이름없음으로'), 'answer');
    assert.equal(classify('21차 26일 제품까지'), 'answer');
    assert.equal(classify('사진을 보냈습니다.'), 'photo');
    assert.equal(classify('사진 3장을 보냈습니다.'), 'photo');
    assert.equal(classify('3박스 들어왔습니다'), 'inbound');
    assert.equal(classify('받는 분 : 홍길동'), 'inbound');
    assert.equal(classify('아직 들어온거 없습니다.'), 'other');
    assert.equal(classify('네 부탁드립니다~'), 'other');
  });
});

describe('송장방: 라벨·송장번호·보내는 분', () => {
  it('parses label codes with spaces, brackets, hyphens', () => {
    assert.deepEqual(extractFacts('KF냉동-ABX').labels, [{ method: '냉동', code: 'ABX' }]);
    assert.deepEqual(extractFacts('주소 … KF 드라이 / ABX').labels, [{ method: '드라이', code: 'ABX' }]);
    assert.deepEqual(extractFacts('[KF항공] 가나상회').labels, [{ method: '항공', code: '가나상회' }]);
    assert.deepEqual(extractFacts('KF냉동입니다').labels, []);
  });

  it('pulls tracking numbers but not phone numbers', () => {
    const t = trackingNumbers('CJ 5512-3456-7890 / 연락처 010-1234-5678');
    assert.deepEqual(t, [{ no: '551234567890', carrier: 'cj' }]);
    assert.deepEqual(trackingNumbers('2026-12-15'), []);
    assert.deepEqual(trackingNumbers('홍길동 농협 351-0123-4567-89'), []);
  });

  it('reads sender and phone from the label', () => {
    const f = extractFacts('보내는 분: 마루유통 031-123-4567\n받는 분 : 홍길동');
    assert.deepEqual(f.sender, { name: '마루유통', phone: '031-123-4567' });
    assert.equal(f.consignee, '홍길동');
  });

  it('photo OCR text is read like a text post', () => {
    const m = photoToMsg({ time: T0, room: '송장방', ocrText: '받는분 김포창고', trackingNos: ['551234567890'], labelCode: 'KF냉동-ABX' }, 'pc');
    assert.ok(m);
    assert.equal(classify(m!.text), 'inbound');
    const f = extractFacts(m!.text);
    assert.equal(f.labels[0].code, 'ABX');
    assert.equal(f.tracking[0].no, '551234567890');
    assert.equal(photoToMsg({ time: T0, room: '송장방', ocrText: '  ' }, 'pc'), null);
  });
});

describe('송장방: 묶기·이미 답함', () => {
  it('groups close messages from the same poster, splits on answers', () => {
    const g = groupTriggers(
      [msg('사진을 보냈습니다.'), msg('3박스 들어왔습니다', 2 * MIN), msg('어디 물건?', 3 * MIN), msg('가나상회로 잡아주세요', 5 * MIN, 'KF 양대리'), msg('이름없음 1개', 30 * MIN)],
      ANS,
    );
    assert.equal(g.length, 2);
    assert.equal(g[0].msgs.length, 3);
    assert.equal(g[0].photos, 1);
    assert.equal(g[0].asks, true);
  });

  it('drops photo-only groups and long non-box talk', () => {
    assert.equal(groupTriggers([msg('사진을 보냈습니다.')], ANS).length, 0);
    assert.equal(groupTriggers([msg(`통관 라인 관련해서 확인 부탁드립니다. ${'의논 '.repeat(80)}`)], ANS).length, 0);
    assert.equal(groupTriggers([msg('결제 확인 부탁드립니다')], ANS).length, 0);
  });

  it('sees a later staff or owner answer', () => {
    const [g] = groupTriggers([msg('어디 물건?')], ANS);
    assert.ok(answeredBy(g, [msg('확인해 볼게요', 2 * MIN, 'KF 손팀장')], ANS));
    assert.ok(answeredBy(g, [msg('다라식당으로 잡아주세요', 2 * MIN, '')], ANS));
    assert.ok(answeredBy(g, [], ANS, [T0 + 5 * MIN]));
    assert.equal(answeredBy(g, [msg('어디 물건?', 2 * MIN)], ANS), null);
    assert.equal(answeredBy(g, [msg('다라식당으로 잡아주세요', -MIN, 'KF 손팀장')], ANS), null);
  });
});

describe('송장방: 고객 목록', () => {
  it('reads customer rooms', () => {
    assert.deepEqual(parseCustomerRoom('KF - 가나상회 (마닐라)'), { name: '가나상회', area: '마닐라' });
    assert.deepEqual(parseCustomerRoom('KF- 다라식당[CEBU]'), { name: '다라식당', area: '세부' });
    assert.equal(parseCustomerRoom('KF 손팀장'), null);
  });

  it('maps label codes through the code table', () => {
    assert.equal(customersForCode('ABX', customers).exact[0].name, 'ABX');
    assert.equal(customersForCode('QQ', customers).exact[0].name, '다라식당');
    assert.equal(customersForCode('없는코드', customers).exact.length, 0);
  });
});

describe('송장방: 순위·확실도·초안', () => {
  const base = { time: T0, customers, voyages: VOY, today: '2026-12-15' };

  it('label code alone is high confidence', () => {
    const a = analyze({ ...base, text: '받는 분 김포 KF드라이-가나상회 2박스', lines: [] });
    assert.equal(a.confidence, 'high');
    assert.equal(a.pick?.name, '가나상회');
    assert.equal(a.draft, '가나상회 물건입니다. 마닐라 / 드라이 / 39차로 잡아주세요');
  });

  it('tracking match in a customer room is high confidence by itself', () => {
    const a = analyze({ ...base, text: '이름없음 1개 송장 5512-3456-7890 냉동', lines: [line('KF - 다라식당 (세부)', '송장번호 551234567890 입니다')] });
    assert.equal(a.confidence, 'high');
    assert.equal(a.pick?.name, '다라식당');
    assert.match(a.draft, /^다라식당 물건입니다\. 세부 \/ 냉동 \/ 20차로 잡아주세요$/);
  });

  it('one weak source → 확인 필요 with candidates; two agreeing sources → high', () => {
    const one = analyze({ ...base, text: '어디 물건? 3박스', lines: [line('KF - 가나상회 (마닐라)', '3박스 택배로 보냈어요')] });
    assert.equal(one.confidence, 'mid');
    assert.equal(one.pick, null);
    assert.match(one.draft, /^확인 중이에요\. 가나상회/);
    const two = analyze({ ...base, text: '가나상회 같은데 어디 물건? 3박스', lines: [line('KF - 가나상회 (마닐라)', '3박스 택배로 보냈어요')] });
    assert.equal(two.confidence, 'high');
  });

  it('two customers with strong evidence → not high', () => {
    const a = analyze({
      ...base,
      text: '송장 551234567890 어디 물건?',
      lines: [line('KF - 가나상회 (마닐라)', '551234567890'), line('KF - 다라식당 (세부)', '551234567890')],
    });
    assert.equal(a.confidence, 'mid');
    assert.equal(a.candidates.length, 2);
  });

  it('nothing found → 확인 중 with the tracking number, asks for 송장번호, supplier ask only with a phone', () => {
    const a = analyze({ ...base, text: '이름없음 1개 CJ 551234567890 보내는 분: 마루유통 031-123-4567', lines: [] });
    assert.equal(a.confidence, 'low');
    assert.match(a.draft, /송장번호 551234567890/);
    assert.ok(a.customerAsk);
    assert.match(a.supplierAsk ?? '', /마루유통/);
    const b = analyze({ ...base, text: '이름없음 1개 보내는 분: 마루유통', lines: [] });
    assert.equal(b.supplierAsk, null);
  });

  it('candidate pick rewrites the draft to that customer', () => {
    const a = analyze({
      ...base,
      text: '송장 551234567890 어디 물건?',
      lines: [line('KF - 가나상회 (마닐라)', '551234567890'), line('KF - 다라식당 (세부)', '551234567890')],
    });
    const [g] = groupTriggers([msg('송장 551234567890 어디 물건?')], ANS);
    const info = cardInfo(g, a, () => null);
    const pick = info.candidates.find((c) => c.name === '다라식당');
    assert.ok(pick);
    assert.match(pick!.draft, /^다라식당 물건입니다\. 세부/);
    assert.equal(info.confidence, 'mid');
    assert.equal(info.tracking[0].no, '551234567890');
  });

  it('route draft marks unknown parts instead of guessing', () => {
    assert.equal(routeDraft('가나상회', { area: '마닐라', type: null, round: null, why: [] }), '가나상회 물건입니다. 마닐라로 잡아주세요 (냉동/드라이/항공·차수 확인 필요)');
    assert.equal(josaRo('냉동'), '냉동으로');
    assert.equal(josaRo('39차'), '39차로');
    assert.equal(josaRo('세부'), '세부로');
  });

  it('next round follows type and cutoff', () => {
    assert.equal(nextRound(VOY, '드라이', '마닐라', '2026-12-15')?.code, 'DRY39');
    assert.equal(nextRound(VOY, '항공', null, '2026-12-15')?.code, 'AIR50');
    assert.equal(nextRound(VOY, '드라이', null, '2026-12-21'), null); // 마감(2영업일 전) 지남
    assert.equal(nextRound(VOY, null, null, '2026-12-15'), null);
  });
});

describe('송장방: 주인 못 찾은 박스', () => {
  it('re-matches when the customer posts the tracking number later', () => {
    const [g] = groupTriggers([msg('이름없음 1개 551234567890')], ANS);
    const a = analyze({ text: '이름없음 1개 551234567890', time: T0, customers, lines: [], today: '2026-12-15' });
    const u = toUnclaimed(g, a);
    assert.ok(u);
    const hits = matchUnclaimed([u!], [line('KF - 가나상회 (마닐라)', '운송장 5512 3456 7890 입니다', 2 * DAY)], customers, T0);
    assert.equal(hits.length, 1);
    assert.equal(hits[0].customer.name, '가나상회');
    // 두 고객방에 같은 번호면 맞추지 않는다.
    const two = matchUnclaimed([u!], [line('KF - 가나상회 (마닐라)', '551234567890', DAY), line('KF - 다라식당 (세부)', '551234567890', DAY)], customers, T0);
    assert.equal(two.length, 0);
  });

  it('confident groups are not kept as unclaimed', () => {
    const [g] = groupTriggers([msg('KF드라이-가나상회 1개 551234567890')], ANS);
    const a = analyze({ text: 'KF드라이-가나상회 1개 551234567890', time: T0, customers, lines: [], today: '2026-12-15' });
    assert.equal(toUnclaimed(g, a), null);
  });
});

describe('송장방: 밤에 받은 대화·연결된 방·물어볼 고객', () => {
  it('reads the night day file (room sections, sender, 오전/오후, multi-line)', () => {
    const text = ['# 카톡 대화 전체', '', '## KF - 가나상회 (마닐라)', '', '```', '[가나] [오후 3:05] 택배 보냈어요', '송장 551234567890', '[KF 직원] [오전 9:10] 네', '```'].join('\n');
    const l = parseDayFile('2026-12-14', text);
    assert.equal(l.length, 2);
    assert.equal(l[0].room, 'KF - 가나상회 (마닐라)');
    assert.equal(l[0].sender, '가나');
    assert.match(l[0].text, /551234567890/);
    assert.equal(new Date(l[0].time).toISOString(), '2026-12-14T06:05:00.000Z');
    assert.deepEqual(parseDayFile('bad', text), []);
  });

  it('owner-confirmed rooms count as that customer', () => {
    const c = buildCustomers({ rooms: [], linked: [{ name: '라마상사', room: '라마 사장님', app: '카카오톡' }] });
    assert.equal(c[0].name, '라마상사');
    const a = analyze({ text: '송장 551234567890 어디 물건?', time: T0, customers: c, lines: [line('라마 사장님', '551234567890 보냈어요')], today: '2026-12-15' });
    assert.equal(a.pick?.name, '라마상사');
  });

  it('lists recent shippers to ask for a tracking number', () => {
    const r = recentShippers([line('KF - 가나상회 (마닐라)', '오늘 택배 보냈어요', -DAY), line('KF - 다라식당 (세부)', '안녕하세요', -DAY), line('KF - ABX', '택배 발송했어요', -10 * DAY)], customers, T0 - 3 * DAY);
    assert.deepEqual(r.map((x) => x.name), ['가나상회']);
  });

  it('PC previews without a sender still group and can be answered by text', () => {
    const pc = (text: string, dt: number): SjMsg => ({ ...msg(text, dt, ''), via: 'pc' });
    const g = groupTriggers([pc('[PC 글자 인식·일부 틀릴 수 있음] 이름없음 2박스', 0), pc('어디 물건?', 4 * MIN)], ANS);
    assert.equal(g.length, 1);
    assert.ok(answeredBy(g[0], [pc('가나상회로 잡아주세요', 9 * MIN)], ANS));
  });
});
