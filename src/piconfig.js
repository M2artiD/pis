import { backupFile, readJson, writeJsonAtomic } from './jsonfile.js';
import { piModelsPath, piSettingsPath, pisBackupDir } from './paths.js';
import { normalizeBaseUrl } from './store.js';

// claude 系模型的标准上下文窗口;openai 兼容端点差异大,留给 pi 默认值(128k)
const ANTHROPIC_CONTEXT_WINDOW = 200000;

export function buildProviderEntry(profile) {
  return {
    baseUrl: normalizeBaseUrl(profile.baseUrl), // 兜底规范化,覆盖修复前存量数据
    api: profile.api,
    apiKey: profile.apiKey,
    models: profile.models.map((id) => ({
      id,
      reasoning: true,
      input: ['text', 'image'],
      ...(profile.api === 'anthropic-messages' ? { contextWindow: ANTHROPIC_CONTEXT_WINDOW } : {}),
    })),
  };
}

export function applyProvider(modelsJson, managedProviders, profile) {
  const next = { ...(modelsJson ?? {}), providers: { ...(modelsJson?.providers ?? {}) } };
  for (const key of managedProviders) delete next.providers[key];
  if (next.providers[profile.name]) {
    throw new Error(`models.json 已有同名非托管 provider "${profile.name}",请换名或手动清理`);
  }
  next.providers[profile.name] = buildProviderEntry(profile);
  return next;
}

export function removeManaged(modelsJson, managedProviders) {
  const next = { ...(modelsJson ?? {}), providers: { ...(modelsJson?.providers ?? {}) } };
  for (const key of managedProviders) delete next.providers[key];
  return next;
}

export function activateProfile(store, profile, { setDefault = true, env = process.env } = {}) {
  const modelsPath = piModelsPath(env);
  const backups = pisBackupDir(env);
  backupFile(modelsPath, backups);
  writeJsonAtomic(modelsPath, applyProvider(readJson(modelsPath, {}), store.managedProviders, profile));
  store.managedProviders = [profile.name];
  store.active = profile.name;
  if (setDefault) {
    const settingsPath = piSettingsPath(env);
    backupFile(settingsPath, backups);
    const settings = readJson(settingsPath, {});
    settings.defaultProvider = profile.name;
    settings.defaultModel = profile.defaultModel;
    writeJsonAtomic(settingsPath, settings);
  }
}

export function deactivateAll(store, { env = process.env } = {}) {
  const modelsPath = piModelsPath(env);
  const backups = pisBackupDir(env);
  backupFile(modelsPath, backups);
  writeJsonAtomic(modelsPath, removeManaged(readJson(modelsPath, {}), store.managedProviders));
  const settingsPath = piSettingsPath(env);
  const settings = readJson(settingsPath, {});
  if (store.managedProviders.includes(settings.defaultProvider)) {
    backupFile(settingsPath, backups);
    delete settings.defaultProvider;
    delete settings.defaultModel;
    writeJsonAtomic(settingsPath, settings);
  }
  store.managedProviders = [];
  store.active = null;
}
