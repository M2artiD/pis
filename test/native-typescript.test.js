import { test } from 'node:test';
import assert from 'node:assert/strict';

test('Stage 12 execution closure loads through native TypeScript', async () => {
  const [service, channels, runRecord, runs] = await Promise.all([
    import('../src/service/index.ts'),
    import('../src/ipc/channels.ts'),
    import('../src/harness/runs/run-record.ts'),
    import('../src/harness/runs/index.ts'),
  ]);

  assert.equal(typeof service.createService, 'function');
  assert.equal(typeof channels.validateFrame, 'function');
  assert.equal(typeof runRecord.createRunRecord, 'function');
  assert.equal(typeof runs.createRunsDomain, 'function');
});
