import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mapClaudeRow, readCcSwitchClaudeProviders, DEFAULT_CLAUDE_MODELS } from '../src/ccswitch.js';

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
