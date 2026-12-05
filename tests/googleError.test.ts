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
