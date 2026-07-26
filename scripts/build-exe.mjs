// 构建单文件终端 exe(Node 官方 SEA):esbuild 打包 → 生成 SEA blob → 注入 node.exe 副本
import { build } from 'esbuild';
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
const EXE = process.platform === 'win32' ? 'dist/pis.exe' : 'dist/pis';

mkdirSync('dist', { recursive: true });

console.log('[1/4] esbuild 打包 →  dist/pis.cjs');
await build({
  entryPoints: ['bin/pis.js'],
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'cjs',
  outfile: 'dist/pis.cjs',
  define: { PIS_BUILD_VERSION: JSON.stringify(pkg.version) },
  logLevel: 'warning',
});

console.log('[2/4] 生成 SEA blob');
writeFileSync('dist/sea-config.json', JSON.stringify({
  main: 'dist/pis.cjs',
  output: 'dist/sea-prep.blob',
  disableExperimentalSEAWarning: true,
}, null, 2));
execFileSync(process.execPath, ['--experimental-sea-config', 'dist/sea-config.json'], { stdio: 'inherit' });

console.log(`[3/4] 复制 node 运行时 → ${EXE}`);
copyFileSync(process.execPath, EXE);

console.log('[4/4] postject 注入 blob');
execFileSync(process.execPath, [
  require.resolve('postject/dist/cli.js'),
  EXE, 'NODE_SEA_BLOB', 'dist/sea-prep.blob',
  '--sentinel-fuse', 'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2',
], { stdio: 'inherit' });

const mb = (statSync(EXE).size / 1024 / 1024).toFixed(1);
console.log(`\n完成:${EXE}(${mb} MB,pis v${pkg.version},免装 Node 直接运行)`);
