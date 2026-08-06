import { cpSync, copyFileSync, existsSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { homedir } from 'node:os';
import { packager } from '@electron/packager';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const outRoot = join(root, 'dist', 'desktop');
const targetExe = join(root, 'dist', 'pis-desktop.exe');
const electronVersion = '43.3.0';
const electronZipName = `electron-v${electronVersion}-win32-x64.zip`;

function cachedElectronZipDir() {
  const cacheRoot = process.env.ELECTRON_CACHE
    || process.env.electron_config_cache
    || (process.platform === 'win32'
      ? join(process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local'), 'electron', 'Cache')
      : join(homedir(), '.cache', 'electron'));
  if (!existsSync(cacheRoot)) return undefined;
  for (const entry of readdirSync(cacheRoot, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const candidate = join(cacheRoot, entry.name, electronZipName);
    if (existsSync(candidate)) return join(cacheRoot, entry.name);
  }
  const direct = join(cacheRoot, electronZipName);
  return existsSync(direct) ? cacheRoot : undefined;
}

const electronZipDir = cachedElectronZipDir();

rmSync(outRoot, { recursive: true, force: true });
mkdirSync(join(root, 'dist'), { recursive: true });

const ignore = (filePath) => {
  const rel = relative(root, filePath).replaceAll('\\', '/');
  return rel === 'dist' || rel.startsWith('dist/')
    || rel === 'node_modules/electron' || rel.startsWith('node_modules/electron/')
    || rel === 'node_modules/@electron' || rel.startsWith('node_modules/@electron/')
    || rel === 'node_modules/.cache' || rel.startsWith('node_modules/.cache/')
    || rel === '.git' || rel.startsWith('.git/')
    || rel === '.pi' || rel.startsWith('.pi/')
    || rel === 'test' || rel.startsWith('test/')
    || rel === 'docs' || rel.startsWith('docs/')
    || rel === 'memory' || rel.startsWith('memory/')
    || rel === 'AGENTS.md' || rel === 'CURRENT_CONTEXT.md';
};

console.log(`[desktop] packaging Electron ${electronVersion}`);
if (electronZipDir) console.log(`[desktop] using cached Electron ZIP: ${electronZipDir}`);
const [appPath] = await packager({
  dir: root,
  name: 'pis-desktop',
  executableName: 'pis-desktop',
  platform: 'win32',
  arch: 'x64',
  electronVersion,
  ...(electronZipDir ? { electronZipDir } : {}),
  out: outRoot,
  overwrite: true,
  asar: true,
  prune: true,
  junk: false,
  ignore,
});

const packagedExe = join(appPath, 'pis-desktop.exe');
for (const entry of readdirSync(appPath)) {
  const source = join(appPath, entry);
  const destination = join(root, 'dist', entry);
  if (entry === 'pis-desktop.exe') copyFileSync(source, destination);
  else cpSync(source, destination, { recursive: true, force: true });
}
const sizeMb = (statSync(targetExe).size / 1024 / 1024).toFixed(1);
console.log(`[desktop] wrote ${targetExe} (${sizeMb} MB)`);
