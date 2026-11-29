import assert from 'node:assert/strict';
import { test } from 'node:test';

import { cleanReleaseNotes, mainApk, parseBuild, type ReleaseAsset } from '../src/lib/update';

// What .github/workflows/android-apk.yml publishes: the file name, plus the label after '#'.
const MAIN: ReleaseAsset = { name: 'dorothy.apk', label: '도로시.apk', browser_download_url: 'https://x/main' };
const V2: ReleaseAsset = { name: 'dorothy-v2.apk', label: '도로시_v2_C.apk', browser_download_url: 'https://x/v2' };

test('parseBuild reads the run number from the tag', () => {
  assert.equal(parseBuild('build-123'), 123);
  assert.equal(parseBuild('v2-build-45'), 45);
  assert.equal(parseBuild('release'), 0);
  assert.equal(parseBuild(''), 0);
  assert.equal(parseBuild(undefined as unknown as string), 0);
});

test('mainApk picks the main app file and never the v2 one', () => {
  assert.equal(mainApk([V2, MAIN]), MAIN);
  assert.equal(mainApk([MAIN, V2]), MAIN);
  assert.equal(mainApk([V2]), null);
  assert.equal(mainApk([{ name: 'DOROTHY_V2.APK' }]), null);
  assert.equal(mainApk([{ name: 'notes.txt' }, { name: 'app-release.apk' }])?.name, 'app-release.apk');
  assert.equal(mainApk([{ name: 'x.apk', label: '도로시.apk' }])?.name, 'x.apk');
  assert.equal(mainApk([]), null);
});

test('cleanReleaseNotes drops headings and the install line', () => {
  const body = '## 새로 생긴 것·고친 것\n- 카메라 사진 확인\n- 기록 보관\n\n휴대폰에서 이 페이지를 열고 dorothy.apk를 눌러 설치하세요. 커밋 abc1234';
  assert.equal(cleanReleaseNotes(body), '- 카메라 사진 확인\n- 기록 보관');
  assert.equal(cleanReleaseNotes(''), '');
  assert.equal(cleanReleaseNotes('x'.repeat(2000)).length, 1200);
});
