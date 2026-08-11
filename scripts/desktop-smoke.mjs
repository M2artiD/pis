import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const required = [
  'desktop/main/main.mjs', 'desktop/main/preload.cjs',
  'desktop/renderer/index.html', 'desktop/renderer/app.js', 'desktop/renderer/styles.css',
];
for (const file of required) {
  if (!existsSync(file)) throw new Error(`missing desktop asset: ${file}`);
}
const preload = readFileSync(join('desktop', 'main', 'preload.cjs'), 'utf8');
if (!preload.includes('contextBridge.exposeInMainWorld')) throw new Error('preload bridge missing');
if (preload.includes('ipcRenderer.on') || preload.includes('ipcRenderer.send')) throw new Error('preload exposes an unsafe transport');
if (!preload.includes('ALLOWED_CHANNELS')) throw new Error('preload channel allowlist missing');
const main = readFileSync(join('desktop', 'main', 'main.mjs'), 'utf8');
for (const requiredText of ['contextIsolation: true', 'nodeIntegration: false', 'sandbox: true', 'setWindowOpenHandler', 'will-navigate', 'event.senderFrame.url']) {
  if (!main.includes(requiredText)) throw new Error(`desktop security setting missing: ${requiredText}`);
}
const html = readFileSync(join('desktop', 'renderer', 'index.html'), 'utf8');
for (const requiredDirective of ["default-src 'none'", "object-src 'none'", "base-uri 'none'", "frame-src 'none'"]) {
  if (!html.includes(requiredDirective)) throw new Error(`renderer CSP missing: ${requiredDirective}`);
}
const packageJson = JSON.parse(readFileSync('package.json', 'utf8'));
if (packageJson.main !== 'desktop/main/main.mjs' || !existsSync(packageJson.main)) {
  throw new Error('package main must point to the desktop entry');
}
if (!Array.isArray(packageJson.files) || !packageJson.files.includes('desktop/')) {
  throw new Error('npm files whitelist must include desktop/');
}
console.log(`[desktop] static smoke passed (${required.length} assets)`);
