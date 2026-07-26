#!/usr/bin/env node
import { run } from '../src/cli.js';

const hasSqlite = await import('node:sqlite').then(() => true, () => false);
if (!hasSqlite && process.argv[2] === 'import-ccs' && !process.env.PIS_SQLITE_RESPAWN) {
  // Node 22 的 node:sqlite 在部分小版本需要 --experimental-sqlite,自动重生一次
  const { spawnSync } = await import('node:child_process');
  const { fileURLToPath } = await import('node:url');
  const r = spawnSync(process.execPath, ['--experimental-sqlite', fileURLToPath(import.meta.url), ...process.argv.slice(2)], {
    stdio: 'inherit', env: { ...process.env, PIS_SQLITE_RESPAWN: '1' },
  });
  process.exit(r.status ?? 1);
}
process.exit(await run(process.argv.slice(2), process.env));
