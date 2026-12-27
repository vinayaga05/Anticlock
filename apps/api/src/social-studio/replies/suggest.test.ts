import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseReplySuggestion, suggestInboxReply } from './suggest.js';

test('reply suggestions accept only a bounded nonempty caption', () => {
  assert.equal(parseReplySuggestion({ caption: '  Thank you!  ' }), 'Thank you!');
  for (const output of [null, {}, { caption: '' }, { caption: 'x'.repeat(1001) }, { caption: 'ok', other: 'unexpected' }]) {
    assert.throws(() => parseReplySuggestion(output), { code: 'suggestion_invalid' });
  }
});

test('reply generation is disabled unless explicitly enabled', async () => {
  const previous = process.env.SOCIAL_STUDIO_INBOX_AI_ENABLED;
  delete process.env.SOCIAL_STUDIO_INBOX_AI_ENABLED;
  try {
    await assert.rejects(suggestInboxReply({ userId: 'u', sessionId: 's' }, 'b', 't', 'c'), { code: 'suggestions_disabled' });
  } finally {
    if (previous === undefined) delete process.env.SOCIAL_STUDIO_INBOX_AI_ENABLED;
    else process.env.SOCIAL_STUDIO_INBOX_AI_ENABLED = previous;
  }
});
