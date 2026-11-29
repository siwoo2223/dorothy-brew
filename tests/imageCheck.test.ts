import assert from 'node:assert/strict';
import { test } from 'node:test';

import { checkImage, isHeic, MAX_IMAGE_B64, sniffMedia } from '../src/lib/imageCheck';

const b64 = (bytes: number[]) => Buffer.from(bytes).toString('base64');
const JPEG = b64([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1]);
const PNG = b64([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d]);
const HEIC = b64([0, 0, 0, 0x18, ...Buffer.from('ftypheic'), 0, 0, 0, 0]);
const BMP = b64([0x42, 0x4d, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);

test('sniffMedia reads the real type from the bytes', () => {
  assert.equal(sniffMedia(JPEG), 'image/jpeg');
  assert.equal(sniffMedia(PNG), 'image/png');
  assert.equal(sniffMedia(b64([...Buffer.from('GIF89a')])), 'image/gif');
  assert.equal(sniffMedia(b64([...Buffer.from('RIFF....WEBP')])), 'image/webp');
  assert.equal(sniffMedia(HEIC), null);
  assert.equal(isHeic(HEIC), true);
  assert.equal(isHeic(JPEG), false);
  assert.equal(isHeic('!!!'), false);
});

test('checkImage: too big, too wide, unreadable → a note instead of the photo', () => {
  assert.deepEqual(checkImage('file:///a.jpg', JPEG, 4000, 3000), { img: { uri: 'file:///a.jpg', base64: JPEG, mediaType: 'image/jpeg' } });
  assert.match(checkImage('u', JPEG + 'A'.repeat(MAX_IMAGE_B64)).note ?? '', /5MB/);
  assert.match(checkImage('u', JPEG, 8160, 6120).note ?? '', /8000픽셀/);
  assert.match(checkImage('u', HEIC).note ?? '', /HEIC/);
  assert.match(checkImage('u', BMP).note ?? '', /JPG·PNG/);
  assert.equal(checkImage('u', JPEG).img?.mediaType, 'image/jpeg'); // no size given: fine
});
