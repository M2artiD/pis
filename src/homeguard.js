// ~/.pis 敏感目录/文件权限体检(POSIX 自动收紧,Windows 只读报告)
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { pisBackupDir, pisHome, pisStorePath } from './paths.js';

/**
 * @typedef {import('./contracts.d.ts').HomeFinding} HomeFinding
 * @typedef {{ scope: HomeFinding['scope']; path: string; kind: 'dir' | 'file' }} HomeTarget
 */

const POSIX = process.platform !== 'win32';

const GROUP_NAMES = [
  'Everyone',
  'BUILTIN\\Users',
  'NT AUTHORITY\\Authenticated Users',
  'NT AUTHORITY\\INTERACTIVE',
  'Users',
];

/** @param {NodeJS.ProcessEnv} env @returns {HomeTarget[]} */
function targets(env) {
  return [
    { scope: 'home', path: pisHome(env), kind: 'dir' },
    { scope: 'store', path: pisStorePath(env), kind: 'file' },
    { scope: 'backups', path: pisBackupDir(env), kind: 'dir' },
    { scope: 'logs', path: join(pisHome(env), 'logs'), kind: 'dir' },
  ];
}

// 解析 icacls 输出中的授权段,只保留 Everyone/Users 等宽泛组账户
/**
 * @param {unknown} output
 * @returns {Array<{ account: string; rights: string; write: boolean }>}
 */
export function parseIcaclsOutput(output) {
  const segment = /([\w\s\\\-\.]+):(\([A-Za-z,]+\))+/g;
  const grants = [];
  for (const raw of String(output ?? '').split(/\r?\n/)) {
    const tokens = raw.trim().split(/\s+/);
    const start = tokens.findIndex((t) => t.includes('(') && t.includes(':'));
    if (start < 0) continue;
    for (const m of tokens.slice(start).join(' ').matchAll(segment)) {
      const account = m[1].trim();
      const codes = [...m[0].slice(m[0].indexOf(':') + 1).matchAll(/\(([A-Za-z,]+)\)/g)]
        .map((x) => x[1])
        .flatMap((c) => c.split(','));
      if (codes.length === 0 || codes.includes('DENY')) continue;
      const upper = account.toUpperCase();
      if (!GROUP_NAMES.some((g) => g.toUpperCase() === upper || upper.includes(g.toUpperCase()))) continue;
      grants.push({
        account,
        rights: m[0].slice(m[0].indexOf(':') + 1),
        write: codes.some((c) => /^[FMW]$/.test(c)),
      });
    }
  }
  return grants;
}

/**
 * @param {HomeTarget} options
 * @returns {{ status: HomeFinding['status']; detail: string }}
 */
function posixCheck({ path, kind }) {
  let st;
  try {
    st = statSync(path);
  } catch (error) {
    const err = /** @type {{ code?: string; message?: string }} */ (error);
    if (err.code === 'ENOENT') return { status: 'ok', detail: '不存在(创建时收 0600/0700)' };
    return { status: 'fail', detail: err.message ?? String(error) };
  }
  const want = kind === 'dir' ? 0o700 : 0o600;
  if ((kind === 'dir' && !st.isDirectory()) || (kind === 'file' && !st.isFile())) {
    return { status: 'fail', detail: '类型不符' };
  }
  const mode = st.mode & 0o777;
  if ((mode & ~want) === 0) return { status: 'ok', detail: mode.toString(8) };
  try {
    chmodSync(path, want);
  } catch (error) {
    const err = /** @type {{ message?: string }} */ (error);
    return { status: 'fail', detail: `${mode.toString(8)} 过宽且收紧失败:${err.message ?? String(error)}` };
  }
  const after = statSync(path).mode & 0o777;
  return { status: 'ok', detail: `${mode.toString(8)} → ${after.toString(8)}` };
}

/**
 * @param {{ path: string }} options
 * @returns {{ status: HomeFinding['status']; detail: string }}
 */
function winCheck({ path }) {
  if (!existsSync(path)) return { status: 'ok', detail: '不存在(创建时收 0600/0700)' };
  const r = spawnSync('icacls', [path], { encoding: 'utf8', windowsHide: true });
  if (r.error || r.status !== 0) {
    return { status: 'risk', detail: `ACL 无法确认(icacls 失败:${r.error?.message ?? `status ${r.status}`})` };
  }
  const grants = parseIcaclsOutput(r.stdout);
  const writable = grants.filter((g) => g.write);
  if (writable.length) return { status: 'risk', detail: writable.map((g) => `${g.account} ${g.rights}`).join('; ') };
  const readable = grants.filter((g) => !g.write);
  if (readable.length) return { status: 'note', detail: readable.map((g) => `${g.account} ${g.rights}`).join('; ') };
  return { status: 'ok', detail: '仅当前用户/SYSTEM/管理员' };
}

/** @param {NodeJS.ProcessEnv} [env] @returns {HomeFinding[]} */
export function inspectHome(env = process.env) {
  return targets(env).map((t) => ({ ...t, ...(POSIX ? posixCheck(t) : winCheck(t)) }));
}
