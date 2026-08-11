import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createService } from '../src/service/index.ts';
import { routeFilePath, RouteError } from '../src/service/routes.js';
import { mutationLockPath } from '../src/lock.js';

function sandbox() {
  const root = mkdtempSync(join(tmpdir(), 'pis-routes-'));
  const env = {
    ...process.env,
    PIS_HOME: join(root, 'home'),
    PI_CODING_AGENT_DIR: join(root, 'agent'),
    PI_WORKFLOW_AGENT_DIR: join(root, 'agents'),
  };
  mkdirSync(env.PIS_HOME, { recursive: true });
  mkdirSync(env.PI_CODING_AGENT_DIR, { recursive: true });
  mkdirSync(env.PI_WORKFLOW_AGENT_DIR, { recursive: true });
  const projectDir = join(root, 'project');
  mkdirSync(join(projectDir, '.pi', 'model-metadata'), { recursive: true });
  return { root, env, projectDir, service: createService({ env, logger: { debug() {}, info() {}, warn() {}, error() {}, tail: () => ({ file: null, lines: [] }) } }) };
}

function cleanup(root) {
  try { rmSync(root, { recursive: true, force: true }); } catch { /* ignore */ }
}

test('routes list/preview/apply: frontmatter is read-only and project override is atomic', () => {
  const { root, env, projectDir, service } = sandbox();
  try {
    writeFileSync(join(env.PI_WORKFLOW_AGENT_DIR, 'planner.md'), [
      '---', 'name: planner', 'description: plan', 'tools: read,grep', 'model: alpha-relay/model-alpha', '---', 'Plan.',
    ].join('\n'));
    writeFileSync(join(env.PI_WORKFLOW_AGENT_DIR, 'worker.md'), [
      '---', 'name: worker', 'description: work', 'model: beta-relay/model-beta', '---', 'Work.',
    ].join('\n'));
    writeFileSync(join(projectDir, '.pi', 'model-metadata', 'alpha-relay.json'), JSON.stringify({
      'model-alpha': { reasoning: true, input: ['text', 'image'] },
    }));
    service.providers.add({ name: 'alpha-relay', api: 'openai-responses', baseUrl: 'https://relay.invalid/v1', apiKey: 'route-test-key-123456', models: ['model-alpha'] });
    service.providers.add({ name: 'beta-relay', api: 'openai-responses', baseUrl: 'https://relay.invalid/v1', apiKey: 'route-test-key-654321', models: ['model-beta'] });

    const listed = service.routes.list(projectDir);
    assert.equal(listed.agents.find((a) => a.name === 'planner').target.exists, true);
    assert.deepEqual(listed.agents.find((a) => a.name === 'planner').target.capabilities.input, ['text', 'image']);

    const preview = service.routes.preview(projectDir, { planner: 'alpha-relay/model-alpha' });
    assert.equal(preview.valid, true);
    assert.deepEqual(preview.changes, [], 'same as default should not be persisted as an override');

    const applied = service.routes.apply(projectDir, { worker: 'alpha-relay/model-alpha' });
    assert.equal(applied.applied, true);
    assert.deepEqual(JSON.parse(readFileSync(routeFilePath(projectDir), 'utf8')), { worker: 'alpha-relay/model-alpha' });
    assert.match(readFileSync(join(env.PI_WORKFLOW_AGENT_DIR, 'worker.md'), 'utf8'), /model: beta-relay\/model-beta/);
    assert.throws(() => service.routes.apply(projectDir, { planner: 'missing/model' }), (error) => error instanceof RouteError && error.code === 'TARGET_NOT_FOUND');
  } finally { cleanup(root); }
});

test('routes: malformed or oversized route files degrade to a visible warning', () => {
  const { root, projectDir, service } = sandbox();
  try {
    mkdirSync(join(projectDir, '.pi'), { recursive: true });
    writeFileSync(routeFilePath(projectDir), 'x'.repeat(70 * 1024));
    const listed = service.routes.list(projectDir);
    assert.equal(listed.routes && Object.keys(listed.routes).length, 0);
    assert.equal(listed.warnings.some((warning) => warning.includes('unreadable')), true);
  } finally { cleanup(root); }
});

test('routes: reject path-like targets and back up an existing override', () => {
  const { root, env, projectDir, service } = sandbox();
  try {
    writeFileSync(join(env.PI_WORKFLOW_AGENT_DIR, 'planner.md'), [
      '---', 'name: planner', 'description: plan', 'model: alpha-relay/model-alpha', '---', 'Plan.',
    ].join('\n'));
    service.providers.add({ name: 'alpha-relay', api: 'openai-responses', baseUrl: 'https://relay.invalid/v1', apiKey: 'route-test-key-123456', models: ['model-alpha'] });
    assert.throws(() => service.routes.preview(projectDir, { planner: '../outside/model' }), (error) => error instanceof RouteError && error.code === 'INVALID_ROUTE');
    service.routes.apply(projectDir, { planner: 'alpha-relay/model-alpha' });
    service.routes.apply(projectDir, {});
    const backups = service.backups().files.filter((name) => name.startsWith('agent-route.json.'));
    assert.equal(backups.length >= 1, true);
  } finally { cleanup(root); }
});

test('routes: apply is serialized with provider mutations', () => {
  const { root, env, projectDir, service } = sandbox();
  try {
    writeFileSync(join(env.PI_WORKFLOW_AGENT_DIR, 'planner.md'), [
      '---', 'name: planner', 'description: plan', '---', 'Plan.',
    ].join('\n'));
    mkdirSync(mutationLockPath(env), { recursive: true });
    writeFileSync(join(mutationLockPath(env), 'owner.json'), JSON.stringify({ pid: process.pid, token: 'active' }));
    assert.throws(() => service.routes.apply(projectDir, {}), /mutation is in progress/);
  } finally { cleanup(root); }
});
