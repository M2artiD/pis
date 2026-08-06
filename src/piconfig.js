import { backupFile, readJson, writeJsonAtomic } from './jsonfile.js';
import { piModelsPath, piSettingsPath, pisBackupDir } from './paths.js';
import { normalizeBaseUrl } from './store.js';
import { withPisLock } from './lock.js';

// claude 系模型的标准上下文窗口;openai 兼容端点差异大,留给 pi 默认值(128k)
const ANTHROPIC_CONTEXT_WINDOW = 200000;
const MODEL_METADATA_FIELDS = new Set(['reasoning', 'input', 'contextWindow', 'maxTokens']);
const MODEL_INPUT_TYPES = new Set(['text', 'image']);

function readModelMetadata(profile, id) {
  const allMetadata = profile.modelMetadata;
  if (allMetadata === undefined) return {};
  if (!allMetadata || typeof allMetadata !== 'object' || Array.isArray(allMetadata)) {
    throw new Error('modelMetadata 必须是以模型 id 为键的对象');
  }
  const metadata = Object.prototype.hasOwnProperty.call(allMetadata, id) ? allMetadata[id] : undefined;
  if (metadata === undefined) return {};
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) {
    throw new Error(`模型 "${id}" 的 metadata 必须是对象`);
  }
  for (const key of Object.keys(metadata)) {
    if (!MODEL_METADATA_FIELDS.has(key)) throw new Error(`模型 "${id}" 的 metadata 不支持字段 "${key}"`);
  }
  if (metadata.reasoning !== undefined && typeof metadata.reasoning !== 'boolean') {
    throw new Error(`模型 "${id}" 的 reasoning 必须是 boolean`);
  }
  if (metadata.input !== undefined
      && (!Array.isArray(metadata.input)
        || metadata.input.length === 0
        || metadata.input.some((type) => !MODEL_INPUT_TYPES.has(type)))) {
    throw new Error(`模型 "${id}" 的 input 只能包含 text/image`);
  }
  for (const field of ['contextWindow', 'maxTokens']) {
    if (metadata[field] !== undefined
        && (!Number.isFinite(metadata[field]) || metadata[field] <= 0)) {
      throw new Error(`模型 "${id}" 的 ${field} 必须是正数`);
    }
  }
  return {
    ...(metadata.reasoning !== undefined ? { reasoning: metadata.reasoning } : {}),
    ...(metadata.input !== undefined ? { input: [...metadata.input] } : {}),
    ...(metadata.contextWindow !== undefined ? { contextWindow: metadata.contextWindow } : {}),
    ...(metadata.maxTokens !== undefined ? { maxTokens: metadata.maxTokens } : {}),
  };
}

function buildModelEntry(profile, id) {
  const metadata = readModelMetadata(profile, id);
  return {
    id,
    ...(profile.api === 'anthropic-messages' && metadata.contextWindow === undefined
      ? { contextWindow: ANTHROPIC_CONTEXT_WINDOW }
      : {}),
    ...metadata,
  };
}

export function buildProviderEntry(profile) {
  return {
    baseUrl: normalizeBaseUrl(profile.baseUrl), // 兜底规范化,覆盖修复前存量数据
    api: profile.api,
    apiKey: profile.apiKey,
    models: profile.models.map((id) => buildModelEntry(profile, id)),
  };
}

export function applyProviders(modelsJson, managedProviders, profiles) {
  if (!Array.isArray(profiles) || profiles.length === 0) throw new Error('至少需要一个 profile');
  const next = { ...(modelsJson ?? {}), providers: { ...(modelsJson?.providers ?? {}) } };
  for (const key of managedProviders) delete next.providers[key];
  const names = new Set();
  for (const profile of profiles) {
    if (names.has(profile.name)) throw new Error(`重复 profile "${profile.name}"`);
    names.add(profile.name);
    if (next.providers[profile.name]) {
      throw new Error(`models.json 已有同名非托管 provider "${profile.name}",请换名或手动清理`);
    }
  }
  for (const profile of profiles) {
    next.providers[profile.name] = buildProviderEntry(profile);
  }
  return next;
}

export function applyProvider(modelsJson, managedProviders, profile) {
  return applyProviders(modelsJson, managedProviders, [profile]);
}

export function removeManaged(modelsJson, managedProviders) {
  const next = { ...(modelsJson ?? {}), providers: { ...(modelsJson?.providers ?? {}) } };
  for (const key of managedProviders) delete next.providers[key];
  return next;
}

export function activateProfiles(store, profiles, { defaultName = profiles?.[0]?.name, setDefault = true, env = process.env } = {}) {
  return withPisLock(env, () => {
    if (!Array.isArray(profiles) || profiles.length === 0) throw new Error('至少需要一个 profile');
    const defaultProfile = profiles.find((profile) => profile.name === defaultName);
    if (!defaultProfile) throw new Error(`默认 profile "${defaultName ?? ''}" 不在挂载列表中`);
    const modelsPath = piModelsPath(env);
    const backups = pisBackupDir(env);
    backupFile(modelsPath, backups, {
      managedProviders: [...store.managedProviders],
      active: store.active,
    });
    writeJsonAtomic(modelsPath, applyProviders(readJson(modelsPath, {}), store.managedProviders, profiles));
    store.managedProviders = profiles.map((profile) => profile.name);
    store.active = defaultProfile.name;
    if (setDefault) {
      const settingsPath = piSettingsPath(env);
      backupFile(settingsPath, backups);
      const settings = readJson(settingsPath, {});
      settings.defaultProvider = defaultProfile.name;
      settings.defaultModel = defaultProfile.defaultModel;
      writeJsonAtomic(settingsPath, settings);
    }
  }, { operation: 'piconfig.activate' });
}

export function activateProfile(store, profile, options = {}) {
  return activateProfiles(store, [profile], { ...options, defaultName: profile.name });
}

export function deactivateAll(store, { env = process.env } = {}) {
  return withPisLock(env, () => {
    const modelsPath = piModelsPath(env);
    const backups = pisBackupDir(env);
    backupFile(modelsPath, backups, {
      managedProviders: [...store.managedProviders],
      active: store.active,
    });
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
  }, { operation: 'piconfig.deactivate' });
}
