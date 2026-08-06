const { contextBridge, ipcRenderer } = require('electron');

let requestSequence = 0;
const ALLOWED_CHANNELS = new Set([
  'providers.list', 'providers.import', 'providers.activate', 'providers.deactivate',
  'providers.stack.get', 'providers.stack.set', 'providers.probe', 'providers.restore',
  'routes.list', 'routes.preview', 'routes.apply',
  'runs.start', 'runs.pause', 'runs.resume', 'runs.cancel', 'runs.list', 'runs.detail', 'runs.attach',
  'evidence.info', 'evidence.verdict', 'evidence.requirements', 'evidence.artifacts',
  'approval.list', 'approval.decide', 'approval.history',
  'settings.get', 'settings.paths', 'settings.backups.open',
  'diagnostics.doctor', 'diagnostics.logs', 'diagnostics.pi.detect',
]);

contextBridge.exposeInMainWorld('pis', Object.freeze({
  invoke(channel, payload = {}) {
    if (typeof channel !== 'string' || !ALLOWED_CHANNELS.has(channel) || payload === null || typeof payload !== 'object' || Array.isArray(payload)) {
      return Promise.resolve({ ok: false, error: { code: 'BAD_FRAME', message: 'channel is invalid' } });
    }
    const requestId = `ui-${Date.now().toString(36)}-${++requestSequence}`;
    return ipcRenderer.invoke('pis:invoke', { requestId, channel, payload });
  },
  chooseProject() {
    return ipcRenderer.invoke('pis:choose-project');
  },
  openBackups() {
    return ipcRenderer.invoke('pis:open-backups');
  },
}));
