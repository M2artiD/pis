import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { applyProvider, removeManaged, buildProviderEntry, activateProfile, deactivateAll } from '../src/piconfig.js';
import { piModelsPath, piSettingsPath, pisBackupDir } from '../src/paths.js';
import { writeJsonAtomic } from '../src/jsonfile.js';

const PROFILE = {
  name: 'relay1', api: 'anthropic-messages', baseUrl: 'https://r.example.com',
  apiKey: 'sk-000000000000', models: ['claude-sonnet-5', 'claude-opus-4-8'], defaultModel: 'claude-sonnet-5',
};
const dir = () => mkdtempSync(join(tmpdir(), 'pis-picfg-'));
const envFor = (d) => ({ PIS_HOME: join(d, '.pis'), PI_CODING_AGENT_DIR: join(d, 'agent') });

test('buildProviderEntry: anthropic 带 200k contextWindow,openai 不带', () => {
  const a = buildProviderEntry(PROFILE);
  assert.equal(a.api, 'anthropic-messages');
  assert.equal(a.models[0].contextWindow, 200000);
  const o = buildProviderEntry({ ...PROFILE, api: 'openai-completions' });
  assert.equal(o.models[0].contextWindow, undefined);
});

test('buildProviderEntry: 旧数据带尾斜杠也被规范化', () => {
  const e = buildProviderEntry({ ...PROFILE, baseUrl: 'https://r.example.com/' });
  assert.equal(e.baseUrl, 'https://r.example.com');
});

test('applyProvider: 清旧托管、保留用户手写、同名未托管报错', () => {
  const existing = { providers: { mine: { baseUrl: 'https://keep.me' }, oldpis: { baseUrl: 'https://old' } } };
  const next = applyProvider(existing, ['oldpis'], PROFILE);
  assert.ok(next.providers.mine, '用户手写条目必须保留');
  assert.equal(next.providers.oldpis, undefined, '旧托管条目必须移除');
  assert.ok(next.providers.relay1);
  assert.throws(() => applyProvider({ providers: { relay1: {} } }, [], PROFILE), /非托管/);
  // 重新激活同名托管条目不报错
  assert.ok(applyProvider({ providers: { relay1: {} } }, ['relay1'], PROFILE).providers.relay1);
});

test('removeManaged: 只删托管键', () => {
  const next = removeManaged({ providers: { a: {}, b: {} } }, ['a']);
  assert.deepEqual(Object.keys(next.providers), ['b']);
});

test('activateProfile: 落盘 models.json + settings + 备份 + store 状态', () => {
  const d = dir();
  const env = envFor(d);
  const store = { version: 1, profiles: { relay1: PROFILE }, active: null, managedProviders: [] };
  // 预置用户手写 models.json 与 settings.json
  writeJsonAtomic(piModelsPath(env), { providers: { mine: { baseUrl: 'https://keep.me' } } });
  writeJsonAtomic(piSettingsPath(env), { theme: 'dark' });

  activateProfile(store, PROFILE, { env });

  const models = JSON.parse(readFileSync(piModelsPath(env), 'utf8'));
  assert.ok(models.providers.mine);
  assert.equal(models.providers.relay1.apiKey, PROFILE.apiKey);
  const settings = JSON.parse(readFileSync(piSettingsPath(env), 'utf8'));
  assert.equal(settings.defaultProvider, 'relay1');
  assert.equal(settings.defaultModel, 'claude-sonnet-5');
  assert.equal(settings.theme, 'dark', '既有 settings 键必须保留');
  assert.deepEqual(store.managedProviders, ['relay1']);
  assert.equal(store.active, 'relay1');
  assert.ok(readdirSync(pisBackupDir(env)).some((n) => n.startsWith('models.json.')), '写前必须备份');
});

test('activateProfile: --no-default 语义(setDefault=false 不碰 settings)', () => {
  const d = dir();
  const env = envFor(d);
  const store = { version: 1, profiles: { relay1: PROFILE }, active: null, managedProviders: [] };
  writeJsonAtomic(piSettingsPath(env), { theme: 'dark' });
  activateProfile(store, PROFILE, { setDefault: false, env });
  const settings = JSON.parse(readFileSync(piSettingsPath(env), 'utf8'));
  assert.equal(settings.defaultProvider, undefined);
  assert.equal(settings.theme, 'dark');
});

test('deactivateAll: 移除托管条目并清理指向托管的默认值', () => {
  const d = dir();
  const env = envFor(d);
  const store = { version: 1, profiles: { relay1: PROFILE }, active: null, managedProviders: [] };
  activateProfile(store, PROFILE, { env });
  deactivateAll(store, { env });
  const models = JSON.parse(readFileSync(piModelsPath(env), 'utf8'));
  assert.equal(models.providers.relay1, undefined);
  const settings = JSON.parse(readFileSync(piSettingsPath(env), 'utf8'));
  assert.equal(settings.defaultProvider, undefined);
  assert.equal(store.active, null);
  assert.deepEqual(store.managedProviders, []);
});

test('deactivateAll: 不清理用户自己设置的 defaultProvider', () => {
  const d = dir();
  const env = envFor(d);
  const store = { version: 1, profiles: { relay1: PROFILE }, active: null, managedProviders: [] };
  activateProfile(store, PROFILE, { setDefault: false, env });
  writeJsonAtomic(piSettingsPath(env), { defaultProvider: 'anthropic', defaultModel: 'claude-opus-4-8' });
  deactivateAll(store, { env });
  const settings = JSON.parse(readFileSync(piSettingsPath(env), 'utf8'));
  assert.equal(settings.defaultProvider, 'anthropic', '非托管默认值必须保留');
});
