import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createService } from '../src/service/index.js';
import { routeFilePath, RouteError } from '../src/service/routes.js';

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
      '---', 'name: planner', 'description: plan', 'tools: read,grep', 'model: xixiapi/gpt-5.6-sol', '---', 'Plan.',
    ].join('\n'));
    writeFileSync(join(env.PI_WORKFLOW_AGENT_DIR, 'worker.md'), [
      '---', 'name: worker', 'description: work', 'model: botcf-4/gpt-5.6-sol', '---', 'Work.',
    ].join('\n'));
    writeFileSync(join(projectDir, '.pi', 'model-metadata', 'xixiapi.json'), JSON.stringify({
      'gpt-5.6-sol': { reasoning: true, input: ['text', 'image'] },
    }));
    service.providers.add({ name: 'xixiapi', api: 'openai-responses', baseUrl: 'https://relay.invalid/v1', apiKey: 'route-test-key-123456', models: ['gpt-5.6-sol'] });
    service.providers.add({ name: 'botcf-4', api: 'openai-responses', baseUrl: 'https://relay.invalid/v1', apiKey: 'route-test-key-654321', models: ['gpt-5.6-sol'] });

    const listed = service.routes.list(projectDir);
    assert.equal(listed.agents.find((a) => a.name === 'planner').target.exists, true);
    assert.deepEqual(listed.agents.find((a) => a.name === 'planner').target.capabilities.input, ['text', 'image']);

    const preview = service.routes.preview(projectDir, { planner: 'xixiapi/gpt-5.6-sol' });
    assert.equal(preview.valid, true);
    assert.deepEqual(preview.changes, [], 'same as default should not be persisted as an override');

    const applied = service.routes.apply(projectDir, { worker: 'xixiapi/gpt-5.6-sol' });
    assert.equal(applied.applied, true);
    assert.deepEqual(JSON.parse(readFileSync(routeFilePath(projectDir), 'utf8')), { worker: 'xixiapi/gpt-5.6-sol' });
    assert.match(readFileSync(join(env.PI_WORKFLOW_AGENT_DIR, 'worker.md'), 'utf8'), /model: botcf-4\/gpt-5.6-sol/);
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
      '---', 'name: planner', 'description: plan', 'model: xixiapi/gpt-5.6-sol', '---', 'Plan.',
    ].join('\n'));
    service.providers.add({ name: 'xixiapi', api: 'openai-responses', baseUrl: 'https://relay.invalid/v1', apiKey: 'route-test-key-123456', models: ['gpt-5.6-sol'] });
    assert.throws(() => service.routes.preview(projectDir, { planner: '../outside/model' }), (error) => error instanceof RouteError && error.code === 'INVALID_ROUTE');
    service.routes.apply(projectDir, { planner: 'xixiapi/gpt-5.6-sol' });
    service.routes.apply(projectDir, {});
    const backups = service.backups().files.filter((name) => name.startsWith('agent-route.json.'));
    assert.equal(backups.length >= 1, true);
  } finally { cleanup(root); }
});
