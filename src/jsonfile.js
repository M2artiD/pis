import {
  chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync,
  renameSync, rmSync, statSync, writeFileSync,
} from 'node:fs';
import { basename, dirname, join } from 'node:path';

const KEEP_BACKUPS = 20;
let backupSeq = 0;
const POSIX = process.platform !== 'win32';

function fileMode(file) {
  if (!POSIX) return undefined;
  try {
    return statSync(file).mode & 0o777;
  } catch {
    return 0o600;
  }
}

function applyFileMode(file, mode) {
  if (POSIX && mode !== undefined) chmodSync(file, mode);
}

export function readJson(file, fallback) {
  if (!existsSync(file)) return fallback;
  return JSON.parse(readFileSync(file, 'utf8'));
}

export function writeJsonAtomic(file, data) {
  writeTextAtomic(file, JSON.stringify(data, null, 2) + '\n');
}

export function writeTextAtomic(file, contents) {
  mkdirSync(dirname(file), { recursive: true });
  const mode = fileMode(file);
  const tmp = join(dirname(file), `.${basename(file)}.tmp-${process.pid}`);
  const options = { encoding: 'utf8' };
  if (mode !== undefined) options.mode = mode;
  writeFileSync(tmp, contents, options);
  // writeFileSync only applies mode when creating a file; a stale temp path
  // from an interrupted write still needs the target's intended permissions.
  applyFileMode(tmp, mode);
  renameSync(tmp, file);
}

export function backupFile(file, backupDir, metadata) {
  if (!existsSync(file)) return null;
  mkdirSync(backupDir, { recursive: true, mode: 0o700 });
  const mode = fileMode(file);
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const dest = join(backupDir, `${basename(file)}.${stamp}-${process.pid}-${String(backupSeq++).padStart(3, '0')}.bak`);
  copyFileSync(file, dest);
  applyFileMode(dest, mode);
  if (metadata !== undefined) writeJsonAtomic(dest + '.meta.json', metadata);
  const siblings = readdirSync(backupDir)
    .filter((n) => n.startsWith(basename(file) + '.') && n.endsWith('.bak'))
    .sort();
  for (const old of siblings.slice(0, Math.max(0, siblings.length - KEEP_BACKUPS))) {
    const oldPath = join(backupDir, old);
    rmSync(oldPath);
    rmSync(oldPath + '.meta.json', { force: true });
  }
  return dest;
}

export function latestBackup(backupDir, name) {
  if (!existsSync(backupDir)) return null;
  const list = readdirSync(backupDir)
    .filter((n) => n.startsWith(name + '.') && n.endsWith('.bak'))
    .sort();
  return list.length ? join(backupDir, list.at(-1)) : null;
}
