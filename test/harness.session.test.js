import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  readManifest, readEvidence, readHeartbeat, readStateRunId,
  manifestFilePath, workflowDir, heartbeatFilePath, createSessionDomain,
} from '../src/harness/session/index.js';

function project() {
  const root = mkdtempSync(join(tmpdir(), 'pis-ses-'));
  const dir = join(root, 'proj');
  mkdirSync(join(dir, '.pi', 'workflow'), { recursive: true });
  return { root, dir };
}

function cleanup(root) {
  try { rmSync(root, { recursive: true, force: true }); } catch { /* ignore */ }
}

test('A09 manifest:读取 schemaVersion/completion;缺失返回 null;版本不符给 warning', () => {
  const { root, dir } = project();
  try {
    assert.equal(readManifest(dir), null);
    writeFileSync(manifestFilePath(dir), JSON.stringify({ schemaVersion: 1, completion: { verdict: 'PASS' } }));
    const m = readManifest(dir);
    assert.equal(m.schemaVersion, 1);
    writeFileSync(join(workflowDir(dir), 'completion.json'), JSON.stringify({ verdict: 'PASS', runId: 'wf-42' }));
    assert.equal(createSessionDomain().info(dir).verdict.verdict, 'PASS');
    assert.equal(m.completion.verdict, 'PASS');
    assert.deepEqual(m.warnings, []);
    writeFileSync(manifestFilePath(dir), JSON.stringify({ schemaVersion: 2 }));
    assert.deepEqual(readManifest(dir).warnings, ['schemaVersion=2,期望 1']);
  } finally { cleanup(root); }
});

test('A09 evidence:汇总 jsonl 行数/时间窗/事件与工具分布', () => {
  const { root, dir } = project();
  try {
    const lines = [
      { timestamp: '2026-08-05T10:00:00.000Z', pid: 111, event: 'tool_start', tool: 'bash', toolCallId: 'c1', inputHash: 'h1' },
      { timestamp: '2026-08-05T10:00:01.000Z', pid: 111, event: 'tool_end', tool: 'bash', toolCallId: 'c1', ok: true, resultHash: 'h2' },
      { timestamp: '2026-08-05T10:00:02.000Z', pid: 111, event: 'turn_end', ok: true },
      'broken-json-line',
    ];
    writeFileSync(join(workflowDir(dir), 'evidence-111.jsonl'), lines.map((l) => typeof l === 'string' ? l : JSON.stringify(l)).join('\n') + '\n');
    const e = readEvidence(dir);
    assert.equal(e.fileCount, 1);
    assert.equal(e.recordCount, 3);
    assert.equal(e.firstTs, '2026-08-05T10:00:00.000Z');
    assert.equal(e.lastTs, '2026-08-05T10:00:02.000Z');
    assert.deepEqual(e.byEvent, { tool_start: 1, tool_end: 1, turn_end: 1 });
    assert.deepEqual(e.tools, { bash: 2 });
    assert.equal(readEvidence(join(root, 'empty')), null);
  } finally { cleanup(root); }
});

test('A09 心跳:runId 匹配且只读 age;无文件返回 null', () => {
  const { root, dir } = project();
  try {
    assert.equal(readHeartbeat(dir, 'run-x'), null);
    writeFileSync(join(workflowDir(dir), 'run-x.heartbeat'), '1');
    const hb = readHeartbeat(dir, 'run-x');
    assert.equal(hb.ageMs < 5000, true);
    assert.equal(hb.path, heartbeatFilePath(dir, 'run-x'));
    assert.equal(readHeartbeat(dir, 'run-y'), null);
  } finally { cleanup(root); }
});

test('A09 state runId:从 state.json 取,缺失返回 null', () => {
  const { root, dir } = project();
  try {
    assert.equal(readStateRunId(dir), null);
    writeFileSync(join(workflowDir(dir), 'state.json'), JSON.stringify({ status: 'RUNNING', runId: 'wf-42' }));
    assert.equal(readStateRunId(dir), 'wf-42');
  } finally { cleanup(root); }
});

test('A09 state/heartbeat inputs are bounded', () => {
  const { root, dir } = project();
  try {
    assert.equal(heartbeatFilePath(dir, '../escape'), null);
    assert.equal(readHeartbeat(dir, '../escape'), null);
    writeFileSync(join(workflowDir(dir), 'state.json'), 'x'.repeat(1024 * 1024 + 1));
    assert.equal(readStateRunId(dir), null);
  } finally { cleanup(root); }
});
