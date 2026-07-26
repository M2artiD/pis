import {
  copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync,
  renameSync, rmSync, writeFileSync,
} from 'node:fs';
import { basename, dirname, join } from 'node:path';

const KEEP_BACKUPS = 20;
let backupSeq = 0;

export function readJson(file, fallback) {
  if (!existsSync(file)) return fallback;
  return JSON.parse(readFileSync(file, 'utf8'));
}

export function writeJsonAtomic(file, data) {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = join(dirname(file), `.${basename(file)}.tmp-${process.pid}`);
  writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n', 'utf8');
  renameSync(tmp, file); // Node 在 Windows 上使用 MOVEFILE_REPLACE_EXISTING,可覆盖
}

export function backupFile(file, backupDir) {
  if (!existsSync(file)) return null;
  mkdirSync(backupDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  // pid 保证跨进程同一秒不碰撞(否则第二个备份会静默覆盖第一个,restore 丢一代快照)
  const dest = join(backupDir, `${basename(file)}.${stamp}-${process.pid}-${String(backupSeq++).padStart(3, '0')}.bak`);
  copyFileSync(file, dest);
  const siblings = readdirSync(backupDir).filter((n) => n.startsWith(basename(file) + '.')).sort();
  for (const old of siblings.slice(0, Math.max(0, siblings.length - KEEP_BACKUPS))) {
    rmSync(join(backupDir, old));
  }
  return dest;
}

export function latestBackup(backupDir, name) {
  if (!existsSync(backupDir)) return null;
  const list = readdirSync(backupDir).filter((n) => n.startsWith(name + '.')).sort();
  return list.length ? join(backupDir, list.at(-1)) : null;
}
