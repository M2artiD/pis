import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pisStorePath, piModelsPath } from '../src/paths.js';
import { loadStore, saveStore, addProfile, removeProfile, renameProfile, slugify } from '../src/store.js';

const envFor = (d) => ({ PIS_HOME: join(d, '.pis'), PI_CODING_AGENT_DIR: join(d, 'agent') });
const dir = () => mkdtempSync(join(tmpdir(), 'pis-store-'));

test('paths: env 覆盖生效', () => {
  const env = envFor('X:/base');
  assert.equal(pisStorePath(env), join('X:/base', '.pis', 'pis.json'));
  assert.equal(piModelsPath(env), join('X:/base', 'agent', 'models.json'));
});

test('slugify: 中文/空格/非法字符', () => {
  assert.equal(slugify('My Relay 01'), 'my-relay-01');
  assert.throws(() => slugify('中文名')); // 纯非 ASCII → 空 slug → 报错
});

test('store 往返:load 空 → add → save → load', () => {
  const env = envFor(dir());
  const store = loadStore(env);
  assert.deepEqual(store.profiles, {});
  addProfile(store, { name: 'Amiya', baseUrl: 'https://r.example.com', apiKey: 'sk-1234567890ab', models: ['m1', 'm2'] });
  saveStore(store, env);
  const again = loadStore(env);
  assert.equal(again.profiles.amiya.api, 'anthropic-messages');
  assert.equal(again.profiles.amiya.defaultModel, 'm1');
});

test('addProfile: 校验与覆盖', () => {
  const store = { version: 1, profiles: {}, active: null, managedProviders: [] };
  assert.throws(() => addProfile(store, { name: 'a', apiKey: 'k'.repeat(12), models: ['m'] }), /baseUrl/);
  assert.throws(() => addProfile(store, { name: 'a', baseUrl: 'https://x', models: ['m'] }), /apiKey/);
  assert.throws(() => addProfile(store, { name: 'a', baseUrl: 'https://x', apiKey: 'k'.repeat(12), models: [] }), /模型/);
  addProfile(store, { name: 'a', baseUrl: 'https://x', apiKey: 'k'.repeat(12), models: ['m'] });
  assert.throws(() => addProfile(store, { name: 'a', baseUrl: 'https://y', apiKey: 'k'.repeat(12), models: ['m'] }), /--force/);
  addProfile(store, { name: 'a', baseUrl: 'https://y', apiKey: 'k'.repeat(12), models: ['m'], api: 'openai' }, { force: true });
  assert.equal(store.profiles.a.api, 'openai-completions');
  assert.equal(store.profiles.a.baseUrl, 'https://y');
});

test('addProfile: baseUrl 尾斜杠规范化(防双斜杠请求)', () => {
  const store = { version: 1, profiles: {}, active: null, managedProviders: [] };
  addProfile(store, { name: 's', baseUrl: 'https://x.example.com///', apiKey: 'k'.repeat(12), models: ['m'] });
  assert.equal(store.profiles.s.baseUrl, 'https://x.example.com');
  assert.throws(() => addProfile(store, { name: 's2', baseUrl: '///', apiKey: 'k'.repeat(12), models: ['m'] }), /baseUrl/);
});

test('addProfile: 拒绝非法 URL、空 key 与未知 API 类型', () => {
  const store = { version: 1, profiles: {}, active: null, managedProviders: [] };
  assert.throws(() => addProfile(store, { name: 'bad-url', baseUrl: 'relay.example.com', apiKey: 'k'.repeat(12), models: ['m'] }), /http\(s\)/);
  assert.throws(() => addProfile(store, { name: 'blank-key', baseUrl: 'https://x', apiKey: '   ', models: ['m'] }), /apiKey/);
  assert.throws(() => addProfile(store, { name: 'bad-api', baseUrl: 'https://x', apiKey: 'k'.repeat(12), models: ['m'], api: 'wat' }), /API/);
});

test('renameProfile: 改名保留内容,重名/不存在报错', () => {
  const store = { version: 1, profiles: {}, active: null, managedProviders: [] };
  addProfile(store, { name: 'a', baseUrl: 'https://x', apiKey: 'k'.repeat(12), models: ['m'] });
  addProfile(store, { name: 'b', baseUrl: 'https://y', apiKey: 'k'.repeat(12), models: ['m'] });
  const created = store.profiles.a.createdAt;
  renameProfile(store, 'a', 'A New');
  assert.equal(store.profiles.a, undefined);
  assert.equal(store.profiles['a-new'].baseUrl, 'https://x');
  assert.equal(store.profiles['a-new'].name, 'a-new');
  assert.equal(store.profiles['a-new'].createdAt, created);
  assert.throws(() => renameProfile(store, 'nope', 'x1'), /不存在/);
  assert.throws(() => renameProfile(store, 'b', 'a-new'), /已存在/);
});

test('addProfile: 三种 api 类型映射', () => {
  const store = { version: 1, profiles: {}, active: null, managedProviders: [] };
  addProfile(store, { name: 'a1', baseUrl: 'https://x', apiKey: 'k'.repeat(12), models: ['m'] });
  addProfile(store, { name: 'a2', baseUrl: 'https://x', apiKey: 'k'.repeat(12), models: ['m'], api: 'openai' });
  addProfile(store, { name: 'a3', baseUrl: 'https://x', apiKey: 'k'.repeat(12), models: ['m'], api: 'openai-responses' });
  assert.equal(store.profiles.a1.api, 'anthropic-messages');
  assert.equal(store.profiles.a2.api, 'openai-completions');
  assert.equal(store.profiles.a3.api, 'openai-responses');
});

test('addProfile: 保存并复制逐模型 metadata,旧 profile 保持无该字段', () => {
  const store = { version: 1, profiles: {}, active: null, managedProviders: [] };
  const input = ['text', 'image'];
  addProfile(store, {
    name: 'meta', baseUrl: 'https://x', apiKey: 'k'.repeat(12), models: ['vision', 'text'],
    modelMetadata: {
      vision: { reasoning: true, input, contextWindow: 256000, maxTokens: 32768 },
      text: { reasoning: false, input: ['text'] },
    },
  });
  input.push('audio');
  assert.deepEqual(store.profiles.meta.modelMetadata, {
    vision: { reasoning: true, input: ['text', 'image'], contextWindow: 256000, maxTokens: 32768 },
    text: { reasoning: false, input: ['text'] },
  });

  addProfile(store, { name: 'legacy', baseUrl: 'https://x', apiKey: 'k'.repeat(12), models: ['m'] });
  assert.equal(Object.hasOwn(store.profiles.legacy, 'modelMetadata'), false);
});

test('addProfile: 拒绝无效或不属于 profile 的 modelMetadata', () => {
  const store = { version: 1, profiles: {}, active: null, managedProviders: [] };
  const base = { name: 'meta', baseUrl: 'https://x', apiKey: 'k'.repeat(12), models: ['m'] };
  assert.throws(() => addProfile(store, { ...base, modelMetadata: [] }), /modelMetadata 必须/);
  assert.throws(() => addProfile(store, { ...base, modelMetadata: { other: {} } }), /未在 models 中声明/);
  assert.throws(() => addProfile(store, { ...base, modelMetadata: { m: { reasoning: 'yes' } } }), /reasoning 必须/);
  assert.throws(() => addProfile(store, { ...base, modelMetadata: { m: { input: ['audio'] } } }), /input 只能/);
  assert.throws(() => addProfile(store, { ...base, modelMetadata: { m: { contextWindow: 0 } } }), /contextWindow 必须/);
  assert.throws(() => addProfile(store, { ...base, modelMetadata: { m: { maxTokens: '4096' } } }), /maxTokens 必须/);
  assert.throws(() => addProfile(store, { ...base, modelMetadata: { m: { vision: true } } }), /不支持字段 "vision"/);
  assert.equal(store.profiles.meta, undefined);
});

test('removeProfile: 删除并清 active', () => {
  const store = { version: 1, profiles: {}, active: null, managedProviders: [] };
  addProfile(store, { name: 'a', baseUrl: 'https://x', apiKey: 'k'.repeat(12), models: ['m'] });
  store.active = 'a';
  removeProfile(store, 'a');
  assert.equal(store.active, null);
  assert.throws(() => removeProfile(store, 'nope'), /不存在/);
});
