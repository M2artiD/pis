import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const BIN = fileURLToPath(new URL('../bin/pis.js', import.meta.url));
const KEY = 'sk-testtesttest1234';

function run(args, env) {
  const r = spawnSync(process.execPath, [BIN, ...args], {
    env: { ...process.env, ...env }, encoding: 'utf8',
  });
  return { code: r.status, out: r.stdout + r.stderr };
}

function freshEnv() {
  const d = mkdtempSync(join(tmpdir(), 'pis-cli-'));
  return { PIS_HOME: join(d, '.pis'), PI_CODING_AGENT_DIR: join(d, 'agent') };
}

test('无参数 + 非 TTY:打印帮助并退出 1(不进入交互)', () => {
  const r = run([], freshEnv());
  assert.equal(r.code, 1);
  assert.match(r.out, /用法/);
});

test('help 与未知命令', () => {
  const env = freshEnv();
  const help = run(['help'], env);
  assert.equal(help.code, 0);
  assert.match(help.out, /用法/);
  assert.equal(run(['nope'], env).code, 1);
});

test('add → ls → use → current → off → rm 全链路', () => {
  const env = freshEnv();
  const add = run(['add', 'MyRelay', '--url', 'https://r.example.com', '--key', KEY, '--models', 'claude-sonnet-5'], env);
  assert.equal(add.code, 0, add.out);
  assert.ok(!add.out.includes(KEY), 'key 不得出现在输出中');

  const ls = run(['ls'], env);
  assert.match(ls.out, /myrelay/);
  assert.ok(!ls.out.includes(KEY));

  const use = run(['use', 'myrelay'], env);
  assert.equal(use.code, 0, use.out);
  const models = JSON.parse(readFileSync(join(env.PI_CODING_AGENT_DIR, 'models.json'), 'utf8'));
  assert.equal(models.providers.myrelay.baseUrl, 'https://r.example.com');
  const settings = JSON.parse(readFileSync(join(env.PI_CODING_AGENT_DIR, 'settings.json'), 'utf8'));
  assert.equal(settings.defaultProvider, 'myrelay');

  assert.match(run(['current'], env).out, /myrelay/);

  assert.equal(run(['off'], env).code, 0);
  const after = JSON.parse(readFileSync(join(env.PI_CODING_AGENT_DIR, 'models.json'), 'utf8'));
  assert.equal(after.providers.myrelay, undefined);

  assert.equal(run(['rm', 'myrelay'], env).code, 0);
  assert.match(run(['ls'], env).out, /没有任何 profile/);
});

test('use 不存在的 profile → 报错退出 1', () => {
  const env = freshEnv();
  const r = run(['use', 'ghost'], env);
  assert.equal(r.code, 1);
  assert.match(r.out, /不存在/);
});

test('restore 恢复 models.json', () => {
  const env = freshEnv();
  run(['add', 'r1', '--url', 'https://a.example.com', '--key', KEY, '--models', 'm1'], env);
  run(['use', 'r1'], env); // 第一次写入(此前无文件,无备份)
  run(['add', 'r2', '--url', 'https://b.example.com', '--key', KEY, '--models', 'm2'], env);
  run(['use', 'r2'], env); // 备份了 r1 版本
  const restored = run(['restore'], env);
  assert.equal(restored.code, 0, restored.out);
  const models = JSON.parse(readFileSync(join(env.PI_CODING_AGENT_DIR, 'models.json'), 'utf8'));
  assert.ok(models.providers.r1, '应恢复到 r1 版本');
});

test('show 输出脱敏 key', () => {
  const env = freshEnv();
  run(['add', 'r1', '--url', 'https://a.example.com', '--key', KEY, '--models', 'm1'], env);
  const r = run(['show', 'r1'], env);
  assert.equal(r.code, 0);
  assert.ok(!r.out.includes(KEY));
  assert.match(r.out, /sk-t…234/);
});
