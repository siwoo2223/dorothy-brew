import assert from 'node:assert/strict';
import test from 'node:test';

import { excelTable, markdownTables, reportDoc, reportFileLink } from '../src/lib/reportFile';
import { parseAppLink, screenHref } from '../src/lib/screenLinks';
import { teamReport, TEAM, type MemberResult } from '../src/lib/team';

const team = { emoji: '🧾', name: '구매팀' };
const NOW = '2026-12-15T03:00:00.000Z';

const REPORT = [
  '결론: 2주 안에 다시 살 품목 2개.',
  '',
  '| 품목 | 다음 구매 |',
  '|---|---|',
  '| 고등어 | 12/20 |',
  '',
  '| 품목 | 원가 | 마진 |',
  '|---|---:|---:|',
  '| **에버휩** | 2,494 | -16% |',
  '| 진라면 | 1,487 |',
  '| 농부가 어묵 | 1,507 | -16% |',
].join('\n');

test('markdownTables: 표마다 머리글+행, 구분선 빼고 **굵게** 벗김', () => {
  const t = markdownTables(REPORT);
  assert.equal(t.length, 2);
  assert.deepEqual(t[0], [['품목', '다음 구매'], ['고등어', '12/20']]);
  assert.deepEqual(t[1][1], ['에버휩', '2,494', '-16%']);
});

test('excelTable: 행이 가장 많은 표, 짧은 행은 빈칸으로 채움', () => {
  const x = excelTable(REPORT);
  assert.deepEqual(x?.headers, ['품목', '원가', '마진']);
  assert.equal(x?.rows.length, 3);
  assert.deepEqual(x?.rows[1], ['진라면', '1,487', '']);
  assert.equal(excelTable('표 없는 글입니다.'), null);
});

test('reportDoc: 보관함 보고서(PDF 본문 + 엑셀 표), 빈 보고서는 null', () => {
  const d = reportDoc(team, '재구매 점검', REPORT, NOW);
  assert.ok(d);
  assert.equal(d.kind, 'report');
  assert.equal(d.format, 'pdf');
  assert.equal(d.title, '구매팀 재구매 점검 2026-12-15');
  assert.equal(d.customer, '구매팀');
  assert.ok(d.content?.startsWith('# 🧾 구매팀 재구매 점검 2026-12-15\n\n결론'));
  assert.deepEqual(d.headers, ['품목', '원가', '마진']);

  const plain = reportDoc(team, '', '표 없이 글로만 쓴 보고서입니다. 충분히 깁니다.', NOW);
  assert.equal(plain?.title, '구매팀 보고서 2026-12-15');
  assert.equal(plain?.headers, undefined);
  assert.equal(reportDoc(team, 'x', '  짧음 ', NOW), null);
});

test('reportFileLink → 보관함에서 그 문서를 펼치는 앱 링크', () => {
  const link = reportFileLink('d1 x', true);
  assert.match(link, /PDF·엑셀/);
  assert.doesNotMatch(reportFileLink('d1', false), /엑셀/);
  const url = /\((dorothy:[^)]+)\)/.exec(link)?.[1] ?? '';
  const req = parseAppLink(url);
  assert.deepEqual(screenHref(req!), { pathname: '/documents', params: { id: 'd1 x' } });
  assert.deepEqual(screenHref({ screen: 'documents' }), { pathname: '/documents' });
});

test('teamReport: 보고서 파일 링크를 팀장에게 넘김', () => {
  const r: MemberResult = { member: TEAM[0], task: '정리', ok: true, text: '본문', ms: 1000, fileLink: '[📄 보고서 파일로 보기 (PDF)](dorothy:/documents?code=a)' };
  const out = teamReport([r]);
  assert.match(out, /보고서 파일: \[📄/);
  assert.match(out, /링크를 그대로 붙이세요/);
});
