// 견적서 한 번에: 품목별 운임 → 견적서 품목 줄, 영수증 두 번 확인, 적용된 문서(사이트 주소·이미지 글·고객에게 보낼 글).
// 고객 이름은 모두 가짜(공개 저장소).
import assert from 'node:assert/strict';
import { test } from 'node:test';

import * as cw from '../src/lib/companyWrite';
import { computeItemized, itemizedQuoteLines, itemizedText, QUOTE_MAX_LINES } from '../src/lib/quickQuote';

test('itemized → quote lines: one line per item, applied amount, basis in desc, qty 1', () => {
  const r = computeItemized(
    [
      { name: 'A 골조', kg: 1392.54, cbm: 2.1 },
      { name: 'B 판넬', kg: 600, cbm: 7.62 },
      { name: 'C 빈칸', kg: 0, cbm: 0 },
    ],
    900,
    260000,
  );
  const lines = itemizedQuoteLines(r, 900, 260000, 'KRW');
  assert.equal(lines.length, 3);
  assert.deepEqual(lines[0], { desc: 'A 골조 (중량 1,392.54kg × ₩900)', qty: 1, unit_price: 1253286 });
  assert.deepEqual(lines[1], { desc: 'B 판넬 (CBM 7.62 × ₩260,000)', qty: 1, unit_price: 1981200 });
  assert.equal(lines[2].unit_price, 0);
  // 합계가 표의 '품목별 큰 값 합산'과 같다.
  assert.equal(lines.reduce((n, l) => n + l.unit_price * l.qty, 0), r.itemMaxTotal);
  // 한 통화 기호만.
  assert.ok(lines.every((l) => !l.desc.includes('₱')));
  const php = itemizedQuoteLines(computeItemized([{ name: 'Box', kg: 10, cbm: 1 }], 50, 9000), 50, 9000, 'PHP');
  assert.deepEqual(php, [{ desc: 'Box (CBM 1 × ₱9,000)', qty: 1, unit_price: 9000 }]);
});

test('itemized → quote lines: long names are cut to fit 255 chars, basis kept', () => {
  const r = computeItemized([{ name: 'X'.repeat(400), kg: 1, cbm: 0 }], 900, 0);
  const [l] = itemizedQuoteLines(r, 900, 0, 'KRW');
  assert.ok(l.desc.length <= 255);
  assert.ok(l.desc.endsWith('(중량 1kg × ₩900)'));
});

test('itemizedText carries the ready quote lines as JSON, or asks when over 30 items', () => {
  const t = itemizedText({ items: [{ name: 'A', kg: 100, cbm: 1 }], rate_kg: 900, rate_cbm: 260000, currency: 'KRW' });
  const json = t.slice(t.lastIndexOf('\n') + 1);
  assert.deepEqual(JSON.parse(json), [{ desc: 'A (CBM 1 × ₩260,000)', qty: 1, unit_price: 260000 }]);
  assert.match(t, /company_create_quote/);
  assert.match(t, /currency=KRW/);
  const many = Array.from({ length: QUOTE_MAX_LINES + 1 }, (_, i) => ({ name: `P${i}`, kg: 1, cbm: 0 }));
  const t2 = itemizedText({ items: many, rate_kg: 900, rate_cbm: 1, currency: 'KRW' });
  assert.match(t2, /최대 30줄/);
  assert.ok(!t2.includes('"unit_price"'));
});

test('money confirm: receipts and conversions ask twice like payments; quotes do not', () => {
  const rc = cw.moneyConfirmOf('create_receipt', { currency: 'KRW' }, {
    after: { document: { doc_type: 'receipt', currency: 'KRW', total_amount: '151800.00' } },
    details: { total: 151800 },
  });
  assert.ok(rc);
  assert.equal(rc.amount, '151800');
  assert.equal(rc.currency, 'KRW');
  assert.match(rc.question, /₩151,800 영수증을 만들까요/);
  assert.match(rc.question, /미수금/);
  assert.equal(rc.yes, '네, 만들게요');
  const cv = cw.moneyConfirmOf('convert_quote_to_receipt', { document_id: 7 }, {
    after: { receipt: { currency: 'PHP', total_amount: '11760.00' } },
    details: { total: 11760, currency: 'PHP' },
  });
  assert.ok(cv);
  assert.match(cv.question, /₱11,760\.00 영수증을 전환해 만들까요/);
  assert.equal(cv.yes, '네, 전환할게요');
  const pay = cw.moneyConfirmOf('record_payment', { amount: '9000', currency: 'PHP', account_id: 2 }, { after: { batch: { amount: '9000.00', currency: 'PHP' } }, details: {} });
  assert.equal(pay?.question, '₱9,000.00 입금으로 기록할까요?');
  assert.equal(cw.moneyConfirmOf('create_quote', {}, { after: {}, details: {} }), null);
});

test('change lines for receipt ops', () => {
  const lines = cw.changeLines(
    'convert_quote_to_receipt',
    {},
    { quote: { id: 7, doc_no: 'Q-20261203-0007' }, receipt: { currency: 'PHP', vat_inclusive: 1, vat_rate_pct: 12, total_amount: '11760.00', doc_no: 'R-20261203-(번호)' }, items: [{ desc: 'Box', qty: '1.00', unit_price: '10500.00', amount: '10500.00' }] },
    { quote: { id: 7, doc_no: 'Q-20261203-0007' }, total: 11760 },
  );
  assert.equal(lines[0], '견적서 Q-20261203-0007 → 새 영수증 (견적서는 그대로 남음)');
  assert.match(lines[lines.length - 1], /합계 ₱11,760\.00 \(부가세 12% 포함\)/);
});

test('applied doc: doc_no, total, view path from apply result', () => {
  const q = cw.appliedDocOf('create_quote', {
    after: { document: { doc_type: 'quote', doc_no: 'Q-20261203-0012', currency: 'KRW', total_amount: '30000.00' } },
    result: { document_id: 12, doc_no: 'Q-20261203-0012', admin_view_path: 'receipts/custom_view.php?id=12' },
  });
  assert.deepEqual(q, { documentId: 12, docNo: 'Q-20261203-0012', docType: 'quote', adminViewPath: 'receipts/custom_view.php?id=12', total: '30000.00', currency: 'KRW' });
  const r = cw.appliedDocOf('convert_quote_to_receipt', {
    after: { quote: {}, receipt: { doc_type: 'receipt', doc_no: 'R-20261203-0013', currency: 'PHP', total_amount: '11760.00' } },
    result: { document_id: 13, doc_no: 'R-20261203-0013', doc_type: 'receipt' },
  });
  assert.equal(r?.docType, 'receipt');
  assert.equal(r?.adminViewPath, 'receipts/custom_view.php?id=13');
  assert.equal(r?.currency, 'PHP');
  assert.equal(cw.appliedDocOf('add_memo', { after: {}, result: { document_id: 1 } }), null);
  assert.equal(cw.appliedDocOf('create_receipt', { after: {}, result: {} }), null);
});

test('admin view URL comes from the saved company URL (site root before /backend/)', () => {
  const p = 'receipts/custom_view.php?id=12';
  assert.equal(cw.adminViewUrl('https://example.com/backend/api/dorothy_report.php', p), 'https://example.com/receipts/custom_view.php?id=12');
  assert.equal(cw.adminViewUrl('https://example.com/kf/backend/api/dorothy_report.php?x=1', p), 'https://example.com/kf/receipts/custom_view.php?id=12');
  assert.equal(cw.adminViewUrl('https://example.com:8443/api/dorothy_report.php', p), 'https://example.com:8443/api/receipts/custom_view.php?id=12');
  assert.equal(cw.adminViewUrl('https://example.com/backend/api/dorothy_report.php', '/receipts/custom_view.php?id=1'), 'https://example.com/receipts/custom_view.php?id=1');
  assert.equal(cw.adminViewUrl('', p), null);
  assert.equal(cw.adminViewUrl('not a url', p), null);
  assert.equal(cw.adminViewUrl('ftp://example.com/backend/api/x.php', p), null);
  assert.equal(cw.adminViewUrl('https://example.com/backend/api/x.php', 'javascript:alert(1)'), null);
  assert.equal(cw.adminViewUrl('https://example.com/backend/api/x.php', 'https://evil.test/x'), null);
  assert.equal(cw.adminViewUrl('https://example.com/backend/api/x.php', '../etc/passwd'), null);
  assert.equal(cw.adminViewUrl('https://example.com/backend/api/x.php', ''), null);
});

const DOC = {
  ok: true,
  document: {
    id: 12, doc_type: 'quote', doc_no: 'Q-20261203-0012', customer: { id: 1, name: '테스트상회', name_en: 'TEST TRADING' },
    currency: 'KRW', vat_inclusive: true, vat_rate_pct: 10, subtotal: 100000, total_amount: 110000, note: '', created_at: '2026-12-03 10:00:00',
    items: [{ desc: 'A | 골조 (중량 100kg × ₩900)', qty: 1, unit_price: 90000, amount: 90000 }, { desc: '서류비', qty: 2, unit_price: 5000, amount: 10000 }],
  },
};

test('doc view → image text keeps one currency and shows VAT', () => {
  const d = cw.parseDoc(DOC);
  assert.ok(d);
  const md = cw.docMarkdown(d);
  assert.match(md, /견적서 QUOTATION/);
  assert.match(md, /No\. Q-20261203-0012 · 2026-12-03/);
  assert.match(md, /To: 테스트상회 \/ TEST TRADING/);
  assert.match(md, /\| A \/ 골조 \(중량 100kg × ₩900\) \| 1 \| ₩90,000 \| ₩90,000 \|/);
  assert.match(md, /부가세 VAT 10%: ₩10,000/);
  assert.match(md, /\*\*합계 Total: ₩110,000\*\*/);
  assert.ok(!md.includes('₱'));
  assert.equal(cw.parseDoc({ ok: true, document: {} }), null);
});

test('customer message: short Korean + English with doc_no and total only', () => {
  const m = cw.customerDocMessage({ docType: 'quote', docNo: 'Q-20261203-0012', total: 110000, currency: 'KRW', customerName: '테스트상회' });
  assert.match(m, /^테스트상회님, 안녕하세요\. KF LOGISTICS입니다\./);
  assert.match(m, /견적서\(Q-20261203-0012\)/);
  assert.match(m, /합계 ₩110,000/);
  assert.match(m, /quotation Q-20261203-0012\. Total: ₩110,000/);
  const r = cw.customerDocMessage({ docType: 'receipt', docNo: 'R-20261203-0013', total: '11760.00', currency: 'PHP' });
  assert.match(r, /^안녕하세요/);
  assert.match(r, /청구 금액은 ₱11,760\.00/);
  assert.match(r, /Amount due: ₱11,760\.00/);
  assert.ok(!r.includes('₩'));
});

test('new ops are known write ops with labels', () => {
  for (const op of ['convert_quote_to_receipt', 'create_receipt'] as const) {
    assert.ok(cw.WRITE_OPS.includes(op));
    assert.ok(cw.OP_LABEL[op]);
    assert.ok(cw.DOC_OPS.has(op) && cw.MONEY_OPS.has(op));
  }
  assert.ok(cw.DOC_OPS.has('create_quote') && !cw.MONEY_OPS.has('create_quote'));
  assert.match(cw.previewErrorForModel({ ok: false, error: 'already_converted', message_ko: '이미 영수증으로 전환된 견적서예요.', receipt_id: 13 }), /영수증 id 13/);
});
