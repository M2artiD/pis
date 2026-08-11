// Pi 子进程适配器(A08)。
// 契约:所有调用 argv 数组、无 shell 拼接;env 只注入白名单变量;
// 子进程 detached 以便 GUI 关闭后 run 继续;stdout/stderr 有界收集。
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, lstatSync, fstatSync, openSync, readSync, closeSync, realpathSync, statSync, readFileSync } from 'node:fs';
import { basename, delimiter, dirname, isAbsolute, join } from 'node:path';

const WIN = process.platform === 'win32';
const STREAM_CAP = 4 * 1024 * 1024; // 与 secret-scan 预算同级,防 OOM
const STATE_CAP = 1 * 1024 * 1024;
const SAFE_ENV_KEYS = new Set([
  'PATH', 'Path', 'PATHEXT', 'ComSpec', 'SYSTEMROOT',
  'HOME', 'USERPROFILE', 'HOMEDRIVE', 'HOMEPATH',
  'APPDATA', 'LOCALAPPDATA', 'TEMP', 'TMP', 'TMPDIR',
  'TERM', 'COLORTERM', 'LANG', 'LC_ALL', 'LC_CTYPE',
  'PI_CODING_AGENT_DIR', 'PIS_HOME', 'PI_WORKFLOW_TEST_MODE', 'FAKE_PI_MODE',
  'PI_WORKFLOW_RUN_ID', 'PI_WORKFLOW_SESSION_ID', 'PI_WORKFLOW_AGENT_ROUTE_FILE',
]);

// headless gate 拦截的固定错误文案(completion-gate.ts 原文,用于 approval 识别)
export const GATE_BLOCK_MARKER = 'Project completion commands are blocked in headless mode. Set PI_WORKFLOW_ALLOW_GATES=1 only for a trusted project.';

// 测试/沙箱可用 PI_BIN 指到假 pi 脚本;默认走 PATH
/** @param {NodeJS.ProcessEnv} [env] @returns {string} */
export function resolvePiCommand(env = process.env) {
  if (env.PI_BIN !== undefined) {
    if (typeof env.PI_BIN !== 'string' || !isAbsolute(env.PI_BIN)) {
      throw new Error('PI_BIN must be an absolute path');
    }
    const resolved = executablePath(env.PI_BIN);
    if (!resolved) throw new Error(`PI_BIN is not a regular file: ${env.PI_BIN}`);
    return resolved;
  }
  const pathValue = env.Path ?? env.PATH ?? '';
  const names = WIN ? ['pi.exe', 'pi.cmd', 'pi'] : ['pi'];
  for (const dir of String(pathValue).split(delimiter)) {
    if (!dir || !isAbsolute(dir)) continue;
    for (const name of names) {
      const resolved = executablePath(join(dir, name));
      if (resolved) return resolved;
    }
  }
  throw new Error('Pi executable not found in an absolute PATH entry');
}

/** @param {string} candidate @returns {string | null} */
function executablePath(candidate) {
  try {
    const real = realpathSync(candidate);
    return statSync(real).isFile() ? real : null;
  } catch {
    return null;
  }
}

/**
 * @param {{ env?: NodeJS.ProcessEnv }} [options]
 * @returns {{ found: boolean; version?: string; command: string | null }}
 */
export function detectPi({ env = process.env } = {}) {
  let command;
  try {
    command = resolvePiCommand(env);
    const launch = launchSpec(command, ['--version'], { env });
    const r = spawnSync(launch.command, launch.argv, {
      encoding: 'utf8', shell: false, timeout: 15000, env: buildSafeEnv({ base: env }),
    });
    return r.status === 0 && String(r.stdout ?? '').trim()
      ? { found: true, version: String(r.stdout).trim(), command }
      : { found: false, command };
  } catch {
    return { found: false, command: command ?? null };
  }
}

// 只注入白名单变量;allowGates 仅用于 approval 单次重放 attempt(architecture §5.5)
/**
 * @param {{ allowGates?: boolean; extra?: NodeJS.ProcessEnv; base?: NodeJS.ProcessEnv; runId?: string | null; sessionId?: string | null; agentRouteFile?: string | null }} [options]
 * @returns {Record<string, string>}
 */
export function buildRunEnv({ allowGates = false, extra = {}, base = process.env, runId = null, sessionId = null, agentRouteFile = null } = {}) {
  /** @type {Record<string, string>} */
  const contract = {
    ...buildSafeEnv({ base }),
    ...buildSafeEnv({ base: extra }),
    PI_WORKFLOW_ACTIVE: '1',
    ...(allowGates ? { PI_WORKFLOW_ALLOW_GATES: '1' } : {}),
  };
  if (runId) contract.PI_WORKFLOW_RUN_ID = String(runId);
  if (sessionId) contract.PI_WORKFLOW_SESSION_ID = String(sessionId);
  if (agentRouteFile) contract.PI_WORKFLOW_AGENT_ROUTE_FILE = String(agentRouteFile);
  return contract;
}

/**
 * @param {{ base?: NodeJS.ProcessEnv }} [options]
 * @returns {Record<string, string>}
 */
export function buildSafeEnv({ base = process.env } = {}) {
  return pickSafeEnv(base);
}

/** @param {Record<string, unknown>} [source] @returns {Record<string, string>} */
function pickSafeEnv(source = {}) {
  /** @type {Record<string, string>} */
  const out = {};
  for (const key of SAFE_ENV_KEYS) {
    if (source[key] !== undefined) out[key] = String(source[key]);
  }
  return out;
}

// v1 argv = pi-workflow 委托契约的 entry(`pi --no-session` ephemeral 进程)。
// TODO(Wave 1 核验项):resume 的精确会话参数需与 A09 扩展对齐后固化为常量;
// 当前 resume 与 run 的差异体现在 env/runId 复用,argv 保持最小面。
/**
 * @param {{ resume?: boolean; sessionId?: string | null; sessionFile?: string | null }} [options]
 * @returns {string[]}
 */
export function buildRunArgv({ resume = false, sessionId = null, sessionFile = null } = {}) {
  if (sessionFile) return ['--session', String(sessionFile), ...(resume ? ['--resume'] : [])];
  if (sessionId) return ['--session-id', String(sessionId), ...(resume ? ['--resume'] : [])];
  return ['--no-session'];
}

// 保头截断:gate 拦截文案打印在 stderr 早期,截头会丢识别信号,故丢尾部。
/** @param {string} s @returns {string} */
function cap(s) {
  return s.length > STREAM_CAP ? s.slice(0, STREAM_CAP) : s;
}

/**
 * @typedef {import('node:child_process').ChildProcess} ChildProcess
 * @typedef {{ child: ChildProcess; stdout: () => string; stderr: () => string }} SpawnResult
 * @param {{ command?: string; argv?: string[]; cwd?: string; env?: NodeJS.ProcessEnv; detached?: boolean; allowGates?: boolean }} [options]
 * @returns {SpawnResult}
 */
export function spawnPi({ command = 'pi', argv = [], cwd, env = {}, detached = true, allowGates = false } = {}) {
  if (typeof command !== 'string' || !command.trim()) throw new TypeError('Pi command 必须是非空字符串');
  if (!Array.isArray(argv) || argv.some((arg) => typeof arg !== 'string')) {
    throw new TypeError('Pi argv 必须是字符串数组');
  }
  const launch = launchSpec(command, argv, { env: { ...process.env, ...env } });
  const child = spawn(launch.command, launch.argv, {
    cwd,
    // Do not inherit arbitrary parent variables: API keys and shell hooks
    // are not part of the Pi child contract.
    env: buildRunEnv({ base: process.env, extra: env, allowGates }),
    detached,
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
  });
  let outBuf = '';
  let errBuf = '';
  child.stdout?.on('data', (d) => { outBuf = cap(outBuf + d.toString('utf8')); });
  child.stderr?.on('data', (d) => { errBuf = cap(errBuf + d.toString('utf8')); });
  return { child, stdout: () => outBuf, stderr: () => errBuf };
}

/** Terminate a detached Pi process group, including grandchildren. */
/**
 * @param {ChildProcess | null | undefined} child
 * @param {{ force?: boolean }} [options]
 * @returns {boolean}
 */
export function terminatePiTree(child, { force = false } = {}) {
  if (!child) return false;
  const pid = child.pid;
  if (typeof pid !== 'number' || !Number.isInteger(pid) || pid <= 0) return false;
  if (WIN) {
    const result = spawnSync('taskkill', ['/PID', String(pid), '/T', ...(force ? ['/F'] : [])], {
      encoding: 'utf8', shell: false, windowsHide: true, timeout: 15000,
    });
    if (result.status === 0) return true;
    try { return child.kill(force ? 'SIGKILL' : 'SIGTERM'); } catch { return false; }
  }
  try {
    // detached:true gives the child its own process group on POSIX.
    process.kill(-pid, force ? 'SIGKILL' : 'SIGTERM');
    return true;
  } catch {
    try { return child.kill(force ? 'SIGKILL' : 'SIGTERM'); } catch { return false; }
  }
}

/**
 * @param {{ command: string; env?: NodeJS.ProcessEnv; runtimeExecPath?: string; runtimeIsElectron?: boolean }} options
 * @returns {string}
 */
export function resolveNodeExecutable({ command, env = process.env, runtimeExecPath = process.execPath, runtimeIsElectron = Boolean(process.versions.electron) }) {
  const adjacent = executablePath(join(dirname(command), 'node.exe'));
  if (adjacent) return adjacent;
  if (typeof env.PIS_NODE_EXE === 'string' && isAbsolute(env.PIS_NODE_EXE)) {
    const configured = executablePath(env.PIS_NODE_EXE);
    if (configured) return configured;
  }
  const pathValue = env.Path ?? env.PATH ?? '';
  for (const dir of String(pathValue).split(delimiter)) {
    if (!dir || !isAbsolute(dir)) continue;
    const candidate = executablePath(join(dir, 'node.exe'));
    if (candidate) return candidate;
  }
  const runtimeName = typeof runtimeExecPath === 'string' ? basename(runtimeExecPath).toLowerCase() : '';
  if (!runtimeIsElectron && /^(?:node|node\.exe)$/.test(runtimeName) && executablePath(runtimeExecPath)) {
    return runtimeExecPath;
  }
  throw new Error('Node executable not found for Windows Pi shim');
}

/**
 * @param {string} command
 * @param {string[]} argv
 * @param {{ env?: NodeJS.ProcessEnv; runtimeExecPath?: string; runtimeIsElectron?: boolean }} [options]
 * @returns {{ command: string; argv: string[] }}
 */
export function launchSpec(command, argv, options = {}) {
  if (!WIN || !/\.cmd$/i.test(command)) return { command, argv };
  try {
    const shim = readFileSync(command, 'utf8');
    const match = shim.match(/"%_prog%"\s+"([^"]+)"\s+%\*/i);
    if (!match) throw new Error('unsupported Pi cmd shim');
    const script = match[1].replace(/^%dp0%[\\/]/i, `${dirname(command)}\\`);
    const node = resolveNodeExecutable({
      command,
      env: options.env,
      runtimeExecPath: options.runtimeExecPath,
      runtimeIsElectron: options.runtimeIsElectron,
    });
    return { command: node, argv: [script, ...argv] };
  } catch (error) {
    const message = /** @type {{ message?: string }} */ (error)?.message;
    throw new Error(`unsupported Windows Pi shim: ${message ?? error}`);
  }
}

// approval 识别:attempt 的 stderr 出现 gate 拦截文案即判定 waiting_approval
/** @param {string} text @returns {boolean} */
export function isGateBlocked(text) {
  return typeof text === 'string' && text.includes(GATE_BLOCK_MARKER);
}

// pi-workflow 状态文件读取(权威路径:.pi/workflow/ 目录)
/** @param {string} projectDir @returns {string} */
export function stateFilePath(projectDir) {
  return join(projectDir, '.pi', 'workflow', 'state.json');
}

/** @param {string} projectDir @param {boolean} [failed] @returns {string} */
export function completionFilePath(projectDir, failed = false) {
  return join(projectDir, '.pi', 'workflow', failed ? 'completion.failed.json' : 'completion.json');
}

/**
 * @typedef {{ status: string; runId?: string | null }} PiStateFile
 * @typedef {{ verdict: string; runId?: string | null }} PiCompletionFile
 */

/** @param {string} projectDir @returns {PiStateFile | null} */
export function readStateFile(projectDir) {
  const p = stateFilePath(projectDir);
  if (!existsSync(p)) return null;
  return /** @type {PiStateFile | null} */ (readJsonBounded(p));
}

/** @param {string} projectDir @param {boolean} [failed] @returns {PiCompletionFile | null} */
export function readCompletionFile(projectDir, failed = false) {
  const p = completionFilePath(projectDir, failed);
  if (!existsSync(p)) return null;
  return /** @type {PiCompletionFile | null} */ (readJsonBounded(p));
}

/** @param {string} file @returns {unknown} */
function readJsonBounded(file) {
  let fd = null;
  try {
    if (!lstatSync(file).isFile()) return null;
    fd = openSync(file, 'r');
    const size = fstatSync(fd).size;
    if (size > STATE_CAP) return null;
    const buffer = Buffer.alloc(size);
    let offset = 0;
    while (offset < size) {
      const count = readSync(fd, buffer, offset, size - offset, null);
      if (count === 0) break;
      offset += count;
    }
    return JSON.parse(buffer.subarray(0, offset).toString('utf8'));
  } catch {
    return null;
  } finally {
    if (fd !== null) closeSync(fd);
  }
}
