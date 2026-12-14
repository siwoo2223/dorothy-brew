import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { imageKind, styledPrompt } from '../src/lib/imageStyle';

describe('#289 그림 화풍 지침', () => {
  it('무엇을 그리는지 알아본다', () => {
    assert.equal(imageKind('KF 로고 만들어 줘'), 'logo');
    assert.equal(imageKind('신메뉴 포스터'), 'poster');
    assert.equal(imageKind('유튜브 썸네일'), 'thumbnail');
    assert.equal(imageKind('제품 사진'), 'photo');
    assert.equal(imageKind('바다 위 배'), 'illustration');
  });
  it('기본은 고급 지침을 덧붙이고, none이면 그대로', () => {
    const p = styledPrompt('KF 로고', 'premium');
    assert.ok(p.startsWith('KF 로고\n'));
    assert.match(p, /restrained palette/);
    assert.match(p, /Flat vector logo/);
    assert.match(p, /garbled/);
    assert.equal(styledPrompt('그대로', 'none'), '그대로');
    assert.equal(styledPrompt('   '), '');
  });
  it('mono·photo 화풍, 다시 만들기 변형, 2000자 제한', () => {
    assert.match(styledPrompt('포스터', 'mono'), /Monochrome industrial/);
    assert.match(styledPrompt('로고', 'photo'), /Photorealistic, shot on/);
    assert.match(styledPrompt('배', 'premium', 2), /Variation 2: use a clearly different composition/);
    assert.doesNotMatch(styledPrompt('배'), /Variation/);
    assert.ok(styledPrompt('가'.repeat(3000)).length <= 2000);
  });
});
