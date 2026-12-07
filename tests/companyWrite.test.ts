// 회사 자료 바꾸기(dorothy_write.php)의 순수 함수: 금액 표시·이전→새 줄·경고·오류 말·되돌리기 시간·기록 줄.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import * as cw from '../src/lib/companyWrite';

test('companyWrite: money text keeps ₱ and ₩ apart and formats each its own way', () => {
  assert.equal(cw.moneyText('9000', 'PHP'), '₱9,000.00');
  assert.equal(cw.moneyText('9,000.5', 'php'), '₱9,000.50');
  assert.equal(cw.moneyText(90000, 'KRW'), '₩90,000');
  assert.equal(cw.moneyText('1234.56', 'KRW'), '₩1,234.56');
  assert.equal(cw.moneyText('12', 'USD'), '12.00 USD');
  assert.equal(cw.moneyText('abc', 'PHP'), '');
  assert.equal(cw.moneyNumber('1,000,000'), 1000000);
  assert.equal(cw.moneyNumber(''), null);
  assert.equal(cw.paymentConfirmLine('9000', 'PHP'), '₱9,000.00 입금으로 기록할까요?');
  assert.equal(cw.paymentConfirmLine('50000', 'KRW'), '₩50,000 입금으로 기록할까요?');
});

test('companyWrite: null args are dropped before sending', () => {
  assert.deepEqual(cw.cleanArgs({ a: 1, b: null, c: undefined, d: [{ x: 1, y: null }], e: { f: null, g: 'z' } }), { a: 1, d: [{ x: 1 }], e: { g: 'z' } });
});

test('companyWrite: shipment status before → after', () => {
  const lines = cw.changeLines(
    'set_shipment_status',
    { shipment: { id: 5, status: '통관', status_changed_at: '2026-12-01' } },
    { shipment: { id: 5, status: '배송중', status_changed_at: '(오늘)' } },
    { tracking_no: 'DRY35-C123', customer_name: '테스트상회' },
  );
  assert.deepEqual(lines, ['DRY35-C123 · 테스트상회', '상태: 통관 → 배송중']);
});

test('companyWrite: memo shows the line that will be appended', () => {
  const lines = cw.changeLines(
    'add_memo',
    { customer: { id: 7, note: '옛 메모' } },
    { customer: { id: 7, note: '옛 메모\n[2026-12-02 도로시] 다음 주 픽업' } },
    { label: '고객 #7', appended: '[2026-12-02 도로시] 다음 주 픽업' },
  );
  assert.deepEqual(lines, ['고객 #7', '지금 메모 끝줄: 옛 메모', '덧붙일 줄: [2026-12-02 도로시] 다음 주 픽업']);
});

test('companyWrite: payment lines use each line currency, never a mixed total', () => {
  const details = {
    customer: { id: 7, name: '테스트상회' },
    account: { id: 2, name: 'GCash', currency: 'PHP' },
    allocations: [
      { type: 'shipment', id: 1, label: 'DRY35-C1', amount: 6000, currency: 'PHP' },
      { type: 'custom_doc', id: 9, label: 'R-1', amount: 3000, currency: 'PHP' },
    ],
    shortfall: [{ type: 'shipment', id: 2, label: 'DRY35-C2', currency: 'PHP', still_owed: '500.00' }],
  };
  const lines = cw.changeLines('record_payment', {}, { batch: { amount: '9000.00', currency: 'PHP' } }, details);
  assert.deepEqual(lines, ['DRY35-C1: ₱6,000.00 갚음', 'R-1: ₱3,000.00 갚음', 'DRY35-C2: 아직 ₱500.00 남음']);
  assert.ok(!lines.some((l) => l.includes('₩')));
  const pay = cw.paymentOf('record_payment', { amount: '9000', currency: 'PHP', account_id: 2 }, { after: { batch: { amount: '9000.00', currency: 'PHP' } }, details });
  assert.deepEqual(pay, { amount: '9000.00', currency: 'PHP', account: 'GCash (PHP)' });
  assert.equal(cw.paymentOf('add_memo', {}, { after: {}, details: {} }), null);
});

test('companyWrite: voyage dates list only changed fields', () => {
  const lines = cw.changeLines(
    'set_voyage_dates',
    { voyage: { voyage_code: 'DRY35', departure_date: '2026-12-01', arrival_date: null, mict_arrival_date: '2026-12-20' } },
    { voyage: { voyage_code: 'DRY35', departure_date: '2026-12-03', arrival_date: '2026-12-15', mict_arrival_date: '2026-12-20' } },
    { voyage_code: 'DRY35', mode: 'DRY' },
  );
  assert.deepEqual(lines, ['DRY35', '출항일: 2026-12-01 → 2026-12-03', '입항일: (없음) → 2026-12-15']);
});

test('companyWrite: quote lines and total in the quote currency', () => {
  const lines = cw.changeLines(
    'create_quote',
    { customer: { id: 7 } },
    {
      document: { doc_type: 'quote', doc_no: 'Q-20261202-(번호)', currency: 'KRW', vat_inclusive: true, vat_rate_pct: 10, total_amount: 110000 },
      items: [{ desc: '포장비', qty: 2, unit_price: 50000, amount: 100000 }],
    },
    { subtotal: 100000, total: 110000 },
  );
  assert.deepEqual(lines, ['포장비 × 2 @ ₩50,000 = ₩100,000', '합계 ₩110,000 (부가세 10% 포함) · 새 견적서 Q-20261202-(번호)']);
});

test('companyWrite: unknown op falls back to changed fields only', () => {
  assert.deepEqual(cw.changeLines('other', { a: { b: 1, c: 2 } }, { a: { b: 1, c: 3 } }, {}), ['a.c: 2 → 3']);
  assert.equal(cw.flatDiff({}, Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`k${i}`, i])), 3).length, 4);
});

test('companyWrite: customer-notify warnings come first and are strong', () => {
  const rows = cw.warningRows(['상태를 뒤로 돌려요', '고객에게 알림이 갑니다 … 약 30분 뒤 자동'], true);
  assert.deepEqual(rows, [
    { text: '고객에게 알림이 갑니다 … 약 30분 뒤 자동', strong: true },
    { text: '상태를 뒤로 돌려요', strong: false },
  ]);
  const added = cw.warningRows([], true);
  assert.equal(added.length, 1);
  assert.ok(added[0].strong && added[0].text.startsWith('고객에게 알림이 갑니다'));
  assert.deepEqual(cw.warningRows(['고객에게 알림이 갈 수 있어요'], false), [{ text: '고객에게 알림이 갈 수 있어요', strong: true }]);
  assert.deepEqual(cw.warningRows(undefined, false), []);
});

test('companyWrite: error texts for conflicts, expiry and refused undo', () => {
  assert.match(cw.writeErrorText({ error: 'changed_meanwhile' }, 'apply'), /^그 사이 바뀌었어요 — 다시 확인해 주세요/);
  assert.match(cw.writeErrorText({ error: 'changed_meanwhile' }, 'undo'), /되돌리지 않았어요/);
  assert.match(cw.writeErrorText({ error: 'expired' }, 'apply'), /다시 확인/);
  assert.match(cw.writeErrorText({ error: 'undo_refused', message_ko: '선수금으로 처리된 입금이에요' }, 'undo'), /선수금으로 처리된 입금이에요.*관리자 화면/);
  assert.equal(cw.writeErrorText({ error: 'no_change', message_ko: '이미 그 상태예요.' }, 'preview'), '이미 그 상태예요.');
  assert.ok(cw.needsRepreview('changed_meanwhile') && cw.needsRepreview('expired') && !cw.needsRepreview('undo_refused'));
  assert.match(cw.previewErrorForModel({ ok: false, error: 'memo_too_long', room_left: 12 }), /남은 자리 12자/);
  assert.match(cw.previewErrorForModel({ ok: false, error: 'amount_exceeds_outstanding', outstanding_total: '8000.00', excess: '1000.00', currency: 'PHP' }), /₱8,000.00보다 ₱1,000.00/);
});

test('companyWrite: undo window from Manila server time', () => {
  const now = Date.parse('2026-12-02T10:00:00+08:00');
  assert.equal(cw.manilaMs('2026-12-03 10:00:00'), Date.parse('2026-12-03T10:00:00+08:00'));
  assert.equal(cw.undoLeft('2026-12-03 09:59:00', now), '12/03 09:59까지');
  assert.equal(cw.undoLeft('2026-12-02 09:00:00', now), null);
  assert.equal(cw.undoLeft(null, now), null);
});

test('companyWrite: log rows parse, describe and find the latest undoable', () => {
  const now = Date.parse('2026-12-02T10:00:00+08:00');
  const rows = cw.parseLogRows({
    ok: true,
    rows: [
      { id: 3, change_id: 'c3', event: 'apply_conflict', op: 'add_memo', summary_ko: '메모', at: '2026-12-02 09:50:00', change: null },
      { id: 2, change_id: 'c2', event: 'apply', op: 'set_shipment_status', summary_ko: '상태 변경', at: '2026-12-02 09:40:00', change: { state: 'applied', undo_until: '2026-12-03 09:40:00', can_undo: true } },
      { id: 1, change_id: 'c1', event: 'apply', op: 'add_memo', summary_ko: '', at: '2026-12-01 08:00:00', change: { state: 'undone', undo_until: '2026-12-02 08:00:00', can_undo: false } },
      'junk',
    ],
  });
  assert.equal(rows.length, 3);
  assert.equal(cw.latestUndoable(rows, now)?.change_id, 'c2');
  assert.equal(cw.logRowText(rows[1], now), '12/02 09:40 · 적용 · 상태 변경 · 되돌리기 가능(12/03 09:40까지)');
  assert.equal(cw.logRowText(rows[2], now), '12/01 08:00 · 적용 · 메모 추가 · (나중에 되돌림)');
  assert.match(cw.logRowText(rows[0], now), /적용 안 됨\(그 사이 바뀜\)/);
  assert.deepEqual(cw.parseLogRows(null), []);
});

test('companyWrite: preview normalization and the model text say nothing changed yet', () => {
  assert.equal(cw.normalizePreview({ ok: false, error: 'x' }), null);
  const p = cw.normalizePreview({ ok: true, change_id: 'abc', op: 'set_shipment_status', summary_ko: 'DRY35-C123 상태를 배송중으로', customer_notify: true });
  assert.ok(p);
  assert.deepEqual(p!.warnings, []);
  const text = cw.previewForModel(p!, ['상태: 통관 → 배송중']);
  assert.match(text, /^awaiting_user_confirmation — 아직 회사 자료는 바뀌지 않았어요/);
  assert.match(text, /고객에게 알림이 갑니다/);
  assert.match(text, /\[적용\]을 눌러야만/);
});

test('companyWrite: ledger create/delete/edit lines come from the server view rows, one currency per line', () => {
  const row = { id: 12, 날짜: '2026-11-12', 계좌: 'TestCash', 통화: 'PHP', 구분: '출금', 유형: '지출', 금액: '₱500.00', 적요: '테스트 지출', 거래처: '', 분류: 'Meal', 항차: '' };
  assert.deepEqual(cw.changeLines('create_txn', {}, {}, { kind: 'single', view: { before: [], after: [{ ...row, id: null }] } }), [
    '새 거래: 2026-11-12 TestCash 출금 ₱500.00 · 지출 · 테스트 지출 · 분류 Meal',
  ]);
  assert.deepEqual(cw.changeLines('delete_txn', {}, {}, { kind: 'single', view: { before: [row], after: [] } }), [
    '지울 거래 #12: 2026-11-12 TestCash 출금 ₱500.00 · 지출 · 테스트 지출 · 분류 Meal',
  ]);
  const edited = cw.changeLines('edit_txn', {}, {}, { kind: 'single', view: { before: [row], after: [{ ...row, 금액: '₱650.00', 적요: '' }] } });
  assert.deepEqual(edited, ['거래 #12 (출금 ₱500.00)', '  금액: ₱500.00 → ₱650.00', '  적요: 테스트 지출 → (없음)']);
  assert.deepEqual(cw.changeLines('edit_txn', {}, {}, { view: { before: [row], after: [row] } }), ['바뀌는 칸 없음']);
});

test('companyWrite: ledger money confirm uses the account currency and keeps an exchange pair apart', () => {
  const single = cw.moneyConfirmOf('create_txn', {}, { after: {}, details: { kind: 'single', money: { amount: '500.00', currency: 'PHP', direction: 'out' } } });
  assert.equal(single?.question, '₱500.00 출금 거래를 장부에 넣을까요?');
  assert.equal(single?.yes, '네, 넣을게요');
  const fx = cw.moneyConfirmOf('create_txn', {}, {
    after: {},
    details: { kind: 'transfer', money: { amount: '100000', currency: 'KRW', direction: 'out' }, in_money: { amount: '4000.00', currency: 'PHP' } },
  });
  assert.equal(fx?.currency, 'KRW');
  assert.equal(fx?.sub, '회사 장부 · 자금이동 · 받은 금액 ₱4,000.00(따로)');
  assert.ok(!fx?.question.includes('₱'));
  const del = cw.moneyConfirmOf('delete_txn', {}, { after: {}, details: { kind: 'transfer', money: { amount: '3000.00', currency: 'PHP', direction: 'out' } } });
  assert.equal(del?.question, '₱3,000.00 자금이동 거래를 장부에서 지울까요? (두 줄 같이)');
  assert.equal(cw.moneyConfirmOf('edit_txn', {}, { after: {}, details: { money: { amount: '90000', currency: 'KRW', direction: 'in' } } })?.yes, '네, 고칠게요');
  assert.ok(cw.WRITE_OPS.includes('delete_txn') && cw.LEDGER_OPS.has('edit_txn') && cw.OP_LABEL.create_txn === '장부 거래 넣기');
});

test('companyWrite: ledger refusals tell the model not to work around them', () => {
  const closed = cw.previewErrorForModel({ ok: false, error: 'month_closed', message_ko: '2026-01 결산이 마감된 달이에요.' });
  assert.ok(closed.includes('마감을 풀지 않아요'));
  const linked = cw.previewErrorForModel({ ok: false, error: 'linked_elsewhere', message_ko: '고객 통합입금(고객 통합입금 내역 화면)과 연결돼 있어요.' });
  assert.ok(linked.includes('고객 통합입금 내역 화면') && linked.includes('우회'));
});
