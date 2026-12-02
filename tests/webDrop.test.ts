import assert from 'node:assert/strict';
import { test } from 'node:test';

import { collectFiles, dropKind, MAX_IMAGES } from '../src/lib/webDrop';

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d]);

test('dropKind sorts photos, readable files and the rest', () => {
  assert.equal(dropKind('shot.PNG'), 'image');
  assert.equal(dropKind('', 'image/png'), 'image');
  assert.equal(dropKind('견적.pdf'), 'file');
  assert.equal(dropKind('list.xlsx'), 'file');
  assert.equal(dropKind('memo.docx'), 'file');
  assert.equal(dropKind('note.txt'), 'file');
  assert.equal(dropKind('data', 'text/csv'), 'file');
  assert.equal(dropKind('old.doc'), 'skip');
  assert.equal(dropKind('문서.hwp'), 'skip');
  assert.equal(dropKind('clip.mp4', 'video/mp4'), 'skip');
});

test('collectFiles reads photos and files like the pickers, and lists what it skipped', async () => {
  const got = await collectFiles(
    [new File([PNG], 'a.png', { type: 'image/png' }), new File(['hello'], 'n.txt', { type: 'text/plain' }), new File(['x'], 'z.zip')],
    { images: 0, files: 0 },
  );
  assert.equal(got.images.length, 1);
  assert.equal(got.images[0].mediaType, 'image/png');
  assert.ok(got.images[0].uri.startsWith('data:image/png;base64,'));
  assert.deepEqual(got.files, [{ kind: 'text', name: 'n.txt', text: 'hello' }]);
  assert.equal(got.notes.length, 1);
  assert.match(got.notes[0], /z\.zip/);
});

test('collectFiles keeps to the 8-photo limit and says so', async () => {
  const got = await collectFiles([new File([PNG], 'a.png'), new File([PNG], 'b.png')], { images: MAX_IMAGES - 1, files: 0 });
  assert.equal(got.images.length, 1);
  assert.match(got.notes.join(), /8장까지/);
});
