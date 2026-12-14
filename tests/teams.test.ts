// 2026-12-13 업무 분업: 한국 / 마닐라 / 세부 / 개인 / 부업.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { assignTeam, buildTeamBoard, emptyTeamMap, guessTeam, noiseKind, NOISE, parseTeam, parseTeamMap, teamBoardText, UNSORTED } from '../src/lib/teamsText';

describe('parseTeam / guessTeam', () => {
  it('reads team names and aliases', () => {
    assert.equal(parseTeam('세부팀'), '세부');
    assert.equal(parseTeam(' Manila '), '마닐라');
    assert.equal(parseTeam('부업'), '부업');
    assert.equal(parseTeam('영업'), null);
  });
  it('guesses from room names, region before company', () => {
    assert.equal(guessTeam('KF CEBU'), '세부');
    assert.equal(guessTeam('MANILA OFFICE'), '마닐라');
    assert.equal(guessTeam('부산 창고 김실장'), '한국');
    assert.equal(guessTeam('엄마'), '개인');
    assert.equal(guessTeam('미소치킨'), null);
  });
});

describe('buildTeamBoard', () => {
  const room = (name: string, last = 1) => ({ key: `카카오톡 · ${name}`, name, count: 3, last, lastText: '안녕', senders: 2 });
  it('fixed assignments win over guesses; unknown goes to 미분류', () => {
    let map = emptyTeamMap();
    map = assignTeam(map, { room: '미소치킨' }, '부업');
    map = assignTeam(map, { id: 't1' }, '한국');
    const board = buildTeamBoard({
      rooms: [room('KF CEBU', 2), room('미소치킨', 3), room('알수없는방', 1)],
      tasks: [{ id: 't1', title: '서류 정리' }, { id: 't2', title: '마닐라 사무실 월세' }],
      followups: [{ id: 'f1', who: 'MANILA OFFICE', what: '견적 회신' }],
      map,
    });
    assert.deepEqual(board['세부'].rooms.map((r) => r.name), ['KF CEBU']);
    assert.equal(board['세부'].guessed, 1);
    assert.deepEqual(board['부업'].rooms.map((r) => r.name), ['미소치킨']);
    assert.equal(board['부업'].guessed, 0);
    assert.deepEqual(board[UNSORTED].rooms.map((r) => r.name), ['알수없는방']);
    assert.deepEqual(board['한국'].tasks.map((t) => t.id), ['t1']);
    assert.deepEqual(board['마닐라'].tasks.map((t) => t.id), ['t2']);
    assert.deepEqual(board['마닐라'].followups.map((f) => f.id), ['f1']);
    const text = teamBoardText(board, { hours: 48 });
    assert.match(text, /## 세부팀 \(추측으로 넣은 것 1개\)/);
    assert.match(text, /## 개인팀\n- 최근 움직임 없음/);
    assert.match(text, /## 미분류/);
    assert.match(teamBoardText(board, { only: '부업', hours: 48 }), /^## 부업팀/);
  });
});

describe('team map storage', () => {
  it('round-trips and drops unknown teams', () => {
    const map = assignTeam(emptyTeamMap(), { room: 'KF Cebu' }, '세부');
    assert.deepEqual(parseTeamMap(JSON.stringify(map)).rooms, { 'kf cebu': '세부' });
    assert.deepEqual(parseTeamMap('{"rooms":{"a":"영업"},"items":{"b":"개인"}}'), { rooms: {}, items: { b: '개인' } });
    assert.deepEqual(parseTeamMap('broken'), emptyTeamMap());
    assert.deepEqual(assignTeam(map, { room: 'kf cebu' }, null).rooms, {});
  });
});

// 2026-12-14 팀 현황.md에서 실제로 잘못 들어간 방들(광고·오픈채팅이 지역 팀으로, 앱 알림이 마닐라로).
describe('광고·오픈채팅·앱 알림 걸러 내기', () => {
  const R = (name: string, lastText: string, senders = 1) => ({ key: `카카오톡 · ${name}`, name, count: 3, last: 1, lastText: `${name}: ${lastText}`, senders });
  const noise = [
    R('티비 보는 라이언', '🎊🎊 안녕하세요 ^^ 서울감자탕에서 🥩🥩신메뉴출시 🥩🥩했습니다. 한국에서 공수해온', 5),
    R('손흔드는 라이언', '아이폰13 128GB 배터리 효율 78% 16,000페소 팝니다', 4),
    R('필공구, 한국맛집, 한국연초, 쇼핑', '(광고)딸기와 과메기, 생굴.', 3),
    R('만두집', '🍢 K-STREET EATS 만두분식집 🍜 🇰🇷 한국 분식의 맛과 추억을 한곳에서!', 2),
    R('리쳐', '🇰🇷 필리핀 한국어·영어·타갈로그 통번역 전문 🇵🇭 기업, 관공서 출장'),
    R('❤️필리핀 환전 페소 테더 클락 마닐라❤️', '45 만페소 팝니다 21.7 분할가능!!', 6),
    R('보보/거주/마카티', '🔥 마닐라 말라떼의 밤을 책임질 No.1 클럽, LOBO SUPERCLUB! 12월 1일 리뉴얼 오픈!', 4),
    R('테라칸', '앙헬레스 워킹스트릿초입에서 성업중인 BAR를 새로운 운영자분께 맡기고자', 2),
    R('귀여미', '세부에 위치한 클럽필리피노골프장 회원권을 판매하려고 합니다'),
    R('Gwangju-wany', '🇰🇷 세부 광주식당 | Gwangju Dining House 🍚 든든한 한 끼부터 늦은 밤 술자리까지!', 3),
    R('세부시티 SHINE\'S KTV BAR', '✨ [SHINE KTV] 💥12월12일13일 25일 싼타걸 이벤트', 2),
    R('Club Yoko JTV(cebu)', '😀안녕하세요. YOKO JTV 입니다.', 2),
    R('임선만(Da Won)', '세부 다원입니다~ 📌 오늘 점심 백반 메뉴 입니다!!', 2),
    R('퓨어레인 비타레인 필리핀', '♥퓨어레인이 더 고급스럽고, 더 좋은 성능으로 업그레이드 됐습니다♥ ♥우리 가족을 위한 선물♥', 2),
    R('정현우', '🚗 종일 일정엔 든든한 1일 렌트, 짧은 이동엔 합리적인 픽드랍까지!', 2),
    R('E-EASY광고', '🛳🛳☆수빅 K-2 호핑 투어, 럭셔리 요트 투어☆', 3),
    R('애드킹', '💚💚 메가 스파&마사지 💚💚 안녕하세요.'),
    R('Claude가 권한을 요청합니다: Bash', 'Merge kf-project PR 195'),
    R('⚡ Leo-Brain 야간 기록', '12/13 야간기록 완료: 마닐라 미반출 컨테이너 2개'),
  ];
  const work = [
    R('KF 한국지사', '국가대패 ,샤브연리지 어디로 잡을까요?'),
    R('KF MANILA OFFICE', '@Warren who book this?'),
    R('KF CEBU', '@Diana Tonog can U check ETA of frozen container going to cebu?'),
    R('KF 양대리', '@Sky 주소 확인 부탁드려요', 4),
    R('KF 손팀장', '예상도착일자 확인하고 말씀드리겠습니다~'),
    R('KF - 비비큐 (세부)', '신메뉴 박스 몇 개 보내요'), // 회사 방은 광고 낱말이 있어도 일하는 방
    R('마닐라 승우 실장', '카카오톡 프로필', 2),
    R('JAMES', '과장님 안녕하세요. 감기가 좀 심하게 걸려서 오전에 약좀 타고 출근할 예정이요.'),
    R('부수입만들기', '네, 내일 오전 10시(마닐라 시간)로 이미 예약돼 있어요.'),
  ];

  it('광고·오픈채팅·앱 알림은 팀 판에서 뺀다', () => {
    for (const r of noise) assert.ok(noiseKind(emptyTeamMap(), r), `${r.name} 은 빼야 함`);
    assert.equal(noiseKind(emptyTeamMap(), noise[17]), '앱 알림');
  });

  it('회사 방·1:1 업무 방은 빼지 않는다', () => {
    for (const r of work) assert.equal(noiseKind(emptyTeamMap(), r), null, `${r.name} 은 남겨야 함`);
  });

  it('사장님이 팀을 정해 준 방은 광고처럼 보여도 그 팀', () => {
    const map = assignTeam(emptyTeamMap(), { room: '테라칸' }, '부업');
    assert.equal(noiseKind(map, noise[7]), null);
    const board = buildTeamBoard({ rooms: [noise[7]], tasks: [], followups: [], map });
    assert.deepEqual(board['부업'].rooms.map((r) => r.name), ['테라칸']);
  });

  it('판: 뺀 방은 개수만, 부수입만들기는 부업, 단체방은 글로 추측하지 않음, 미분류는 회사 방 먼저', () => {
    const board = buildTeamBoard({
      rooms: [...noise, ...work, R('서울문 김상수', '사진을 보냈습니다.', 2), R('아무 단체방', '한국 가는 사람 있나요', 3)],
      tasks: [],
      followups: [],
      map: emptyTeamMap(),
    });
    assert.equal(board[NOISE].rooms.length, noise.length);
    assert.deepEqual(board['부업'].rooms.map((r) => r.name), ['부수입만들기']);
    assert.ok(board['한국'].rooms.some((r) => r.name === '서울문 김상수')); // 이름으로는 추측
    assert.ok(board[UNSORTED].rooms.some((r) => r.name === '아무 단체방')); // 단체방 글로는 추측 안 함
    assert.deepEqual(board[UNSORTED].rooms.slice(0, 2).map((r) => r.name).sort(), ['KF 손팀장', 'KF 양대리']);
    const text = teamBoardText(board, { hours: 72 });
    assert.match(text, /## 뺀 방\(광고·오픈채팅·앱 알림 19개\)/);
    assert.doesNotMatch(text, /티비 보는 라이언 ·/);
  });

  it('부업·투자 낱말이 지역보다 먼저', () => {
    assert.equal(guessTeam('블로그 작업 시작 (주제: 필리핀 한식 식자재 해상 배송 가이드, 한국)'), '부업');
    assert.equal(guessTeam('PDAX·GCash 답장 확인 및 재문의 (XRP 623.3434)'), '개인');
    assert.equal(guessTeam('커피숍 리스트 정리 (마닐라·세부)'), '세부');
  });
});
