import { readJson, writeJsonAtomic } from './jsonfile.js';
import { pisStorePath } from './paths.js';

/**
 * @typedef {import('./contracts.d.ts').ProviderProfile} ProviderProfile
 * @typedef {import('./contracts.d.ts').ModelMetadata} ModelMetadata
 * @typedef {{ version: number; profiles: Record<string, ProviderProfile>; active: string | null; managedProviders: string[] }} StoreFileShape
 */

const EMPTY = { version: 1, profiles: {}, active: null, managedProviders: [] };
const MODEL_METADATA_FIELDS = new Set(['reasoning', 'input', 'contextWindow', 'maxTokens']);
const MODEL_INPUT_TYPES = new Set(['text', 'image']);

/**
 * @param {NodeJS.ProcessEnv} [env]
 * @returns {StoreFileShape}
 */
export function loadStore(env = process.env) {
  const raw = /** @type {StoreFileShape | null | undefined} */ (readJson(pisStorePath(env), EMPTY));
  return { ...EMPTY, ...(raw ?? {}), profiles: { ...(raw?.profiles ?? {}) } };
}

/**
 * @param {StoreFileShape} store
 * @param {NodeJS.ProcessEnv} [env]
 */
export function saveStore(store, env = process.env) {
  writeJsonAtomic(pisStorePath(env), store);
}

// 尾斜杠规范化:反代 baseUrl 带 "/" 会造成双斜杠请求路径(cc-switch #5758 同类问题)
/** @param {unknown} url @returns {string} */
export function normalizeBaseUrl(url) {
  return String(url ?? '').replace(/\/+$/, '');
}

/** @param {unknown} url @returns {boolean} */
export function isHttpUrl(url) {
  try {
    const parsed = new URL(String(url));
    return (parsed.protocol === 'http:' || parsed.protocol === 'https:') && Boolean(parsed.hostname);
  } catch {
    return false;
  }
}

/** @param {unknown} name @returns {string} */
export function slugify(name) {
  const slug = String(name).toLowerCase().trim().replace(/\s+/g, '-').replace(/[^a-z0-9_-]/g, '');
  if (!slug) throw new Error(`无法从 "${name}" 生成合法的 provider 名称(需含字母/数字)`);
  return slug;
}

/**
 * @param {unknown} value
 * @param {string[]} models
 * @returns {Record<string, ModelMetadata> | undefined}
 */
export function normalizeModelMetadata(value, models) {
  if (value === undefined) return undefined;
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('modelMetadata 必须是以模型 id 为键的对象');
  }
  const knownModels = new Set(models);
  const entries = Object.entries(value).map(([id, metadata]) => {
    if (!knownModels.has(id)) throw new Error(`modelMetadata 包含未在 models 中声明的模型 "${id}"`);
    if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) {
      throw new Error(`模型 "${id}" 的 metadata 必须是对象`);
    }
    for (const field of Object.keys(metadata)) {
      if (!MODEL_METADATA_FIELDS.has(field)) {
        throw new Error(`模型 "${id}" 的 metadata 不支持字段 "${field}"`);
      }
    }
    if (metadata.reasoning !== undefined && typeof metadata.reasoning !== 'boolean') {
      throw new Error(`模型 "${id}" 的 reasoning 必须是 boolean`);
    }
    if (metadata.input !== undefined
        && (!Array.isArray(metadata.input)
          || metadata.input.length === 0
          || metadata.input.some((/** @type {string} */ type) => !MODEL_INPUT_TYPES.has(type)))) {
      throw new Error(`模型 "${id}" 的 input 只能包含 text/image`);
    }
    for (const field of ['contextWindow', 'maxTokens']) {
      if (metadata[field] !== undefined
          && (!Number.isFinite(metadata[field]) || metadata[field] <= 0)) {
        throw new Error(`模型 "${id}" 的 ${field} 必须是正数`);
      }
    }
    return [id, {
      ...(metadata.reasoning !== undefined ? { reasoning: metadata.reasoning } : {}),
      ...(metadata.input !== undefined ? { input: [...metadata.input] } : {}),
      ...(metadata.contextWindow !== undefined ? { contextWindow: metadata.contextWindow } : {}),
      ...(metadata.maxTokens !== undefined ? { maxTokens: metadata.maxTokens } : {}),
    }];
  });
  return Object.fromEntries(entries);
}

/**
 * @typedef {{ name: string; baseUrl: string; apiKey: string; api?: string; models?: string[]; modelMetadata?: unknown; defaultModel?: string; source?: string }} ProfileInput
 * @param {StoreFileShape} store
 * @param {ProfileInput} input
 * @param {{ force?: boolean }} [options]
 * @returns {ProviderProfile}
 */
export function addProfile(store, input, { force = false } = {}) {
  const name = slugify(input.name);
  if (store.profiles[name] && !force) throw new Error(`profile "${name}" 已存在,使用 --force 覆盖`);
  const baseUrl = normalizeBaseUrl(input.baseUrl);
  if (!baseUrl || !isHttpUrl(baseUrl)) throw new Error('baseUrl 必须是 http(s) URL');
  if (!input.apiKey || !String(input.apiKey).trim()) throw new Error('缺少 apiKey(--key / --key-stdin / --key-file)');
  if (input.api && !['anthropic', 'openai', 'openai-completions', 'openai-responses'].includes(input.api)) {
    throw new Error(`不支持的 API 类型 "${input.api}"`);
  }
  const models = [...new Set((input.models ?? []).filter(Boolean))];
  if (models.length === 0) throw new Error('至少需要一个模型 id(--models)');
  const modelMetadata = normalizeModelMetadata(input.modelMetadata, models);
  /** @type {Record<string, ProviderProfile['api']>} */
  const apiMap = { openai: 'openai-completions', 'openai-completions': 'openai-completions', 'openai-responses': 'openai-responses' };
  store.profiles[name] = {
    name,
    api: apiMap[input.api ?? ''] ?? 'anthropic-messages',
    baseUrl,
    apiKey: input.apiKey,
    models,
    defaultModel: input.defaultModel && models.includes(input.defaultModel) ? input.defaultModel : models[0],
    ...(modelMetadata === undefined ? {} : { modelMetadata }),
    source: input.source ?? 'manual',
    createdAt: store.profiles[name]?.createdAt ?? new Date().toISOString(),
  };
  return store.profiles[name];
}

/**
 * @param {StoreFileShape} store
 * @param {string} oldName
 * @param {string} newName
 * @returns {ProviderProfile}
 */
export function renameProfile(store, oldName, newName) {
  const p = store.profiles[oldName];
  if (!p) throw new Error(`profile "${oldName}" 不存在`);
  const slug = slugify(newName);
  if (store.profiles[slug]) throw new Error(`profile "${slug}" 已存在`);
  delete store.profiles[oldName];
  store.profiles[slug] = { ...p, name: slug };
  if (store.active === oldName) store.active = slug;
  return store.profiles[slug];
}

/**
 * @param {StoreFileShape} store
 * @param {string} name
 */
export function removeProfile(store, name) {
  if (!store.profiles[name]) throw new Error(`profile "${name}" 不存在`);
  delete store.profiles[name];
  if (store.active === name) store.active = null;
}
