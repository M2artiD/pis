// providers/stack 领域 API(A06)。
// 语义与 src/cli.js 逐一对应(所有权/激活保护、import-ccs 兜底、元数据热重载),
// 但返回结构化数据且任何输出路径都不携带明文 key。
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, basename } from 'node:path';
import { spawnSync } from 'node:child_process';
import { loadStore, saveStore, addProfile, removeProfile, renameProfile, normalizeBaseUrl, normalizeModelMetadata, isHttpUrl, slugify } from '../store.js';
import { activateProfile, activateProfiles, deactivateAll } from '../piconfig.js';
import { readJson, latestBackup, backupFile, replaceFileAtomic } from '../jsonfile.js';
import { piAgentDir, piModelsPath, piSettingsPath, pisBackupDir } from '../paths.js';
import { mapClaudeRow, mapCodexRow, preferCurrentProviderRows, readCcSwitchProviders } from '../ccswitch.js';
import { pingUrl } from '../ping.js';
import { maskValue } from './redact.js';
import { buildSafeEnv } from '../harness/pi-client/index.js';
import { withPisLock, withPisLockAsync } from '../lock.js';

/**
 * @typedef {import('../contracts.d.ts').ProviderProfile} ProviderProfile
 * @typedef {import('../contracts.d.ts').MaskedProfile} MaskedProfile
 * @typedef {import('../contracts.d.ts').ProvidersImportOpts} ProvidersImportOpts
 * @typedef {import('../contracts.d.ts').DiagnosticsDoctorOpts} DiagnosticsDoctorOpts
 * @typedef {import('../ccswitch.js').CcSwitchRow} CcSwitchRow
 * @typedef {import('../ping.js').PingOk} PingOk
 * @typedef {import('../ping.js').PingFail} PingFail
 */

/**
 * @typedef {{
 *   active: string | null;
 *   managedProviders: string[];
 *   profiles: MaskedProfile[];
 * }} ProviderListResult
 */

/**
 * @typedef {{
 *   active: string | null;
 *   managedProviders: string[];
 * }} ProviderStackResult
 */

/**
 * @typedef {ProviderStackResult & { missing: string[] }} ProviderCurrentResult
 */

/**
 * @typedef {{
 *   results: Array<{ name: string; active: boolean; baseUrl: string; result: PingOk | PingFail }>;
 *   failed: number;
 * }} ProviderPingResult
 */

/**
 * @typedef {{
 *   name: string;
 *   baseUrl: string;
 *   apiKey: string;
 *   api?: string;
 *   models?: string[];
 *   defaultModel?: string | null;
 *   modelMetadata?: unknown;
 *   force?: boolean;
 * }} ProviderAddInput
 */

/**
 * @typedef {{
 *   appType: 'claude' | 'codex';
 *   dryRun: boolean;
 *   imported: Array<MaskedProfile & { maskedKey: string; isCurrent: boolean; seededDefaults: boolean }>;
 *   skipped: Array<{ name: string; reason?: string }>;
 * }} ImportCcSwitchResult
 */

/**
 * @typedef {{
 *   backup: string;
 *   active: string | null;
 *   managedProviders: string[];
 * }} ProviderRestoreResult
 */

/**
 * @typedef {{
 *   checks: Array<{ id: string; label: string; pass: boolean; hint?: string }>;
 *   failed: number;
 * }} DoctorResult
 */

const WIN = process.platform === 'win32';
const DEFAULT_ANTHROPIC_MODELS = ['claude-sonnet-5', 'claude-opus-4-8', 'claude-haiku-4-5-20251001'];

/**
 * @param {string} apiKey
 * @returns {'env' | 'literal'}
 */
function keyKind(apiKey) {
  return String(apiKey ?? '').startsWith('$') || String(apiKey ?? '').startsWith('!') ? 'env' : 'literal';
}

// 对外只暴露掩码 + 维度信息;apiKey 永不回传
/**
 * @param {ProviderProfile} p
 * @param {{ active: boolean; managed: boolean }} flags
 * @returns {MaskedProfile}
 */
function maskedProfile(p, { active, managed }) {
  return {
    name: p.name,
    api: p.api,
    baseUrl: p.baseUrl,
    key: { masked: maskValue(p.apiKey), kind: keyKind(p.apiKey) },
    source: p.source,
    models: [...p.models],
    defaultModel: p.defaultModel,
    modelMetadata: p.modelMetadata === undefined ? undefined : structuredClone(p.modelMetadata),
    active: Boolean(active),
    managed: Boolean(managed),
  };
}

/**
 * @param {import('../store.js').StoreFileShape} store
 * @param {string} name
 * @returns {ProviderProfile}
 */
function requireProfile(store, name) {
  const p = store.profiles[name];
  if (!p) throw new Error(`profile "${name}" 不存在,pis ls 查看`);
  return p;
}

/**
 * @param {import('../store.js').StoreFileShape} store
 * @param {string} name
 * @param {string} verb
 */
function assertEditable(store, name, verb) {
  if (store.active === name) {
    throw new Error(`无法${verb}当前激活的配置 '${name}',请先切换(pis use <其他> 或 pis off)`);
  }
  if (store.managedProviders.includes(name)) {
    throw new Error(`无法${verb}已挂载的配置 '${name}',请先切换或 pis off`);
  }
}

/**
 * @typedef {{
 *   list: () => ProviderListResult;
 *   current: () => ProviderCurrentResult;
 *   getStack: () => ProviderStackResult;
 *   show: (name: string) => MaskedProfile;
 *   ping: (name: string | undefined) => Promise<ProviderPingResult>;
 *   add: (input: ProviderAddInput) => MaskedProfile;
 *   use: (name: string, options: { setDefault?: boolean }) => ProviderCurrentResult;
 *   setStack: (names: string[], options: { defaultName?: string }) => ProviderCurrentResult;
 *   metadata: (name: string, value: unknown) => MaskedProfile;
 *   off: () => ProviderCurrentResult;
 *   remove: (name: string) => { removed: string };
 *   rename: (oldName: string, newName: string) => { from: string; to: string };
 *   modify: (name: string, input: { apiKey?: string; baseUrl?: string }) => MaskedProfile;
 *   importCcSwitch: (options?: ProvidersImportOpts) => Promise<ImportCcSwitchResult>;
 *   restore: () => ProviderRestoreResult;
 *   doctor: (options?: DiagnosticsDoctorOpts) => Promise<DoctorResult>;
 * }} ProvidersDomain
 */

/**
 * @param {{ env?: NodeJS.ProcessEnv; log?: { info: (msg: string) => void } }} [options]
 * @returns {ProvidersDomain}
 */
export function createProvidersDomain({ env = process.env, log } = {}) {
  const domain = {
    // 只读
    list() {
      const store = loadStore(env);
      return {
        active: store.active,
        managedProviders: [...store.managedProviders],
        profiles: Object.keys(store.profiles)
          .sort()
          .map((n) => maskedProfile(store.profiles[n], {
            active: n === store.active,
            managed: store.managedProviders.includes(n),
          })),
      };
    },

    current() {
      const store = loadStore(env);
      const models = /** @type {{ providers?: Record<string, unknown> }} */ (readJson(piModelsPath(env), {}));
      const missing = store.managedProviders.filter((n) => !models.providers?.[n]);
      return { active: store.active, managedProviders: [...store.managedProviders], missing };
    },

    getStack() {
      const store = loadStore(env);
      return { active: store.active, managedProviders: [...store.managedProviders] };
    },

    /**
     * @param {string} name
     */
    show(name) {
      const store = loadStore(env);
      const p = requireProfile(store, name);
      return { ...maskedProfile(p, { active: true, managed: false }), active: store.active === name };
    },

    /**
     * @param {string | undefined} name
     */
    async ping(name) {
      const store = loadStore(env);
      const targets = name
        ? [requireProfile(store, name)]
        : Object.keys(store.profiles).sort().map((n) => store.profiles[n]);
      const results = await Promise.all(targets.map(async (p) => ({
        name: p.name,
        active: store.active === p.name,
        baseUrl: p.baseUrl,
        result: await pingUrl(p.baseUrl),
      })));
      return { results, failed: results.filter((r) => !r.result.ok).length };
    },

    // 写(全部走现有原子写 + 备份;所有权保护与 CLI 一致)
    /**
     * @param {ProviderAddInput} input
     */
    add(input) {
      const store = loadStore(env);
      const models = [...new Set((input.models ?? [])
        .map((s) => String(s).trim())
        .filter(Boolean))];
      const api = input.api ?? 'anthropic';
      if (models.length === 0 && api !== 'anthropic') {
        throw new Error('OpenAI profile 必须通过 models 指定至少一个实际模型 id');
      }
      const profile = addProfile(store, {
        name: input.name,
        baseUrl: input.baseUrl,
        apiKey: input.apiKey,
        api,
        models: models.length ? models : DEFAULT_ANTHROPIC_MODELS,
        defaultModel: /** @type {string | undefined} */ (input.defaultModel),
        modelMetadata: input.modelMetadata,
      }, { force: Boolean(input.force) });
      saveStore(store, env);
      log?.info(`providers.add ${profile.name}`);
      return maskedProfile(profile, { active: false, managed: false });
    },

    /**
     * @param {string} name
     * @param {{ setDefault?: boolean }} options
     */
    use(name, { setDefault = true } = {}) {
      const store = loadStore(env);
      const profile = requireProfile(store, name);
      activateProfile(store, profile, { setDefault, env });
      saveStore(store, env);
      log?.info(`providers.use ${name} (setDefault=${setDefault})`);
      return this.current();
    },

    /**
     * @param {string[]} names
     * @param {{ defaultName?: string }} options
     */
    setStack(names, { defaultName } = {}) {
      const store = loadStore(env);
      const unique = [...new Set(names)];
      if (unique.length === 0) throw new Error('至少指定一个 profile');
      const profiles = unique.map((n) => requireProfile(store, n));
      const targetDefault = defaultName ?? unique[0];
      if (!unique.includes(targetDefault)) throw new Error(`默认 profile "${targetDefault}" 必须包含在 stack 列表中`);
      activateProfiles(store, profiles, { defaultName: targetDefault, env });
      saveStore(store, env);
      log?.info(`providers.setStack ${unique.join(',')} default=${targetDefault}`);
      return this.current();
    },

    /**
     * @param {string} name
     * @param {unknown} value
     */
    metadata(name, value) {
      const store = loadStore(env);
      const profile = requireProfile(store, name);
      const next = structuredClone(store);
      next.profiles[name].modelMetadata = normalizeModelMetadata(value, profile.models);
      if (store.managedProviders.includes(name)) {
        const mounted = store.managedProviders.map((mountedName) => {
          const mp = next.profiles[mountedName];
          if (!mp) throw new Error(`已挂载 profile "${mountedName}" 在 store 中缺失`);
          return mp;
        });
        activateProfiles(next, mounted, { defaultName: store.active ?? mounted[0].name, env });
      }
      saveStore(next, env);
      log?.info(`providers.metadata ${name}`);
      return maskedProfile(next.profiles[name], {
        active: next.active === name,
        managed: next.managedProviders.includes(name),
      });
    },

    off() {
      const store = loadStore(env);
      if (store.managedProviders.length === 0) return this.current();
      deactivateAll(store, { env });
      saveStore(store, env);
      log?.info('providers.off');
      return this.current();
    },

    /**
     * @param {string} name
     */
    remove(name) {
      const store = loadStore(env);
      assertEditable(store, name, '删除');
      removeProfile(store, name);
      saveStore(store, env);
      log?.info(`providers.remove ${name}`);
      return { removed: name };
    },

    /**
     * @param {string} oldName
     * @param {string} newName
     */
    rename(oldName, newName) {
      const store = loadStore(env);
      assertEditable(store, oldName, '重命名');
      const p = renameProfile(store, oldName, newName);
      saveStore(store, env);
      log?.info(`providers.rename ${oldName} -> ${p.name}`);
      return { from: oldName, to: p.name };
    },

    /**
     * @param {string} name
     * @param {{ apiKey?: string; baseUrl?: string }} options
     */
    modify(name, { apiKey, baseUrl }) {
      const store = loadStore(env);
      const p = requireProfile(store, name);
      assertEditable(store, name, '修改');
      if (apiKey !== undefined) {
        if (!String(apiKey).trim()) throw new Error('apiKey 不能为空');
        p.apiKey = apiKey;
      }
      if (baseUrl !== undefined) {
        const normalized = normalizeBaseUrl(baseUrl);
        if (!normalized || !isHttpUrl(normalized)) throw new Error('baseUrl 必须是 http(s) URL');
        p.baseUrl = normalized;
      }
      saveStore(store, env);
      log?.info(`providers.modify ${name}`);
      return maskedProfile(p, { active: false, managed: false });
    },

    /**
     * @param {ProvidersImportOpts} options
     */
    async importCcSwitch({ appType = 'claude', dbPath = join(homedir(), '.cc-switch', 'cc-switch.db'), dryRun = false } = {}) {
      if (!existsSync(dbPath)) throw new Error(`找不到 cc-switch 数据库:${dbPath}(--db 指定路径)`);
      const mapRow = appType === 'codex' ? mapCodexRow : mapClaudeRow;
      let rows;
      try {
        rows = preferCurrentProviderRows(await readCcSwitchProviders(dbPath, appType));
      } catch (e) {
        throw new Error(`读取 cc-switch 数据库失败:${(/** @type {{ message?: string }} */ (e)).message ?? e}。cc-switch 正在运行时可能锁库,请关闭后重试,或复制 db 文件后用 dbPath 指向副本`);
      }
      const store = loadStore(env);
      const skipped = [];
      const imported = [];
      let fallbackN = 1;
      for (const row of rows) {
        const r = mapRow(row.name, row.settings_config);
        if ('skipped' in r) { skipped.push({ name: row.name, reason: r.reason }); continue; }
        // Import results are part of the service/IPC response. Keep the
        // profile shape useful for previews, but never spread the raw key.
        const entry = {
          ...maskedProfile(/** @type {ProviderProfile} */ (r.profile), { active: Boolean(row.is_current), managed: false }),
          maskedKey: maskValue(r.profile.apiKey),
          isCurrent: Boolean(row.is_current),
          seededDefaults: Boolean(r.seededDefaults),
        };
        if (dryRun) { imported.push(entry); continue; }
        let profileInput = r.profile;
        try {
          const slug = slugify(profileInput.name);
          const existing = store.profiles[slug];
          if (existing && existing.source !== profileInput.source) {
            let alias = `${slug}-oai`;
            for (let n = 2; store.profiles[alias] && store.profiles[alias].source !== profileInput.source; n++) alias = `${slug}-oai${n}`;
            profileInput = { ...profileInput, name: alias };
          }
        } catch { /* 中文名等 slug 失败,交给下方 ccs-N 兜底 */ }
        try {
          const p = addProfile(store, profileInput, { force: true });
          imported.push({ ...entry, name: p.name });
        } catch (e) {
          if (/生成合法/.test(String((/** @type {{ message?: string }} */ (e)).message))) {
            while (store.profiles[`ccs-${fallbackN}`]) fallbackN++;
            const p = addProfile(store, { ...profileInput, name: `ccs-${fallbackN}` }, { force: true });
            imported.push({ ...entry, name: p.name });
          } else { skipped.push({ name: row.name, reason: (/** @type {{ message?: string }} */ (e)).message }); }
        }
      }
      if (!dryRun) saveStore(store, env);
      log?.info(`providers.importCcSwitch ${appType} dryRun=${dryRun}`);
      return { appType, dryRun, imported, skipped };
    },

    restore() {
      const backups = pisBackupDir(env);
      const modelsPath = piModelsPath(env);
      const backup = latestBackup(backups, 'models.json');
      if (!backup) throw new Error('没有可用的 models.json 备份');
      const store = loadStore(env);
      /** @type {{ managedProviders?: string[]; active?: string | null } | undefined} */
      let backupState;
      /** @type {{ providers?: Record<string, unknown> } | null} */
      let models = null;
      try {
        backupState = /** @type {{ managedProviders?: string[]; active?: string | null }} */ (readJson(backup + '.meta.json', null));
        models = /** @type {{ providers?: Record<string, unknown> }} */ (readJson(backup, {}));
        if (!models || typeof models !== 'object' || Array.isArray(models)) throw new Error('invalid root');
      } catch {
        throw new Error('最近的 models.json 备份或元数据损坏,未修改当前配置');
      }
      backupFile(modelsPath, backups, { managedProviders: [...store.managedProviders], active: store.active });
      replaceFileAtomic(backup, modelsPath);
      const owned = Array.isArray(backupState?.managedProviders) ? backupState.managedProviders : store.managedProviders;
      const present = owned.filter((n) => Boolean(models.providers?.[n]));
      /** @type {{ defaultProvider?: string }} */
      let settings = {};
      try { settings = /** @type {{ defaultProvider?: string }} */ (readJson(piSettingsPath(env), {})); } catch { /* 保持空 */ }
      const preferredActive = backupState?.active ?? settings.defaultProvider ?? store.active;
      store.managedProviders = present;
      store.active = present.includes(/** @type {string} */ (preferredActive)) ? preferredActive : (present[0] ?? null);
      saveStore(store, env);
      log?.info(`providers.restore ${basename(backup)}`);
      return { backup: basename(backup), active: store.active, managedProviders: [...store.managedProviders] };
    },

    /**
     * @param {DiagnosticsDoctorOpts} options
     */
    async doctor({ net = false } = {}) {
      /** @type {Array<{ id: string; label: string; pass: boolean; hint?: string }>} */
      const checks = [];
      /**
       * @param {string} id
       * @param {string} label
       * @param {boolean} pass
       * @param {string | undefined} [hint]
       */
      const check = (id, label, pass, hint) => { checks.push({ id, label, pass, hint }); };
      const safeEnv = buildSafeEnv({ base: env });
      const pi = spawnSync('pi', ['--version'], { encoding: 'utf8', shell: WIN, env: safeEnv });
      check('pi', `pi 可执行${pi.status === 0 ? '(v' + pi.stdout.trim() + ')' : ''}`, pi.status === 0, '安装:npm i -g --ignore-scripts @earendil-works/pi-coding-agent');
      const agentDir = piAgentDir(env);
      check('agent-dir', `agent 目录 ${agentDir}`, existsSync(agentDir), '先运行一次 pi');
      /** @type {{ providers?: Record<string, unknown> } | null} */
      let models = null;
      try {
        models = /** @type {{ providers?: Record<string, unknown> }} */ (readJson(piModelsPath(env), {}));
        check('models-json', 'models.json 可解析', true);
      } catch {
        check('models-json', 'models.json 可解析', false, '手动修复或 restore');
      }
      const store = loadStore(env);
      if (models) {
        for (const key of store.managedProviders) {
          check(`managed-${key}`, `托管 provider "${key}" 已落盘`, Boolean(models.providers?.[key]), '重新 use ' + (store.active ?? key));
        }
      }
      /** @type {{ defaultProvider?: string }} */
      let settings = {};
      try { settings = /** @type {{ defaultProvider?: string }} */ (readJson(piSettingsPath(env), {})); } catch { /* 保持空 */ }
      if (settings.defaultProvider) {
        check('default-provider', `settings.defaultProvider="${settings.defaultProvider}" 在 models.json 中存在`, Boolean(models?.providers?.[settings.defaultProvider]), '内置 provider 可忽略本项');
      }
      for (const tool of ['fd', 'rg']) {
        const local = join(homedir(), '.pi', 'agent', 'bin', tool + (WIN ? '.exe' : ''));
        const onPath = spawnSync(tool, ['--version'], { encoding: 'utf8', shell: WIN, env: safeEnv }).status === 0;
        check(`tool-${tool}`, `${tool} 可用`, existsSync(local) || onPath, 'pi 启动时会尝试下载;或手动放入 ~/.pi/agent/bin');
      }
      if (net && store.active) {
        const p = store.profiles[store.active];
        const r = await pingUrl(p.baseUrl);
        check('net', `反代连通 ${p.baseUrl}${r.ok ? `(HTTP ${r.status}, ${r.ms}ms)` : ''}`, r.ok, r.ok ? undefined : String(r.error));
      }
      return { checks, failed: checks.filter((c) => !c.pass).length };
    },
  };
  const mutationMethods = ['add', 'use', 'setStack', 'metadata', 'off', 'remove', 'rename', 'modify', 'restore'];
  const dynamic = /** @type {Record<string, (...args: unknown[]) => unknown>} */ (domain);
  for (const name of mutationMethods) {
    const method = dynamic[name];
    /** @param {...unknown} args */
    dynamic[name] = function lockedMutation(...args) {
      return withPisLock(env, () => method.apply(domain, args), { operation: `providers.${name}` });
    };
  }
  const importCcSwitch = domain.importCcSwitch;
  /** @param {...unknown} args */
  domain.importCcSwitch = function lockedImport(...args) {
    return withPisLockAsync(env, () => importCcSwitch(/** @type {ProvidersImportOpts | undefined} */ (args[0])), { operation: 'providers.importCcSwitch' });
  };
  return domain;
}
