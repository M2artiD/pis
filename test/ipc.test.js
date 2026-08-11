import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PassThrough } from 'node:stream';
import { createService } from '../src/service/index.ts';
import { dispatch, CH, IpcError, validateFrame } from '../src/ipc/channels.ts';
import { serveStdio } from '../src/ipc/stdio.js';

const FAKE = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'fake-pi.cjs');

function sandbox() {
  const root = mkdtempSync(join(tmpdir(), 'pis-ipc-'));
  const env = {
    ...process.env,
    PIS_HOME: join(root, 'home'),
    PI_CODING_AGENT_DIR: join(root, 'agent'),
  };
  mkdirSync(join(env.PIS_HOME, 'runs'), { recursive: true });
  mkdirSync(join(env.PI_CODING_AGENT_DIR), { recursive: true });
  const service = createService({ env, logger: { debug() {}, info() {}, warn() {}, error() {}, tail: () => ({ file: null, lines: [] }) } });
  return { root, env, service };
}

function proj(root, name = 'proj') {
  const dir = join(root, name);
  mkdirSync(join(dir, '.pi'), { recursive: true });
  writeFileSync(join(dir, '.pi', 'workflow.json'), '{}');
  return dir;
}

function cleanup(root) {
  try { rmSync(root, { recursive: true, force: true }); } catch { /* ignore */ }
}

test('A10 providers.*:list 脱敏、activate/stack 写路径', () => {
  const { service, root } = sandbox();
  try {
    service.providers.add({ name: 'demo', api: 'anthropic', baseUrl: 'https://example.invalid/base', apiKey: 'sk-secret-abc-123', models: ['claude-sonnet-5'] });
    dispatch(service, CH.PROVIDERS_ACTIVATE, { name: 'demo' });
    const list = dispatch(service, CH.PROVIDERS_LIST);
    assert.equal(list.profiles[0].active, true);
    assert.equal(list.profiles[0].key.masked.includes('sk-secret-abc-123'), false);
    assert.deepEqual(dispatch(service, CH.PROVIDERS_STACK_GET), { active: 'demo', managedProviders: ['demo'] });
    dispatch(service, CH.PROVIDERS_STACK_SET, { names: ['demo'], default: 'demo' });
    assert.equal(dispatch(service, CH.PROVIDERS_DEACTIVATE).ok ?? true, true);
  } finally { cleanup(root); }
});

test('A10 runs.* + approval.*:start → waiting_approval → decide', async () => {
  const { service, root } = sandbox();
  const dir = proj(root);
  process.env.FAKE_PI_MODE = 'gate-block';
  try {
    const started = service.runs.start({ projectDir: dir, command: 'node', argv: [FAKE] });
    assert.equal(started.status, 'running');
    const detail = await new Promise((resolve) => {
      const t0 = Date.now();
      const iv = setInterval(() => {
        const d = dispatch(service, CH.RUNS_DETAIL, { runId: started.runId });
        if (d.status === 'waiting_approval' || Date.now() - t0 > 5000) { clearInterval(iv); resolve(d); }
      }, 40);
    });
    assert.equal(detail.status, 'waiting_approval');
    const pending = dispatch(service, CH.APPROVAL_LIST).pending;
    assert.equal(pending.length, 1);
    assert.equal(pending[0].runId, started.runId);
    process.env.FAKE_PI_MODE = 'done';
    dispatch(service, CH.APPROVAL_DECIDE, { runId: started.runId, approve: true, requirementId: 'attempt' });
    const resumed = service.runs.resume(started.runId, { command: 'node', argv: [FAKE] });
    assert.equal(resumed.status, 'running');
    const marker = await new Promise((resolve) => {
      const t0 = Date.now();
      const iv = setInterval(() => {
        const v = readFileSync(join(dir, 'gate-marker.txt'), 'utf8');
        if (v || Date.now() - t0 > 5000) { clearInterval(iv); resolve(v); }
      }, 40);
    });
    assert.equal(marker, '1');
    dispatch(service, CH.RUNS_CANCEL, { runId: started.runId });
  } finally {
    delete process.env.FAKE_PI_MODE;
    cleanup(root);
  }
});

test('A10 evidence.*/settings.*/diagnostics.*:只读面', () => {
  const { service, root } = sandbox();
  try {
    const dir = proj(root);
    const info = dispatch(service, CH.EVIDENCE_INFO, { projectDir: dir });
    assert.equal(info.projectDir, dir);
    assert.equal(info.evidence, null);
    const s = dispatch(service, CH.SETTINGS_GET);
    assert.equal(s.home.includes('pis-ipc-'), true);
    const paths = dispatch(service, CH.SETTINGS_PATHS);
    assert.equal(paths.modelsPath.endsWith(join('agent', 'models.json')), true);
    const detect = dispatch(service, CH.DIAGNOSTICS_PI_DETECT);
    assert.equal(typeof detect.found, 'boolean');
  } finally { cleanup(root); }
});

test('A10 未知通道抛 IpcError', () => {
  const { service, root } = sandbox();
  try {
    assert.throws(() => dispatch(service, 'nope.list'), (e) => e instanceof IpcError && e.code === 'UNKNOWN_CHANNEL');
  } finally { cleanup(root); }
});

test('A10 serveStdio 行协议:合法帧/坏帧/超长帧', async () => {
  const { PassThrough } = await import('node:stream');
  const { service, root } = sandbox();
  try {
    const input = new PassThrough();
    const srv = serveStdio(service, { input, output: process.stdout });
    const ok = await srv.handleLine(JSON.stringify({ id: 1, channel: CH.SETTINGS_GET, payload: {} }));
    assert.equal(ok.includes('"ok":true'), true);
    assert.equal(ok.includes('"id":1'), true);
    assert.equal(await srv.handleLine('not-json').then((s) => s.includes('BAD_FRAME')), true);
    assert.equal(await srv.handleLine('{}').then((s) => s.includes('BAD_FRAME')), true);
    assert.equal(await srv.handleLine(JSON.stringify({ id: 2, channel: 'x.y', payload: {} })).then((s) => s.includes('UNKNOWN_CHANNEL')), true);
    const huge = JSON.stringify({ id: 3, channel: 'a.b', payload: { x: 'y'.repeat(5 * 1024 * 1024) } });
    assert.equal(await srv.handleLine(huge).then((s) => s.includes('BAD_FRAME')), true);
    srv.close();
  } finally { cleanup(root); }
});

test('A10 异步通道(providers.import/doctor)经行协议正常返回', async () => {
  const { service, root } = sandbox();
  try {
    const srv = serveStdio(service, { input: new PassThrough(), output: process.stdout });
    const imp = await srv.handleLine(JSON.stringify({ id: 4, channel: CH.PROVIDERS_IMPORT, payload: { opts: { dbPath: join(root, 'nope.db') } } }));
    const parsed = JSON.parse(imp);
    assert.equal(parsed.ok, false);
    assert.equal(parsed.error.code, 'INTERNAL');
    assert.equal(parsed.error.message.includes('cc-switch'), true);
    const doc = await srv.handleLine(JSON.stringify({ id: 5, channel: CH.DIAGNOSTICS_DOCTOR, payload: {} }));
    const d = JSON.parse(doc);
    assert.equal(d.ok, true);
    assert.equal(Array.isArray(d.result.checks), true);
    srv.close();
  } finally { cleanup(root); }
});

test('A11 IPC: requestId/payload shape is strict and route channels are exposed', () => {
  assert.deepEqual(validateFrame({ requestId: 'req-1', channel: CH.ROUTES_LIST, payload: { projectDir: 'C:/project' } }), {
    requestId: 'req-1', channel: CH.ROUTES_LIST, payload: { projectDir: 'C:/project' },
  });
  assert.throws(() => validateFrame({ requestId: 'req-1', channel: CH.ROUTES_LIST, payload: { projectDir: 'C:/project', extra: true } }), (error) => error.code === 'BAD_PAYLOAD');
  assert.throws(() => validateFrame({ requestId: 'req-1', channel: CH.ROUTES_LIST, payload: { projectDir: 'C:/project' }, unexpected: true }), (error) => error.code === 'BAD_FRAME');
  assert.throws(() => validateFrame({ channel: CH.ROUTES_LIST, payload: { projectDir: 'C:/project' } }), (error) => error.code === 'BAD_FRAME');
  assert.throws(() => validateFrame({ requestId: 'req-1', channel: CH.RUNS_START, payload: { projectDir: 'C:/project', argv: ['ok\u0000bad'] } }), (error) => error.code === 'BAD_PAYLOAD');
});

test('A11 IPC: renderer cannot select an executable or smuggle unsafe frame values', () => {
  assert.throws(() => validateFrame({ requestId: 'req-1', channel: CH.RUNS_START, payload: { projectDir: 'C:/project', command: 'cmd.exe', argv: ['/c', 'whoami'] } }), (error) => error.code === 'BAD_PAYLOAD');
  assert.throws(() => validateFrame({ requestId: 'req-1', channel: CH.RUNS_RESUME, payload: { runId: 'run-abc-12345678', command: 'powershell.exe' } }), (error) => error.code === 'BAD_PAYLOAD');
  assert.throws(() => validateFrame({ requestId: 'req-1', channel: CH.SETTINGS_GET, payload: null }), (error) => error.code === 'BAD_PAYLOAD');
  assert.throws(() => validateFrame({ requestId: 'req-1\nlog', channel: CH.SETTINGS_GET, payload: {} }), (error) => error.code === 'BAD_FRAME');
  assert.throws(() => validateFrame({ requestId: Number.MAX_SAFE_INTEGER + 1, channel: CH.SETTINGS_GET, payload: {} }), (error) => error.code === 'BAD_FRAME');
  assert.throws(() => validateFrame({ requestId: 'req-1', channel: CH.APPROVAL_DECIDE, payload: { runId: 'run-abc-12345678' } }), (error) => error.code === 'BAD_PAYLOAD');
});

test('A11 stdio: unterminated oversized input is bounded and frame flood is rejected', async () => {
  const { service, root } = sandbox();
  const input = new PassThrough();
  const output = new PassThrough();
  const chunks = [];
  output.on('data', (chunk) => chunks.push(chunk.toString('utf8')));
  service.settings = async () => { await new Promise((resolve) => setTimeout(resolve, 25)); return {}; };
  const srv = serveStdio(service, { input, output });
  try {
    input.write(Buffer.alloc(4 * 1024 * 1024 + 1, 120));
    input.write(Buffer.from('\n'));
    const flood = Array.from({ length: 32 }, (_, id) => JSON.stringify({ id, channel: CH.SETTINGS_GET, payload: {} })).join('\n') + '\n';
    input.write(flood);
    await new Promise((resolve) => setTimeout(resolve, 40));
    const text = chunks.join('');
    assert.match(text, /frame too large/);
    assert.match(text, /too many in-flight frames/);
  } finally {
    srv.close();
    cleanup(root);
  }
});

test('A11 stdio:close drops queued responses and end rejects a partial frame once', async () => {
  const { service, root } = sandbox();
  const input = new PassThrough();
  const output = new PassThrough();
  const chunks = [];
  output.on('data', (chunk) => chunks.push(chunk.toString('utf8')));
  service.settings = async () => { await new Promise((resolve) => setTimeout(resolve, 25)); return {}; };
  const srv = serveStdio(service, { input, output });
  try {
    input.write(`${JSON.stringify({ id: 1, channel: CH.SETTINGS_GET, payload: {} })}\n`);
    srv.close();
    await new Promise((resolve) => setTimeout(resolve, 40));
    assert.equal(chunks.join(''), '');

    const input2 = new PassThrough();
    const output2 = new PassThrough();
    const chunks2 = [];
    output2.on('data', (chunk) => chunks2.push(chunk.toString('utf8')));
    const srv2 = serveStdio(service, { input: input2, output: output2 });
    input2.end('{"id":2');
    await new Promise((resolve) => setTimeout(resolve, 10));
    assert.equal((chunks2.join('').match(/incomplete frame/g) ?? []).length, 1);
    srv2.close();
  } finally {
    cleanup(root);
  }
});

test('A11 stdio:output backpressure bounds BUSY responses', async () => {
  const { service, root } = sandbox();
  const input = new PassThrough();
  const output = new PassThrough({ highWaterMark: 64 });
  service.settings = async () => { await new Promise((resolve) => setTimeout(resolve, 25)); return {}; };
  const srv = serveStdio(service, { input, output });
  try {
    const flood = Array.from({ length: 20_000 }, (_, id) => JSON.stringify({ id, channel: CH.SETTINGS_GET, payload: {} })).join('\n') + '\n';
    input.write(flood);
    await new Promise((resolve) => setTimeout(resolve, 40));
    assert.ok(output.readableLength + output.writableLength < 16 * 1024);
  } finally {
    srv.close();
    cleanup(root);
  }
});
