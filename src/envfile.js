// profile → .env 条目(格式与 cc-switch 的 settings_config.env 同族)
// anthropic 系导出 ANTHROPIC_*;openai 系(completions/responses)导出 OPENAI_*
export function renderEnv(profile) {
  if (String(profile.api).startsWith('openai')) {
    const entries = {
      OPENAI_BASE_URL: profile.baseUrl,
      OPENAI_API_KEY: profile.apiKey,
    };
    if (profile.defaultModel) entries.OPENAI_MODEL = profile.defaultModel;
    return entries;
  }
  const entries = {
    ANTHROPIC_BASE_URL: profile.baseUrl,
    ANTHROPIC_AUTH_TOKEN: profile.apiKey,
    ANTHROPIC_API_KEY: profile.apiKey,
  };
  if (profile.defaultModel) entries.ANTHROPIC_MODEL = profile.defaultModel;
  return entries;
}

// 合并进既有 .env 文本:替换同名键(去重)、保留无关行与注释、追加缺失键
export function mergeEnv(existing, entries) {
  const pending = { ...entries };
  const lines = String(existing ?? '').split(/\r?\n/);
  const out = [];
  for (const line of lines) {
    const m = line.match(/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)=/);
    if (m && m[1] in entries) {
      if (m[1] in pending) {
        out.push(`${m[1]}=${entries[m[1]]}`);
        delete pending[m[1]];
      }
      // 同键的后续重复行丢弃
      continue;
    }
    out.push(line);
  }
  while (out.length && out.at(-1) === '') out.pop();
  for (const [k, v] of Object.entries(pending)) out.push(`${k}=${v}`);
  return out.join('\n') + '\n';
}
