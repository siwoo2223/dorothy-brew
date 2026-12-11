// 휴대폰 화면 대신 조작(#252 ①)의 순수 함수: 막을 앱, 민감한 칸·글, 화면 글, 확인 카드 만들기(아무것도 실행 안 함).
import assert from 'node:assert/strict';
import { test } from 'node:test';

import * as p from '../src/lib/phoneControl';

const node = (o: Partial<p.PhoneNode> & { id: number }): p.PhoneNode => ({
  text: '', desc: '', viewId: '', cls: 'TextView', clickable: false, editable: false, scrollable: false, checked: null, password: false, bounds: [0, 0, 100, 50], ...o,
});

const screen: p.PhoneScreen = {
  seq: 7,
  package: 'com.coupang.mobile',
  truncated: false,
  nodes: [
    node({ id: 0, text: '주문목록', cls: 'Button', clickable: true, bounds: [0, 100, 200, 160] }),
    node({ id: 1, text: '', desc: '검색', viewId: 'search_box', cls: 'EditText', editable: true }),
    node({ id: 2, text: '(비밀번호 칸)', cls: 'EditText', editable: true, password: true }),
    node({ id: 3, text: '', cls: 'EditText', editable: true, viewId: 'otp_input' }),
    node({ id: 4, text: '상품 목록', cls: 'RecyclerView', scrollable: true }),
  ],
};

test('blockedReason: banking/payment/OTP apps and Dorothy are refused; settings are read-only', () => {
  for (const pkg of ['com.globe.gcash.android', 'com.paymaya', 'com.kakaobank.channel', 'viva.republica.toss', 'com.google.android.apps.authenticator2', 'com.bdo.mobilebanking', 'com.dorothybrew.app', 'com.binance.dev', 'com.google.android.apps.walletnfcrel']) {
    assert.ok(p.blockedReason(pkg, true), pkg);
    assert.ok(p.blockedReason(pkg, false), pkg);
  }
  assert.equal(p.blockedReason('com.android.settings', true), null);
  assert.match(p.blockedReason('com.android.settings', false) ?? '', /보기만/);
  for (const pkg of ['com.coupang.mobile', 'com.kakao.talk', 'com.lazada.android', 'com.shopee.ph', 'com.grabtaxi.passenger']) {
    assert.equal(p.blockedReason(pkg, false), null, pkg);
  }
});

test('appPackage: known names and package-shaped strings only', () => {
  assert.equal(p.appPackage('쿠팡'), 'com.coupang.mobile');
  assert.equal(p.appPackage('Coupang'), 'com.coupang.mobile');
  assert.equal(p.appPackage('com.example.app'), 'com.example.app');
  assert.equal(p.appPackage('아무 앱'), '');
  assert.equal(p.appPackage(null), '');
});

test('sensitiveField and looksLikeCardNumber', () => {
  assert.equal(p.sensitiveField(screen.nodes[2]), true);
  assert.equal(p.sensitiveField(screen.nodes[3]), true);
  assert.equal(p.sensitiveField(node({ id: 9, desc: '카드 번호' })), true);
  assert.equal(p.sensitiveField(screen.nodes[1]), false);
  assert.equal(p.looksLikeCardNumber('4111 1111 1111 1111'), true); // 공개 테스트 카드번호
  assert.equal(p.looksLikeCardNumber('4111-1111-1111-1112'), false); // Luhn 불통과
  assert.equal(p.looksLikeCardNumber('주문번호 2026120112'), false);
});

test('parseScreen keeps the native shape and rejects failures', () => {
  assert.equal(p.parseScreen({ ok: false, error: 'blocked', message: 'x' }), null);
  assert.equal(p.parseScreen(null), null);
  const s = p.parseScreen({ ok: true, seq: 3, package: 'a.b', truncated: true, nodes: [{ id: 0, text: 'A', clickable: true, bounds: [1, 2, 3, 4] }] });
  assert.equal(s?.seq, 3);
  assert.equal(s?.nodes[0].clickable, true);
  assert.deepEqual(s?.nodes[0].bounds, [1, 2, 3, 4]);
  assert.equal(s?.truncated, true);
});

test('screenText: one compact line per node with id, flags and centre', () => {
  const t = p.screenText(screen);
  const lines = t.split('\n');
  assert.match(lines[0], /앱: com\.coupang\.mobile · 화면 번호 7 · 칸 5개/);
  assert.equal(lines[1], '[0] Button "주문목록" {누름} @100,130');
  assert.match(t, /\[1\] EditText \(검색\) #search_box \{입력\}/);
  assert.match(t, /\[2\] EditText "\(비밀번호 칸\)"/);
  assert.match(p.screenText({ ...screen, truncated: true }), /칸이 많아/);
});

test('describePhoneAction in Korean', () => {
  assert.equal(p.describePhoneAction('open_app', { packageName: 'com.coupang.mobile' }, 'com.coupang.mobile'), '앱 열기: com.coupang.mobile');
  assert.equal(p.describePhoneAction('click', { nodeId: 0 }, '주문목록'), '누르기: ‘주문목록’');
  assert.match(p.describePhoneAction('type', { nodeId: 1, text: '물티슈' }, '검색'), /글 넣기: ‘검색’에 "물티슈" \(보내기는 안 누름\)/);
  assert.equal(p.describePhoneAction('scroll', { direction: 'up' }), '위로 넘기기');
  assert.equal(p.describePhoneAction('back', {}), '뒤로 가기');
});

test('proposePhoneAction: builds one card from the last screen and refuses unsafe ones', () => {
  const ok = p.proposePhoneAction({ kind: 'click', description: '주문목록 누르기', node_id: 0 }, screen, 'id1');
  assert.ok('action' in ok);
  if ('action' in ok) {
    assert.equal(ok.action.kind, 'phoneAction');
    assert.deepEqual(ok.action.args, { seq: 7, nodeId: 0 });
    assert.equal(ok.action.target, '주문목록');
    assert.equal(ok.action.app, 'com.coupang.mobile');
  }
  const open = p.proposePhoneAction({ kind: 'open_app', description: '', package: '쿠팡' }, null, 'id2');
  assert.ok('action' in open && open.action.args.packageName === 'com.coupang.mobile');

  const err = (input: Record<string, unknown>, last: p.PhoneScreen | null = screen) => {
    const r = p.proposePhoneAction(input, last, 'x');
    assert.ok('error' in r, JSON.stringify(input));
    return 'error' in r ? r.error : '';
  };
  assert.match(err({ kind: 'click', node_id: 0 }, null), /phone_screen/);
  assert.match(err({ kind: 'click', node_id: 99 }), /99번 칸이 방금 본 화면에 없어요/);
  assert.match(err({ kind: 'click', node_id: null }), /칸 번호/);
  assert.match(err({ kind: 'type', node_id: 2, text: 'abc' }), /비밀번호/);
  assert.match(err({ kind: 'type', node_id: 3, text: '123456' }), /인증번호|비밀번호/);
  assert.match(err({ kind: 'type', node_id: 1, text: '4111 1111 1111 1111' }), /카드번호/);
  assert.match(err({ kind: 'type', node_id: 1, text: '인증번호 482913' }), /인증번호/);
  assert.match(err({ kind: 'type', node_id: 0, text: 'abc' }), /글을 넣는 칸이 아니/);
  assert.match(err({ kind: 'open_app', package: 'com.globe.gcash.android' }), /은행·결제/);
  assert.match(err({ kind: 'click', node_id: 0 }, { ...screen, package: 'com.paymaya' }), /은행·결제/);
  assert.match(err({ kind: 'click', node_id: 0 }, { ...screen, package: 'com.android.settings' }), /보기만/);
  assert.match(err({ kind: 'delete_everything' }), /모르는 동작/);

  const typed = p.proposePhoneAction({ kind: 'type', node_id: 1, text: '물티슈' }, screen, 'id3');
  assert.ok('action' in typed && typed.action.args.text === '물티슈' && typed.action.args.seq === 7);
  const sc = p.proposePhoneAction({ kind: 'scroll', node_id: null, direction: 'down' }, screen, 'id4');
  assert.ok('action' in sc && sc.action.args.nodeId === -1 && sc.action.args.direction === 'down');
  const back = p.proposePhoneAction({ kind: 'back' }, null, 'id5');
  assert.ok('action' in back);
});

test('without the native module: off, and reading or running refuses cleanly', async () => {
  assert.equal(p.phoneControlSupported(), false);
  assert.equal(p.phoneControlEnabled(), false);
  const r = await p.readPhoneScreen('com.coupang.mobile');
  assert.ok('error' in r);
  const run = await p.runApprovedPhoneAction({ id: 'a', kind: 'phoneAction', cmd: 'back', args: {}, text: '뒤로', target: '', app: '' });
  assert.equal(run.ok, false);
});
