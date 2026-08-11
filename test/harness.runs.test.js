import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, readFileSync, rmSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRunsDomain } from '../src/harness/runs/index.ts';
import * as piClient from '../src/harness/pi-client/index.js';
import { createRunRecord, acquireLease, saveRunRecord, loadRunRecord, listRunRecords, runsDir, setRunStatus, addGrant } from '../src/harness/runs/run-record.ts';
import { createLogger } from '../src/service/logger.js';

const FAKE = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'fake-pi.cjs');

function sandbox() {
  const root = mkdtempSync(join(tmpdir(), 'pis-run-'));
  const env = { ...process.env, PIS_HOME: join(root, 'home'), PI_BIN: 'node' };
  mkdirSync(join(env.PIS_HOME, 'runs'), { recursive: true });
  const quiet = createLogger({ level: 'error', stream: null });
  const runs = createRunsDomain({ env, log: quiet });
  return { root, env, runs, quiet };
}

function projectDir(root, name = 'proj') {
  const dir = join(root, name);
  mkdirSync(join(dir, '.pi'), { recursive: true });
  writeFileSync(join(dir, '.pi', 'workflow.json'), '{}');
  return dir;
}

async function waitFor(fn, { timeout = 5000, step = 40 } = {}) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const v = fn();
    if (v) return v;
    await new Promise((r) => setTimeout(r, step));
  }
  throw new Error('waitFor 超时');
}

function cleanup(root) {
  try { rmSync(root, { recursive: true, force: true }); } catch { /* ignore */ }
}

test('A08 detectPi: PI_BIN 指向 node 时 found', () => {
  assert.equal(piClient.detectPi({ env: { PI_BIN: process.execPath } }).found, true);
  assert.equal(piClient.detectPi({ env: { PI_BIN: 'definitely-not-a-real-bin-xyz' } }).found, false);
  assert.throws(() => piClient.resolvePiCommand({ PI_BIN: 'node' }), /absolute path/);
  assert.equal(piClient.resolvePiCommand({ PI_BIN: process.execPath }), process.execPath);
});

test('A08 Node fallback rejects a packaged non-Node host', () => {
  assert.equal(piClient.resolveNodeExecutable({
    command: process.platform === 'win32' ? 'C:\\shim\\pi.cmd' : '/tmp/pi.cmd',
    env: { Path: '' },
    runtimeExecPath: process.execPath,
    runtimeIsElectron: false,
  }), process.execPath);
  assert.throws(() => piClient.resolveNodeExecutable({
    command: process.platform === 'win32' ? 'C:\\shim\\pi.cmd' : '/tmp/pi.cmd',
    env: { Path: '' },
    runtimeExecPath: process.platform === 'win32' ? 'C:\\installed\\pis.exe' : '/opt/pis',
    runtimeIsElectron: false,
  }), /Node executable/);
});

test('A08 packaged Electron: Pi cmd shim resolves Node from PATH and never self-launches', { skip: process.platform !== 'win32' }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'pis-pi-shim-'));
  try {
    const shimDir = join(dir, 'shim');
    const nodeDir = join(dir, 'runtime');
    mkdirSync(shimDir);
    mkdirSync(nodeDir);
    const shim = join(shimDir, 'pi.cmd');
    const node = join(nodeDir, 'node.exe');
    writeFileSync(shim, 'endLocal & "%_prog%" "%dp0%\\node_modules\\fake\\cli.js" %*\n');
    writeFileSync(node, 'fixture');
    const spec = piClient.launchSpec(shim, ['--version'], {
      env: { Path: nodeDir },
      runtimeExecPath: 'C:\\installed\\pis-desktop.exe',
      runtimeIsElectron: true,
    });
    assert.equal(spec.command, node);
    assert.notEqual(spec.command, 'C:\\installed\\pis-desktop.exe');
    assert.deepEqual(spec.argv, [join(shimDir, 'node_modules', 'fake', 'cli.js'), '--version']);

    const configured = piClient.launchSpec(shim, ['--version'], {
      env: { Path: '', PIS_NODE_EXE: node },
      runtimeExecPath: 'C:\\installed\\pis-desktop.exe',
      runtimeIsElectron: true,
    });
    assert.equal(configured.command, node);

    rmSync(node);
    assert.throws(() => piClient.launchSpec(shim, ['--version'], {
      env: { Path: '' },
      runtimeExecPath: 'C:\\installed\\pis-desktop.exe',
      runtimeIsElectron: true,
    }), /Node executable/);
  } finally {
    cleanup(dir);
  }
});

test('A08 buildRunEnv: 白名单注入,allowGates 默认关闭', () => {
  const base = piClient.buildRunEnv({
    base: { PATH: '/safe', SECRET_KEY: 'should-not-pass', NODE_OPTIONS: '--require evil' },
    extra: { FAKE_PI_MODE: 'done', SECRET_KEY: 'also-should-not-pass' },
  });
  assert.equal(base.PI_WORKFLOW_ACTIVE, '1');
  assert.equal('PI_WORKFLOW_ALLOW_GATES' in base, false);
  assert.equal(base.PATH, '/safe');
  assert.equal(base.FAKE_PI_MODE, 'done');
  assert.equal(base.SECRET_KEY, undefined);
  assert.equal(base.NODE_OPTIONS, undefined);
  assert.equal(piClient.buildSafeEnv({ base: { SECRET_KEY: 'should-not-pass', PATH: '/safe' } }).SECRET_KEY, undefined);
  assert.equal(piClient.buildRunEnv({ allowGates: true }).PI_WORKFLOW_ALLOW_GATES, '1');
  assert.equal(piClient.buildRunEnv({ runId: 'run-abc-12345678', sessionId: 'pis-abc', agentRouteFile: 'C:/project/.pi/agent-route.json' }).PI_WORKFLOW_SESSION_ID, 'pis-abc');
  assert.equal(piClient.buildRunEnv({ runId: 'run-abc-12345678', sessionId: 'pis-abc', agentRouteFile: 'C:/project/.pi/agent-route.json' }).PI_WORKFLOW_AGENT_ROUTE_FILE.endsWith('agent-route.json'), true);
});

test('A08 buildRunArgv: start/resume share explicit session id, legacy no-session remains fallback', () => {
  assert.deepEqual(piClient.buildRunArgv(), ['--no-session']);
  assert.deepEqual(piClient.buildRunArgv({ sessionId: 'pis-abc' }), ['--session-id', 'pis-abc']);
  assert.deepEqual(piClient.buildRunArgv({ sessionId: 'pis-abc', resume: true }), ['--session-id', 'pis-abc', '--resume']);
  assert.deepEqual(piClient.buildRunArgv({ sessionFile: 'C:/sessions/a.jsonl', resume: true }), ['--session', 'C:/sessions/a.jsonl', '--resume']);
});

test('A08 isGateBlocked: 识别 headless gate 拦截文案', () => {
  assert.equal(piClient.isGateBlocked(piClient.GATE_BLOCK_MARKER), true);
  assert.equal(piClient.isGateBlocked(`${piClient.GATE_BLOCK_MARKER}\n更多日志`), true);
  assert.equal(piClient.isGateBlocked('normal stderr'), false);
});

test('A08 状态文件路径:权威目录 .pi/workflow/', () => {
  const p = join('proj', '.pi', 'workflow');
  assert.equal(piClient.stateFilePath('proj'), join(p, 'state.json'));
  assert.equal(piClient.completionFilePath('proj', false), join(p, 'completion.json'));
  assert.equal(piClient.completionFilePath('proj', true), join(p, 'completion.failed.json'));
});

test('A08 spawnPi: 捕获 stdout/stderr 且有界', async () => {
  const { child, stdout, stderr } = piClient.spawnPi({ command: 'node', argv: [FAKE], cwd: mkdtempSync(join(tmpdir(), 'pis-cap-')), env: { ...process.env, FAKE_PI_MODE: 'gate-block' } });
  const code = await new Promise((resolve) => child.on('close', resolve));
  assert.equal(code, 1);
  assert.equal(piClient.isGateBlocked(stderr()), true);
  stdout(); // 不抛即可
});

test('A07 start: 要求 .pi/workflow.json,缺失则报错', () => {
  const { runs, root } = sandbox();
  cleanup(root);
  assert.throws(() => runs.start({ projectDir: join(root, 'nope') }), /缺少 .pi\/workflow.json/);
  cleanup(root);
});

test('A07 start→poll DONE: state.json DONE + completion PASS → DONE', async () => {
  const { runs, env, root } = sandbox();
  const proj = projectDir(root);
  process.env.FAKE_PI_MODE = 'done';
  try {
    const { runId } = runs.start({ projectDir: proj, command: 'node', argv: [FAKE] });
    const s = await waitFor(() => { const p = runs.poll(runId); return p.stateStatus === 'DONE' ? p : null; });
    assert.equal(s.stateStatus, 'DONE');
    assert.equal((await waitFor(() => { const p = runs.poll(runId); return p.status === 'DONE' ? p : null; })).status, 'DONE');
    const d = runs.detail(runId);
    assert.equal(d.completion?.verdict, 'PASS');
    assert.equal(d.state?.status, 'DONE');
  } finally {
    delete process.env.FAKE_PI_MODE;
    cleanup(root);
  }
});

test('A07 start(gate-block) → waiting_approval,不写 state.json', async () => {
  const { runs, root } = sandbox();
  const proj = projectDir(root);
  process.env.FAKE_PI_MODE = 'gate-block';
  try {
    const { runId } = runs.start({ projectDir: proj, command: 'node', argv: [FAKE] });
    const st = await waitFor(() => { const p = runs.poll(runId); return p.status === 'waiting_approval' ? p : null; });
    assert.equal(st.approvalPending?.source, 'gate-block');
    assert.equal(readFileSync(join(proj, '.pi', 'workflow', 'state.json'), 'utf8').includes('"status":"RUNNING"'), true);
  } finally {
    delete process.env.FAKE_PI_MODE;
    cleanup(root);
  }
});

test('A07 resume: waiting_approval → approve → resume 注入 allowGates 单次', async () => {
  const { runs, root } = sandbox();
  const proj = projectDir(root);
  process.env.FAKE_PI_MODE = 'gate-block';
  try {
    const { runId } = runs.start({ projectDir: proj, command: 'node', argv: [FAKE] });
    await waitFor(() => runs.poll(runId).status === 'waiting_approval');
    runs.approve(runId, { requirementId: 'attempt' });
    assert.equal(runs.detail(runId).approvalPending, null);
    process.env.FAKE_PI_MODE = 'done';
    const resumed = runs.resume(runId, { command: 'node', argv: [FAKE] });
    assert.equal(resumed.allowGates, true);
    await waitFor(() => runs.poll(runId).status === 'DONE');
    assert.equal(readFileSync(join(proj, 'gate-marker.txt'), 'utf8'), '1');
    const grants = runs.detail(runId).grants;
    assert.equal(grants.length, 1);
    assert.equal(grants[0].consumed, true);
  } finally {
    delete process.env.FAKE_PI_MODE;
    cleanup(root);
  }
});

test('A07 首次 start 不带 allowGates:marker 为空(默认把关)', async () => {
  const { runs, root } = sandbox();
  const proj = projectDir(root);
  process.env.FAKE_PI_MODE = 'done';
  try {
    const { runId } = runs.start({ projectDir: proj, command: 'node', argv: [FAKE] });
    await waitFor(() => runs.poll(runId).status === 'DONE');
    assert.equal(readFileSync(join(proj, 'gate-marker.txt'), 'utf8'), '');
  } finally {
    delete process.env.FAKE_PI_MODE;
    cleanup(root);
  }
});

test('A07 cancel: 杀子进程并置 cancelled,不可再 resume', async () => {
  const { runs, root } = sandbox();
  const proj = projectDir(root);
  process.env.FAKE_PI_MODE = 'run';
  try {
    const { runId } = runs.start({ projectDir: proj, command: 'node', argv: [FAKE] });
    await waitFor(() => runs.poll(runId).status === 'running');
    const c = runs.cancel(runId);
    assert.equal(c.status, 'cancelled');
    assert.throws(() => runs.resume(runId, { command: 'node', argv: [FAKE] }), /不可恢复/);
  } finally {
    delete process.env.FAKE_PI_MODE;
    cleanup(root);
  }
});

test('A07 崩溃探测:子进程异常退出 + state RUNNING → crashed', async () => {
  const { runs, root } = sandbox();
  const proj = projectDir(root);
  process.env.FAKE_PI_MODE = 'crash';
  try {
    const { runId } = runs.start({ projectDir: proj, command: 'node', argv: [FAKE] });
    const st = await waitFor(() => { const p = runs.poll(runId); return p.status === 'crashed' ? p : null; });
    assert.equal(st.status, 'crashed');
    assert.equal(runs.detail(runId).attempts.at(-1).exitCode, 1);
    assert.equal(runs.resume(runId, { command: 'node', argv: [FAKE] }).status, 'running');
  } finally {
    delete process.env.FAKE_PI_MODE;
    cleanup(root);
  }
});

test('A07 blocked:state BLOCKED(终态) → blocked 徽章', async () => {
  const { runs, env, root } = sandbox();
  const proj = projectDir(root);
  process.env.FAKE_PI_MODE = 'blocked';
  try {
    const { runId } = runs.start({ projectDir: proj, command: 'node', argv: [FAKE] });
    const st = await waitFor(() => { const p = runs.poll(runId); return p.status === 'blocked' ? p : null; });
    assert.equal(st.status, 'blocked');
  } finally {
    delete process.env.FAKE_PI_MODE;
    cleanup(root);
  }
});

test('A07 lease:不同 owner 在心跳新鲜期被拒,过期后可接管', () => {
  const { env, root } = sandbox();
  const proj = projectDir(root);
  const rec = createRunRecord(env, { projectDir: proj });
  assert.deepEqual(acquireLease(env, rec, 'owner-a'), { ok: true });
  assert.deepEqual(acquireLease(env, loadRunRecord(env, rec.runId), 'owner-b'), { ok: false, owner: 'owner-a' });
  const stale = loadRunRecord(env, rec.runId);
  stale.lease.heartbeatAt = new Date(Date.now() - 120_000).toISOString();
  saveRunRecord(env, stale);
  assert.deepEqual(acquireLease(env, loadRunRecord(env, rec.runId), 'owner-b'), { ok: true });
  cleanup(root);
});

test('A07 lease:两个旧快照顺序获取不会覆盖先前 owner', () => {
  const { env, root } = sandbox();
  const proj = projectDir(root);
  const rec = createRunRecord(env, { projectDir: proj });
  const first = loadRunRecord(env, rec.runId);
  const second = loadRunRecord(env, rec.runId);
  assert.deepEqual(acquireLease(env, first, 'owner-a'), { ok: true });
  assert.deepEqual(acquireLease(env, second, 'owner-b'), { ok: false, owner: 'owner-a' });
  assert.equal(loadRunRecord(env, rec.runId).lease.owner, 'owner-a');
  cleanup(root);
});

test('A07 record transaction:旧快照更新不会丢失状态或 grant', () => {
  const { env, root } = sandbox();
  const proj = projectDir(root);
  const rec = createRunRecord(env, { projectDir: proj });
  const first = loadRunRecord(env, rec.runId);
  const second = loadRunRecord(env, rec.runId);
  setRunStatus(env, first, 'suspended');
  addGrant(env, second, { requirementId: 'attempt' });
  const latest = loadRunRecord(env, rec.runId);
  assert.equal(latest.status, 'suspended');
  assert.equal(latest.grants.length, 1);
  assert.deepEqual(readdirSync(runsDir(env)).filter((name) => name.endsWith('.lock')), []);
  cleanup(root);
});

test('A07 record lock:invalid runId is rejected before creating a lock path', () => {
  const { env, root } = sandbox();
  const escapedLock = join(root, '.pis', 'escaped.lock');
  assert.throws(() => saveRunRecord(env, { runId: '../escaped' }), /runId/);
  assert.equal(existsSync(escapedLock), false);
  cleanup(root);
});

test('A07 lease:同 owner 复活(子进程退出后)可重取', () => {
  const { env, root } = sandbox();
  const proj = projectDir(root);
  const rec = createRunRecord(env, { projectDir: proj });
  acquireLease(env, rec, 'owner-a');
  assert.deepEqual(acquireLease(env, loadRunRecord(env, rec.runId), 'owner-a'), { ok: true });
  cleanup(root);
});

test('A07 记录落盘与列表:runs 目录持久化', async () => {
  const { runs, env, root } = sandbox();
  const proj = projectDir(root);
  process.env.FAKE_PI_MODE = 'done';
  try {
    const { runId } = runs.start({ projectDir: proj, command: 'node', argv: [FAKE] });
    await waitFor(() => existsSync(runsDir(env)));
    const list = runs.list();
    assert.equal(list.length >= 1, true);
    assert.ok(list.some((r) => r.runId === runId));
  } finally {
    delete process.env.FAKE_PI_MODE;
    cleanup(root);
  }
});

test('A07 pause:Windows 不支持优雅暂停(SIGINT 不可投递)', () => {
  const { runs, root } = sandbox();
  const proj = projectDir(root);
  process.env.FAKE_PI_MODE = 'run';
  try {
    const { runId } = runs.start({ projectDir: proj, command: 'node', argv: [FAKE] });
    assert.throws(() => runs.pause(runId), /不支持优雅暂停/);
    runs.cancel(runId);
  } finally {
    delete process.env.FAKE_PI_MODE;
    cleanup(root);
  }
});

// ── review 修复覆盖 ─────────────────────────────────────────────

test('A07 review:waiting_approval 没有显式批准时拒绝恢复', async () => {
  const { runs, root } = sandbox();
  const proj = projectDir(root);
  process.env.FAKE_PI_MODE = 'gate-block';
  try {
    const { runId } = runs.start({ projectDir: proj, command: 'node', argv: [FAKE] });
    await waitFor(() => { const p = runs.poll(runId); return p.status === 'waiting_approval' ? p : null; });
    assert.throws(() => runs.resume(runId, { command: 'node', argv: [FAKE] }), /显式批准|approval grant/);
    const detail = runs.detail(runId);
    assert.equal(detail.grants.length, 0);
    assert.equal(detail.status, 'waiting_approval');
    // 显式批准后才允许一次 gate replay。
    runs.approve(runId, { requirementId: 'attempt' });
    process.env.FAKE_PI_MODE = 'crash';
    const resumed = runs.resume(runId, { command: 'node', argv: [FAKE] });
    assert.equal(resumed.allowGates, true);
    assert.equal(runs.detail(runId).grants.length, 1);
    assert.equal(runs.detail(runId).grants[0].consumed, true);
    // 子进程退出后恢复不再凭空生成 grant，也不注入 allowGates。
    await waitFor(() => { const p = runs.poll(runId); return p.status === 'crashed' ? p : null; });
    const resumed2 = runs.resume(runId, { command: 'node', argv: [FAKE] });
    assert.equal(resumed2.allowGates, false);
    assert.equal(runs.detail(runId).grants.length, 1);
  } finally {
    delete process.env.FAKE_PI_MODE;
    cleanup(root);
  }
});

test('A07 review:spawn 失败结构化落账(不崩 daemon),状态 failed', async () => {
  const { runs, root } = sandbox();
  const proj = projectDir(root);
  try {
    const { runId } = runs.start({ projectDir: proj, command: 'definitely-not-a-real-bin-xyz-123', argv: [] });
    const st = await waitFor(() => { const p = runs.poll(runId); return p.status === 'failed' ? p : null; });
    assert.equal(st.status, 'failed');
    assert.ok(st.failReason.startsWith('spawn 失败:'));
  } finally { cleanup(root); }
});

test('A07 review:cancel 后 close 不覆写 waiting_approval,exitCode 保持 SIGTERM', async () => {
  const { runs, root } = sandbox();
  const proj = projectDir(root);
  process.env.FAKE_PI_MODE = 'gate-block';
  try {
    const { runId } = runs.start({ projectDir: proj, command: 'node', argv: [FAKE] });
    await waitFor(() => runs.poll(runId).status === 'waiting_approval');
    // gate-block 子进程已退出,lease 同 owner 可复取;重放一个存活子进程再 cancel
    runs.approve(runId, { requirementId: 'attempt' });
    process.env.FAKE_PI_MODE = 'run';
    const resumed = runs.resume(runId, { command: 'node', argv: [FAKE] });
    const c = runs.cancel(resumed.runId);
    assert.equal(c.status, 'cancelled');
    await new Promise((r) => setTimeout(r, 150));
    assert.equal(runs.detail(runId).status, 'cancelled');
    assert.equal(runs.detail(runId).attempts.at(-1).exitCode, 'SIGTERM');
  } finally {
    delete process.env.FAKE_PI_MODE;
    cleanup(root);
  }
});

test('A07 review:被拒绝的 run 不可恢复;schemaVersion 非 1 拒绝 start', async () => {
  const { runs, root } = sandbox();
  const proj = projectDir(root);
  process.env.FAKE_PI_MODE = 'gate-block';
  try {
    const { runId } = runs.start({ projectDir: proj, command: 'node', argv: [FAKE] });
    await waitFor(() => runs.poll(runId).status === 'waiting_approval');
    runs.reject(runId, 'nope');
    assert.deepEqual(runs.detail(runId).approvalHistory.map((entry) => entry.action), ['reject']);
    assert.equal(runs.detail(runId).approvalHistory[0].reason, 'nope');
    assert.throws(() => runs.resume(runId, { command: 'node', argv: [FAKE] }), /已被拒绝/);
    writeFileSync(join(proj, '.pi', 'workflow.json'), JSON.stringify({ schemaVersion: 2 }));
    assert.throws(() => runs.start({ projectDir: proj, command: 'node', argv: [FAKE] }), /schemaVersion=2/);
  } finally {
    delete process.env.FAKE_PI_MODE;
    cleanup(root);
  }
});

test('A08 review:gate 文案与假 Pi 脚本逐字一致(交叉验证,防上游静默失效)', () => {
  const src = readFileSync(FAKE, 'utf8');
  assert.ok(src.includes(piClient.GATE_BLOCK_MARKER));
});

test('A08 review:stderr 超 4MiB 保头截断,gate 识别不丢', async () => {
  const dir = projectDir(mkdtempSync(join(tmpdir(), 'pis-cap2-')));
  const big = `${piClient.GATE_BLOCK_MARKER}\n${'x'.repeat(5 * 1024 * 1024)}`;
  const script = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'fake-pi.cjs');
  const { child, stderr } = piClient.spawnPi({ command: 'node', argv: [script], cwd: dir, env: { ...process.env, FAKE_PI_MODE: 'big-stderr' } });
  await new Promise((resolve) => child.on('close', resolve));
  const captured = stderr();
  assert.equal(captured.length <= 4 * 1024 * 1024, true);
  assert.equal(piClient.isGateBlocked(captured), true);
});

test('A08 spawnPi: child receives only allowlisted environment variables', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pis-env-'));
  const output = join(dir, 'env.json');
  const code = `require('node:fs').writeFileSync(${JSON.stringify(output)}, JSON.stringify({secret:process.env.SECRET_KEY,nodeOptions:process.env.NODE_OPTIONS,fake:process.env.FAKE_PI_MODE}))`;
  const { child } = piClient.spawnPi({
    command: 'node',
    argv: ['-e', code],
    cwd: dir,
    env: { SECRET_KEY: 'sk-not-for-child', NODE_OPTIONS: '--require=not-for-child', FAKE_PI_MODE: 'done' },
  });
  await new Promise((resolve) => child.on('close', resolve));
  const observed = JSON.parse(readFileSync(output, 'utf8'));
  assert.equal(observed.secret, undefined);
  assert.equal(observed.nodeOptions, undefined);
  assert.equal(observed.fake, 'done');
  rmSync(dir, { recursive: true, force: true });
});

test('A08 state/completion files over the cap are rejected', () => {
  const root = mkdtempSync(join(tmpdir(), 'pis-state-cap-'));
  const proj = projectDir(root);
  const workflow = join(proj, '.pi', 'workflow');
  mkdirSync(workflow, { recursive: true });
  const oversized = 'x'.repeat(1024 * 1024 + 1);
  writeFileSync(join(workflow, 'state.json'), oversized);
  writeFileSync(join(workflow, 'completion.json'), oversized);
  assert.equal(piClient.readStateFile(proj), null);
  assert.equal(piClient.readCompletionFile(proj), null);
  cleanup(root);
});

test('A07 review: synchronous spawn errors are recorded as failed', () => {
  const { runs, env, root } = sandbox();
  const proj = projectDir(root);
  try {
    assert.throws(() => runs.start({ projectDir: proj, command: '', argv: [] }), /非空字符串/);
    const records = listRunRecords(env);
    assert.equal(records.length, 1);
    assert.equal(records[0].status, 'failed');
    assert.match(records[0].failReason, /spawn 失败/);
  } finally { cleanup(root); }
});

test('A07 review: invalid runId never reaches a runs file path', () => {
  const { env, root } = sandbox();
  try {
    assert.throws(() => loadRunRecord(env, '../escape'), /runId/);
  } finally { cleanup(root); }
});

test('A07 run records over the cap are ignored', () => {
  const { env, root } = sandbox();
  try {
    const rec = createRunRecord(env, { projectDir: projectDir(root) });
    writeFileSync(join(runsDir(env), `${rec.runId}.json`), JSON.stringify({ status: 'running', padding: 'x'.repeat(1024 * 1024 + 1) }));
    assert.equal(loadRunRecord(env, rec.runId), null);
    assert.deepEqual(listRunRecords(env), []);
  } finally { cleanup(root); }
});

test('A07 stale workflow verdict from another run cannot complete a new run', () => {
  const { runs, root } = sandbox();
  const proj = projectDir(root);
  const workflowDir = join(proj, '.pi', 'workflow');
  mkdirSync(workflowDir, { recursive: true });
  writeFileSync(join(workflowDir, 'state.json'), JSON.stringify({ status: 'DONE', runId: 'run-stale-11111111' }));
  writeFileSync(join(workflowDir, 'completion.json'), JSON.stringify({ verdict: 'PASS', runId: 'run-stale-11111111' }));
  try {
    const started = runs.start({
      projectDir: proj,
      command: process.execPath,
      argv: ['-e', 'setTimeout(() => {}, 5000)'],
    });
    assert.equal(runs.detail(started.runId).status, 'running');
    assert.equal(runs.poll(started.runId).stateStatus, null);
    runs.cancel(started.runId);
  } finally { cleanup(root); }
});

test('A07 read-only poll never renews a foreign lease', () => {
  const { runs, env, root } = sandbox();
  try {
    const rec = createRunRecord(env, { projectDir: projectDir(root) });
    assert.equal(acquireLease(env, rec, 'foreign-owner').ok, true);
    rec.lease.heartbeatAt = new Date(Date.now() - 120_000).toISOString();
    saveRunRecord(env, rec);

    runs.poll(rec.runId);

    const current = loadRunRecord(env, rec.runId);
    assert.equal(acquireLease(env, current, 'takeover-owner').ok, true);
  } finally { cleanup(root); }
});

test('A07 malformed or identity-mismatched run records are ignored', () => {
  const { runs, env, root } = sandbox();
  try {
    const dir = runsDir(env);
    const malformedId = 'run-corrupt-11111111';
    writeFileSync(join(dir, `${malformedId}.json`), '{}');
    assert.deepEqual(runs.list(), []);

    const rec = createRunRecord(env, { projectDir: projectDir(root) });
    const otherId = 'run-other-22222222';
    writeFileSync(join(dir, `${rec.runId}.json`), JSON.stringify({ ...rec, runId: otherId }));
    assert.equal(loadRunRecord(env, rec.runId), null);
  } finally { cleanup(root); }
});

test('A07 mutating a corrupt record fails closed and preserves the raw file', () => {
  const { env, root } = sandbox();
  try {
    const rec = createRunRecord(env, { projectDir: projectDir(root) });
    const path = join(runsDir(env), `${rec.runId}.json`);
    writeFileSync(path, '{"status":"running","attempts":null}');
    assert.throws(() => setRunStatus(env, rec, 'failed'), /run record corrupt/);
    assert.equal(readFileSync(path, 'utf8'), '{"status":"running","attempts":null}');
  } finally { cleanup(root); }
});
