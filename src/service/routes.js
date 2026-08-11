// Project-scoped Agent route discovery and override persistence.
// Bundled Agent frontmatter is read-only; only .pi/agent-route.json is written.
import {
  existsSync, fstatSync, lstatSync, openSync, readSync, closeSync, readdirSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { loadStore } from '../store.js';
import { backupFile, writeJsonAtomic } from '../jsonfile.js';
import { pisBackupDir } from '../paths.js';
import { requireProjectDir as requireRealProjectDir } from './project-path.js';
import { withPisLock } from '../lock.js';

/**
 * @typedef {import('../contracts.d.ts').RouteView} RouteView
 * @typedef {import('../contracts.d.ts').RouteRow} RouteRow
 * @typedef {import('../contracts.d.ts').RouteTargetInfo} RouteTargetInfo
 * @typedef {import('../contracts.d.ts').RouteOverride} RouteOverride
 * @typedef {import('node:fs').Dirent} Dirent
 */

/**
 * @typedef {{ workspaceRoot?: string | null }} RouteOptions
 */

const MAX_AGENT_FILE_BYTES = 64 * 1024;
const MAX_METADATA_BYTES = 256 * 1024;
const MAX_ROUTE_BYTES = 64 * 1024;
const SAFE_NAME = /^[A-Za-z0-9._-]{1,128}$/;
const SAFE_SEGMENT = /^[A-Za-z0-9_-][A-Za-z0-9._-]{0,255}$/;
const ROUTE_KEYS = new Set(['planner', 'worker', 'scout', 'reviewer', 'verifier', 'triton-expert']);

/**
 * @param {unknown} value
 * @returns {boolean}
 */
function isSafeTarget(value) {
  if (typeof value !== 'string') return false;
  const parts = value.trim().split('/');
  return parts.length === 2
    && SAFE_SEGMENT.test(parts[0])
    && SAFE_SEGMENT.test(parts[1])
    && parts[0] !== '.' && parts[0] !== '..'
    && parts[1] !== '.' && parts[1] !== '..';
}

export class RouteError extends Error {
  /** @type {string} */
  code;

  /**
   * @param {string} code
   * @param {string} message
   */
  constructor(code, message) {
    super(message);
    this.name = 'RouteError';
    this.code = code;
  }
}

/**
 * @param {string} projectDir
 * @param {RouteOptions} [options]
 * @returns {string}
 */
export function routeFilePath(projectDir, options = {}) {
  const dir = requireProjectDir(projectDir, options);
  return join(dir, '.pi', 'agent-route.json');
}

/**
 * @param {string} projectDir
 * @param {RouteOptions} [options]
 * @returns {string}
 */
function requireProjectDir(projectDir, options = {}) {
  try {
    return requireRealProjectDir(projectDir, options);
  } catch (error) {
    const err = /** @type {{ code?: string; message?: string }} */ (error);
    throw new RouteError(err.code ?? 'INVALID_PROJECT', String(err.message));
  }
}

/**
 * @param {string} file
 * @param {number} cap
 * @returns {string | null}
 */
function readBounded(file, cap) {
  /** @type {number | null} */
  let fd = null;
  try {
    const link = lstatSync(file);
    if (!link.isFile()) return null;
    fd = openSync(file, 'r');
    const size = fstatSync(fd).size;
    if (size > cap) return null;
    const buffer = Buffer.alloc(size);
    let offset = 0;
    while (offset < size) {
      const count = readSync(fd, buffer, offset, size - offset, null);
      if (count === 0) break;
      offset += count;
    }
    return buffer.subarray(0, offset).toString('utf8');
  } catch {
    return null;
  } finally {
    if (fd !== null) closeSync(fd);
  }
}

/**
 * @param {string} raw
 * @returns {string | undefined}
 */
function parseScalar(raw) {
  const value = raw.trim();
  if (!value) return '';
  if (value.startsWith('[') || value.startsWith('{')) return undefined;
  if (value.startsWith('"')) {
    try {
      const parsed = JSON.parse(value);
      return typeof parsed === 'string' ? parsed : undefined;
    } catch {
      return undefined;
    }
  }
  if (value.startsWith("'")) {
    if (!value.endsWith("'") || value.length < 2) return undefined;
    return value.slice(1, -1).replaceAll("''", "'");
  }
  return value;
}

/**
 * @typedef {{ name: string; description: string; model: string | null; tools: string[] }} ParsedAgent
 * @param {string} content
 * @returns {ParsedAgent | null}
 */
function parseFrontmatter(content) {
  const lines = content.split(/\r?\n/);
  if (lines[0]?.trim() !== '---') return null;
  const end = lines.findIndex((line, index) => index > 0 && line.trim() === '---');
  if (end < 0) return null;
  /** @type {Record<string, string>} */
  const values = {};
  for (const line of lines.slice(1, end)) {
    if (!line.trim()) continue;
    const match = /^([A-Za-z][A-Za-z0-9_-]{0,63}):[ \t]*(.*)$/.exec(line);
    if (!match) return null;
    const value = parseScalar(match[2]);
    if (value === undefined) return null;
    values[match[1]] = value;
  }
  const name = typeof values.name === 'string' ? values.name.trim() : '';
  const description = typeof values.description === 'string' ? values.description.trim() : '';
  if (!name || !description || !SAFE_NAME.test(name)) return null;
  if (values.model !== undefined && (typeof values.model !== 'string' || !isSafeTarget(values.model))) return null;
  if (values.tools !== undefined && typeof values.tools !== 'string') return null;
  return {
    name,
    description,
    model: typeof values.model === 'string' ? values.model.trim() : null,
    tools: typeof values.tools === 'string'
      ? values.tools.split(',').map((tool) => tool.trim()).filter(Boolean)
      : [],
  };
}

/**
 * @param {NodeJS.ProcessEnv} env
 * @returns {string}
 */
function agentDirectory(env) {
  return env.PI_WORKFLOW_AGENT_DIR
    || env.PI_WORKFLOW_AGENTS_DIR
    || join(homedir(), '.agent', 'pi-workflow', 'agents');
}

/**
 * @param {NodeJS.ProcessEnv} env
 * @returns {Array<ParsedAgent & { filePath: string }>}
 */
function discoverAgents(env) {
  const dir = agentDirectory(env);
  /** @type {unknown} */
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  const files = /** @type {Dirent[]} */ (entries);
  /** @type {Array<ParsedAgent & { filePath: string }>} */
  const agents = [];
  for (const entry of files) {
    if (!entry.name.endsWith('.md') || !entry.isFile()) continue;
    const file = join(dir, entry.name);
    const parsed = parseFrontmatter(readBounded(file, MAX_AGENT_FILE_BYTES) ?? '');
    if (!parsed) continue;
    agents.push({ ...parsed, filePath: file });
  }
  return agents.sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * @param {unknown} value
 * @param {{ strict?: boolean }} [options]
 * @returns {{ routes: Record<string, string>; warnings: string[] }}
 */
function parseRouteObject(value, options = {}) {
  const { strict = false } = options;
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    if (strict) throw new RouteError('INVALID_ROUTE', 'agent-route.json must contain an object');
    return { routes: {}, warnings: ['agent-route.json root is not an object'] };
  }
  /** @type {Record<string, string>} */
  const routes = {};
  /** @type {string[]} */
  const warnings = [];
  for (const [agent, model] of Object.entries(value)) {
    if (!SAFE_NAME.test(agent) || (ROUTE_KEYS.size && !ROUTE_KEYS.has(agent))) {
      const message = `unknown Agent route: ${agent}`;
      if (strict) throw new RouteError('INVALID_ROUTE', message);
      warnings.push(message);
      continue;
    }
    if (!isSafeTarget(model)) {
      const message = `invalid route target for ${agent}`;
      if (strict) throw new RouteError('INVALID_ROUTE', message);
      warnings.push(message);
      continue;
    }
    routes[agent] = /** @type {string} */ (model).trim();
  }
  return { routes, warnings };
}

/**
 * @param {string} projectDir
 * @returns {{ routes: Record<string, string>; warnings: string[]; file: string; exists: boolean }}
 */
function readProjectRoutes(projectDir) {
  const file = routeFilePath(projectDir);
  if (!existsSync(file)) return { routes: {}, warnings: [], file, exists: false };
  const text = readBounded(file, MAX_ROUTE_BYTES);
  if (text === null) return { routes: {}, warnings: ['agent-route.json is unreadable or oversized'], file, exists: true };
  try {
    const parsed = parseRouteObject(JSON.parse(text));
    return { ...parsed, file, exists: true };
  } catch {
    return { routes: {}, warnings: ['agent-route.json is invalid JSON'], file, exists: true };
  }
}

/**
 * @param {string} projectDir
 * @param {string} provider
 * @param {string} model
 * @param {import('../contracts.d.ts').ProviderProfile | undefined} profile
 * @returns {{ value: Record<string, unknown>; source: string; warning: string | null }}
 */
function metadataFor(projectDir, provider, model, profile) {
  const metadataFile = join(projectDir, '.pi', 'model-metadata', `${provider}.json`);
  const fileText = readBounded(metadataFile, MAX_METADATA_BYTES);
  if (fileText !== null) {
    try {
      const data = JSON.parse(fileText);
      if (data && typeof data === 'object' && !Array.isArray(data) && data[model] && typeof data[model] === 'object') {
        return { value: data[model], source: metadataFile, warning: null };
      }
      return { value: {}, source: metadataFile, warning: `metadata missing model ${provider}/${model}` };
    } catch {
      return { value: {}, source: metadataFile, warning: `metadata file unreadable: ${metadataFile}` };
    }
  }
  const fallback = profile?.modelMetadata?.[model];
  return { value: /** @type {Record<string, unknown>} */ (fallback && typeof fallback === 'object' ? fallback : {}), source: 'pis-store', warning: null };
}

/**
 * @param {string} projectDir
 * @param {string} target
 * @param {NodeJS.ProcessEnv} env
 * @returns {RouteTargetInfo}
 */
function targetInfo(projectDir, target, env) {
  if (!isSafeTarget(target)) {
    return { target, provider: null, model: null, exists: false, capabilities: {}, warning: 'route target must be provider/model' };
  }
  const slash = target.indexOf('/');
  const provider = target.slice(0, slash);
  const model = target.slice(slash + 1);
  const store = loadStore(env);
  const profile = store.profiles[provider];
  const exists = Boolean(profile && Array.isArray(profile.models) && profile.models.includes(model));
  const metadata = metadataFor(projectDir, provider, model, profile);
  const capabilities = {
    reasoning: metadata.value.reasoning === true,
    input: Array.isArray(metadata.value.input) ? metadata.value.input.filter((v) => v === 'text' || v === 'image') : [],
    source: metadata.source,
  };
  return {
    target,
    provider,
    model,
    exists,
    capabilities,
    warning: !exists ? `route target not found: ${target}` : metadata.warning,
  };
}

/**
 * @param {string} projectDir
 * @param {RouteOverride | undefined} desired
 * @param {NodeJS.ProcessEnv} env
 * @returns {RouteView}
 */
function routeView(projectDir, desired, env) {
  const agents = discoverAgents(env);
  const current = readProjectRoutes(projectDir);
  const routes = /** @type {Record<string, string>} */ (desired ?? current.routes);
  const rows = /** @type {RouteRow[]} */ (agents.map((agent) => {
    const effective = routes[agent.name] ?? agent.model;
    const target = effective ? targetInfo(projectDir, effective, env) : {
      target: null, provider: null, model: null, exists: false, capabilities: {}, warning: 'Agent has no model route',
    };
    return {
      name: agent.name,
      description: agent.description,
      tools: agent.tools,
      filePath: agent.filePath,
      defaultModel: agent.model,
      overrideModel: routes[agent.name] ?? null,
      effectiveModel: effective ?? null,
      target,
      match: target.exists ? 'available' : 'warning',
    };
  }));
  const warnings = [...current.warnings];
  for (const row of rows) if (row.target.warning) warnings.push(`${row.name}: ${row.target.warning}`);
  return { projectDir: resolve(projectDir), routeFile: current.file, routes, agents: rows, warnings };
}

/**
 * @param {string} projectDir
 * @param {unknown} desired
 * @param {NodeJS.ProcessEnv} env
 * @returns {Record<string, string>}
 */
function normalizeDesiredRoutes(projectDir, desired, env) {
  const parsed = parseRouteObject(desired, { strict: true });
  const agents = discoverAgents(env);
  const known = new Set(agents.map((agent) => agent.name));
  for (const agent of Object.keys(parsed.routes)) {
    if (!known.has(agent)) throw new RouteError('INVALID_ROUTE', `Agent not found: ${agent}`);
  }
  for (const [agent, model] of Object.entries(parsed.routes)) {
    const target = targetInfo(projectDir, model, env);
    if (!target.exists) throw new RouteError('TARGET_NOT_FOUND', target.warning ?? `route target not found: ${model}`);
  }
  const defaults = new Map(agents.map((agent) => [agent.name, agent.model]));
  return Object.fromEntries(Object.entries(parsed.routes).filter(([agent, model]) => model !== defaults.get(agent)));
}

/**
 * @typedef {{
 *   list: (projectDir: string) => RouteView;
 *   preview: (projectDir: string, desiredRoutes?: RouteOverride) => RouteView & { valid: true; changes: Array<{ agent: string; from: string | null; to: string | null }> };
 *   apply: (projectDir: string, desiredRoutes?: RouteOverride) => RouteView & { valid: true; changes: Array<{ agent: string; from: string | null; to: string | null }>; applied: true };
 * }} RoutesDomain
 */

/**
 * @param {{ env?: NodeJS.ProcessEnv }} [options]
 * @returns {RoutesDomain}
 */
export function createRoutesDomain({ env = process.env } = {}) {
  const workspaceRoot = env.PI_WORKSPACE_ROOT ?? env.PIS_WORKSPACE_ROOT ?? null;
  return {
    list(projectDir) {
      return routeView(requireProjectDir(projectDir, { workspaceRoot }), undefined, env);
    },
    preview(projectDir, desiredRoutes = {}) {
      const dir = requireProjectDir(projectDir, { workspaceRoot });
      const normalized = normalizeDesiredRoutes(dir, desiredRoutes, env);
      const current = readProjectRoutes(dir).routes;
      const names = new Set([...Object.keys(current), ...Object.keys(normalized)]);
      const changes = [...names].sort().filter((name) => current[name] !== normalized[name]).map((name) => ({
        agent: name,
        from: current[name] ?? null,
        to: normalized[name] ?? null,
      }));
      return { ...routeView(dir, normalized, env), valid: true, changes };
    },
    apply(projectDir, desiredRoutes = {}) {
      const dir = requireProjectDir(projectDir, { workspaceRoot });
      return withPisLock(env, () => {
        const preview = this.preview(dir, desiredRoutes);
        const routeFile = routeFilePath(dir, { workspaceRoot });
        if (existsSync(routeFile) && !lstatSync(routeFile).isFile()) {
          throw new RouteError('INVALID_ROUTE', 'agent-route.json must be a regular file');
        }
        if (existsSync(routeFile)) backupFile(routeFile, pisBackupDir(env));
        writeJsonAtomic(routeFile, preview.routes);
        return { ...preview, applied: true };
      }, { operation: 'routes.apply', targets: ['.pi/agent-route.json'] });
    },
  };
}
