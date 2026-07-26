import { homedir } from 'node:os';
import { join } from 'node:path';

export function pisHome(env = process.env) {
  return env.PIS_HOME || join(homedir(), '.pis');
}
export function pisStorePath(env = process.env) { return join(pisHome(env), 'pis.json'); }
export function pisBackupDir(env = process.env) { return join(pisHome(env), 'backups'); }

// 与 pi 自身一致的环境变量(来源:安装包 dist/config.js 的 ENV_AGENT_DIR)
export function piAgentDir(env = process.env) {
  return env.PI_CODING_AGENT_DIR || join(homedir(), '.pi', 'agent');
}
export function piModelsPath(env = process.env) { return join(piAgentDir(env), 'models.json'); }
export function piSettingsPath(env = process.env) { return join(piAgentDir(env), 'settings.json'); }
