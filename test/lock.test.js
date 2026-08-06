import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { withPisLock, withPisLockAsync, mutationJournalPath, mutationLockPath } from '../src/lock.js';

function env() {
  const root = mkdtempSync(join(tmpdir(), 'pis-lock-'));
  return { PIS_HOME: join(root, '.pis'), PI_CODING_AGENT_DIR: join(root, 'agent') };
}

test('mutation lock serializes nested writes and removes journal on success', () => {
  const e = env();
  let nested = false;
  withPisLock(e, () => {
    assert.equal(existsSync(mutationLockPath(e)), true);
    assert.equal(existsSync(mutationJournalPath(e)), true);
    withPisLock(e, () => { nested = true; }, { operation: 'nested' });
  }, { operation: 'outer', targets: ['pis.json', 'models.json'] });
  assert.equal(nested, true);
  assert.equal(existsSync(mutationLockPath(e)), false);
  assert.equal(existsSync(mutationJournalPath(e)), false);
});

test('live mutation lock fails closed for another process owner', () => {
  const e = env();
  mkdirSync(mutationLockPath(e), { recursive: true });
  writeFileSync(join(mutationLockPath(e), 'owner.json'), JSON.stringify({ pid: process.pid, operation: 'other' }));
  assert.throws(() => withPisLock(e, () => {}), /mutation is in progress/);
});

test('live owner is never reclaimed only because it is old', () => {
  const e = env();
  mkdirSync(mutationLockPath(e), { recursive: true });
  writeFileSync(join(mutationLockPath(e), 'owner.json'), JSON.stringify({ pid: process.pid, token: 'live-token' }));
  const old = new Date(Date.now() - 300_000);
  utimesSync(mutationLockPath(e), old, old);
  assert.throws(() => withPisLock(e, () => {}), /mutation is in progress/);
});

test('same-process async mutations do not bypass the lock', async () => {
  const e = env();
  let finish;
  const first = withPisLockAsync(e, () => new Promise((resolve) => { finish = resolve; }), { operation: 'first' });
  await new Promise((resolve) => setImmediate(resolve));
  await assert.rejects(withPisLockAsync(e, async () => {}, { operation: 'second' }), /mutation is in progress/);
  finish();
  await first;
});

test('release does not remove a lock whose owner token changed', () => {
  const e = env();
  withPisLock(e, () => {
    writeFileSync(join(mutationLockPath(e), 'owner.json'), JSON.stringify({ pid: process.pid, token: 'replacement' }));
  });
  assert.equal(existsSync(mutationLockPath(e)), true);
  rmSync(mutationLockPath(e), { recursive: true, force: true });
});

test('stale lock is recovered and journal is retained as a recovery record', () => {
  const e = env();
  mkdirSync(mutationLockPath(e), { recursive: true });
  writeFileSync(join(mutationLockPath(e), 'owner.json'), JSON.stringify({ pid: 0, operation: 'crashed' }));
  writeFileSync(mutationJournalPath(e), JSON.stringify({ schemaVersion: 1, operation: 'crashed' }));
  const old = new Date(Date.now() - 300_000);
  utimesSync(mutationLockPath(e), old, old);
  withPisLock(e, () => {}, { operation: 'recovered' });
  assert.ok(readdirSync(e.PIS_HOME).some((name) => name.startsWith('mutation.journal.recovered-')));
});
