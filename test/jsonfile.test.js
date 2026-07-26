import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, existsSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readJson, writeJsonAtomic, backupFile, latestBackup } from '../src/jsonfile.js';

const dir = () => mkdtempSync(join(tmpdir(), 'pis-json-'));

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
