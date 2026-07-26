import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const BIN = fileURLToPath(new URL('../bin/pis.js', import.meta.url));
const WIN = process.platform === 'win32';
const piProbe = spawnSync('pi', ['--version'], { encoding: 'utf8', shell: WIN });
const HAVE_PI = piProbe.status === 0;
const SKIP = !HAVE_PI || process.env.PIS_SKIP_PI_E2E ? '需要本机安装 pi(或设置了 PIS_SKIP_PI_E2E)' : false;

test('E2E: pis use 后真实 pi --list-models 能看到托管 provider', { skip: SKIP, timeout: 120000 }, () => {
  const d = mkdtempSync(join(tmpdir(), 'pis-e2e-'));
  const env = { ...process.env, PIS_HOME: join(d, '.pis'), PI_CODING_AGENT_DIR: join(d, 'agent') };
  let r = spawnSync(process.execPath, [BIN, 'add', 'e2e-relay', '--url', 'https://e2e.invalid', '--key', 'sk-e2e-not-a-real-key', '--models', 'claude-sonnet-5'], { env, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  r = spawnSync(process.execPath, [BIN, 'use', 'e2e-relay'], { env, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const pi = spawnSync('pi', ['--offline', '--list-models', 'e2e-relay'], { env, encoding: 'utf8', shell: WIN, timeout: 90000 });
  const out = pi.stdout + pi.stderr;
  assert.match(out, /e2e-relay/, `pi 应列出托管 provider,实际输出:\n${out.slice(0, 2000)}`);
  assert.match(out, /claude-sonnet-5/, 'pi 应列出托管模型');
});
