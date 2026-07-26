#!/usr/bin/env node
import { run } from '../src/cli.js';

// 无顶层 await:SEA 单文件 exe 需要 CJS 打包,esbuild 的 cjs 输出不支持 TLA
async function main() {
  let isSea = false;
  try { isSea = (await import('node:sea')).isSea(); } catch { /* 旧版本无 node:sea */ }
  // 只在 import-ccs 时探测 sqlite,避免其余命令打印 ExperimentalWarning 噪音
  const needSqlite = process.argv[2] === 'import-ccs';
  const hasSqlite = needSqlite && await import('node:sqlite').then(() => true, () => false);
  if (!isSea && needSqlite && !hasSqlite && !process.env.PIS_SQLITE_RESPAWN) {
    // Node 22 的 node:sqlite 在部分小版本需要 --experimental-sqlite,自动重生一次(exe 内不适用)
    const { spawnSync } = await import('node:child_process');
    const { fileURLToPath } = await import('node:url');
    const r = spawnSync(process.execPath, ['--experimental-sqlite', fileURLToPath(import.meta.url), ...process.argv.slice(2)], {
      stdio: 'inherit', env: { ...process.env, PIS_SQLITE_RESPAWN: '1' },
    });
    process.exit(r.status ?? 1);
  }
  process.exit(await run(process.argv.slice(2), process.env));
}
main();
