// 월 고정지출: 항목 찾기·예상 금액·한 달 대조·알림 날짜. 이름·금액은 모두 지어낸 것(실제 장부 자료 아님).
import assert from 'node:assert/strict';
import test from 'node:test';

import {
  addMonths, amountChanged, dueNotices, expectedOf, isSkipped, kindOf, lastDayOf, man, memoKey, memoLabel, parseOverrides, preNoticeText, reconBrief,
  reconcile, reconText, fullText, type AccountInfo, type FixedOverrides, type LedgerRow,
} from '../src/lib/fixedCost';
import { loadLedger, toLedgerRows, type FetchRows } from '../src/lib/fixedCostData';

const row = (date: string, memo: string, amount: number, category = '', extra: Partial<LedgerRow> = {}): LedgerRow => ({ date, memo, amount, category, txnType: 'expense', accountId: 1, ...extra });
const yy = (ym: string) => ym.slice(2, 4) + ym.slice(5, 7);
const MONTHS = ['2031-03', '2031-04', '2031-05', '2031-06', '2031-07'];

/** 지어낸 다섯 달 장부(3~7월). */
function ledger(): LedgerRow[] {
  const rows: LedgerRow[] = [];
  MONTHS.forEach((ym, i) => {
    const m = Number(ym.slice(5));
    // 급여 셋: 한 명은 오르는 중, 한 명은 5월까지만(퇴사).
    rows.push(row(`${ym}-${i === 1 ? '08' : '10'}`, '급여-가나다', 2_700_000 + (i % 2) * 5_000, '급여·수당'));
    rows.push(row(`${ym}-10`, '급여-라마바', [1_800_000, 2_460_000, 2_700_000, 2_700_000, 2_705_000][i], '급여·수당'));
    if (i <= 2) rows.push(row(`${ym}-10`, '급여-사아자', 2_900_000, '급여·수당'));
    // 4대보험: 분류가 달마다 다르다.
    rows.push(row(`${ym}-10`, `국민연금${yy(ym)}`, 410_000, i % 2 ? '4대보험' : '세금·공과'));
    rows.push(row(`${ym}-10`, `고용보험${yy(ym)}`, 95_000 + i * 300, '4대보험'));
    rows.push(row(`${ym}-10`, '지방소득세', 21_000 + i * 2_000, '세금·공과'));
    // 임대료: 6월부터 오른다.
    rows.push(row(`${ym}-${10 + i}`, '창고 임대료', i >= 3 ? 4_800_000 : 3_300_000, '임차료'));
    // 3~4월에만 나가다 끝난 것(2월까지 나갔던 걸로).
    if (i <= 1) rows.push(row(`${ym}-15`, '옛 사무실 관리비', 436_000, '임차료'));
    rows.push(row(`${ym}-20`, `${m}월전기료`, [1_300_000, 1_650_000, 2_000_000, 1_500_000, 1_700_000][i], '수도광열'));
    rows.push(row(`${ym}-0${5 + (i % 3)}`, '지게차렌탈료', 715_000, '렌탈'));
    rows.push(row(`${ym}-2${5 + (i % 4)}`, '세무 기장료', 165_000, '수수료'));
    rows.push(row(`${ym}-14`, '[법인카드] AI SOFTWARE', 170_000 + i * 15_000, '소프트웨어'));
    // 운영비·자금이동·연 단위는 빠져야 한다.
    rows.push(row(`${ym}-12`, '운송비', 900_000 + i * 50_000, '운송비'));
    rows.push(row(`${ym}-13`, '항공운임', 400_000, '운임'));
    rows.push(row(`${ym}-11`, '통장 이체', 5_000_000, '', { txnType: 'transfer' }));
    // 한 달에 여러 번 나가는 잡비.
    for (const d of ['03', '09', '17', '24']) rows.push(row(`${ym}-${d}`, '점심 식대', 48_000, '복리후생'));
  });
  for (const ym of ['2031-01', '2031-02']) rows.push(row(`${ym}-15`, '옛 사무실 관리비', 436_000, '임차료'));
  rows.push(row('2031-04-25', '법인세', 3_000_000, '세금·공과'));
  return rows;
}
const upTo = (rows: LedgerRow[], date: string) => rows.filter((r) => r.date <= date);

test('memoKey / memoLabel: 날짜·카드 머리말을 뗀다', () => {
  assert.equal(memoKey('국민연금2611'), memoKey('국민연금2612'));
  assert.equal(memoKey('11월전기료'), memoKey('3월 전기료'));
  assert.equal(memoKey('[법인카드] AI SOFTWARE'), memoKey('AI Software'));
  assert.equal(memoKey('체크카드-AI SOFTWARE'), 'aisoftware');
  assert.notEqual(memoKey('급여-가나다'), memoKey('급여-라마바'));
  assert.equal(memoLabel('국민연금2611'), '국민연금');
  assert.equal(memoLabel('11월전기료'), '전기료');
  assert.equal(memoLabel('급여-가나다'), '급여-가나다');
  assert.equal(memoLabel('CCTV S1'), 'CCTV S1');
});

test('kindOf / isSkipped: 4대보험은 적요로, 운영비·연 단위는 뺀다', () => {
  assert.equal(kindOf('급여-가나다', '급여·수당'), 'salary');
  assert.equal(kindOf('국민건강2611', '세금·공과'), 'insurance');
  assert.equal(kindOf('지방소득세', '세금·공과'), 'tax');
  assert.equal(isSkipped('운송비'), true);
  assert.equal(isSkipped('ABC 포워딩'), true);
  assert.equal(isSkipped('물품대', '매입'), true);
  assert.equal(isSkipped('법인세'), true);
  assert.equal(isSkipped('주민세'), true);
  assert.equal(isSkipped('지방소득세', '세금·공과'), false);
  assert.equal(isSkipped('창고 임대료', '임차료'), false);
});

test('expectedOf: 고정·한 번 뜀·들쭉날쭉·급여 금액 미정·사장님 금액', () => {
  const m = ['2031-01', '2031-02', '2031-03', '2031-04'];
  assert.deepEqual(expectedOf([330, 330, 330], m, 'other'), { variable: false, expected: 330, low: 330, high: 330, source: 'last' });
  const step = expectedOf([330, 330, 330, 484], m, 'other');
  assert.equal(step.expected, 484);
  assert.deepEqual(step.step, { ym: '2031-04', from: 330, to: 484 });
  const after = expectedOf([330, 330, 484, 484], m, 'other');
  assert.equal(after.expected, 484);
  assert.deepEqual(after.step, { ym: '2031-03', from: 330, to: 484 });
  const v = expectedOf([130, 165, 200, 150], m, 'other');
  assert.deepEqual([v.variable, v.expected, v.low, v.high], [true, 158, 130, 200]);
  assert.equal(expectedOf([40], m, 'salary').expected, null); // 첫 달 일부 지급
  assert.equal(expectedOf([180, 246], m, 'salary').expected, null); // 아직 오르는 중
  assert.equal(expectedOf([180, 246, 270, 269], m, 'salary').expected, 269);
  assert.equal(expectedOf([40], m, 'salary', 290).expected, 290);
  assert.equal(expectedOf([], m, 'salary').source, 'none');
});

test('amountChanged: 고정 ±10%, 들쭉날쭉은 범위 밖 10%', () => {
  const fixed = { variable: false, expected: 1000, low: 1000, high: 1000 };
  assert.equal(amountChanged(fixed, 1090), false);
  assert.equal(amountChanged(fixed, 1110), true);
  assert.equal(amountChanged(fixed, 880), true);
  const vary = { variable: true, expected: 160, low: 130, high: 200 };
  assert.equal(amountChanged(vary, 215), false);
  assert.equal(amountChanged(vary, 230), true);
  assert.equal(amountChanged({ variable: false, expected: null, low: null, high: null }, 5), false);
});

test('reconcile: 항목 찾기 — 고정지출만, 운영비·자금이동·잡비·연 단위는 빠진다', () => {
  const r = reconcile({ rows: upTo(ledger(), '2031-07-14'), today: '2031-07-14' });
  const labels = r.items.map((i) => i.label);
  for (const want of ['급여-가나다', '급여-라마바', '국민연금', '고용보험', '지방소득세', '창고 임대료', '전기료', '지게차렌탈료', '세무 기장료', 'AI SOFTWARE']) {
    assert.ok(labels.includes(want), want);
  }
  for (const no of ['운송비', '항공운임', '통장 이체', '점심 식대', '법인세']) assert.ok(!labels.includes(no), no);
  // 분류가 달라도 국민연금은 한 항목.
  assert.equal(labels.filter((l) => l === '국민연금').length, 1);
  const by = (l: string) => r.items.find((i) => i.label === l)!;
  assert.deepEqual([by('지게차렌탈료').dayFrom, by('지게차렌탈료').dayTo, by('지게차렌탈료').expected], [5, 7, 715_000]);
  assert.deepEqual([by('급여-가나다').dayFrom, by('급여-가나다').dayTo, by('급여-가나다').usualDay], [8, 10, 10]);
  const power = by('전기료');
  assert.deepEqual([power.variable, power.low, power.high], [true, 1_300_000, 2_000_000]);
  // 임대료는 6월에 뛰어 새 금액이 기준.
  assert.equal(by('창고 임대료').expected, 4_800_000);
  assert.deepEqual(by('창고 임대료').step, { ym: '2031-06', from: 3_300_000, to: 4_800_000 });
  // 급여: 오르다가 두 번 같아지면 그 금액.
  assert.equal(by('급여-라마바').expected, 2_700_000);
});

test('reconcile: 퇴사·끝난 항목은 두 달 안 나가면 빠진다', () => {
  const rows = ledger();
  // 6월 중순: 지난달까지 받은 직원은 이번 달 '안 보임'.
  const june = reconcile({ rows: upTo(rows, '2031-06-14'), today: '2031-06-14' });
  assert.ok(june.missing.some((i) => i.label === '급여-사아자'));
  // 7월 중순: 두 달째 없으니 끝남 — 빠진 것에 안 나오고 '끝난 것'에 한 번.
  const july = reconcile({ rows: upTo(rows, '2031-07-14'), today: '2031-07-14' });
  assert.equal(july.items.find((i) => i.label === '급여-사아자')!.status, 'ended');
  assert.ok(!july.missing.some((i) => i.label === '급여-사아자'));
  assert.ok(july.ended.some((i) => i.label === '급여-사아자'));
  // 나갈 날 전에는 아직 끝내지 않는다.
  const early = reconcile({ rows: upTo(rows, '2031-07-05'), today: '2031-07-05' });
  assert.equal(early.items.find((i) => i.label === '급여-사아자')!.status, 'active');
  // 4월에 끝난 관리비: 7월엔 끝남이고 합계에 안 든다.
  const old = july.items.find((i) => i.label === '옛 사무실 관리비')!;
  assert.equal(old.status, 'ended');
  assert.ok(!july.ended.includes(old));
  assert.equal(july.totalExpected, july.items.filter((i) => i.status === 'active').reduce((s, i) => s + (i.expected ?? 0), 0));
});

test('reconcile: 금액이 뛴 달에 한 번만 알린다', () => {
  const rows = ledger();
  const june = reconcile({ rows: upTo(rows, '2031-06-30'), today: '2031-06-30' });
  const c = june.changed.find((x) => x.item.label === '창고 임대료')!;
  assert.deepEqual([c.amount, c.item.expected, c.diff], [4_800_000, 3_300_000, 1_500_000]);
  const july = reconcile({ rows: upTo(rows, '2031-07-31'), today: '2031-07-31' });
  assert.ok(!july.changed.some((x) => x.item.label === '창고 임대료'));
  assert.ok(july.paid.some((x) => x.item.label === '창고 임대료'));
  // 들쭉날쭉한 전기료는 범위 안이면 조용.
  assert.ok(!july.changed.some((x) => x.item.label === '전기료'));
});

test('reconcile: 나간 것·빠진 것·아직 전·새 후보', () => {
  const rows = upTo(ledger(), '2031-07-14').filter((r) => !(r.date.startsWith('2031-07') && r.memo.startsWith('고용보험')));
  rows.push(row('2031-06-18', '정수기 렌탈', 33_000, '렌탈'), row('2031-07-13', '정수기 렌탈', 33_000, '렌탈'));
  rows.push(row('2031-07-10', '급여-차카타', 400_000, '급여·수당'));
  rows.push(row('2031-07-09', '사무용품', 12_000, '소모품')); // 한 번뿐 → 후보 아님
  const r = reconcile({ rows, today: '2031-07-14' });
  assert.deepEqual(r.missing.map((i) => i.label), ['고용보험']);
  assert.ok(r.upcoming.some((i) => i.label === '전기료'));
  assert.ok(r.upcoming.some((i) => i.label === '세무 기장료'));
  assert.ok(r.paid.some((p) => p.item.label === '창고 임대료')); // 7/14에 나감
  const pay = r.paid.find((p) => p.item.label === '지게차렌탈료')!;
  assert.deepEqual([pay.amount, pay.diff, pay.date], [715_000, 0, '2031-07-06']);
  assert.deepEqual(r.candidates.map((c) => c.label).sort(), ['급여-차카타', '정수기 렌탈']);
  // 새 급여는 금액 미정으로 잡힌다.
  const fresh = r.items.find((i) => i.label === '급여-차카타')!;
  assert.equal(fresh.expected, null);
  assert.equal(r.pendingCount, 1);
  const text = reconText(r);
  assert.match(text, /7월 고정지출 대조 \(7\/14 기준\)/);
  assert.match(text, /❌ 장부에 안 보여요\n- 고용보험 · 보통 10일/);
  assert.match(text, /🆕 새로 생긴 정기 지출 후보/);
  assert.match(reconBrief(r), /안 보임 1건.*새 후보 2건/);
  assert.match(fullText(r, 1_000_000), /항목 \(이름 · 나가는 날 · 매달 금액 · 상태\)/);
  // 말일 대조: 말일 전에 나갈 것은 모두 본다.
  const end = reconcile({ rows, today: '2031-07-31' });
  assert.ok(end.missing.some((i) => i.label === '전기료'));
  // 지난달을 다음 달에 보면 안 나간 건 전부 빠진 것.
  const past = reconcile({ rows, today: '2031-08-02', ym: '2031-07' });
  assert.equal(past.upcoming.length, 0);
});

test('reconcile: 사장님 설정 — 빼기·퇴사·금액', () => {
  const rows = upTo(ledger(), '2031-06-14');
  const base = reconcile({ rows, today: '2031-06-14' });
  const key = (l: string) => base.items.find((i) => i.label === l)!.key;
  const overrides: FixedOverrides = { off: { [key('AI SOFTWARE')]: 'excluded', [key('급여-사아자')]: 'left' }, amounts: { [key('전기료')]: 1_500_000 }, groups: [] };
  const r = reconcile({ rows, today: '2031-06-14', overrides });
  assert.equal(r.items.find((i) => i.label === 'AI SOFTWARE')!.status, 'excluded');
  assert.equal(r.items.find((i) => i.label === '급여-사아자')!.status, 'left');
  assert.ok(!r.missing.some((i) => i.label === '급여-사아자'));
  const power = r.items.find((i) => i.label === '전기료')!;
  assert.deepEqual([power.expected, power.variable, power.source], [1_500_000, false, 'owner']);
  assert.equal(r.activeCount, base.activeCount - 2);
});

test('reconcile: 두 이름으로 나눠 보내는 급여 묶음 — 합쳐서 보고, 안 보이면 알려 준다', () => {
  const group = { id: 'a1', label: '하주임 급여', names: ['하길동', '하영희'], amount: 2_900_000, day: 10 };
  const overrides: FixedOverrides = { off: {}, amounts: {}, groups: [group] };
  const rows = upTo(ledger(), '2031-07-14');
  // 6월: 첫 달 일부만(한 사람 이름으로). 7월: 장부에 없음.
  rows.push(row('2031-06-10', '하길동', 400_000, '', { txnType: '' }));
  const r = reconcile({ rows, today: '2031-07-14', overrides });
  const item = r.items.find((i) => i.key === 'g:a1')!;
  assert.deepEqual([item.label, item.expected, item.kind, item.group], ['하주임 급여', 2_900_000, 'salary', true]);
  assert.ok(r.missing.includes(item));
  assert.match(reconText(r), /- 하주임 급여 \(6월분\) · 보통 10일 · 290만 원/);
  // 두 통장으로 나눠 나가면 합쳐서 본다(유형이 지출이 아니어도 사장님이 정한 이름이면 잡는다).
  rows.push(row('2031-07-12', '하길동', 1_000_000, '', { txnType: 'transfer', accountId: 2 }), row('2031-07-12', '타행이체 하영희', 1_930_000, '', { accountId: 3 }));
  const paid = reconcile({ rows, today: '2031-07-14', overrides }).paid.find((p) => p.item.key === 'g:a1')!;
  assert.deepEqual([paid.amount, paid.diff, paid.date], [2_930_000, 30_000, '2031-07-12']);
  assert.equal(reconcile({ rows, today: '2031-07-14', overrides }).changed.length, 0);
  // 한쪽만 올라오면 금액이 다르다고 알린다.
  const half = reconcile({ rows: rows.slice(0, -1), today: '2031-07-14', overrides });
  assert.ok(half.changed.some((c) => c.item.key === 'g:a1'));
  // 금액을 안 정했으면 금액 미정, 한 번도 안 나갔어도 항목은 있다. 묶음은 스스로 끝나지 않는다.
  const bare = reconcile({ rows: upTo(ledger(), '2031-07-14'), today: '2031-07-31', overrides: { off: {}, amounts: {}, groups: [{ id: 'b2', label: '새 직원 급여', names: ['없는이름'] }] } });
  const b = bare.items.find((i) => i.key === 'g:b2')!;
  assert.deepEqual([b.expected, b.status], [null, 'active']);
});

test('reconcile: 통장 내역이 덜 올라왔으면 빠짐이 아니라 확인 못 함', () => {
  const rows = upTo(ledger(), '2031-07-14').filter((r) => !(r.date.startsWith('2031-07') && r.memo === '급여-가나다'));
  const acct = (id: number, name: string, lastDate: string): AccountInfo => ({ id, name, lastDate });
  // 둘째 통장이 7/8까지만 올라옴 → 10일 급여는 확인 못 함.
  const stale = reconcile({ rows, today: '2031-07-14', accounts: [acct(1, '첫째은행', '2031-07-14'), acct(2, '둘째뱅크', '2031-07-08')] });
  assert.deepEqual(stale.missing.map((i) => i.label), []);
  assert.deepEqual(stale.waiting.map((i) => i.label), ['급여-가나다']);
  assert.deepEqual(stale.staleAccounts.map((a) => a.name), ['둘째뱅크']);
  assert.match(reconText(stale), /둘째뱅크 내역이 아직 안 올라왔어요 \(마지막 7\/8\) — 올리면 다시 맞춰볼게요\./);
  assert.match(reconBrief(stale), /확인 못 함 1건/);
  // 모든 통장이 최신이면 빠진 것.
  const fresh = reconcile({ rows, today: '2031-07-14', accounts: [acct(1, '첫째은행', '2031-07-14'), acct(2, '둘째뱅크', '2031-07-14')] });
  assert.deepEqual(fresh.missing.map((i) => i.label), ['급여-가나다']);
  assert.equal(fresh.waiting.length, 0);
  // 한동안 안 쓰는 통장(45일 넘게 조용)은 기다리지 않는다.
  const dormant = reconcile({ rows, today: '2031-07-14', accounts: [acct(1, '첫째은행', '2031-07-14'), acct(3, '안 쓰는 통장', '2031-04-01'), acct(4, '빈 통장', '')] });
  assert.deepEqual(dormant.missing.map((i) => i.label), ['급여-가나다']);
});

test('preNoticeText: 9일 알림 — 합계, 10일쯤 나갈 것, 잔액', () => {
  const r = reconcile({ rows: upTo(ledger(), '2031-07-09'), today: '2031-07-09' });
  // 10일쯤: 급여 둘 + 국민연금 + 고용보험 + 지방소득세 + 임대료(10~13일) = 6건(퇴사자는 아직 끝남 전이라 포함 7건).
  assert.equal(r.around10.count, 7);
  const text = preNoticeText(r, 50_000_000);
  assert.match(text, /^이번 달 고정지출 약 [\d,]+만 원\(\d+건\), 10일쯤 7건 · 약 [\d,]+만 원 나가요\./);
  assert.match(text, /한국 통장 잔액 합 ₩50,000,000$/);
  assert.match(preNoticeText(r, 1_000_000), /보다 적어요/);
  assert.doesNotMatch(preNoticeText(r, null), /잔액/);
});

test('dueNotices: 9일 미리, 12일 대조, 말일(놓치면 다음 달 초), 낮에만, 기다리던 건 다시', () => {
  assert.deepEqual(dueNotices('2031-07-09', 10, {}), [{ kind: 'pre', ym: '2031-07' }]);
  assert.deepEqual(dueNotices('2031-07-09', 10, { '2031-07:pre': 'done' }), []);
  assert.deepEqual(dueNotices('2031-07-09', 7, {}), []);
  assert.deepEqual(dueNotices('2031-07-09', 21, {}), []);
  assert.deepEqual(dueNotices('2031-07-12', 9, { '2031-07:pre': 'done' }), [{ kind: 'mid', ym: '2031-07' }]);
  assert.deepEqual(dueNotices('2031-07-13', 9, { '2031-07:mid': 'done' }), []);
  assert.deepEqual(dueNotices('2031-07-20', 9, { '2031-07:mid': 'waiting' }), [{ kind: 'mid', ym: '2031-07', retry: true }]);
  assert.deepEqual(dueNotices('2031-07-20', 9, {}), []);
  assert.deepEqual(dueNotices('2031-07-31', 15, { '2031-07:mid': 'done' }), [{ kind: 'end', ym: '2031-07' }]);
  assert.deepEqual(dueNotices('2031-02-28', 15, {}), [{ kind: 'end', ym: '2031-02' }]);
  assert.deepEqual(dueNotices('2031-08-02', 15, {}), [{ kind: 'end', ym: '2031-07' }]);
  assert.deepEqual(dueNotices('2031-08-02', 15, { '2031-07:end': 'done' }), []);
  assert.deepEqual(dueNotices('2031-08-07', 15, { '2031-07:end': 'waiting' }), [{ kind: 'end', ym: '2031-07', retry: true }]);
});

test('도우미: 달 계산·만 원 표기·설정 읽기', () => {
  assert.equal(addMonths('2031-01', -1), '2030-12');
  assert.equal(addMonths('2031-11', 3), '2032-02');
  assert.equal(lastDayOf('2032-02'), 29);
  assert.equal(man(3_300_000), '330만 원');
  assert.equal(man(165_000), '16.5만 원');
  assert.equal(man(15_204_000), '1,520만 원');
  assert.equal(man(9_000), '9,000원');
  assert.equal(man(-1_500_000), '−150만 원');
  assert.deepEqual(parseOverrides(null), { off: {}, amounts: {}, groups: [] });
  assert.deepEqual(
    parseOverrides({ off: { a: 'left', b: 'x' }, amounts: { a: '100', b: -1 }, groups: [{ id: 'g', label: '묶음', names: ['가나', ' '], amount: 5, day: 40 }, { id: '', label: 'x', names: ['가나'] }] }),
    { off: { a: 'left' }, amounts: { a: 100 }, groups: [{ id: 'g', label: '묶음', names: ['가나'], amount: 5 }] },
  );
});

test('fixedCostData: 통장마다 읽고(나간 돈만), 마지막으로 올라온 날을 안다', async () => {
  const db = [
    { id: 1, txn_date: '2031-07-10', account_id: 1, direction: 'out', txn_type: 'expense', amount: '715000.00', memo: '지게차렌탈료', category: '렌탈' },
    { id: 2, txn_date: '2031-07-12', account_id: 1, direction: 'in', txn_type: 'income', amount: '100', memo: '입금', category: '' },
    { id: 3, txn_date: '2031-07-08', account_id: 2, direction: 'out', txn_type: 'expense', amount: 50000, memo: '통신비', category: '통신' },
    { id: 4, txn_date: '2030-01-01', account_id: 2, direction: 'out', txn_type: 'expense', amount: 1, memo: '옛날', category: '' },
    { id: 5, txn_date: '2031-07-09', account_id: 9, direction: 'out', txn_type: 'expense', amount: 1, memo: '페소 통장', category: '' },
  ];
  const calls: string[] = [];
  const fetchRows: FetchRows = async (o) => {
    calls.push(`${o.table}:${o.whereCol}=${o.whereVal}:${o.sinceCol}>=${o.sinceVal}:${o.offset}`);
    const all = db.filter((r) => String(r.account_id) === o.whereVal);
    const page = all.slice(o.offset ?? 0, (o.offset ?? 0) + 1); // 한 쪽에 한 줄 → 쪽 넘김 확인
    return JSON.stringify({ rows: page, has_more: (o.offset ?? 0) + 1 < all.length });
  };
  const out = await loadLedger(fetchRows, [{ id: 1, name: '첫째' }, { id: 2, name: '둘째' }, { id: 3, name: '셋째' }], '2031-01-01');
  assert.deepEqual(out.rows.map((r) => r.memo), ['지게차렌탈료', '통신비']);
  assert.deepEqual(out.rows[0], { date: '2031-07-10', amount: 715_000, memo: '지게차렌탈료', category: '렌탈', txnType: 'expense', accountId: 1 });
  assert.deepEqual(out.accounts, [{ id: 1, name: '첫째', lastDate: '2031-07-12' }, { id: 2, name: '둘째', lastDate: '2031-07-08' }, { id: 3, name: '셋째', lastDate: '' }]);
  assert.equal(out.truncated, false);
  assert.ok(calls.every((c) => c.startsWith('acct_transactions:account_id=')));
  assert.deepEqual(toLedgerRows([{ txn_date: 'x', direction: 'out', amount: 5 }, { txn_date: '2031-07-01', direction: 'out', amount: 0 }]), []);
});
