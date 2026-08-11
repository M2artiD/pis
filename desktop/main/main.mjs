import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createService } from '../../src/service/index.ts';
import { handleFrame } from '../../src/ipc/stdio.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const rendererUrl = new URL('../renderer/index.html', import.meta.url).href;
let mainWindow = null;
let service = null;

function trustedSender(event) {
  return Boolean(mainWindow)
    && event.sender === mainWindow.webContents
    && event.senderFrame === mainWindow.webContents.mainFrame
    && event.senderFrame.url === rendererUrl;
}

function registerIpc() {
  ipcMain.handle('pis:invoke', async (event, frame) => {
    if (!trustedSender(event)) return { ok: false, error: { code: 'FORBIDDEN', message: 'untrusted renderer' } };
    return handleFrame(service, frame);
  });
  ipcMain.handle('pis:choose-project', async (event) => {
    if (!trustedSender(event)) return { canceled: true };
    const result = await dialog.showOpenDialog(mainWindow, {
      title: '选择 Pi workflow 项目',
      properties: ['openDirectory', 'createDirectory', 'noResolveAliases'],
    });
    return { canceled: result.canceled, path: result.canceled ? null : result.filePaths[0] ?? null };
  });
  ipcMain.handle('pis:open-backups', async (event) => {
    if (!trustedSender(event)) return { ok: false, error: 'untrusted renderer' };
    const directory = service.backups().directory;
    const error = await shell.openPath(directory);
    return { ok: !error, directory, error: error || null };
  });
}

async function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 1024,
    minHeight: 680,
    show: false,
    backgroundColor: '#11161d',
    webPreferences: {
      preload: join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      devTools: !app.isPackaged,
    },
  });
  mainWindow.on('ready-to-show', () => mainWindow.show());
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (url !== rendererUrl) event.preventDefault();
  });
  mainWindow.webContents.on('will-redirect', (event) => event.preventDefault());
  mainWindow.webContents.on('will-attach-webview', (event) => event.preventDefault());
  await mainWindow.loadFile(join(__dirname, '..', 'renderer', 'index.html'));
}

app.whenReady().then(async () => {
  service = createService({ env: process.env });
  registerIpc();
  await createWindow();
  app.on('activate', async () => {
    if (BrowserWindow.getAllWindows().length === 0) await createWindow();
  });
});

app.on('before-quit', () => {
  try { service?.close(); } catch { /* shutdown must not block Electron */ }
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
