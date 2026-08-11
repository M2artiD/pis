// runs 领域(A07):workflow start / pause / resume / cancel + 状态派生 + 恢复。
// 关键约束(architecture §5.2/5.4/5.5):
//  - 存活信号 = 子进程 alive + state.json 轮询;JSONL/心跳文件仅辅助
//  - status 是 harness 派生状态,state.json 只读观察,绝不写它
//  - resume 复用 runId + 上次 attempt 存活检查(claim 语义由 pi-workflow 协议侧负责)
//  - approval 单次许可必落账再消费(可审计),resume 时仅该 attempt 带 allowGates
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { ChildProcess } from 'node:child_process';
import {
  createRunRecord, loadRunRecord, listRunRecords, appendAttempt, endAttempt,
  setRunStatus, acquireLease, renewLease,
  addGrant, rejectApproval, consumePendingGrant, pendingGrant, isResumable,
} from './run-record.ts';
import {
  resolvePiCommand, buildRunEnv, buildRunArgv, spawnPi,
  terminatePiTree,
  isGateBlocked, readStateFile, readCompletionFile, detectPi,
} from '../pi-client/index.js';
import { readManifest } from '../session/index.js';
import { redact } from '../../service/redact.js';
import { routeFilePath } from '../../service/routes.js';
import { requireProjectDir } from '../../service/project-path.js';
import type {
  DerivedRunStatus,
  RunApprovalAction,
  RunDetail,
  RunListItem,
  RunPoll,
  RunRecord,
} from '../../contracts.d.ts';

type SpawnResult = { child: ChildProcess; stdout: () => string; stderr: () => string };
type PiStateFile = { status: string; runId?: string | null };
type PiCompletionFile = { verdict: string; runId?: string | null };
type RunChild = { child: ChildProcess; startedAt: number };
type RunsLogger = { info: (msg: string) => void; error: (msg: string) => void };
type RunsOptions = { env?: NodeJS.ProcessEnv; log?: RunsLogger };
type PiSpawnOptions = {
  command?: string;
  argv?: string[];
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  detached?: boolean;
  allowGates?: boolean;
};
type SpawnAttemptOptions = { runId: string } & PiSpawnOptions;
type StartOptions = {
  projectDir?: string;
  manifestSha256?: string | null;
  command?: string | null;
  argv?: string[] | null;
};
type ResumeOptions = { command?: string | null; argv?: string[] | null };
type StartResult = { runId: string; pid: number | null; status: string };
type PauseResult = { runId: string; status: string; note?: string; acknowledged?: boolean };
type ApprovalResult = { runId: string; grant: { requirementId: string; scope: string } };
type StatusResult = { runId: string; status: string };
type ResumeResult = { runId: string; pid: number | null; status: string; allowGates: boolean };
type ApprovalHistoryResult = { runId: string; projectDir: string; history: RunApprovalAction[] }[];
type Observed = { state: PiStateFile | null; completion: PiCompletionFile | null; completionFailed?: PiCompletionFile | null };

type RunsDomain = {
  detectPi: () => { found: boolean; version?: string; command: string | null };
  list: () => RunListItem[];
  detail: (runId: string) => RunDetail;
  start: (options?: StartOptions) => StartResult;
  pause: (runId: string) => PauseResult;
  approve: (runId: string, options?: { requirementId?: string }) => ApprovalResult;
  reject: (runId: string, reason?: string) => StatusResult;
  approvalHistory: (runId?: string | null) => ApprovalHistoryResult;
  resume: (runId: string, options?: ResumeOptions) => ResumeResult;
  cancel: (runId: string) => StatusResult;
  markCrashed: (runId: string) => StatusResult;
  poll: (runId: string) => RunPoll;
  close: () => void;
};

const TERMINAL_STATE = new Set(['DONE', 'BLOCKED', 'EXHAUSTED']);

function childAlive(child: ChildProcess | null | undefined): boolean {
  return child !== null && child !== undefined && child.exitCode === null && !child.killed;
}

// 跨平台存活探测:process.kill(pid, 0) 仅探测不杀。已死/无权限抛错→false。
function pidAlive(pid: number | null | undefined): boolean {
  if (!pid || !Number.isInteger(pid)) return false;
  try { process.kill(pid, 0); return true; } catch { return false; }
}

// 子进程事件挂载(两个 spawn 点共用):'error'(spawn 失败,结构化落账不崩 daemon)
// + 'close'(收敛 attempt;cancelled/spawn-failed 已定局时不覆写)。
function attachChildHandlers({
  env, children, log, runId, result, attempt,
}: {
  env: NodeJS.ProcessEnv;
  children: Map<string, RunChild>;
  log?: RunsLogger;
  runId: string;
  result: SpawnResult;
  attempt: number;
}): void {
  result.child.on('error', (e: Error) => {
    const message = String(e?.message ?? e);
    const rec = loadRunRecord(env, runId);
    const current = children.get(runId);
    const isCurrent = current?.child === result.child;
    if (rec) {
      endAttempt(env, rec, { attempt, crash: { at: new Date().toISOString(), message: message.slice(0, 200) } });
      if (isCurrent) {
        const fresh = loadRunRecord(env, runId);
        if (fresh) setRunStatus(env, fresh, 'failed', { failReason: `spawn 失败:${message}` });
      }
    }
    if (isCurrent) children.delete(runId);
    log?.error(`runs.spawn-failed ${runId}: ${message}`);
  });
  result.child.on('close', (code: number | null) => {
    const rec = loadRunRecord(env, runId);
    if (!rec) return;
    const current = children.get(runId);
    const isCurrent = current?.child === result.child;
    if (rec.status === 'cancelled' || (rec.failReason ?? '').startsWith('spawn 失败')) {
      if (isCurrent) children.delete(runId);
      return;
    }
    endAttempt(env, rec, { attempt, exitCode: code });
    if (isCurrent && isGateBlocked(result.stderr())) {
      const fresh = loadRunRecord(env, runId);
      if (fresh) {
        setRunStatus(env, fresh, 'waiting_approval', { approvalPending: { source: 'gate-block', at: new Date().toISOString() } });
      }
    }
    if (isCurrent) children.delete(runId);
  });
}

export function createRunsDomain({ env = process.env, log }: RunsOptions = {}): RunsDomain {
  const children = new Map<string, RunChild>(); // runId -> { child, startedAt }
  const leaseOwner = `pid-${process.pid}`;

  /**
   * @param {{ runId: string; command?: string; argv?: string[]; cwd?: string; env?: Record<string, string>; detached?: boolean; allowGates?: boolean }} options
   * @returns {SpawnResult}
   */
  function spawnAttempt({ runId, ...rest }: SpawnAttemptOptions): SpawnResult {
    try {
      return spawnPi(rest);
    } catch (error) {
      const message = String((error as { message?: unknown } | null)?.message ?? error);
      const rec = loadRunRecord(env, runId);
      if (rec) setRunStatus(env, rec, 'failed', { failReason: `spawn 失败:${message.slice(0, 200)}` });
      log?.error(`runs.spawn-failed ${runId}: ${message}`);
      throw error;
    }
  }

  /** @param {string} runId @returns {RunRecord} */
  const record = (runId: string): RunRecord => {
    const r = loadRunRecord(env, runId);
    if (!r) throw new Error(`run "${runId}" 不存在`);
    return r;
  };

  // 派生状态:harness 决策 + state.json 权威状态 → GUI 徽章(ui-flows §2.4 映射)
  /**
   * @param {RunRecord} r
   * @param {{ state: PiStateFile | null; completion: PiCompletionFile | null }} observed
   * @returns {DerivedRunStatus}
   */
  function deriveStatus(r: RunRecord, { state = null, completion = null }: Observed): DerivedRunStatus {
    const alive = childAlive(children.get(r.runId)?.child);
    const stateStatus = state?.status;
    if (stateStatus === 'DONE') {
      // FR-4.4:只有 completion.json 的 PASS 才显示 DONE;FAIL(failed.json)/缺失一律 failed
      return completion?.verdict === 'PASS' ? 'DONE' : 'failed';
    }
    if (stateStatus && TERMINAL_STATE.has(stateStatus)) return 'blocked';
    if (r.status === 'cancelled') return 'cancelled';
    if (r.status === 'waiting_approval' || r.approvalPending) return 'waiting_approval';
    if (r.status === 'suspended') return 'suspended';
    if (alive && (stateStatus === 'RUNNING' || stateStatus === undefined)) return 'running';
    if (r.status === 'running' && !alive) return 'crashed';
    return r.status;
  }

  /**
   * Workflow files can outlive a process attempt. Only evidence explicitly
   * bound to this harness run may influence its derived status.
   * @param {RunRecord} r
   */
  function observe(r: RunRecord): Observed {
    const rawState = readStateFile(r.projectDir);
    const rawCompletion = readCompletionFile(r.projectDir, false);
    const rawCompletionFailed = readCompletionFile(r.projectDir, true);
    return {
      state: rawState?.runId === r.runId ? rawState : null,
      completion: rawCompletion?.runId === r.runId ? rawCompletion : null,
      completionFailed: rawCompletionFailed?.runId === r.runId ? rawCompletionFailed : null,
    };
  }

  /** @param {string} runId @returns {RunPoll} */
  function poll(runId: string): RunPoll {
    const r = record(runId);
    const { state, completion } = observe(r);
    const derived = deriveStatus(r, { state, completion });
    if (derived !== r.status && derived !== 'running') {
      // 状态收敛只由观察驱动;不重写 state.json
      setRunStatus(env, r, derived);
    }
    renewLease(env, r, leaseOwner);
    return {
      runId: r.runId,
      status: derived,
      projectDir: r.projectDir,
      stateStatus: state?.status ?? null,
      attempts: r.attempts.map((a) => ({ attempt: a.attempt, startedAt: a.startedAt, endedAt: a.endedAt, exitCode: a.exitCode, crash: a.crash, pidExists: Boolean(a.pid) })),
      approvalPending: r.approvalPending ?? null,
      failReason: r.failReason,
    };
  }

  const domain: RunsDomain = {
    detectPi: () => detectPi({ env }),

    /** @returns {RunListItem[]} */
    list() {
      return listRunRecords(env).map((r) => {
        const { state, completion } = observe(r);
        return {
          runId: r.runId,
          projectDir: r.projectDir,
          status: deriveStatus(r, { state, completion }),
          createdAt: r.createdAt,
          updatedAt: r.updatedAt,
        };
      });
    },

    /** @param {string} runId @returns {RunDetail} */
    detail(runId) {
      const r = record(runId);
      const { state, completion, completionFailed } = observe(r);
      return {
        runId: r.runId,
        projectDir: r.projectDir,
        manifestSha256: r.manifestSha256,
        sessionId: r.sessionId ?? null,
        status: deriveStatus(r, { state, completion }),
        createdAt: r.createdAt,
        attempts: r.attempts.map((a) => ({ attempt: a.attempt, startedAt: a.startedAt, endedAt: a.endedAt, exitCode: a.exitCode, crash: a.crash })),
        grants: r.grants,
        approvalHistory: r.approvalHistory ?? [],
        approvalPending: r.approvalPending ?? null,
        failReason: r.failReason,
        state: state ? { status: state.status, runId: state.runId ?? null } : null,
        completion: completion ? { verdict: completion.verdict, runId: completion.runId ?? null } : null,
        completionFailed: completionFailed ? { verdict: completionFailed.verdict, runId: completionFailed.runId ?? null } : null,
      };
    },

    /**
     * @param {{ projectDir?: string; manifestSha256?: string | null; command?: string | null; argv?: string[] | null }} options
     * @returns {{ runId: string; pid: number | null; status: string }}
     */
    start(options: StartOptions = {}): StartResult {
      let { projectDir, manifestSha256 = null, command = null, argv = null } = options;
      projectDir = requireProjectDir(projectDir, {
        requireManifest: true,
        workspaceRoot: env.PI_WORKSPACE_ROOT ?? env.PIS_WORKSPACE_ROOT ?? null,
      });
      // §5.2:manifest schemaVersion 若提供必须为 1,缺失允许
      const manifest = readManifest(projectDir);
      if (!manifest) throw new Error(`.pi/workflow.json 无法读取:${projectDir}`);
      if (manifest.schemaVersion !== null && manifest.schemaVersion !== 1) {
        throw new Error(`.pi/workflow.json schemaVersion=${manifest.schemaVersion},期望 1`);
      }
      command ??= resolvePiCommand(env);
      const rec = createRunRecord(env, { projectDir, manifestSha256, sessionId: `pis-${Date.now().toString(36)}` });
      const lease = acquireLease(env, rec, leaseOwner);
      if (!lease.ok) throw new Error(`run 已被 ${lease.owner} 占用`);
      const routeFile = routeFilePath(projectDir, { workspaceRoot: env.PI_WORKSPACE_ROOT ?? env.PIS_WORKSPACE_ROOT ?? null });
      const runArgv = argv ?? buildRunArgv({ sessionId: rec.sessionId });
      const runEnv = buildRunEnv({ runId: rec.runId, sessionId: rec.sessionId, agentRouteFile: existsSync(routeFile) ? routeFile : null });
      const result = spawnAttempt({ runId: rec.runId, command, argv: runArgv, cwd: projectDir, env: runEnv });
      appendAttempt(env, rec, { pid: result.child.pid ?? null });
      children.set(rec.runId, { child: result.child, startedAt: Date.now() });
      attachChildHandlers({ env, children, log, runId: rec.runId, result, attempt: rec.attempts[rec.attempts.length - 1].attempt });
      log?.info(`runs.start ${rec.runId} project=${projectDir}`);
      return { runId: rec.runId, pid: result.child.pid ?? null, status: 'running' };
    },

    /** @param {string} runId @returns {{ runId: string; status: string; note?: string; acknowledged?: boolean }} */
    pause(runId: string): PauseResult {
      const r = record(runId);
      const child = children.get(runId)?.child;
      if (r.status === 'suspended') return { runId, status: 'suspended', note: 'already-suspended' };
      if (!child || !childAlive(child)) throw new Error(`run "${runId}" 当前不在运行`);
      // Windows 无法向控制台子进程投递 SIGINT;优雅暂停不可用时不伪造
      if (process.platform === 'win32') {
        throw new Error('当前平台不支持优雅暂停(SIGINT 不可投递);可 cancel 或等待完成');
      }
      const acknowledged = child.kill('SIGINT');
      setRunStatus(env, r, 'suspended');
      log?.info(`runs.pause ${runId} acknowledged=${acknowledged}`);
      return { runId, status: 'suspended', acknowledged };
    },

    /** @param {string} runId @param {{ requirementId?: string }} [options] @returns {{ runId: string; grant: { requirementId: string; scope: string } }} */
    approve(runId: string, { requirementId = 'attempt' }: { requirementId?: string } = {}): ApprovalResult {
      const r = record(runId);
      if (r.status !== 'waiting_approval' && !r.approvalPending) {
        throw new Error(`run "${runId}" 当前不在待审批状态`);
      }
      addGrant(env, r, { requirementId });
      setRunStatus(env, r, 'suspended', { approvalPending: null });
      log?.info(`runs.approve ${runId} requirement=${requirementId}`);
      return { runId, grant: { requirementId, scope: 'once' } };
    },

    /** @param {string} runId @param {string} [reason] @returns {{ runId: string; status: string }} */
    reject(runId: string, reason = 'user rejected approval'): StatusResult {
      const r = record(runId);
      const safeReason = redact(String(reason)).slice(0, 500);
      rejectApproval(env, r, { reason: safeReason });
      log?.info(`runs.reject ${runId}`);
      return { runId, status: 'failed' };
    },

    /** @param {string | null} [runId] @returns {Array<{ runId: string; projectDir: string; history: import('../../contracts.d.ts').RunApprovalAction[] }>} */
    approvalHistory(runId: string | null = null): ApprovalHistoryResult {
      const records = runId ? [record(runId)] : listRunRecords(env);
      return records.map((r) => ({
        runId: r.runId,
        projectDir: r.projectDir,
        history: (r.approvalHistory ?? []).map((entry) => ({ ...entry })),
      }));
    },

    /**
     * @param {string} runId
     * @param {{ command?: string | null; argv?: string[] | null }} [options]
     * @returns {{ runId: string; pid: number | null; status: string; allowGates: boolean }}
     */
    resume(runId: string, options: ResumeOptions = {}): ResumeResult {
      let { command = null, argv = null } = options;
      const r = record(runId);
      if (!isResumable(r.status)) throw new Error(`run "${runId}" 状态 ${r.status} 不可恢复`);
      // 被拒绝的 run 不可绕过恢复(§5.5)
      if ((r.failReason ?? '').startsWith('approval rejected:')) {
        throw new Error(`run "${runId}" 已被拒绝,不可恢复`);
      }
      const grant = pendingGrant(r);
      if (r.status === 'waiting_approval' && !grant) {
        throw new Error(`run "${runId}" waiting_approval requires an explicit approval grant`);
      }
      // claim 存活检查:上次 attempt 仍存活则拒绝并发 resume(T-5)
      const last = r.attempts.at(-1);
      if (last?.pid && pidAlive(last.pid)) {
        throw new Error(`run "${runId}" 上次 attempt(pid=${last.pid})仍存活,拒绝并发 resume`);
      }
      command ??= resolvePiCommand(env);
      const lease = acquireLease(env, r, leaseOwner);
      if (!lease.ok) throw new Error(`run 已被 ${lease.owner} 占用`);
      // approval 单次许可:必须先由 approve() 落账,再在本次 attempt 消费(§5.5 可审计)。
      // crashed/suspended 恢复没有 grant 时不注入 allowGates。
      let allowGates = false;
      if (grant) {
        allowGates = Boolean(consumePendingGrant(env, r));
      }
      const routeFile = routeFilePath(r.projectDir, { workspaceRoot: env.PI_WORKSPACE_ROOT ?? env.PIS_WORKSPACE_ROOT ?? null });
      const runArgv = argv ?? buildRunArgv({ resume: true, sessionId: r.sessionId ?? r.runId });
      const runEnv = buildRunEnv({
        allowGates,
        runId,
        sessionId: r.sessionId ?? r.runId,
        agentRouteFile: existsSync(routeFile) ? routeFile : null,
      });
      const result = spawnAttempt({ runId, command, argv: runArgv, cwd: r.projectDir, env: runEnv, allowGates });
      appendAttempt(env, r, { pid: result.child.pid ?? null });
      setRunStatus(env, r, 'running');
      children.set(runId, { child: result.child, startedAt: Date.now() });
      attachChildHandlers({ env, children, log, runId, result, attempt: r.attempts[r.attempts.length - 1].attempt });
      log?.info(`runs.resume ${runId} allowGates=${allowGates}`);
      return { runId, pid: result.child.pid ?? null, status: 'running', allowGates };
    },

    /** @param {string} runId @returns {{ runId: string; status: string }} */
    cancel(runId: string): StatusResult {
      const r = record(runId);
      const child = children.get(runId)?.child;
      if (childAlive(child)) {
        terminatePiTree(child);
        endAttempt(env, r, { exitCode: 'SIGTERM' });
      }
      setRunStatus(env, r, 'cancelled');
      children.delete(runId);
      log?.info(`runs.cancel ${runId}`);
      return { runId, status: 'cancelled' };
    },

    // 崩溃检测:心跳缺失(仅状态轮询)由 GUI 侧按 CRASH_PROBE_MS 驱动;
    // 此处提供显式标记供 service/watchdog 使用。
    /** @param {string} runId @returns {{ runId: string; status: string }} */
    markCrashed(runId: string): StatusResult {
      const r = record(runId);
      if (r.status === 'running') setRunStatus(env, r, 'crashed');
      children.delete(runId);
      return { runId, status: 'crashed' };
    },

    poll,
    close() {
      for (const runId of [...children.keys()]) {
        try { renewLease(env, record(runId), leaseOwner); } catch { /* 记录可能已删 */ }
      }
    },
  };
  return domain;
}
