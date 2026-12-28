import assert from 'node:assert/strict';
import test from 'node:test';
import { canonicalBrowserEvidenceUrl } from './reconcile.js';

test('browser reconciliation keeps only direct platform permalink identifiers', () => {
  const cases = [
    ['facebook', 'https://www.facebook.com/photo/?fbid=123&set=a.456#share', 'https://www.facebook.com/photo/?fbid=123'],
    ['facebook', 'https://m.facebook.com/story.php?story_fbid=123&id=456', 'https://www.facebook.com/456/posts/123'],
    ['facebook', 'https://www.facebook.com/456/posts/pfbidabc123?mibextid=123', 'https://www.facebook.com/456/posts/pfbidabc123'],
    ['instagram', 'https://www.instagram.com/test_handle/reel/Dhc7oYBBlR0/?igsh=tracking', 'https://www.instagram.com/reel/Dhc7oYBBlR0/'],
    ['youtube', 'https://youtu.be/vNuXzUpVot4?si=tracking', 'https://www.youtube.com/watch?v=vNuXzUpVot4'],
    ['youtube', 'https://www.youtube.com/watch?v=FR_OpF-AWbs&t=2', 'https://www.youtube.com/watch?v=FR_OpF-AWbs'],
  ] as const;
  for (const [platform, input, result] of cases) {
    assert.equal(canonicalBrowserEvidenceUrl(platform, input), result, input);
  }
});

test('browser reconciliation rejects cross-platform, unsafe, indirect and ambiguous links', () => {
  const cases = [
    ['facebook', 'https://www.facebook.com/photo/?fbid=123&fbid=456'],
    ['facebook', 'https://www.facebook.com/photo/?fbid=test'],
    ['facebook', 'https://www.facebook.com/share/p/123'],
    ['facebook', 'https://www.facebook.com/l.php?u=https://example.org/'],
    ['facebook', 'https://www.facebook.com.example.org/photo/?fbid=123'],
    ['facebook', 'http://www.facebook.com/photo/?fbid=123'],
    ['facebook', 'https://secret@www.facebook.com/photo/?fbid=123'],
    ['instagram', 'https://www.instagram.com:429/reel/Dhc7oYBBlR0/'],
    ['instagram', 'https://www.instagram.com/test_handle/'],
    ['youtube', 'https://www.youtube.com/watch?v=FR_OpF-AWbs&v=vNuXzUpVot4'],
    ['youtube', 'https://youtu.be/bad-id'],
    ['youtube', 'https://www.instagram.com/reel/Dhc7oYBBlR0/'],
  ] as const;
  for (const [platform, input] of cases) {
    assert.equal(canonicalBrowserEvidenceUrl(platform, input), null, input);
  }
});
