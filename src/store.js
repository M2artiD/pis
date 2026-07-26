import { readJson, writeJsonAtomic } from './jsonfile.js';
import { pisStorePath } from './paths.js';

const EMPTY = { version: 1, profiles: {}, active: null, managedProviders: [] };

export function loadStore(env = process.env) {
  const raw = readJson(pisStorePath(env), EMPTY);
  return { ...EMPTY, ...raw, profiles: { ...raw.profiles } };
}

export function saveStore(store, env = process.env) {
  writeJsonAtomic(pisStorePath(env), store);
}

// 尾斜杠规范化:反代 baseUrl 带 "/" 会造成双斜杠请求路径(cc-switch #5758 同类问题)
export function normalizeBaseUrl(url) {
  return String(url ?? '').replace(/\/+$/, '');
}

export function slugify(name) {
  const slug = String(name).toLowerCase().trim().replace(/\s+/g, '-').replace(/[^a-z0-9_-]/g, '');
  if (!slug) throw new Error(`无法从 "${name}" 生成合法的 provider 名称(需含字母/数字)`);
  return slug;
}

export function addProfile(store, input, { force = false } = {}) {
  const name = slugify(input.name);
  if (store.profiles[name] && !force) throw new Error(`profile "${name}" 已存在,使用 --force 覆盖`);
  const baseUrl = normalizeBaseUrl(input.baseUrl);
  if (!baseUrl) throw new Error('缺少 baseUrl(--url)');
  if (!input.apiKey) throw new Error('缺少 apiKey(--key)');
  const models = [...new Set((input.models ?? []).filter(Boolean))];
  if (models.length === 0) throw new Error('至少需要一个模型 id(--models)');
  store.profiles[name] = {
    name,
    api: { openai: 'openai-completions', 'openai-completions': 'openai-completions', 'openai-responses': 'openai-responses' }[input.api] ?? 'anthropic-messages',
    baseUrl,
    apiKey: input.apiKey,
    models,
    defaultModel: input.defaultModel && models.includes(input.defaultModel) ? input.defaultModel : models[0],
    source: input.source ?? 'manual',
    createdAt: store.profiles[name]?.createdAt ?? new Date().toISOString(),
  };
  return store.profiles[name];
}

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

export function removeProfile(store, name) {
  if (!store.profiles[name]) throw new Error(`profile "${name}" 不存在`);
  delete store.profiles[name];
  if (store.active === name) store.active = null;
}
