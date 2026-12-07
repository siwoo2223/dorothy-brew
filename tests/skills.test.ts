import assert from 'node:assert/strict';
import { test } from 'node:test';

import { noteTarget } from '../src/lib/brainText';
import {
  _setSkillDepsForTests,
  buildSkillFile,
  buildSkillsBlock,
  DISABLED_KEY,
  disabledSkills,
  findSkill,
  listSkills,
  parseFrontmatter,
  parseSkillIndex,
  parseSkillMeta,
  readSkill,
  setSkillEnabled,
  skillListText,
  skillPage,
  type SkillInfo,
} from '../src/lib/skills';

// Placeholders only — no real skill contents (the repo is public).

test('frontmatter: plain, quoted, single-quoted', () => {
  assert.deepEqual(parseFrontmatter('---\nname: alpha-skill\ndescription: Does alpha things.\n---\n# A\n'), { name: 'alpha-skill', description: 'Does alpha things.' });
  assert.deepEqual(parseFrontmatter('---\nname: "beta"\ndescription: "Use when \\"beta\\" is asked: x, y"\n---\n'), { name: 'beta', description: 'Use when "beta" is asked: x, y' });
  assert.deepEqual(parseFrontmatter("---\nname: 'gamma'\ndescription: 'It''s gamma'\n---\n"), { name: 'gamma', description: "It's gamma" });
});

test('frontmatter: block scalars and multi-line values', () => {
  const folded = '---\nname: delta\ndescription: >\n  First line of delta\n  second line.\nlicense: x\n---\nbody';
  assert.deepEqual(parseFrontmatter(folded), { name: 'delta', description: 'First line of delta second line.' });
  const literal = '---\ndescription: |-\n    Line one\n    Line two\nname: eps\n---\n';
  assert.deepEqual(parseFrontmatter(literal), { name: 'eps', description: 'Line one Line two' });
  const plainCont = '---\nname: zeta\ndescription: Starts here\n  and continues\n---\n';
  assert.equal(parseFrontmatter(plainCont).description, 'Starts here and continues');
  const quotedMulti = '---\nname: eta\ndescription: "Quoted that\n  wraps lines"\n---\n';
  assert.equal(parseFrontmatter(quotedMulti).description, 'Quoted that wraps lines');
  // Windows line endings and BOM
  assert.deepEqual(parseFrontmatter('\uFEFF---\r\nname: theta\r\ndescription: CRLF ok\r\n---\r\nx'), { name: 'theta', description: 'CRLF ok' });
});

test('skill meta: missing frontmatter → filename + first paragraph/heading', () => {
  assert.deepEqual(parseSkillMeta('# Heading A\n\nFirst paragraph\ncontinues.\n\nSecond.', '_스킬/iota-skill.md'), { name: 'iota-skill', description: 'First paragraph continues.' });
  assert.deepEqual(parseSkillMeta('# Only Heading\n', 'kappa.md'), { name: 'kappa', description: 'Only Heading' });
  assert.deepEqual(parseSkillMeta('---\nname: lam\n---\n## Sub\nPara text', 'x.md'), { name: 'lam', description: 'Para text' });
  assert.deepEqual(parseSkillMeta('', 'mu.md'), { name: 'mu', description: '' });
});

test('index: 구분 column parsing with various name cells', () => {
  const md = [
    '# 스킬 목록',
    '',
    '| 스킬 | 구분 | 언제 쓰나 |',
    '|---|:-:|---|',
    '| alpha-skill | ✅ | when alpha |',
    '| [[beta\\|Beta 별칭]] | ◐ 일부 | when beta |',
    '| `gamma` | ✖ | coding ref |',
    '| [Delta](_스킬/delta.md) | ✅ 사용 | when delta |',
    '| **eps** | ? | unknown |',
  ].join('\n');
  const m = parseSkillIndex(md);
  assert.deepEqual(m.get('alpha-skill'), { grade: 'ok', when: 'when alpha' });
  assert.equal(m.get('beta')?.grade, 'partial');
  assert.equal(m.get('gamma')?.grade, 'claude');
  assert.equal(m.get('delta')?.grade, 'ok');
  assert.equal(m.get('eps')?.grade, null);
  assert.equal(m.has('스킬'), false);
  // columns in another order
  const m2 = parseSkillIndex('| 구분 | 스킬 |\n|--|--|\n| ✖ | zeta |');
  assert.equal(m2.get('zeta')?.grade, 'claude');
});

const sk = (name: string, grade: SkillInfo['grade'], description = `desc of ${name}`): SkillInfo => ({ name, file: name, path: `_스킬/${name}.md`, description, grade });

test('context block: drops ✖ and disabled, trims descriptions', () => {
  const list = [sk('a', 'ok'), sk('b', 'claude'), sk('c', 'partial'), sk('d', null, 'x'.repeat(500)), sk('e', 'ok')];
  const out = buildSkillsBlock(list, ['E']);
  assert.match(out, /^- a: desc of a$/m);
  assert.doesNotMatch(out, /^- b:/m);
  assert.doesNotMatch(out, /^- e:/m);
  assert.match(out, /^- c: desc of c ◐$/m);
  const dLine = out.split('\n').find((l) => l.startsWith('- d:')) ?? '';
  assert.ok(dLine.length <= 200 + 6, `d line too long: ${dLine.length}`);
  assert.ok(dLine.endsWith('…'));
  assert.match(out, /2개도 뺐음/);
  assert.equal(buildSkillsBlock([sk('b', 'claude')], []), '');
  assert.equal(buildSkillsBlock([], []), '');
});

test('context block: hard cap and how many were left out', () => {
  const list = Array.from({ length: 100 }, (_, i) => sk(`skill-${i}`, 'ok', 'y'.repeat(150)));
  const out = buildSkillsBlock(list, [], 6000);
  const lines = out.split('\n').filter((l) => l.startsWith('- '));
  assert.ok(out.length <= 6000 + 120, `block too long: ${out.length}`);
  assert.ok(lines.length > 0 && lines.length < 100);
  assert.match(out, new RegExp(`자리가 모자라 ${100 - lines.length}개는 뺐음`));
});

test('skillPage: paging covers the whole text without gaps', () => {
  const text = Array.from({ length: 3000 }, (_, i) => `line ${i} ${'z'.repeat(30)}`).join('\n');
  const first = skillPage(text, 1, 40000);
  assert.ok(first.parts >= 3);
  let joined = '';
  for (let p = 1; p <= first.parts; p++) joined += skillPage(text, p, 40000).chunk;
  assert.equal(joined, text);
  assert.equal(skillPage(text, 999, 40000).part, first.parts);
  assert.equal(skillPage(text, 0, 40000).part, 1);
  assert.deepEqual(skillPage('short', 1), { chunk: 'short', part: 1, parts: 1 });
});

function memStore() {
  const m = new Map<string, string>();
  return { m, getItem: async (k: string) => m.get(k) ?? null, setItem: async (k: string, v: string) => void m.set(k, v) };
}

test('listSkills / readSkill / skill_list with a fake source', async () => {
  const big = `---\nname: big-skill\ndescription: "Big placeholder"\n---\n${'w'.repeat(100000)}`;
  const files: Record<string, string> = {
    '_스킬/_목록.md': '| 스킬 | 구분 | 언제 쓰나 |\n|---|---|---|\n| big-skill | ◐ | big |\n| coder | ✖ | code |',
    '_스킬/big-skill.md': big,
    '_스킬/coder.md': '---\nname: coder\ndescription: Code reference\n---\nbody',
    '_스킬/plain.md': '# Plain\n\nPlain placeholder skill.',
    '_스킬/notes.txt': 'not a skill',
  };
  let reads = 0;
  const store = memStore();
  _setSkillDepsForTests({
    store,
    source: {
      files: async () => Object.keys(files).map((p, i) => ({ id: `id${i}`, path: p, name: p.slice('_스킬/'.length), modifiedTime: '2026-01-01T00:00:00Z' })),
      read: async (p) => {
        reads++;
        return files[p] ?? null;
      },
    },
  });
  try {
    const list = await listSkills();
    assert.deepEqual(
      list.map((s) => [s.name, s.grade]),
      [
        ['big-skill', 'partial'],
        ['coder', 'claude'],
        ['plain', null],
      ],
    );
    assert.equal(list.find((s) => s.name === 'plain')?.description, 'Plain placeholder skill.');
    // second forced load reuses the stored meta (only the index is re-read)
    const before = reads;
    await listSkills(true);
    assert.equal(reads - before, 1);

    assert.equal(findSkill(list, 'BIG-SKILL.md')?.name, 'big-skill');
    const p1 = await readSkill('big-skill');
    assert.match(p1, /1\/3부분/);
    assert.match(p1, /part 2\)/);
    assert.match(p1, /◐/);
    const p3 = await readSkill('big-skill', 3);
    assert.match(p3, /3\/3부분/);
    assert.doesNotMatch(p3, /이어서 읽으려면/);
    assert.match(await readSkill('nope'), /스킬이 없음/);

    await setSkillEnabled('plain', false);
    assert.deepEqual(await disabledSkills(), ['plain']);
    assert.equal(store.m.get(DISABLED_KEY), JSON.stringify(['plain']));
    assert.match(await readSkill('plain'), /꺼 둔 스킬/);
    const all = await skillListText();
    assert.match(all, /- plain \[구분 없음 · 꺼짐\]/);
    assert.match(all, /- coder \[✖ 클로드 전용\]/);
    await setSkillEnabled('PLAIN', true);
    assert.deepEqual(await disabledSkills(), []);
  } finally {
    _setSkillDepsForTests({});
  }
});

test('skill_save file text and card target', () => {
  const f = buildSkillFile('My Skill!', 'Use when "x"', '---\nname: old\n---\nBody text');
  assert.ok(f.startsWith('---\nname: my-skill\ndescription: "Use when \\"x\\""\n---\n'));
  assert.ok(f.includes('Body text'));
  assert.ok(!f.includes('name: old'));
  assert.deepEqual(parseFrontmatter(f), { name: 'my-skill', description: 'Use when "x"' });
  assert.match(noteTarget({ op: 'skill', name: 'My Skill!', description: 'd', resolves: null }), /^_스킬\/my-skill\.md/);
});
