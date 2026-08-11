import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const BIN = fileURLToPath(new URL('../bin/pis.js', import.meta.url));
const KEY = 'sk-secret-' + Math.random().toString(36).slice(2).padEnd(8, '0');
const KEY2 = 'sk-secret-' + Math.random().toString(36).slice(2).padEnd(8, '0');

function run(args, env, input) {
  const r = spawnSync(process.execPath, [BIN, ...args], {
    env: { ...process.env, ...env }, encoding: 'utf8', input,
  });
  return { code: r.status, stdout: r.stdout ?? '', stderr: r.stderr ?? '', out: (r.stdout ?? '') + (r.stderr ?? '') };
}

function freshEnv() {
  const d = mkdtempSync(join(tmpdir(), 'pis-sec-'));
  return { PIS_HOME: join(d, '.pis'), PI_CODING_AGENT_DIR: join(d, 'agent') };
}

function homeContent(env) {
  const parts = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, entry.name);
      if (entry.isDirectory()) walk(p);
      else if (entry.name !== 'pis.json') parts.push(readFileSync(p, 'utf8'));
    }
  };
  if (existsSync(env.PIS_HOME)) walk(env.PIS_HOME);
  return parts.join('\n');
}

function storeJson(env) {
  return JSON.parse(readFileSync(join(env.PIS_HOME, 'pis.json'), 'utf8'));
}

test('add --key-stdin:key 不进 argv,stdout/stderr 与本地文件均无明文', () => {
  const env = freshEnv();
  const r = run(['add', 'in1', '--url', 'https://a.example.com', '--key-stdin', '--models', 'm1'], env, KEY + '\n');
  assert.equal(r.code, 0, r.out);
  assert.equal(storeJson(env).profiles.in1.apiKey, KEY);
  assert.ok(!r.stdout.includes(KEY) && !r.stderr.includes(KEY), '输出不得含明文 key');
  assert.ok(!r.stderr.includes('命令行参数'), '安全路径不应触发弃用警告');
  assert.ok(!homeContent(env).includes(KEY), '本地文件(d 含日志/备份/journal)不得含明文 key');
});

test('add --key-file:从普通文件读取且不回显', () => {
  const env = freshEnv();
  const keyFile = join(env.PIS_HOME, '..', 'key.secret');
  writeFileSync(keyFile, KEY2 + '\r\n', 'utf8');
  const r = run(['add', 'f1', '--url', 'https://f.example.com', '--key-file', keyFile, '--models', 'm1'], env);
  assert.equal(r.code, 0, r.out);
  assert.equal(storeJson(env).profiles.f1.apiKey, KEY2);
  assert.ok(!r.out.includes(KEY2), '输出不得含明文 key');
  assert.ok(!r.stderr.includes('命令行参数'));
});

test('add --key-file:文件不存在/超大/目录时报错', () => {
  const env = freshEnv();
  const missing = run(['add', 'x1', '--url', 'https://x.example.com', '--key-file', join(env.PIS_HOME, '..', 'nope'), '--models', 'm1'], env);
  assert.equal(missing.code, 1);
  assert.match(missing.out, /不存在/);
  const cross = run(['add', 'x2', '--url', 'https://x.example.com', '--key-file', env.PIS_HOME, '--models', 'm1'], env);
  assert.equal(cross.code, 1);
});

test('add --key 弃用警告:argv 路径仍工作但提示且不回显', () => {
  const env = freshEnv();
  const r = run(['add', 'leg', '--url', 'https://l.example.com', '--key', KEY, '--models', 'm1'], env);
  assert.equal(r.code, 0, r.out);
  assert.ok(!r.out.includes(KEY), '警告文本不得含明文 key');
  assert.match(r.stderr, /命令行参数/);
});

test('modify --key-stdin + --url:不用位置参数即可安全改 key/url', () => {
  const env = freshEnv();
  run(['add', 'relay', '--url', 'https://a.example.com', '--key', KEY, '--models', 'm1'], env);
  const r = run(['modify', 'relay', '--url', 'https://b.example.com', '--key-stdin'], env, KEY2 + '\n');
  assert.equal(r.code, 0, r.out);
  const p = storeJson(env).profiles.relay;
  assert.equal(p.apiKey, KEY2);
  assert.equal(p.baseUrl, 'https://b.example.com');
  assert.ok(!r.out.includes(KEY2), '输出不得含明文 key');
  assert.ok(!r.stderr.includes('命令行参数'));
});

test('modify 位置参数 legacy:提示弃用且不回显', () => {
  const env = freshEnv();
  run(['add', 'leg2', '--url', 'https://a.example.com', '--key', KEY, '--models', 'm1'], env);
  const r = run(['modify', 'leg2', KEY2, 'https://c.example.com'], env);
  assert.equal(r.code, 0, r.out);
  assert.equal(storeJson(env).profiles.leg2.apiKey, KEY2);
  assert.ok(!r.out.includes(KEY2));
  assert.match(r.stderr, /命令行参数/);
});

test('modify 缺少 key:报错且 store 不被污染', () => {
  const env = freshEnv();
  run(['add', 'keep', '--url', 'https://a.example.com', '--key-stdin', '--models', 'm1'], env, KEY + '\n');
  const before = readFileSync(join(env.PIS_HOME, 'pis.json'), 'utf8');
  const r = run(['modify', 'keep', '--url', 'https://b.example.com'], env);
  assert.equal(r.code, 1);
  assert.match(r.out, /apiKey 不能为空/);
  assert.equal(readFileSync(join(env.PIS_HOME, 'pis.json'), 'utf8'), before, '失败的操作不得改 store');
});

test('--key-stdin 与 --key-file 同给:报错', () => {
  const env = freshEnv();
  const r = run(['add', 'both', '--url', 'https://a.example.com', '--key-stdin', '--key-file', 'x', '--models', 'm1'], env, KEY + '\n');
  assert.equal(r.code, 1);
  assert.match(r.out, /不能同时使用/);
});

test('stdin 首行超 64KiB:拒绝且不污染 store', () => {
  const env = freshEnv();
  const before = existsSync(join(env.PIS_HOME, 'pis.json'))
    ? readFileSync(join(env.PIS_HOME, 'pis.json'), 'utf8') : null;
  const r = run(['add', 'big', '--url', 'https://a.example.com', '--key-stdin', '--models', 'm1'], env, 'x'.repeat(70 * 1024));
  assert.equal(r.code, 1);
  assert.match(r.out, /未读到合法 apiKey/);
  const after = existsSync(join(env.PIS_HOME, 'pis.json'))
    ? readFileSync(join(env.PIS_HOME, 'pis.json'), 'utf8') : null;
  assert.equal(after, before, '超限输入不得产生 store');
});