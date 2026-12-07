import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';

import { _setKfDepsForTests, kfSyncIfDue, kfSyncToolText, type KfDeps } from '../src/lib/kfSync';
import { GONE_NOTE, pageBody } from '../src/lib/kfSyncText';

// 가짜 드라이브(메모리)로 하루 한 번 돌기를 확인한다. 값은 모두 가짜다.

type Src = { id: string; name: string; mimeType: string; modifiedTime?: string; text: string | Error };

function fake(init: { sources?: Src[]; pages?: Record<string, string>; folder?: boolean; available?: boolean } = {}) {
  const state = {
    sources: init.sources ?? [],
    pages: { ...(init.pages ?? {}) } as Record<string, string>,
    kv: {} as Record<string, string>,
    logs: [] as string[],
    writes: [] as string[],
    reads: 0,
  };
  const deps: KfDeps = {
    available: async () => init.available ?? true,
    sourceFiles: async () => state.sources.map(({ id, name, mimeType, modifiedTime }) => ({ id, name, mimeType, modifiedTime })),
    sourceFolderExists: async () => init.folder ?? true,
    pageNames: async () => Object.keys(state.pages),
    readSource: async (f) => {
      state.reads++;
      const s = state.sources.find((x) => x.id === f.id);
      if (!s) throw new Error('없음');
      if (s.text instanceof Error) throw s.text;
      return s.text;
    },
    readPage: async (name) => state.pages[name] ?? null,
    writePage: async (name, text) => {
      assert.ok(!name.includes('/'), name);
      state.pages[name] = text;
      state.writes.push(name);
    },
    log: async (text) => {
      state.logs.push(text);
    },
    getItem: async (k) => state.kv[k] ?? null,
    setItem: async (k, v) => {
      state.kv[k] = v;
    },
  };
  _setKfDepsForTests(deps);
  return state;
}

afterEach(() => _setKfDepsForTests(null));

const DAY1 = new Date('2026-03-02T01:00:00Z');
const DAY2 = new Date('2026-03-03T01:00:00Z');
const MD = 'text/markdown';

test('first run creates redacted pages, a table of contents, a log line and one summary', async () => {
  const s = fake({
    sources: [
      { id: '1', name: '직원목록.md', mimeType: MD, modifiedTime: 't1', text: '| 이름 | 비밀번호 |\n|---|---|\n| 홍길동 | fakepass |' },
      { id: '2', name: '업무규칙.csv', mimeType: 'text/csv', modifiedTime: 't1', text: '규칙,계좌\n9시 출근,0000-1111-2222\n' },
      { id: '3', name: '_메모.md', mimeType: MD, text: '건너뜀' },
      { id: '4', name: '.hidden', mimeType: MD, text: '건너뜀' },
    ],
  });
  const line = await kfSyncIfDue(DAY1);
  assert.equal(line, '📚 kf-project 위키 갱신: 업무규칙(새 페이지), 직원목록(새 페이지)');
  assert.deepEqual(Object.keys(s.pages).sort(), ['_목차.md', '업무규칙.md', '직원목록.md']);
  assert.doesNotMatch(Object.values(s.pages).join('\n'), /fakepass|0000-1111-2222|건너뜀/);
  assert.match(s.pages['직원목록.md'], /민감한 항목 1개를 뺐어요/);
  assert.match(s.pages['업무규칙.md'], /\| 규칙 \|\n\| --- \|\n\| 9시 출근 \|/);
  assert.match(s.pages['_목차.md'], /\[\[업무규칙\]\]/);
  assert.equal(s.logs.length, 1);
  assert.match(s.logs[0], /^kf-project 자동 갱신 → 업무규칙\(새 페이지\)/);
  // 같은 날 다시: 아무것도 안 함.
  assert.equal(await kfSyncIfDue(DAY1), null);
  assert.equal(s.reads, 2);
});

test('next day: unchanged sources are not re-read; a changed one reports line counts', async () => {
  const s = fake({ sources: [{ id: '1', name: '직원목록.md', mimeType: MD, modifiedTime: 't1', text: '- 홍길동\n- 김철수' }] });
  await kfSyncIfDue(DAY1);
  const writes = s.writes.length;
  assert.equal(await kfSyncIfDue(DAY2), null);
  assert.equal(s.reads, 1);
  assert.equal(s.writes.length, writes);

  s.sources[0] = { ...s.sources[0], modifiedTime: 't2', text: '- 홍길동\n- 이영희\n- 박민수' };
  s.kv['dorothy.kfSync.lastDay'] = '';
  assert.equal(await kfSyncIfDue(DAY2), '📚 kf-project 위키 갱신: 직원목록(+2줄 −1줄)');
  assert.equal(pageBody(s.pages['직원목록.md']), '- 홍길동\n- 이영희\n- 박민수');
});

test('a touched file with the same content is silent and not rewritten', async () => {
  const s = fake({ sources: [{ id: '1', name: 'a.md', mimeType: MD, modifiedTime: 't1', text: '본문' }] });
  await kfSyncIfDue(DAY1);
  const before = s.pages['a.md'];
  s.sources[0].modifiedTime = 't2';
  assert.equal(await kfSyncIfDue(DAY2), null);
  assert.equal(s.pages['a.md'], before);
});

test('a page whose source disappeared gets one note; hand-written pages are left alone', async () => {
  const s = fake({
    sources: [
      { id: '1', name: 'a.md', mimeType: MD, modifiedTime: 't1', text: 'A' },
      { id: '2', name: 'b.md', mimeType: MD, modifiedTime: 't1', text: 'B' },
    ],
    pages: { '사장님메모.md': '손으로 쓴 글' },
  });
  await kfSyncIfDue(DAY1);
  s.sources.splice(1, 1);
  assert.equal(await kfSyncIfDue(DAY2), '📚 kf-project 위키 갱신: b(원본 없어짐)');
  assert.ok(s.pages['b.md'].startsWith(GONE_NOTE));
  assert.equal(s.pages['사장님메모.md'], '손으로 쓴 글');
  assert.match(s.pages['_목차.md'], /\[\[b\]\] \(원본 없어짐\)/);
  assert.doesNotMatch(s.pages['_목차.md'], /사장님메모/);
  // 다음 번에는 다시 알리지 않는다.
  assert.equal(await kfSyncIfDue(new Date('2026-03-04T01:00:00Z')), null);
});

test('a hand-written page with the same name is not overwritten', async () => {
  const s = fake({ sources: [{ id: '1', name: 'a.md', mimeType: MD, text: '새 글' }], pages: { 'a.md': '손으로 쓴 글' } });
  assert.equal(await kfSyncIfDue(DAY1), '📚 kf-project 위키: 읽지 못함: a.md(같은 이름 페이지가 이미 있음)');
  assert.equal(s.pages['a.md'], '손으로 쓴 글');
});

test('missing or empty source folder, or no Leo-Brain: silent', async () => {
  let s = fake({ folder: false });
  assert.equal(await kfSyncIfDue(DAY1), null);
  assert.equal(s.writes.length, 0);
  assert.match(await kfSyncToolText(), /Leo-Brain\/_원본\/kf-project 폴더에 kf-project 파일을 올려 주세요/);

  s = fake({ sources: [{ id: '1', name: '_only.md', mimeType: MD, text: 'x' }], pages: { 'old.md': '> 원본\n\n<!-- 도로시 자동: 이 줄 아래가 본문 -->\n\n옛 글' } });
  assert.equal(await kfSyncIfDue(DAY1), null);
  assert.equal(s.writes.length, 0);
  assert.match(await kfSyncToolText(), /비어 있어요/);

  s = fake({ available: false, sources: [{ id: '1', name: 'a.md', mimeType: MD, text: 'x' }] });
  assert.equal(await kfSyncIfDue(DAY1), null);
  assert.equal(s.reads, 0);
});

test('a failing file is skipped; the same failure is reported only once', async () => {
  const s = fake({
    sources: [
      { id: '1', name: 'bad.pdf', mimeType: 'application/pdf', text: new Error('변환 실패') },
      { id: '2', name: 'ok.md', mimeType: MD, modifiedTime: 't1', text: '좋음' },
    ],
  });
  assert.equal(await kfSyncIfDue(DAY1), '📚 kf-project 위키 갱신: ok(새 페이지) (읽지 못함: bad.pdf)');
  // 다음 날: 같은 실패는 다시 알리지 않는다.
  assert.equal(await kfSyncIfDue(DAY2), null);
  // 실패가 바뀌면(새 파일도 못 읽음) 다시 알린다.
  s.sources.push({ id: '3', name: 'bad2.docx', mimeType: 'application/msword', text: new Error('x') });
  assert.equal(await kfSyncIfDue(new Date('2026-03-04T01:00:00Z')), '📚 kf-project 위키: 읽지 못함: bad.pdf, bad2.docx');
  assert.equal(s.logs.length, 2);
});

test('errors never escape and the day is not marked done', async () => {
  const s = fake({ sources: [] });
  _setKfDepsForTests({
    ...({} as KfDeps),
    available: async () => true,
    sourceFiles: async () => {
      throw new Error('목록 실패');
    },
    getItem: async (k) => s.kv[k] ?? null,
    setItem: async (k, v) => {
      s.kv[k] = v;
    },
  });
  const warn = console.warn;
  console.warn = () => {};
  try {
    assert.equal(await kfSyncIfDue(DAY1), null);
  } finally {
    console.warn = warn;
  }
  assert.equal(s.kv['dorothy.kfSync.lastDay'], undefined);
});

test('tool: forced run re-reads and reports "no change" with the source count', async () => {
  const s = fake({ sources: [{ id: '1', name: 'a.md', mimeType: MD, modifiedTime: 't1', text: '본문' }] });
  assert.equal(await kfSyncToolText(), '📚 kf-project 위키 갱신: a(새 페이지)');
  assert.equal(await kfSyncToolText(), '바뀐 내용이 없어요 (원본 1개 확인)');
  assert.equal(s.reads, 2);
});

test('duplicate page names get a numbered page', async () => {
  const s = fake({
    sources: [
      { id: '1', name: '규칙.md', mimeType: MD, text: 'A' },
      { id: '2', name: '규칙.pdf', mimeType: 'application/pdf', text: 'B' },
    ],
  });
  await kfSyncIfDue(DAY1);
  assert.deepEqual(Object.keys(s.pages).sort(), ['_목차.md', '규칙 (2).md', '규칙.md']);
});
