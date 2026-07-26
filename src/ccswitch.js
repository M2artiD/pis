export const DEFAULT_CLAUDE_MODELS = ['claude-sonnet-5', 'claude-opus-4-8', 'claude-haiku-4-5-20251001'];

export function mapClaudeRow(name, settingsConfig) {
  let cfg;
  try { cfg = JSON.parse(settingsConfig); } catch { return { skipped: name, reason: 'settings_config 不是合法 JSON' }; }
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

export async function readCcSwitchClaudeProviders(dbPath) {
  const { DatabaseSync } = await import('node:sqlite'); // 动态 import:无 sqlite 支持时其余命令不受影响
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    return db.prepare(
      "SELECT name, settings_config, is_current FROM providers WHERE app_type = 'claude' ORDER BY sort_index, name",
    ).all();
  } finally { db.close(); }
}
