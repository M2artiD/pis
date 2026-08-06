// run 记录域(A07):磁盘持久化 run 记录与 lease。
// 位置:~/.pis/runs/<runId>.json。记录状态是 harness 派生状态(见 ui-flows §2.4 映射),
// 与 pi-workflow 的 state.json 是不同层:前者可恢复/可改,后者是权威完成协议。
// NFR-2.1:记录写路径复用原子写(临时文件 + rename),防撕裂;双进程并发写
// (daemon/GUI 共享 runs 目录)的写竞争策略见架构 §5.4,记为 Wave 2 台账项。
import { mkdirSync, readdirSync, existsSync, lstatSync, openSync, fstatSync, readSync, closeSync, unlinkSync, statSync, writeSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { pisHome } from '../../paths.js';
import { writeTextAtomic } from '../../jsonfile.js';

const LEASE_STALE_MS = 60_000;
const RUN_LOCK_STALE_MS = 30_000;
const RUN_LOCK_WAIT_MS = 5_000;
const RUN_ID_RE = /^run-[a-z0-9]+-[0-9a-f]{8}$/;
const RUN_RECORD_CAP = 1 * 1024 * 1024;

export function runsDir(env) {
  return join(pisHome(env), 'runs');
}
function filePath(env, runId) {
  if (typeof runId !== 'string' || !RUN_ID_RE.test(runId)) {
    throw new Error('runId 格式无效');
  }
  return join(runsDir(env), `${runId}.json`);
}

export function newRunId() {
  return `run-${Date.now().toString(36)}-${randomUUID().slice(0, 8)}`;
}

export function createRunRecord(env, { runId = newRunId(), projectDir, manifestSha256 = null, sessionId = runId } = {}) {
  const now = new Date().toISOString();
  const rec = {
    runId,
    projectDir,
    manifestSha256,
    sessionId,
    status: 'running',
    createdAt: now,
    updatedAt: now,
    attempts: [],
    lease: null,
    grants: [],
    approvalHistory: [],
    approvalPending: null,
    failReason: null,
  };
  saveRunRecord(env, rec);
  return rec;
}

export function saveRunRecord(env, rec) {
  mkdirSync(runsDir(env), { recursive: true });
  withRunLock(env, rec.runId, () => writeRunRecord(env, rec));
}

function writeRunRecord(env, rec) {
  rec.updatedAt = new Date().toISOString();
  writeTextAtomic(filePath(env, rec.runId), `${JSON.stringify(rec, null, 2)}\n`);
}

function lockPath(env, runId) {
  filePath(env, runId);
  return join(runsDir(env), `${runId}.lock`);
}

function sleepSync(ms) {
  const signal = new Int32Array(new SharedArrayBuffer(4));
  Atomics.wait(signal, 0, 0, ms);
}

function withRunLock(env, runId, fn) {
  const path = lockPath(env, runId);
  const started = Date.now();
  let fd = null;
  while (fd === null) {
    try {
      fd = openSync(path, 'wx');
      try {
        writeSync(fd, `${process.pid}\n`);
      } catch (error) {
        try { closeSync(fd); } finally {
          fd = null;
          try { unlinkSync(path); } catch { /* best-effort cleanup */ }
        }
        throw error;
      }
    } catch (error) {
      if (error?.code !== 'EEXIST') throw error;
      try {
        if (Date.now() - statSync(path).mtimeMs > RUN_LOCK_STALE_MS) unlinkSync(path);
      } catch { /* lock disappeared or cannot be inspected; retry */ }
      if (Date.now() - started >= RUN_LOCK_WAIT_MS) {
        throw new Error(`run lock timeout:${runId}`);
      }
      sleepSync(10);
    }
  }
  try {
    return fn();
  } finally {
    try { closeSync(fd); } finally {
      try { unlinkSync(path); } catch { /* another process may have reclaimed a stale lock */ }
    }
  }
}

function replaceRecord(target, source) {
  for (const key of Object.keys(target)) delete target[key];
  Object.assign(target, source);
  return target;
}

function updateRunRecord(env, rec, mutator) {
  mkdirSync(runsDir(env), { recursive: true });
  return withRunLock(env, rec.runId, () => {
    const current = loadRunRecord(env, rec.runId) ?? rec;
    const result = mutator(current);
    if (current !== rec) replaceRecord(rec, current);
    writeRunRecord(env, current);
    return result;
  });
}

export function loadRunRecord(env, runId) {
  const p = filePath(env, runId);
  if (!existsSync(p)) return null;
  return readRecordJson(p);
}

export function listRunRecords(env) {
  try {
    return readdirSync(runsDir(env))
      .filter((f) => f.endsWith('.json'))
      .map((f) => readRecordJson(join(runsDir(env), f)))
      .filter(Boolean);
  } catch { return []; }
}

function readRecordJson(file) {
  let fd = null;
  try {
    if (!lstatSync(file).isFile()) return null;
    fd = openSync(file, 'r');
    const size = fstatSync(fd).size;
    if (size > RUN_RECORD_CAP) return null;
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

export function appendAttempt(env, rec, { pid }) {
  updateRunRecord(env, rec, (current) => {
    current.attempts.push({ attempt: current.attempts.length + 1, pid, startedAt: new Date().toISOString(), endedAt: null, exitCode: null, crash: null });
  });
  return rec;
}

export function endAttempt(env, rec, { attempt = null, exitCode = null, crash = null } = {}) {
  updateRunRecord(env, rec, (current) => {
    const a = attempt === null
      ? current.attempts[current.attempts.length - 1]
      : current.attempts.find((entry) => entry.attempt === attempt);
    if (a) {
      a.endedAt = new Date().toISOString();
      a.exitCode = exitCode;
      if (crash) a.crash = { at: a.endedAt, ...crash };
    }
  });
  return rec;
}

export function setRunStatus(env, rec, status, { failReason = null, approvalPending = null } = {}) {
  updateRunRecord(env, rec, (current) => {
    current.status = status;
    if (failReason !== undefined) current.failReason = failReason;
    if (approvalPending !== undefined) current.approvalPending = approvalPending;
  });
  return rec;
}

export function acquireLease(env, rec, owner) {
  return updateRunRecord(env, rec, (current) => {
    if (current.lease) {
      const sameOwner = current.lease.owner === owner;
      const fresh = Date.now() - Date.parse(current.lease.heartbeatAt ?? 0) < LEASE_STALE_MS;
      if (!sameOwner && fresh) return { ok: false, owner: current.lease.owner };
    }
    current.lease = { owner, attachedAt: new Date().toISOString(), heartbeatAt: new Date().toISOString() };
    return { ok: true };
  });
}

export function renewLease(env, rec) {
  updateRunRecord(env, rec, (current) => {
    if (current.lease) current.lease.heartbeatAt = new Date().toISOString();
  });
  return rec;
}

export function addGrant(env, rec, { requirementId = 'attempt' }) {
  updateRunRecord(env, rec, (current) => {
    const ts = new Date().toISOString();
    current.grants.push({ requirementId, scope: 'once', ts, consumed: false });
    current.approvalHistory ??= [];
    current.approvalHistory.push({ action: 'approve', requirementId, scope: 'once', ts });
  });
  return rec;
}

export function rejectApproval(env, rec, { reason }) {
  updateRunRecord(env, rec, (current) => {
    const ts = new Date().toISOString();
    current.approvalHistory ??= [];
    current.approvalHistory.push({ action: 'reject', reason, ts });
    current.status = 'failed';
    current.failReason = `approval rejected: ${reason}`;
    current.approvalPending = null;
  });
  return rec;
}

export function consumePendingGrant(env, rec) {
  let consumed = null;
  updateRunRecord(env, rec, (current) => {
    const grant = current.grants.find((g) => !g.consumed);
    if (grant) {
      grant.consumed = true;
      grant.consumedAt = new Date().toISOString();
      consumed = grant;
    }
  });
  return consumed;
}

export function pendingGrant(rec) {
  return rec.grants.find((g) => !g.consumed) ?? null;
}

export function isResumable(status) {
  return status === 'crashed' || status === 'suspended' || status === 'failed' || status === 'waiting_approval';
}
