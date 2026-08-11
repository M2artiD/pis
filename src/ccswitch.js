import { fstatSync, lstatSync, openSync, closeSync, realpathSync } from 'node:fs';

export const DEFAULT_CLAUDE_MODELS = ['claude-sonnet-5', 'claude-opus-4-8', 'claude-haiku-4-5-20251001'];
export const MAX_PROVIDER_ROWS = 512;
const MAX_DB_BYTES = 64 * 1024 * 1024;
const MAX_SETTINGS_CONFIG_BYTES = 256 * 1024;

/**
 * @param {unknown} settingsConfig
 * @returns {string | null}
 */
function boundedSettingsConfig(settingsConfig) {
  if (typeof settingsConfig !== 'string' || Buffer.byteLength(settingsConfig, 'utf8') > MAX_SETTINGS_CONFIG_BYTES) return null;
  return settingsConfig;
}

/**
 * @typedef {{ name: string; settings_config: string; is_current: number }} CcSwitchRow
 * @typedef {{ skipped: string; reason: string }} SkippedRow
 * @typedef {{ profile: { name: string; api: string; baseUrl: string; apiKey: string; models: string[]; defaultModel?: string; source: string }; seededDefaults: boolean }} ImportedRow
 */

/**
 * @param {string} name
 * @param {unknown} settingsConfig
 * @returns {ImportedRow | SkippedRow}
 */
export function mapClaudeRow(name, settingsConfig) {
  const config = boundedSettingsConfig(settingsConfig);
  if (config === null) return { skipped: name, reason: 'settings_config too large or invalid' };
  let cfg;
  try { cfg = JSON.parse(config); } catch { return { skipped: name, reason: 'settings_config 不是合法 JSON' }; }
  const env = cfg?.env ?? {};
  const baseUrl = env.ANTHROPIC_BASE_URL;
  const apiKey = env.ANTHROPIC_AUTH_TOKEN || env.ANTHROPIC_API_KEY;
  if (!baseUrl) return { skipped: name, reason: '无 ANTHROPIC_BASE_URL(多为官方直连,无需导入)' };
  if (!apiKey) return { skipped: name, reason: '无 ANTHROPIC_AUTH_TOKEN / ANTHROPIC_API_KEY' };
  const models = [...new Set([
    env.ANTHROPIC_MODEL,
    env.ANTHROPIC_DEFAULT_OPUS_MODEL,
    env.ANTHROPIC_DEFAULT_SONNET_MODEL,
    env.ANTHROPIC_DEFAULT_HAIKU_MODEL,
  ].filter(Boolean))];
  return {
    profile: {
      name,
      api: 'anthropic',
      baseUrl,
      apiKey,
      models: models.length ? models : [...DEFAULT_CLAUDE_MODELS],
      defaultModel: env.ANTHROPIC_MODEL || undefined,
      source: 'cc-switch',
    },
    seededDefaults: models.length === 0,
  };
}

// codex 类条目:settings_config = { auth: { OPENAI_API_KEY }, config: "<codex config.toml 文本>" }
// TOML 只取三个键,不引全量解析器:model / base_url / wire_api(responses|chat)
/**
 * @param {string} name
 * @param {unknown} settingsConfig
 * @returns {ImportedRow | SkippedRow}
 */
export function mapCodexRow(name, settingsConfig) {
  const config = boundedSettingsConfig(settingsConfig);
  if (config === null) return { skipped: name, reason: 'settings_config too large or invalid' };
  let cfg;
  try { cfg = JSON.parse(config); } catch { return { skipped: name, reason: 'settings_config 不是合法 JSON' }; }
  const apiKey = cfg?.auth?.OPENAI_API_KEY;
  const toml = typeof cfg?.config === 'string' ? cfg.config : '';
  const baseUrl = toml.match(/^\s*base_url\s*=\s*"([^"]+)"/m)?.[1];
  const model = toml.match(/^\s*model\s*=\s*"([^"]+)"/m)?.[1];
  const wire = toml.match(/^\s*wire_api\s*=\s*"([^"]+)"/m)?.[1];
  if (!baseUrl) return { skipped: name, reason: '无 base_url(多为官方直连,无需导入)' };
  if (!apiKey) return { skipped: name, reason: '无 auth.OPENAI_API_KEY' };
  return {
    profile: {
      name,
      api: wire === 'responses' ? 'openai-responses' : 'openai-completions',
      baseUrl,
      apiKey,
      models: model ? [model] : ['gpt-5.6-sol'],
      defaultModel: model || undefined,
      source: 'cc-switch-codex',
    },
    seededDefaults: !model,
  };
}

/**
 * @param {string} dbPath
 * @param {string} appType
 * @returns {Promise<CcSwitchRow[]>}
 */
export async function readCcSwitchProviders(dbPath, appType) {
  let safeDbPath;
  let fd;
  try {
    const link = lstatSync(dbPath);
    if (!link.isFile() || link.isSymbolicLink()) throw new Error('cc-switch db must be a regular file');
    safeDbPath = realpathSync(dbPath);
    fd = openSync(safeDbPath, 'r');
    if (fstatSync(fd).size > MAX_DB_BYTES) throw new Error('cc-switch db is too large');
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
  const { DatabaseSync } = await import('node:sqlite'); // 动态 import:无 sqlite 支持时其余命令不受影响
  const db = new DatabaseSync(safeDbPath, { readOnly: true });
  try {
    return db.prepare(
      `SELECT name, settings_config, is_current FROM providers WHERE app_type = ? ORDER BY sort_index, name LIMIT ${MAX_PROVIDER_ROWS}`,
    ).all(appType).map((/** @type {Record<string, unknown>} */ row) => ({
      name: String(row.name),
      settings_config: boundedSettingsConfig(row.settings_config) ?? '',
      is_current: Number(row.is_current) || 0,
    }));
  } finally { db.close(); }
}

/**
 * @param {CcSwitchRow[]} rows
 * @returns {CcSwitchRow[]}
 */
export function preferCurrentProviderRows(rows) {
  const selected = new Map();
  for (const row of rows) {
    const key = String(row.name);
    const previous = selected.get(key);
    if (!previous
        || Boolean(row.is_current) === Boolean(previous.is_current)
        || (!previous.is_current && row.is_current)) {
      selected.set(key, row);
    }
  }
  return rows.filter((row) => selected.get(String(row.name)) === row);
}

/** @param {string} dbPath @returns {Promise<CcSwitchRow[]>} */
export function readCcSwitchClaudeProviders(dbPath) {
  return readCcSwitchProviders(dbPath, 'claude');
}
