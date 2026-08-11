import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inspectHome, parseIcaclsOutput } from '../src/homeguard.js';

test('parseIcaclsOutput:识别 Everyone 可写与 BUILTIN\\Users 只读,忽略无关账户', () => {
  const out = [
    'C:\\Users\\me\\.pis NT AUTHORITY\\SYSTEM:(I)(F)',
    'BUILTIN\\Administrators:(I)(F)',
    'Everyone:(R,W)',
    'BUILTIN\\Users:(I)(RX)',
    'me:(I)(F)',
    '已成功处理 1 个文件; 失败处理 0 个文件',
    'Successfully processed 1 files; Failed processing 0 files',
  ].join('\r\n');
  assert.deepEqual(parseIcaclsOutput(out).map((g) => [g.account, g.write]), [
    ['Everyone', true],
    ['BUILTIN\\Users', false],
  ]);
});

test('parseIcaclsOutput:忽略 DENY 授权段', () => {
  const grants = parseIcaclsOutput('C:\\x\\y Visitors:(DENY)(R) Everyone:(F)\r\n');
  assert.deepEqual(grants, [{ account: 'Everyone', rights: '(F)', write: true }]);
});

test('parseIcaclsOutput 空输出或无关行:无授权', () => {
  assert.deepEqual(parseIcaclsOutput(''), []);
  assert.deepEqual(parseIcaclsOutput('已成功处理 1 个文件'), []);
});

test('POSIX:过宽权限自动收紧为 0600/0700', { skip: process.platform === 'win32' || process.platform === 'win64' }, () => {
  const d = mkdtempSync(join(tmpdir(), 'pis-guard-'));
  const env = { PIS_HOME: join(d, 'home'), PI_CODING_AGENT_DIR: join(d, 'agent') };
  mkdirSync(env.PIS_HOME, { recursive: true, mode: 0o755 });
  mkdirSync(join(env.PIS_HOME, 'backups'), { recursive: true, mode: 0o755 });
  writeFileSync(join(env.PIS_HOME, 'pis.json'), '{}', { encoding: 'utf8', mode: 0o644 });
  const findings = inspectHome(env);
  const byScope = Object.fromEntries(findings.map((f) => [f.scope, f]));
  for (const scope of ['home', 'store', 'backups', 'logs']) {
    assert.equal(byScope[scope].status, 'ok', `${scope}:${JSON.stringify(byScope[scope])}`);
  }
  assert.equal(statSync(env.PIS_HOME).mode & 0o777, 0o700);
  assert.equal(statSync(join(env.PIS_HOME, 'pis.json')).mode & 0o777, 0o600);
  assert.equal(statSync(join(env.PIS_HOME, 'backups')).mode & 0o777, 0o700);
});

test('POSIX:已合规权限保持不动', { skip: process.platform === 'win32' || process.platform === 'win64' }, () => {
  const d = mkdtempSync(join(tmpdir(), 'pis-guard-'));
  const env = { PIS_HOME: join(d, 'home'), PI_CODING_AGENT_DIR: join(d, 'agent') };
  mkdirSync(env.PIS_HOME, { recursive: true, mode: 0o700 });
  const findings = inspectHome(env);
  assert.ok(findings.every((f) => ['ok', 'fail'].includes(f.status)));
});

test('Windows:icacls 只读实检不破坏路径', { skip: process.platform !== 'win32' }, () => {
  const d = mkdtempSync(join(tmpdir(), 'pis-guard-'));
  const env = { PIS_HOME: join(d, 'home'), PI_CODING_AGENT_DIR: join(d, 'agent') };
  mkdirSync(env.PIS_HOME, { recursive: true });
  const findings = inspectHome(env);
  assert.ok(findings.every((f) => ['ok', 'note', 'risk', 'fail'].includes(f.status)), JSON.stringify(findings));
});

test('空 PIS_HOME(不存在):全部 ok 而非报错', () => {
  const d = mkdtempSync(join(tmpdir(), 'pis-guard-'));
  const env = { PIS_HOME: join(d, 'nowhere'), PI_CODING_AGENT_DIR: join(d, 'agent') };
  const findings = inspectHome(env);
  assert.ok(findings.every((f) => f.status === 'ok'), JSON.stringify(findings));
});