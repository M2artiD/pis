import {
  existsSync, lstatSync, mkdirSync, readFileSync, renameSync, rmSync,
  statSync, writeFileSync,
} from 'node:fs';
import { randomUUID } from 'node:crypto';
import { AsyncLocalStorage } from 'node:async_hooks';
import { join } from 'node:path';
import { pisHome } from './paths.js';

const LOCK_DIR_NAME = '.mutation.lock';
const JOURNAL_NAME = 'mutation.journal.json';
const STALE_MS = 120_000;
const lockContext = new AsyncLocalStorage();

/** @param {NodeJS.ProcessEnv} env @returns {string} */
function lockPath(env) { return join(pisHome(env), LOCK_DIR_NAME); }
/** @param {NodeJS.ProcessEnv} env @returns {string} */
function journalPath(env) { return join(pisHome(env), JOURNAL_NAME); }

/** @param {number} pid @returns {boolean} */
function pidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0 || pid > 0x7fffffff) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    const code = /** @type {{ code?: string }} */ (error)?.code;
    return code !== 'ESRCH';
  }
}

/**
 * @typedef {{ token: string; pid: number; operation: string; startedAt: string }} LockOwner
 * @param {string} path
 * @returns {LockOwner | null}
 */
function readOwner(path) {
  try {
    const owner = JSON.parse(readFileSync(join(path, 'owner.json'), 'utf8'));
    if (!owner || typeof owner !== 'object' || typeof owner.token !== 'string' || !owner.token) return null;
    return owner;
  } catch {
    return null;
  }
}

/** @param {string} path @returns {string | null} */
function currentToken(path) {
  return lockContext.getStore()?.get(path) ?? null;
}

/**
 * @param {NodeJS.ProcessEnv} env
 * @param {string} path
 * @returns {boolean}
 */
function recoverStale(env, path) {
  let st;
  try { st = statSync(path); } catch { return false; }
  const owner = readOwner(path);
  // A live owner is never stale merely because it has been running for a long time.
  // A lock with no readable owner gets a grace period for owner.json to be written.
  const stale = owner ? !pidAlive(owner.pid) : Date.now() - st.mtimeMs > STALE_MS;
  if (!stale) return false;
  const link = lstatSync(path);
  if (link.isSymbolicLink() || !link.isDirectory()) throw new Error('mutation lock is not a regular directory');
  const recovery = `${path}.recovery-${Date.now()}-${process.pid}-${randomUUID()}`;
  renameSync(path, recovery);
  const journal = journalPath(env);
  if (existsSync(journal)) {
    const recovered = join(pisHome(env), `mutation.journal.recovered-${Date.now()}-${process.pid}-${randomUUID()}.json`);
    try { renameSync(journal, recovered); } catch { /* keep recovery lock evidence if journal moved concurrently */ }
  }
  rmSync(recovery, { recursive: true, force: true });
  return true;
}

/**
 * @param {NodeJS.ProcessEnv} env
 * @param {string} operation
 * @param {string[] | undefined} [targets]
 * @returns {{ path: string; token: string }}
 */
function acquire(env, operation, targets) {
  const home = pisHome(env);
  mkdirSync(home, { recursive: true });
  const path = lockPath(env);
  const token = randomUUID();
  try {
    mkdirSync(path);
  } catch (error) {
    if (/** @type {{ code?: string }} */ (error)?.code !== 'EEXIST') throw error;
    recoverStale(env, path);
    try { mkdirSync(path); } catch { throw new Error('another pis mutation is in progress (retry shortly)'); }
  }
  try {
    writeFileSync(join(path, 'owner.json'), `${JSON.stringify({ token, pid: process.pid, operation, startedAt: new Date().toISOString() })}\n`, { encoding: 'utf8', flag: 'wx' });
    writeFileSync(journalPath(env), `${JSON.stringify({ schemaVersion: 1, token, operation, pid: process.pid, startedAt: new Date().toISOString(), targets: targets ?? [] })}\n`, { encoding: 'utf8', flag: 'wx' });
  } catch (error) {
    const owner = readOwner(path);
    if (owner?.token === token) rmSync(path, { recursive: true, force: true });
    throw error;
  }
  return { path, token };
}

/**
 * @param {NodeJS.ProcessEnv} env
 * @param {{ path: string; token: string } | null | undefined} lock
 */
function release(env, lock) {
  if (!lock) return;
  const { path, token } = lock;
  const owner = readOwner(path);
  if (owner?.token !== token) return;
  try {
    const journal = JSON.parse(readFileSync(journalPath(env), 'utf8'));
    if (journal?.token === token) rmSync(journalPath(env), { force: true });
  } catch { /* preserve an unknown journal */ }
  const current = readOwner(path);
  if (current?.token === token) rmSync(path, { recursive: true, force: true });
}

/**
 * @typedef {{ operation?: string; targets?: string[] }} LockOptions
 */

/**
 * @template T
 * @param {NodeJS.ProcessEnv} env
 * @param {() => T} fn
 * @param {LockOptions} options
 * @param {boolean} isAsync
 * @returns {T | Promise<T>}
 */
function runWithLock(env, fn, options, isAsync) {
  const path = lockPath(env);
  if (currentToken(path)) return fn();
  const lock = acquire(env, options.operation ?? 'mutation', options.targets);
  const parent = lockContext.getStore();
  const context = new Map(parent ?? []);
  context.set(path, lock.token);
  let result;
  try {
    result = lockContext.run(context, fn);
  } catch (error) {
    release(env, lock);
    throw error;
  }
  if (isAsync) {
    return Promise.resolve(result).finally(() => release(env, lock));
  }
  const promiseLike = /** @type {{ then?: unknown } | null | undefined} */ (result);
  if (promiseLike?.then instanceof Function) {
    return Promise.resolve(result).finally(() => release(env, lock));
  }
  release(env, lock);
  return result;
}

/**
 * @template T
 * @param {NodeJS.ProcessEnv} env
 * @param {() => T} fn
 * @param {LockOptions} [options]
 */
export function withPisLock(env = process.env, fn, options = {}) {
  return /** @type {T} */ (runWithLock(env, fn, options, false));
}

/**
 * @template T
 * @param {NodeJS.ProcessEnv} env
 * @param {() => T | Promise<T>} fn
 * @param {LockOptions} [options]
 * @returns {Promise<T>}
 */
export async function withPisLockAsync(env = process.env, fn, options = {}) {
  return runWithLock(env, fn, options, true);
}

/** @param {NodeJS.ProcessEnv} [env] @returns {string} */
export function mutationLockPath(env = process.env) { return lockPath(env); }
/** @param {NodeJS.ProcessEnv} [env] @returns {string} */
export function mutationJournalPath(env = process.env) { return journalPath(env); }
export const MUTATION_LOCK_STALE_MS = STALE_MS;
