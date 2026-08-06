// A09 会话观察扩展(只读)。
// 契约(architecture §5.2):Pi 的 stdout 是 TUI 渲染面,JSONL/心跳仅辅助;
// 本模块只读观察 .pi/workflow 目录,绝不写入。GUI 存活信号 primary 是
// 子进程 alive + state.json 轮询,心跳文件只做 age 展示。
import { readdirSync, existsSync, lstatSync, statSync, openSync, readSync, closeSync, fstatSync } from 'node:fs';
import { join } from 'node:path';

// evidence jsonl 单文件有界读:超过 4 MiB 只读尾部(与全库有界读纪律一致);
// 截断可能切掉半行,该行 parse 失败被跳过,统计略低可接受。
const MAX_EV_FILE = 4 * 1024 * 1024;
const MAX_STATE_FILE = 1 * 1024 * 1024;
const SAFE_RUN_ID = /^[A-Za-z0-9._-]{1,128}$/;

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

export function manifestFilePath(projectDir) {
  return join(projectDir, '.pi', 'workflow.json');
}
export function workflowDir(projectDir) {
  return join(projectDir, '.pi', 'workflow');
}
export function heartbeatFilePath(projectDir, runId) {
  if (typeof runId !== 'string' || !SAFE_RUN_ID.test(runId)) return null;
  return join(workflowDir(projectDir), `${runId}.heartbeat`);
}

// 读 .pi/workflow.json(manifest)。schemaVersion 缺失或非 1 时标记为警告,
// 但文件/字段不存在就返回 null,不 throw——观察面宽容,写面才严格。
export function readManifest(projectDir) {
  const p = manifestFilePath(projectDir);
  if (!existsSync(p)) return null;
  const m = readBoundedJson(p, MAX_STATE_FILE);
  if (!m || typeof m !== 'object' || Array.isArray(m)) return null;
  return {
    schemaVersion: m.schemaVersion ?? null,
    completion: typeof m.completion === 'object' && m.completion !== null ? m.completion : null,
    warnings: m.schemaVersion !== undefined && m.schemaVersion !== 1 ? [`schemaVersion=${m.schemaVersion},期望 1`] : [],
  };
}

// 汇总 .pi/workflow/evidence-<pid>.jsonl(evidence-ledger.ts 格式,只读)。
// 返回文件数/行数/时间窗与按 event/tool 分布;不解析任何 value 内容(仅 hash 字段)。
export function readEvidence(projectDir) {
  const dir = workflowDir(projectDir);
  let files = [];
  try { files = readdirSync(dir); } catch { return null; }
  const ledgerFiles = files.filter((f) => /^evidence-.*\.jsonl$/.test(f)).sort();
  if (ledgerFiles.length === 0) return null;
  let recordCount = 0;
  let firstTs = null;
  let lastTs = null;
  const byEvent = new Map();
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
export function readStateRunId(projectDir) {
  const p = join(workflowDir(projectDir), 'state.json');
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

export function createSessionDomain({ log } = {}) {
  return {
    // 项目会话只读快照:manifest + evidence + 心跳(心跳按 state.json 的 runId 匹配)
    info(projectDir) {
      if (!projectDir) throw new Error('projectDir 必填');
      const runId = readStateRunId(projectDir);
      const verdict = readBoundedJson(join(workflowDir(projectDir), 'completion.json'), MAX_STATE_FILE);
      const failedVerdict = readBoundedJson(join(workflowDir(projectDir), 'completion.failed.json'), MAX_STATE_FILE);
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
