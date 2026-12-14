import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { isPhotoOnly, itemTokens, itemTrackingNos, matchItem, photoRooms, unidentifiedReport, type ChatLine, type UnidItem } from '../src/lib/unidentifiedText';

const T0 = new Date(2026, 11, 13, 10, 0).getTime();
const item: UnidItem = { item_id: 7, voyage: 'DRY23', received_date: '12월13일', created_at: '2026-12-13 10:00:00', content: '김치 라면', qty: 3 };
const line = (room: string, text: string, dt = -3600_000): ChatLine => ({ time: T0 + dt, app: '카카오톡', room, sender: room, text });

describe('unidentified matching', () => {
  it('itemTokens drops common words and counts', () => {
    assert.deepEqual(itemTokens('김치 3박스, 기타 라면 box'), ['김치', '라면']);
    assert.deepEqual(itemTokens(''), []);
  });

  it('isPhotoOnly spots photo notifications', () => {
    assert.equal(isPhotoOnly('사진'), true);
    assert.equal(isPhotoOnly('사진 3장을 보냈습니다.'), true);
    assert.equal(isPhotoOnly('사진 보내주세요'), false);
    assert.equal(isPhotoOnly('김치 보냈어요'), false);
  });

  it('matchItem ranks rooms by words and box count, within the date window', () => {
    const lines = [
      line('홍길동', '김치랑 라면 3박스 보냈어요'),
      line('김철수', '라면 하나 주문'),
      line('옛날방', '김치 라면 3박스', -30 * 86_400_000),
      line('무관', '안녕하세요'),
    ];
    const c = matchItem(item, lines);
    assert.deepEqual(c.map((x) => x.room), ['홍길동', '김철수']);
    assert.equal(c[0].score, 5);
  });

  it('photoRooms groups photo-only lines per room', () => {
    const p = photoRooms([line('A', '사진'), line('A', '사진 2장을 보냈습니다', 1000), line('B', '안녕')]);
    assert.equal(p.length, 1);
    assert.equal(p[0].count, 2);
  });

  it('unidentifiedReport lists items, candidates and photo rooms', () => {
    const text = unidentifiedReport([item, { item_id: 8, voyage: 'AIR5' }], [line('홍길동', '김치 3박스'), line('사진방', '사진')], { now: T0 });
    assert.match(text, /신원미상\(이름없음\) 화물 2건/);
    assert.match(text, /\[화물 7\] DRY23/);
    assert.match(text, /후보: 홍길동/);
    assert.match(text, /품목 글이 없어/);
    assert.match(text, /사진방/);
    assert.equal(unidentifiedReport([], []), '지금 "이름없음"(신원미상)으로 들어온 화물이 없어요.');
  });

  it('matches a tracking number written on the item (2026-12-15)', () => {
    const it2: UnidItem = { ...item, content: '', note: '송장 5512-3456-7890 / 010-1234-5678' };
    assert.deepEqual(itemTrackingNos(it2), ['551234567890']);
    const c = matchItem(it2, [line('가짜고객방', '운송장 551234567890 보냈어요'), line('다른방', '안녕하세요')]);
    assert.equal(c.length, 1);
    assert.equal(c[0].room, '가짜고객방');
    assert.deepEqual(c[0].hits, ['송장 551234567890']);
  });
});
