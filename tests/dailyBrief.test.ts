import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { dailyBriefText, daysUntil, dueDay, parsePlans, todoLines, voyageLines, type DailyServer, type DailyVoyage } from '../src/lib/dailyBriefText';

const voy = (o: Partial<DailyVoyage>): DailyVoyage => ({
  voyage_id: 1, code: 'F10', mode: 'FROZEN', departure_date: '2026-12-16', received_kg: 8200, received_cbm: 0,
  reserved_left_kg: 3100, reserved_left_cbm: 0, cap: 18000, cap_unit: 'kg', waiting: [], ...o,
});

describe('아침 회사방 정리', () => {
  it('마닐라 9시~21시에만 차례', () => {
    assert.equal(dueDay(new Date('2026-12-14T00:30:00Z')), null); // 마닐라 8:30
    assert.equal(dueDay(new Date('2026-12-14T01:05:00Z')), '2026-12-14'); // 9:05
    assert.equal(dueDay(new Date('2026-12-14T13:30:00Z')), null); // 21:30
    assert.equal(dueDay(new Date('2026-12-14T00:30:00Z'), 8), '2026-12-14');
  });
  it('AI 답에서 고객·양 있는 것만, 같은 건 한 번만', () => {
    const p = parsePlans('설명 [{"customer":"김고객","amount":"30kg","kind":"냉동","photo":true},{"customer":"김고객","amount":"30kg","kind":"냉동"},{"customer":"이고객","amount":""}] 끝');
    assert.equal(p.length, 1);
    assert.equal(p[0].photo, true);
    assert.deepEqual(parsePlans('없음'), []);
  });
  it('항차 줄: 냉동은 kg, 드라이는 CBM, 입고 대기 고객', () => {
    const l = voyageLines(voy({ waiting: [{ customer: 'SLK', left_kg: 40, left_cbm: 0, original_kg: 100, original_cbm: 0, expected_date: '2026-12-15' }] }));
    assert.match(l[0], /냉동 F10 \(출항 12\/16\): 입고 8,200kg \+ 남은 예약 3,100kg = 11,300kg \/ 18,000kg \(63%\)/);
    assert.match(l[1], /SLK 40kg\(예정 12\/15\)/);
    const d = voyageLines(voy({ mode: 'DRY', code: 'D5', cap: 50, received_cbm: 20.5, reserved_left_cbm: 4 }));
    assert.match(d[0], /드라이 D5 .*20\.5CBM \+ 남은 예약 4CBM = 24\.5CBM \/ 50CBM \(49%\)/);
  });
  it('할 일: 출항 임박 미입고, 용량 초과, 확인 대기, 신원미상', () => {
    const s: DailyServer = {
      voyages: [
        voy({ waiting: [{ customer: 'A', left_kg: 10, left_cbm: 0, original_kg: 10, original_cbm: 0, expected_date: '' }] }),
        voy({ code: 'F11', departure_date: '2026-12-30', received_kg: 17000, reserved_left_kg: 2000 }),
      ],
      pending_review: 2,
      unidentified: 3,
    };
    const t = todoLines(s, '2026-12-14');
    assert.ok(t.some((x) => x.includes('F10 출항 2일 전') && x.includes('1명')));
    assert.ok(t.some((x) => x.includes('F11') && x.includes('넘음')));
    assert.ok(t.some((x) => x.includes('확인 대기 2건')));
    assert.ok(t.some((x) => x.includes('신원미상') && x.includes('3건')));
    assert.equal(daysUntil('', '2026-12-14'), null);
  });
  it('전체 글: 세 칸, 서버 못 읽으면 그렇다고, 돈 기호 없음', () => {
    const txt = dailyBriefText({ day: '2026-12-14', plans: [], server: null, photosRead: 0 });
    assert.match(txt, /12\/14\(월\) 아침 정리/);
    assert.match(txt, /고객이 보내기로 한 것[\s\S]*- 없음/);
    assert.match(txt, /회사 서버를 읽지 못했어요/);
    assert.match(txt, /오늘 할 일\n- 특별히 없음/);
    assert.doesNotMatch(txt, /[₱₩]/);
    const p = dailyBriefText({ day: '2026-12-14', plans: parsePlans('[{"time":"12/13 15:00","customer":"김","room":"KF - 김","kind":"드라이","amount":"5박스","when":"12/15","photo":true}]'), server: null, photosRead: 2 });
    assert.match(p, /1\. 12\/13 15:00 · 김 · 💬 KF - 김 · 드라이 5박스 · 12\/15 📷/);
    assert.match(p, /사진 2장 확인/);
  });
});
