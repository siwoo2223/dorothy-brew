import assert from 'node:assert/strict';
import { test } from 'node:test';

import { GALLERY_MAX_TILES, galleryLayout } from '../src/lib/galleryLayout';
import { photoFileName, saveErrorReason, saveResultMessage, uniqueNames } from '../src/lib/photoSave';

test('galleryLayout: tiles always fit inside the width (no photo cut off at the edge)', () => {
  for (const w of [240, 300, 330, 360, 419, 420, 600, 1000]) {
    for (const n of [1, 2, 3, 5, 12, 30]) {
      const g = galleryLayout(w, n);
      assert.ok(g.cols * g.size + (g.cols - 1) * g.gap <= w, `w=${w} n=${n}`);
      assert.ok(g.cols >= 1 && g.cols <= n);
    }
  }
  assert.equal(galleryLayout(330, 12).cols, 3);
  assert.equal(galleryLayout(450, 12).cols, 4);
  assert.equal(galleryLayout(700, 12).cols, 5);
  assert.equal(galleryLayout(330, 30).shown, GALLERY_MAX_TILES);
  assert.equal(galleryLayout(330, 5).shown, 5);
  assert.ok(galleryLayout(0, 3).size > 0); // before the first layout pass
});

test('photoFileName keeps the original name and makes sure there is a photo extension', () => {
  assert.equal(photoFileName('https://example.com/up/2026/abc_01.jpg?token=x#y', 0, 's'), 'abc_01.jpg');
  assert.equal(photoFileName('https://example.com/img/view.php?id=3', 2, 's'), 'view.php.jpg');
  assert.equal(photoFileName('https://example.com/a/%EC%82%AC%EC%A7%84%201.PNG', 0, 's'), '사진_1.PNG');
  assert.equal(photoFileName('https://example.com/', 4, '20261207'), 'dorothy-20261207-5.jpg');
  assert.equal(photoFileName('file:///data/cache/gen-1.png', 0, 's'), 'gen-1.png');
  assert.equal(photoFileName('https://example.com/%E0%A4%A', 1, 's'), 'dorothy-s-2.jpg'); // broken escape
});

test('uniqueNames numbers duplicates', () => {
  assert.deepEqual(uniqueNames(['a.jpg', 'A.jpg', 'b.jpg', 'a.jpg']), ['a.jpg', 'A-2.jpg', 'b.jpg', 'a-3.jpg']);
});

test('saveResultMessage tells how many were saved and why some were not', () => {
  assert.equal(saveResultMessage({ ok: 12, failed: 0 }), '12장 사진첩에 저장했어요.');
  assert.equal(saveResultMessage({ ok: 1, failed: 0 }, true), '1장 다운로드 폴더에 저장했어요.');
  assert.match(saveResultMessage({ ok: 10, failed: 2, reason: '사진을 내려받지 못했어요' }), /^10장 .*2장은 못 했어요 — 사진을 내려받지/);
  assert.match(saveResultMessage({ ok: 0, failed: 3, reason: 'x' }), /^저장하지 못했어요 — x/);
});

test('saveErrorReason turns errors into short Korean reasons', () => {
  assert.match(saveErrorReason(new Error('Missing MEDIA_LIBRARY write permission.')), /권한/);
  assert.match(saveErrorReason(new Error('HTTP 404')), /내려받지/);
  assert.match(saveErrorReason(new Error('Network request failed')), /인터넷/);
  assert.equal(saveErrorReason(''), '알 수 없는 오류');
});
