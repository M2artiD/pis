import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const renderer = readFileSync(new URL('../desktop/renderer/app.js', import.meta.url), 'utf8');

test('provider import uses an in-app selector instead of unsupported window.prompt', () => {
  assert.doesNotMatch(renderer, /window\.prompt\s*\(/);
  assert.match(renderer, /provider-import-type/);
  assert.match(renderer, /provider-import-confirm/);
  assert.match(renderer, /provider-import-cancel/);
});
