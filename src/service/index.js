// Headless service facade(A05)。
// 组合根:不含任何 Electron / GUI 依赖,可被 GUI main 进程内托管,也可被 `pis service` CLI 独立托管。
// 所有领域 API 返回带结构化标记的脱敏数据;写路径全部复用现有原子写 + 备份。
import { fileURLToPath } from 'node:url';
import { createProvidersDomain } from './providers.js';
import { createLogger } from './logger.js';
import { createRunsDomain } from '../harness/runs/index.js';
import { createSessionDomain } from '../harness/session/index.js';
import { createRoutesDomain } from './routes.js';
import {
  pisHome, pisStorePath, pisBackupDir,
  piAgentDir, piModelsPath, piSettingsPath,
} from '../paths.js';
import { join } from 'node:path';
import { readdirSync } from 'node:fs';
import { readJson } from '../jsonfile.js';

export function createService({ env = process.env, logger = null, logDir = null } = {}) {
  const log = logger ?? createLogger({ dir: logDir ?? join(pisHome(env), 'logs') });
  const providers = createProvidersDomain({ env, log });
  const runs = createRunsDomain({ env, log });
  const session = createSessionDomain({ log });
  const routes = createRoutesDomain({ env });
  return {
    version: serviceVersion(),
    providers,
    runs,
    session,
    routes,
    // GUI 设置页:纯路径信息,不含任何配置内容
    settings() {
      return {
        home: pisHome(env),
        storePath: pisStorePath(env),
        backupDir: pisBackupDir(env),
      };
    },
    paths() {
      return {
        agentDir: piAgentDir(env),
        modelsPath: piModelsPath(env),
        settingsPath: piSettingsPath(env),
      };
    },
    backups() {
      const dir = pisBackupDir(env);
      let files = [];
      try { files = readdirSync(dir).filter((name) => !name.endsWith('.meta.json')).sort().slice(-100); } catch { /* missing backup dir */ }
      return { directory: dir, files };
    },
    log,
    close() { runs.close(); },
  };
}

export { createLogger } from './logger.js';
export { redact, maskValue } from './redact.js';
export { createRoutesDomain, RouteError, routeFilePath } from './routes.js';
export { dispatch, CH, IpcError } from '../ipc/channels.js';

export function serviceVersion() {
  if (typeof PIS_BUILD_VERSION !== 'undefined') return PIS_BUILD_VERSION;
  return readJson(fileURLToPath(new URL('../../package.json', import.meta.url)), {}).version ?? 'unknown';
}
