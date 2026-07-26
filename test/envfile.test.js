import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderEnv, mergeEnv } from '../src/envfile.js';

const PROFILE = {
  name: 'r1', api: 'anthropic-messages', baseUrl: 'https://relay.example.com',
  apiKey: 'sk-abcdefabcdef', models: ['m1', 'm2'], defaultModel: 'm1',
};

test('renderEnv: 输出 ANTHROPIC 四件套', () => {
  const entries = renderEnv(PROFILE);
  assert.equal(entries.ANTHROPIC_BASE_URL, 'https://relay.example.com');
  assert.equal(entries.ANTHROPIC_AUTH_TOKEN, 'sk-abcdefabcdef');
  assert.equal(entries.ANTHROPIC_API_KEY, 'sk-abcdefabcdef');
  assert.equal(entries.ANTHROPIC_MODEL, 'm1');
});

test('renderEnv: openai 系 profile 导出 OPENAI_*', () => {
  const p = { ...PROFILE, api: 'openai-responses' };
  const entries = renderEnv(p);
  assert.equal(entries.OPENAI_BASE_URL, 'https://relay.example.com');
  assert.equal(entries.OPENAI_API_KEY, 'sk-abcdefabcdef');
  assert.equal(entries.OPENAI_MODEL, 'm1');
  assert.equal(entries.ANTHROPIC_BASE_URL, undefined);
});

test('mergeEnv: 替换同名键、保留无关行、追加缺失键', () => {
  const existing = 'FOO=bar\nANTHROPIC_BASE_URL=https://old.example.com\n# comment\n';
  const merged = mergeEnv(existing, { ANTHROPIC_BASE_URL: 'https://new.example.com', ANTHROPIC_API_KEY: 'sk-x' });
  assert.match(merged, /^FOO=bar$/m, '无关行保留');
  assert.match(merged, /^# comment$/m, '注释保留');
  assert.match(merged, /^ANTHROPIC_BASE_URL=https:\/\/new\.example\.com$/m, '同名键替换');
  assert.ok(!merged.includes('old.example.com'), '旧值不残留');
  assert.match(merged, /^ANTHROPIC_API_KEY=sk-x$/m, '缺失键追加');
});

test('mergeEnv: 认得 "export KEY=" 前缀行,替换而非追加重复', () => {
  const existing = 'export ANTHROPIC_BASE_URL=https://old.example.com\nOTHER=1\n';
  const merged = mergeEnv(existing, { ANTHROPIC_BASE_URL: 'https://new.example.com' });
  assert.equal([...merged.matchAll(/ANTHROPIC_BASE_URL=/g)].length, 1, '不得追加重复键');
  assert.ok(!merged.includes('old.example.com'));
  assert.match(merged, /^OTHER=1$/m);
});

test('mergeEnv: 空文件与重复键去重', () => {
  const merged = mergeEnv('', { A: '1' });
  assert.match(merged, /^A=1$/m);
  const deduped = mergeEnv('A=old1\nA=old2\n', { A: 'new' });
  assert.equal([...deduped.matchAll(/^A=/gm)].length, 1, '重复键只留一份');
  assert.match(deduped, /^A=new$/m);
});
