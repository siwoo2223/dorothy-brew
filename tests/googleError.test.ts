import assert from 'node:assert/strict';
import { test } from 'node:test';

import { describeGoogleError } from '../src/lib/google';

test('describeGoogleError: API 사용 안 함 → 켜는 주소까지 안내', () => {
  const body = JSON.stringify({
    error: {
      code: 403,
      message: 'Gmail API has not been used in project 123 before or it is disabled. Enable it by visiting https://console.developers.google.com/apis/api/gmail.googleapis.com/overview?project=123 then retry.',
      status: 'PERMISSION_DENIED',
      details: [{ reason: 'SERVICE_DISABLED' }],
    },
  });
  const e = describeGoogleError(403, body, 'a@b.com', 'Gmail');
  assert.match(e.message, /Gmail API가 '사용 안 함'/);
  assert.match(e.message, /https:\/\/console\.developers\.google\.com\/apis\/api\/gmail\.googleapis\.com\/overview\?project=123$/);
});

import { listAttachments } from '../src/lib/google';

test('listAttachments: 파일 이름 있는 부분만', () => {
  const part = {
    mimeType: 'multipart/mixed',
    parts: [
      { mimeType: 'text/plain', body: { data: 'aGk' } },
      { mimeType: 'application/pdf', filename: 'SOA_Nov.pdf', body: { attachmentId: 'A1', size: 1234 } },
      { mimeType: 'multipart/related', parts: [{ mimeType: 'image/png', filename: 'logo.png', body: { attachmentId: 'A2', size: 10 } }] },
    ],
  };
  assert.deepEqual(listAttachments(part).map((a) => a.attachment_id), ['A1', 'A2']);
});
