// run 记录域(A07):磁盘持久化 run 记录与 lease。
// 位置:~/.pis/runs/<runId>.json。记录状态是 harness 派生状态(见 ui-flows §2.4 映射),
// 与 pi-workflow 的 state.json 是不同层:前者可恢复/可改,后者是权威完成协议。
// NFR-2.1:记录写路径复用原子写(临时文件 + rename),防撕裂;双进程并发写
// (daemon/GUI 共享 runs 目录)的写竞争策略见架构 §5.4,记为 Wave 2 台账项。
import { mkdirSync, readdirSync, existsSync, lstatSync, openSync, fstatSync, readFileSync, readSync, closeSync, unlinkSync, statSync, writeSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { pisHome } from '../../paths.js';
import { writeTextAtomic } from '../../jsonfile.js';
import type {
  DerivedRunStatus,
  RunApprovalAction,
  RunApprovalPending,
  RunAttempt,
  RunGrant,
  RunLease,
  RunRecord,
} from '../../contracts.d.ts';

type RunRecordOptions = {
  runId?: string;
  projectDir: string;
  manifestSha256?: string | null;
  sessionId?: string;
};

type AttemptEndOptions = {
  attempt?: number | null;
  exitCode?: number | string | null;
  crash?: { at: string; message: string } | null;
};

type ApprovalOptions = { requirementId?: string };

const LEASE_STALE_MS = 60_000;
const RUN_LOCK_STALE_MS = 30_000;
const RUN_LOCK_WAIT_MS = 5_000;
const RUN_ID_RE = /^run-[a-z0-9]+-[0-9a-f]{8}$/;
const RUN_RECORD_CAP = 1 * 1024 * 1024;
const RUN_STATUSES = new Set(['running', 'suspended', 'cancelled', 'crashed', 'failed', 'waiting_approval', 'DONE', 'blocked']);

export function runsDir(env: NodeJS.ProcessEnv): string {
  return join(pisHome(env), 'runs');
}

function filePath(env: NodeJS.ProcessEnv, runId: string): string {
  if (typeof runId !== 'string' || !RUN_ID_RE.test(runId)) {
    throw new Error('runId 格式无效');
  }
  return join(runsDir(env), `${runId}.json`);
}

export function newRunId(): string {
  return `run-${Date.now().toString(36)}-${randomUUID().slice(0, 8)}`;
}

export function createRunRecord(env: NodeJS.ProcessEnv, {
  runId = newRunId(), projectDir, manifestSha256 = null, sessionId = runId,
}: RunRecordOptions): RunRecord {
  const now = new Date().toISOString();
  const rec: RunRecord = {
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

export function saveRunRecord(env: NodeJS.ProcessEnv, rec: RunRecord): void {
  mkdirSync(runsDir(env), { recursive: true });
  withRunLock(env, rec.runId, () => {
    const path = filePath(env, rec.runId);
    if (existsSync(path) && readRecordJson(path, rec.runId) === null) {
      throw new Error(`run record corrupt:${rec.runId}`);
    }
    writeRunRecord(env, rec);
  });
}

function writeRunRecord(env: NodeJS.ProcessEnv, rec: RunRecord): void {
  rec.updatedAt = new Date().toISOString();
  writeTextAtomic(filePath(env, rec.runId), `${JSON.stringify(rec, null, 2)}\n`);
}

function lockPath(env: NodeJS.ProcessEnv, runId: string): string {
  filePath(env, runId);
  return join(runsDir(env), `${runId}.lock`);
}

function sleepSync(ms: number): void {
  const signal = new Int32Array(new SharedArrayBuffer(4));
  Atomics.wait(signal, 0, 0, ms);
}

function lockOwnerAlive(path: string): { alive: boolean; token: string | null } {
  let raw: { pid?: unknown; token?: unknown };
  try {
    raw = JSON.parse(readFileSync(path, 'utf8')) as { pid?: unknown; token?: unknown };
  } catch {
    return { alive: false, token: null };
  }
  const pid = Number(raw?.pid);
  const token = typeof raw?.token === 'string' ? raw.token : null;
  if (!Number.isInteger(pid) || pid <= 0 || pid > 0x7fffffff) return { alive: false, token };
  try {
    process.kill(pid, 0);
    return { alive: true, token };
  } catch (error: unknown) {
    const code = errorCode(error);
    // EPERM and unknown probe failures do not prove that the owner is dead.
    return { alive: code !== 'ESRCH', token };
  }
}

function errorCode(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null || !('code' in error)) return undefined;
  const code = error.code;
  return typeof code === 'string' ? code : undefined;
}

function withRunLock<T>(env: NodeJS.ProcessEnv, runId: string, fn: () => T): T {
  const path = lockPath(env, runId);
  const started = Date.now();
  let fd: number | null = null;
  const token = randomUUID();
  while (fd === null) {
    try {
      fd = openSync(path, 'wx');
      try {
        writeSync(fd, `${JSON.stringify({ pid: process.pid, token })}\n`);
      } catch (error) {
        try { closeSync(fd); } finally {
          fd = null;
          try { unlinkSync(path); } catch { /* best-effort cleanup */ }
        }
        throw error;
      }
    } catch (error: unknown) {
      if (errorCode(error) !== 'EEXIST') throw error;
      try {
        const link = lstatSync(path);
        if (link.isSymbolicLink() || !link.isFile()) throw new Error('run lock is not a regular file');
        const owner = lockOwnerAlive(path);
        const stale = owner.token === null
          ? Date.now() - statSync(path).mtimeMs > RUN_LOCK_STALE_MS
          : !owner.alive;
        if (stale) unlinkSync(path);
      } catch (inspectError) {
        if (inspectError instanceof Error && inspectError.message === 'run lock is not a regular file') throw inspectError;
        /* lock disappeared or cannot be inspected; retry */
      }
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
      try {
        const owner = JSON.parse(readFileSync(path, 'utf8'));
        if (owner?.token === token) unlinkSync(path);
      } catch { /* another process may have reclaimed or replaced the lock */ }
    }
  }
}

function replaceRecord(target: RunRecord, source: RunRecord): RunRecord {
  for (const key of Object.keys(target)) Reflect.deleteProperty(target, key);
  Object.assign(target, source);
  return target;
}

function updateRunRecord<T>(env: NodeJS.ProcessEnv, rec: RunRecord, mutator: (current: RunRecord) => T): T {
  mkdirSync(runsDir(env), { recursive: true });
  return withRunLock(env, rec.runId, () => {
    const path = filePath(env, rec.runId);
    const current = loadRunRecord(env, rec.runId);
    if (current === null && existsSync(path)) throw new Error(`run record corrupt:${rec.runId}`);
    const next = current ?? rec;
    const result = mutator(next);
    if (next !== rec) replaceRecord(rec, next);
    writeRunRecord(env, next);
    return result;
  });
}

/**
 * @param {NodeJS.ProcessEnv} env
 * @param {string} runId
 * @returns {RunRecord | null}
 */
export function loadRunRecord(env: NodeJS.ProcessEnv, runId: string): RunRecord | null {
  const p = filePath(env, runId);
  if (!existsSync(p)) return null;
  return readRecordJson(p, runId);
}

export function listRunRecords(env: NodeJS.ProcessEnv): RunRecord[] {
  try {
    return readdirSync(runsDir(env))
      .filter((f) => f.endsWith('.json'))
      .map((f) => readRecordJson(join(runsDir(env), f), f.slice(0, -'.json'.length)))
      .filter((r) => r !== null);
  } catch { return []; }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isText(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

function isTimestamp(value: unknown): value is string {
  return isText(value) && Number.isFinite(Date.parse(value));
}

function validAttempt(value: unknown): value is RunAttempt {
  if (!isRecord(value)) return false;
  const pidOk = value.pid === null || (Number.isInteger(value.pid) && Number(value.pid) > 0);
  const exitOk = value.exitCode === null || typeof value.exitCode === 'number' || typeof value.exitCode === 'string';
  const crashOk = value.crash === null || (isRecord(value.crash) && isTimestamp(value.crash.at) && typeof value.crash.message === 'string');
  return Number.isInteger(value.attempt) && Number(value.attempt) > 0
    && pidOk && isTimestamp(value.startedAt)
    && (value.endedAt === null || isTimestamp(value.endedAt))
    && exitOk && crashOk;
}

function validLease(value: unknown): value is RunLease | null {
  return value === null || (isRecord(value)
    && isText(value.owner) && isTimestamp(value.attachedAt) && isTimestamp(value.heartbeatAt));
}

function validGrant(value: unknown): value is RunGrant {
  return isRecord(value) && isText(value.requirementId) && value.scope === 'once'
    && isTimestamp(value.ts) && typeof value.consumed === 'boolean'
    && (value.consumedAt === undefined || isTimestamp(value.consumedAt));
}

function validApprovalAction(value: unknown): value is RunApprovalAction {
  if (!isRecord(value) || !isTimestamp(value.ts)) return false;
  return value.action === 'approve'
    ? isText(value.requirementId) && value.scope === 'once'
    : value.action === 'reject' && typeof value.reason === 'string';
}

function validApprovalPending(value: unknown): value is RunApprovalPending {
  return isRecord(value) && isText(value.source) && isTimestamp(value.at);
}

// Validate and normalize the persisted trust boundary. Explicit reconstruction
// strips unknown fields and keeps pre-session records readable.
function parseRunRecord(value: unknown, expectedRunId: string): RunRecord | null {
  if (!isRecord(value) || value.runId !== expectedRunId || !RUN_ID_RE.test(expectedRunId)) return null;
  if (!isText(value.projectDir) || !isTimestamp(value.createdAt) || !isTimestamp(value.updatedAt)) return null;
  if (typeof value.status !== 'string' || !RUN_STATUSES.has(value.status)) return null;
  const attempts = value.attempts === undefined ? [] : value.attempts;
  const grants = value.grants === undefined ? [] : value.grants;
  const lease = value.lease === undefined ? null : value.lease;
  if (!Array.isArray(attempts) || !attempts.every(validAttempt)) return null;
  if (!validLease(lease) || !Array.isArray(grants) || !grants.every(validGrant)) return null;
  const approvalHistory = value.approvalHistory === undefined ? [] : value.approvalHistory;
  if (!Array.isArray(approvalHistory) || !approvalHistory.every(validApprovalAction)) return null;
  const approvalPending = value.approvalPending === undefined ? null : value.approvalPending;
  if (approvalPending !== null && !validApprovalPending(approvalPending)) return null;
  if (value.manifestSha256 !== null && value.manifestSha256 !== undefined && typeof value.manifestSha256 !== 'string') return null;
  if (value.failReason !== null && value.failReason !== undefined && typeof value.failReason !== 'string') return null;

  return {
    runId: expectedRunId,
    projectDir: value.projectDir,
    manifestSha256: value.manifestSha256 ?? null,
    sessionId: isText(value.sessionId) ? value.sessionId : expectedRunId,
    status: value.status as DerivedRunStatus,
    createdAt: value.createdAt,
    updatedAt: value.updatedAt,
    attempts: attempts.map((entry) => ({ ...entry })),
    lease: lease === null ? null : { ...lease },
    grants: grants.map((entry) => ({ ...entry })),
    approvalHistory: approvalHistory.map((entry) => ({ ...entry })),
    approvalPending: approvalPending === null ? null : { ...approvalPending },
    failReason: value.failReason ?? null,
  };
}

function readRecordJson(file: string, expectedRunId: string): RunRecord | null {
  let fd: number | null = null;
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
    return parseRunRecord(JSON.parse(buffer.subarray(0, offset).toString('utf8')), expectedRunId);
  } catch {
    return null;
  } finally {
    if (fd !== null) closeSync(fd);
  }
}

export function appendAttempt(env: NodeJS.ProcessEnv, rec: RunRecord, { pid = null }: { pid?: number | null }): RunRecord {
  updateRunRecord(env, rec, (current) => {
    current.attempts.push({ attempt: current.attempts.length + 1, pid, startedAt: new Date().toISOString(), endedAt: null, exitCode: null, crash: null });
  });
  return rec;
}

export function endAttempt(env: NodeJS.ProcessEnv, rec: RunRecord, {
  attempt = null, exitCode = null, crash = null,
}: AttemptEndOptions = {}): RunRecord {
  updateRunRecord(env, rec, (current) => {
    const a = attempt === null
      ? current.attempts[current.attempts.length - 1]
      : current.attempts.find((entry) => entry.attempt === attempt);
    if (a) {
      a.endedAt = new Date().toISOString();
      a.exitCode = exitCode;
      if (crash) a.crash = { ...crash, at: a.endedAt };
    }
  });
  return rec;
}

export function setRunStatus(env: NodeJS.ProcessEnv, rec: RunRecord, status: DerivedRunStatus, {
  failReason = null, approvalPending = null,
}: { failReason?: string | null; approvalPending?: RunApprovalPending | null } = {}): RunRecord {
  updateRunRecord(env, rec, (current) => {
    current.status = status;
    if (failReason !== undefined) current.failReason = failReason;
    if (approvalPending !== undefined) current.approvalPending = approvalPending;
  });
  return rec;
}

export function acquireLease(env: NodeJS.ProcessEnv, rec: RunRecord, owner: string): { ok: true } | { ok: false; owner: string } {
  return updateRunRecord(env, rec, (current) => {
    if (current.lease) {
      const sameOwner = current.lease.owner === owner;
      const fresh = Date.now() - Date.parse(String(current.lease.heartbeatAt ?? 0)) < LEASE_STALE_MS;
      if (!sameOwner && fresh) return { ok: false, owner: current.lease.owner };
    }
    current.lease = { owner, attachedAt: new Date().toISOString(), heartbeatAt: new Date().toISOString() };
    return { ok: true };
  });
}

export function renewLease(env: NodeJS.ProcessEnv, rec: RunRecord, owner: string): boolean {
  mkdirSync(runsDir(env), { recursive: true });
  return withRunLock(env, rec.runId, () => {
    const path = filePath(env, rec.runId);
    const current = loadRunRecord(env, rec.runId);
    if (current === null) {
      if (existsSync(path)) throw new Error(`run record corrupt:${rec.runId}`);
      return false;
    }
    replaceRecord(rec, current);
    const lease = current.lease;
    if (lease?.owner !== owner) return false;
    lease.heartbeatAt = new Date().toISOString();
    writeRunRecord(env, current);
    return true;
  });
}

export function addGrant(env: NodeJS.ProcessEnv, rec: RunRecord, { requirementId = 'attempt' }: ApprovalOptions = {}): RunRecord {
  updateRunRecord(env, rec, (current) => {
    const ts = new Date().toISOString();
    current.grants.push({ requirementId, scope: 'once', ts, consumed: false });
    current.approvalHistory ??= [];
    current.approvalHistory.push({ action: 'approve', requirementId, scope: 'once', ts });
  });
  return rec;
}

export function rejectApproval(env: NodeJS.ProcessEnv, rec: RunRecord, { reason }: { reason: string }): RunRecord {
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

export function consumePendingGrant(env: NodeJS.ProcessEnv, rec: RunRecord): RunGrant | null {
  let consumed: RunGrant | null = null;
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

export function pendingGrant(rec: RunRecord): RunGrant | null {
  return rec.grants.find((g) => !g.consumed) ?? null;
}

export function isResumable(status: DerivedRunStatus): boolean {
  return status === 'crashed' || status === 'suspended' || status === 'failed' || status === 'waiting_approval';
}
