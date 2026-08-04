import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  chmodSync, mkdirSync, mkdtempSync, writeFileSync, readFileSync, existsSync, readdirSync, statSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  readJson, writeJsonAtomic, writeTextAtomic, replaceFileAtomic, backupFile, latestBackup,
} from '../src/jsonfile.js';

const dir = () => mkdtempSync(join(tmpdir(), 'pis-json-'));
const POSIX = process.platform !== 'win32';

test('readJson: 不存在返回 fallback,存在解析', () => {
  const d = dir();
  assert.deepEqual(readJson(join(d, 'nope.json'), { a: 1 }), { a: 1 });
  writeFileSync(join(d, 'x.json'), '{"b":2}');
  assert.deepEqual(readJson(join(d, 'x.json'), {}), { b: 2 });
});

test('readJson: 坏 JSON 抛错(不静默吞掉)', () => {
  const d = dir();
  writeFileSync(join(d, 'bad.json'), '{oops');
  assert.throws(() => readJson(join(d, 'bad.json'), {}));
});

test('writeJsonAtomic: 自动建父目录,无残留 tmp 文件', () => {
  const d = dir();
  const f = join(d, 'deep', 'y.json');
  writeJsonAtomic(f, { ok: true });
  assert.deepEqual(JSON.parse(readFileSync(f, 'utf8')), { ok: true });
  assert.deepEqual(readdirSync(join(d, 'deep')).filter((n) => n.includes('.tmp-')), []);
});

test('writeJsonAtomic: new POSIX files default to 0600', { skip: !POSIX }, () => {
  const d = dir();
  const f = join(d, 'secret.json');
  writeJsonAtomic(f, { secret: true });
  assert.equal(statSync(f).mode & 0o777, 0o600);
});

test('writeJsonAtomic: existing POSIX file mode is preserved', { skip: !POSIX }, () => {
  const d = dir();
  const f = join(d, 'existing.json');
  writeFileSync(f, '{}');
  chmodSync(f, 0o640);
  writeJsonAtomic(f, { updated: true });
  assert.equal(statSync(f).mode & 0o777, 0o640);
});

test('writeTextAtomic: .env uses 0600 by default and preserves existing mode', { skip: !POSIX }, () => {
  const d = dir();
  const f = join(d, '.env');
  writeTextAtomic(f, 'TOKEN=secret\n');
  assert.equal(statSync(f).mode & 0o777, 0o600);
  chmodSync(f, 0o640);
  writeTextAtomic(f, 'TOKEN=updated\n');
  assert.equal(statSync(f).mode & 0o777, 0o640);
});

test('replaceFileAtomic: 完整替换目标且不残留临时文件', () => {
  const d = dir();
  const source = join(d, 'backup.json');
  const target = join(d, 'models.json');
  writeFileSync(source, '{"restored":true}\n');
  writeFileSync(target, '{"current":true}\n');

  replaceFileAtomic(source, target);

  assert.equal(readFileSync(target, 'utf8'), '{"restored":true}\n');
  assert.deepEqual(readdirSync(d).filter((n) => n.includes('.tmp-')), []);
});

test('replaceFileAtomic: preserves existing POSIX target mode', { skip: !POSIX }, () => {
  const d = dir();
  const source = join(d, 'backup.json');
  const target = join(d, 'models.json');
  writeFileSync(source, '{}\n');
  writeFileSync(target, '{"old":true}\n');
  chmodSync(target, 0o640);

  replaceFileAtomic(source, target);

  assert.equal(statSync(target).mode & 0o777, 0o640);
});

test('replaceFileAtomic: new POSIX target defaults to 0600', { skip: !POSIX }, () => {
  const d = dir();
  const source = join(d, 'backup.json');
  const target = join(d, 'models.json');
  writeFileSync(source, '{}\n');

  replaceFileAtomic(source, target);

  assert.equal(statSync(target).mode & 0o777, 0o600);
});

test('replaceFileAtomic: rename 失败时清理临时文件并保留目标', () => {
  const d = dir();
  const source = join(d, 'backup.json');
  const target = join(d, 'models.json');
  writeFileSync(source, '{"restored":true}\n');
  mkdirSync(target);

  assert.throws(() => replaceFileAtomic(source, target));
  assert.ok(statSync(target).isDirectory());
  assert.deepEqual(readdirSync(d).filter((n) => n.includes('.tmp-')), []);
});

test('backupFile: 备份名含 pid,跨进程同秒不碰撞(防静默覆盖)', () => {
  const d = dir();
  const f = join(d, 'w.json');
  writeFileSync(f, '{}');
  const dest = backupFile(f, join(d, 'b'));
  assert.ok(dest.includes(`-${process.pid}-`), `备份名应含 pid,实际:${dest}`);
  writeFileSync(f, '{"v":2}');
  const dest2 = backupFile(f, join(d, 'b'));
  assert.notEqual(dest, dest2, '同进程同秒连续备份不得同名');
});

test('backupFile + latestBackup: 备份可找回,轮转上限 20', () => {
  const d = dir();
  const f = join(d, 'z.json');
  const bdir = join(d, 'backups');
  assert.equal(backupFile(f, bdir), null); // 源不存在 → 不备份
  for (let i = 0; i < 25; i++) {
    writeFileSync(f, JSON.stringify({ i }));
    backupFile(f, bdir);
  }
  const backups = readdirSync(bdir).filter((n) => n.startsWith('z.json.'));
  assert.ok(backups.length <= 20, `should rotate, got ${backups.length}`);
  const latest = latestBackup(bdir, 'z.json');
  assert.ok(existsSync(latest));
  assert.deepEqual(JSON.parse(readFileSync(latest, 'utf8')), { i: 24 });
});

test('backupFile: POSIX backups preserve the source file mode', { skip: !POSIX }, () => {
  const d = dir();
  const f = join(d, 'secret.json');
  writeFileSync(f, '{}');
  chmodSync(f, 0o640);
  const dest = backupFile(f, join(d, 'backups'));
  assert.equal(statSync(dest).mode & 0o777, 0o640);
});

test('backupFile: metadata follows the backup and latestBackup ignores sidecars', () => {
  const d = dir();
  const f = join(d, 'state.json');
  const bdir = join(d, 'backups');
  writeFileSync(f, '{"v":1}\n');
  const dest = backupFile(f, bdir, { managedProviders: ['r1'], active: 'r1' });
  assert.deepEqual(readJson(dest + '.meta.json', null), { managedProviders: ['r1'], active: 'r1' });
  assert.equal(latestBackup(bdir, 'state.json'), dest);
});
