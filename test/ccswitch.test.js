import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mapClaudeRow, mapCodexRow, preferCurrentProviderRows, readCcSwitchClaudeProviders, readCcSwitchProviders, DEFAULT_CLAUDE_MODELS } from '../src/ccswitch.js';

test('mapClaudeRow: 完整 env → profile', () => {
  const cfg = JSON.stringify({ env: {
    ANTHROPIC_BASE_URL: 'https://relay.example.com',
    ANTHROPIC_AUTH_TOKEN: 'sk-abcdefabcdef',
    ANTHROPIC_MODEL: 'claude-sonnet-5',
    ANTHROPIC_DEFAULT_OPUS_MODEL: 'claude-opus-4-8',
    ANTHROPIC_DEFAULT_OPUS_MODEL_NAME: 'ignored',
  }});
  const r = mapClaudeRow('Amiya', cfg);
  assert.equal(r.profile.baseUrl, 'https://relay.example.com');
  assert.equal(r.profile.apiKey, 'sk-abcdefabcdef');
  assert.deepEqual(r.profile.models, ['claude-sonnet-5', 'claude-opus-4-8']);
  assert.equal(r.profile.defaultModel, 'claude-sonnet-5');
  assert.equal(r.seededDefaults, false);
});

test('mapClaudeRow: 无 baseUrl/key → skipped;无模型 → 种子默认', () => {
  assert.match(mapClaudeRow('o', JSON.stringify({ env: {} })).reason, /BASE_URL/);
  assert.match(mapClaudeRow('o', JSON.stringify({ env: { ANTHROPIC_BASE_URL: 'https://x' } })).reason, /TOKEN/);
  assert.match(mapClaudeRow('o', '{bad').reason, /JSON/);
  const seeded = mapClaudeRow('o', JSON.stringify({ env: { ANTHROPIC_BASE_URL: 'https://x', ANTHROPIC_API_KEY: 'sk-abcdefabcdef' } }));
  assert.deepEqual(seeded.profile.models, DEFAULT_CLAUDE_MODELS);
  assert.equal(seeded.seededDefaults, true);
});

test('mapClaudeRow: oversized settings_config is rejected before parsing', () => {
  const oversized = JSON.stringify({ env: {
    ANTHROPIC_BASE_URL: 'https://x',
    ANTHROPIC_AUTH_TOKEN: 'sk-abcdefabcdef',
    PADDING: 'x'.repeat(300 * 1024),
  }});
  assert.match(mapClaudeRow('oversized', oversized).reason, /过大|too large/);
});

const CODEX_TOML = `
model_provider = "custom"
model = "gpt-5.6-luna"

[model_providers.custom]
name = "custom"
wire_api = "responses"
requires_openai_auth = true
base_url = "https://relay.example.com/v1"
`;

test('mapCodexRow: TOML → openai profile(responses 线协议)', () => {
  const cfg = JSON.stringify({ auth: { OPENAI_API_KEY: 'sk-openai-relay-key1' }, config: CODEX_TOML });
  const r = mapCodexRow('any', cfg);
  assert.equal(r.profile.baseUrl, 'https://relay.example.com/v1');
  assert.equal(r.profile.apiKey, 'sk-openai-relay-key1');
  assert.equal(r.profile.api, 'openai-responses');
  assert.deepEqual(r.profile.models, ['gpt-5.6-luna']);
  assert.equal(r.profile.defaultModel, 'gpt-5.6-luna');
});

test('mapCodexRow: wire_api=chat → openai-completions;缺 base_url/key → skipped', () => {
  const chat = JSON.stringify({ auth: { OPENAI_API_KEY: 'sk-openai-relay-key1' }, config: CODEX_TOML.replace('"responses"', '"chat"') });
  assert.equal(mapCodexRow('c', chat).profile.api, 'openai-completions');
  const noUrl = JSON.stringify({ auth: { OPENAI_API_KEY: 'sk-openai-relay-key1' }, config: 'model = "m"' });
  assert.match(mapCodexRow('n', noUrl).reason, /base_url/);
  const noKey = JSON.stringify({ auth: {}, config: CODEX_TOML });
  assert.match(mapCodexRow('k', noKey).reason, /OPENAI_API_KEY/);
  assert.match(mapCodexRow('b', '{bad').reason, /JSON/);
});

test('readCcSwitchProviders: 按 app_type 读取', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const dbPath = join(mkdtempSync(join(tmpdir(), 'pis-ccs2-')), 'cc.db');
  const db = new DatabaseSync(dbPath);
  db.exec('CREATE TABLE providers (id TEXT, app_type TEXT, name TEXT, settings_config TEXT, is_current BOOLEAN DEFAULT 0, sort_index INTEGER)');
  const ins = db.prepare('INSERT INTO providers (id, app_type, name, settings_config, is_current, sort_index) VALUES (?,?,?,?,?,?)');
  ins.run('1', 'claude', 'C1', '{}', 0, 0);
  ins.run('2', 'codex', 'X1', '{}', 0, 1);
  db.close();
  const codex = await readCcSwitchProviders(dbPath, 'codex');
  assert.equal(codex.length, 1);
  assert.equal(codex[0].name, 'X1');
});

test('readCcSwitchProviders: result rows are bounded', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const dbPath = join(mkdtempSync(join(tmpdir(), 'pis-ccs-cap-')), 'cc.db');
  const db = new DatabaseSync(dbPath);
  db.exec('CREATE TABLE providers (id TEXT, app_type TEXT, name TEXT, settings_config TEXT, is_current BOOLEAN DEFAULT 0, sort_index INTEGER)');
  const ins = db.prepare('INSERT INTO providers (id, app_type, name, settings_config, is_current, sort_index) VALUES (?, ?, ?, ?, ?, ?)');
  for (let i = 0; i < 520; i++) ins.run(String(i), 'claude', `p-${i}`, '{}', 0, i);
  db.close();
  const rows = await readCcSwitchProviders(dbPath, 'claude');
  assert.equal(rows.length, 512);
});

test('preferCurrentProviderRows:同名记录稳定优先 is_current,不依赖 SQL 顺序', () => {
  const stale = { name: 'relay.example', settings_config: 'stale', is_current: 0 };
  const current = { name: 'relay.example', settings_config: 'current', is_current: 1 };
  const other = { name: 'other', settings_config: 'other', is_current: 0 };
  assert.deepEqual(preferCurrentProviderRows([current, stale, other]), [current, other]);
  assert.deepEqual(preferCurrentProviderRows([stale, current, other]), [current, other]);
});

test('readCcSwitchClaudeProviders: 从夹具 db 读取 claude 行', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const dbPath = join(mkdtempSync(join(tmpdir(), 'pis-ccs-')), 'cc.db');
  const db = new DatabaseSync(dbPath);
  db.exec('CREATE TABLE providers (id TEXT, app_type TEXT, name TEXT, settings_config TEXT, is_current BOOLEAN DEFAULT 0, sort_index INTEGER)');
  const ins = db.prepare('INSERT INTO providers (id, app_type, name, settings_config, is_current, sort_index) VALUES (?, ?, ?, ?, ?, ?)');
  ins.run('1', 'claude', 'RelayA', JSON.stringify({ env: { ANTHROPIC_BASE_URL: 'https://a', ANTHROPIC_AUTH_TOKEN: 'sk-aaaaaaaaaaaa' } }), 1, 0);
  ins.run('2', 'codex', 'NotClaude', '{}', 0, 1);
  db.close();
  const rows = await readCcSwitchClaudeProviders(dbPath);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].name, 'RelayA');
  assert.equal(Boolean(rows[0].is_current), true);
});
