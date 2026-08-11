// A09 会话观察扩展(只读)。
// 契约(architecture §5.2):Pi 的 stdout 是 TUI 渲染面,JSONL/心跳仅辅助;
// 本模块只读观察 .pi/workflow 目录,绝不写入。GUI 存活信号 primary 是
// 子进程 alive + state.json 轮询,心跳文件只做 age 展示。
import { readdirSync, existsSync, lstatSync, statSync, openSync, readSync, closeSync, fstatSync, realpathSync } from 'node:fs';
import { join, sep } from 'node:path';
import { requireProjectDir } from '../../service/project-path.js';

/**
 * @typedef {import('../../contracts.d.ts').ManifestInfo} ManifestInfo
 * @typedef {import('../../contracts.d.ts').EvidenceSummary} EvidenceSummary
 * @typedef {import('../../contracts.d.ts').HeartbeatInfo} HeartbeatInfo
 * @typedef {import('../../contracts.d.ts').SessionInfo} SessionInfo
 * @typedef {import('../../contracts.d.ts').Verdict} Verdict
 */

// evidence jsonl 单文件有界读:超过 4 MiB 只读尾部(与全库有界读纪律一致);
// 截断可能切掉半行,该行 parse 失败被跳过,统计略低可接受。
const MAX_EV_FILE = 4 * 1024 * 1024;
const MAX_EV_TOTAL = 16 * 1024 * 1024;
const MAX_STATE_FILE = 1 * 1024 * 1024;
const SAFE_RUN_ID = /^[A-Za-z0-9._-]{1,128}$/;

/** @param {string} file @returns {string} */
function readLedgerFile(file) {
  if (!lstatSync(file).isFile()) throw new Error('not a regular file');
  const fd = openSync(file, 'r');
  try {
    const st = fstatSync(fd);
    if (st.size <= MAX_EV_FILE) {
      const buf = Buffer.alloc(st.size);
      let offset = 0;
      while (offset < buf.length) {
        const count = readSync(fd, buf, offset, buf.length - offset, null);
        if (count === 0) break;
        offset += count;
      }
      return buf.subarray(0, offset).toString('utf8');
    }
    const buf = Buffer.alloc(MAX_EV_FILE);
    readSync(fd, buf, 0, MAX_EV_FILE, st.size - MAX_EV_FILE);
    return buf.toString('utf8');
  } finally { closeSync(fd); }
}

/**
 * @template T
 * @param {string} file
 * @param {number} cap
 * @returns {T | null}
 */
function readBoundedJson(file, cap) {
  let fd = null;
  try {
    if (!lstatSync(file).isFile()) return null;
    fd = openSync(file, 'r');
    const size = fstatSync(fd).size;
    if (size > cap) return null;
    const buffer = Buffer.alloc(size);
    let offset = 0;
    while (offset < size) {
      const count = readSync(fd, buffer, offset, size - offset, null);
      if (count === 0) break;
      offset += count;
    }
    return JSON.parse(buffer.subarray(0, offset).toString('utf8'));
  } catch { return null; } finally { if (fd !== null) closeSync(fd); }
}

/** @param {string} projectDir @returns {string} */
export function manifestFilePath(projectDir) {
  return join(projectDir, '.pi', 'workflow.json');
}

/** @param {string} projectDir @returns {string} */
export function workflowDir(projectDir) {
  return join(projectDir, '.pi', 'workflow');
}

/** @param {string} projectDir @returns {string | null} */
function safeWorkflowDir(projectDir) {
  try {
    const realProject = realpathSync(projectDir);
    const candidate = join(realProject, '.pi', 'workflow');
    const link = lstatSync(candidate);
    if (link.isSymbolicLink() || !link.isDirectory()) return null;
    const realWorkflow = realpathSync(candidate);
    const fold = (/** @type {string} */ value) => process.platform === 'win32' ? value.toLowerCase() : value;
    if (!fold(`${realWorkflow}${sep}`).startsWith(fold(`${realProject}${sep}`))) return null;
    return realWorkflow;
  } catch { return null; }
}

/**
 * @param {string} projectDir
 * @param {string | null} runId
 * @returns {string | null}
 */
export function heartbeatFilePath(projectDir, runId) {
  if (typeof runId !== 'string' || !SAFE_RUN_ID.test(runId)) return null;
  const dir = safeWorkflowDir(projectDir);
  return dir ? join(dir, `${runId}.heartbeat`) : null;
}

// 读 .pi/workflow.json(manifest)。schemaVersion 缺失或非 1 时标记为警告,
// 但文件/字段不存在就返回 null,不 throw——观察面宽容,写面才严格。
/** @param {string} projectDir @returns {ManifestInfo | null} */
export function readManifest(projectDir) {
  const p = manifestFilePath(projectDir);
  if (!existsSync(p)) return null;
  const m = /** @type {{ schemaVersion?: number; completion?: ManifestInfo['completion'] } | null} */ (readBoundedJson(p, MAX_STATE_FILE));
  if (!m || typeof m !== 'object' || Array.isArray(m)) return null;
  return {
    schemaVersion: m.schemaVersion ?? null,
    completion: typeof m.completion === 'object' && m.completion !== null ? m.completion : null,
    warnings: m.schemaVersion !== undefined && m.schemaVersion !== 1 ? [`schemaVersion=${m.schemaVersion},期望 1`] : [],
  };
}

// 汇总 .pi/workflow/evidence-<pid>.jsonl(evidence-ledger.ts 格式,只读)。
// 返回文件数/行数/时间窗与按 event/tool 分布;不解析任何 value 内容(仅 hash 字段)。
/** @param {string} projectDir @returns {EvidenceSummary | null} */
export function readEvidence(projectDir) {
  const dir = safeWorkflowDir(projectDir);
  if (!dir) return null;
  let files = [];
  try { files = readdirSync(dir); } catch { return null; }
  const candidates = files.filter((f) => /^evidence-.*\.jsonl(?:\.[0-9]+)?$/.test(f)).sort().slice(-128);
  const ledgerFiles = [];
  let budget = MAX_EV_TOTAL;
  for (let index = candidates.length - 1; index >= 0 && budget > 0; index -= 1) {
    const file = join(dir, candidates[index]);
    try {
      const link = lstatSync(file);
      if (link.isSymbolicLink() || !link.isFile()) continue;
      const size = Math.min(statSync(file).size, MAX_EV_FILE);
      if (size > budget) continue;
      ledgerFiles.push(candidates[index]);
      budget -= size;
    } catch { /* skip files that disappear or cannot be inspected */ }
  }
  ledgerFiles.sort();
  if (ledgerFiles.length === 0) return null;
  let recordCount = 0;
  let firstTs = null;
  let lastTs = null;
  /** @type {Map<string, number>} */
  const byEvent = new Map();
  /** @type {Map<string, number>} */
  const tools = new Map();
  for (const f of ledgerFiles) {
    let text;
    try { text = readLedgerFile(join(dir, f)); } catch { continue; }
    for (const line of text.split('\n')) {
      if (!line.trim()) continue;
      try {
        const r = JSON.parse(line);
        recordCount += 1;
        const ts = typeof r.timestamp === 'string' ? Date.parse(r.timestamp) : NaN;
        if (Number.isFinite(ts)) {
          if (firstTs === null || ts < firstTs) firstTs = ts;
          if (lastTs === null || ts > lastTs) lastTs = ts;
        }
        if (typeof r.event === 'string') byEvent.set(r.event, (byEvent.get(r.event) ?? 0) + 1);
        if (typeof r.tool === 'string') tools.set(r.tool, (tools.get(r.tool) ?? 0) + 1);
      } catch { /* 单行损坏不致命,跳过 */ }
    }
  }
  return {
    files: ledgerFiles,
    fileCount: ledgerFiles.length,
    recordCount,
    firstTs: firstTs ? new Date(firstTs).toISOString() : null,
    lastTs: lastTs ? new Date(lastTs).toISOString() : null,
    byEvent: Object.fromEntries(byEvent),
    tools: Object.fromEntries(tools),
  };
}

// 心跳文件(可选增强):.pi/workflow/<runId>.heartbeat。只读 age,不存在返回 null。
/**
 * @param {string} projectDir
 * @param {string | null} runId
 * @returns {HeartbeatInfo | null}
 */
export function readHeartbeat(projectDir, runId) {
  if (!runId) return null;
  const p = heartbeatFilePath(projectDir, runId);
  if (!p || !existsSync(p)) return null;
  try {
    if (!lstatSync(p).isFile()) return null;
    const st = statSync(p);
    return { path: p, ageMs: Date.now() - st.mtimeMs, mtime: new Date(st.mtimeMs).toISOString() };
  } catch { return null; }
}

// state.json 的 runId(round-state.ts schema),供心跳文件名匹配与跨会话归属
/** @param {string} projectDir @returns {string | null} */
export function readStateRunId(projectDir) {
  const dir = safeWorkflowDir(projectDir);
  if (!dir) return null;
  const p = join(dir, 'state.json');
  if (!existsSync(p)) return null;
  try {
    if (!lstatSync(p).isFile()) return null;
    const fd = openSync(p, 'r');
    try {
      const size = fstatSync(fd).size;
      if (size > MAX_STATE_FILE) return null;
      const buffer = Buffer.alloc(size);
      let offset = 0;
      while (offset < size) {
        const count = readSync(fd, buffer, offset, size - offset, null);
        if (count === 0) break;
        offset += count;
      }
      const runId = JSON.parse(buffer.subarray(0, offset).toString('utf8')).runId;
      return typeof runId === 'string' && SAFE_RUN_ID.test(runId) ? runId : null;
    } finally { closeSync(fd); }
  } catch { return null; }
}

/**
 * @param {{ env?: NodeJS.ProcessEnv; log?: unknown }} [options]
 * @returns {{ info: (projectDir: string) => SessionInfo }}
 */
export function createSessionDomain({ env = process.env, log } = {}) {
  const workspaceRoot = env.PI_WORKSPACE_ROOT ?? env.PIS_WORKSPACE_ROOT ?? null;
  return {
    // 项目会话只读快照:manifest + evidence + 心跳(心跳按 state.json 的 runId 匹配)
    /** @param {string} projectDir @returns {SessionInfo} */
    info(projectDir) {
      projectDir = requireProjectDir(projectDir, { workspaceRoot });
      const dir = safeWorkflowDir(projectDir);
      const runId = readStateRunId(projectDir);
      const verdict = dir ? /** @type {Verdict | null} */ (readBoundedJson(join(dir, 'completion.json'), MAX_STATE_FILE)) : null;
      const failedVerdict = dir ? /** @type {Verdict | null} */ (readBoundedJson(join(dir, 'completion.failed.json'), MAX_STATE_FILE)) : null;
      return {
        projectDir,
        runId,
        manifest: readManifest(projectDir),
        evidence: readEvidence(projectDir),
        heartbeat: readHeartbeat(projectDir, runId),
        verdict,
        failedVerdict,
      };
    },
  };
}
