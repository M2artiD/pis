// runs 领域(A07):workflow start / pause / resume / cancel + 状态派生 + 恢复。
// 关键约束(architecture §5.2/5.4/5.5):
//  - 存活信号 = 子进程 alive + state.json 轮询;JSONL/心跳文件仅辅助
//  - status 是 harness 派生状态,state.json 只读观察,绝不写它
//  - resume 复用 runId + 上次 attempt 存活检查(claim 语义由 pi-workflow 协议侧负责)
//  - approval 单次许可必落账再消费(可审计),resume 时仅该 attempt 带 allowGates
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import {
  createRunRecord, loadRunRecord, listRunRecords, appendAttempt, endAttempt,
  setRunStatus, acquireLease, renewLease,
  addGrant, rejectApproval, consumePendingGrant, pendingGrant, isResumable,
} from './run-record.js';
import {
  resolvePiCommand, buildRunEnv, buildRunArgv, spawnPi,
  isGateBlocked, readStateFile, readCompletionFile, detectPi,
} from '../pi-client/index.js';
import { readManifest } from '../session/index.js';
import { redact } from '../../service/redact.js';
import { routeFilePath } from '../../service/routes.js';

const TERMINAL_STATE = new Set(['DONE', 'BLOCKED', 'EXHAUSTED']);

function childAlive(child) {
  return Boolean(child) && child.exitCode === null && !child.killed;
}

// 跨平台存活探测:process.kill(pid, 0) 仅探测不杀。已死/无权限抛错→false。
function pidAlive(pid) {
  if (!pid || !Number.isInteger(pid)) return false;
  try { process.kill(pid, 0); return true; } catch { return false; }
}

// 子进程事件挂载(两个 spawn 点共用):'error'(spawn 失败,结构化落账不崩 daemon)
// + 'close'(收敛 attempt;cancelled/spawn-failed 已定局时不覆写)。
function attachChildHandlers({ env, children, log, runId, result, attempt }) {
  result.child.on('error', (e) => {
    const message = String(e?.message ?? e);
    const rec = loadRunRecord(env, runId);
    const current = children.get(runId);
    const isCurrent = current?.child === result.child;
    if (rec) {
      endAttempt(env, rec, { attempt, crash: { at: new Date().toISOString(), message: message.slice(0, 200) } });
      if (isCurrent) {
        setRunStatus(env, loadRunRecord(env, runId), 'failed', { failReason: `spawn 失败:${message}` });
      }
    }
    if (isCurrent) children.delete(runId);
    log?.error(`runs.spawn-failed ${runId}: ${message}`);
  });
  result.child.on('close', (code) => {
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
      setRunStatus(env, loadRunRecord(env, runId), 'waiting_approval', { approvalPending: { source: 'gate-block', at: new Date().toISOString() } });
    }
    if (isCurrent) children.delete(runId);
  });
}

export function createRunsDomain({ env = process.env, log } = {}) {
  const children = new Map(); // runId -> { child, startedAt }

  function spawnAttempt({ runId, ...options }) {
    try {
      return spawnPi(options);
    } catch (error) {
      const message = String(error?.message ?? error);
      const rec = loadRunRecord(env, runId);
      if (rec) setRunStatus(env, rec, 'failed', { failReason: `spawn 失败:${message.slice(0, 200)}` });
      log?.error(`runs.spawn-failed ${runId}: ${message}`);
      throw error;
    }
  }

  const record = (runId) => {
    const r = loadRunRecord(env, runId);
    if (!r) throw new Error(`run "${runId}" 不存在`);
    return r;
  };

  // 派生状态:harness 决策 + state.json 权威状态 → GUI 徽章(ui-flows §2.4 映射)
  function deriveStatus(r, { state = null, completion = null }) {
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

  function poll(runId) {
    const r = record(runId);
    const state = readStateFile(r.projectDir);
    const completion = readCompletionFile(r.projectDir, false);
    const derived = deriveStatus(r, { state, completion });
    if (derived !== r.status && derived !== 'running') {
      // 状态收敛只由观察驱动;不重写 state.json
      setRunStatus(env, r, derived);
    }
    renewLease(env, r);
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

  const domain = {
    detectPi: () => detectPi({ env }),

    list() {
      return listRunRecords(env).map((r) => {
        const state = readStateFile(r.projectDir);
        const completion = readCompletionFile(r.projectDir, false);
        return {
          runId: r.runId,
          projectDir: r.projectDir,
          status: deriveStatus(r, { state, completion }),
          createdAt: r.createdAt,
          updatedAt: r.updatedAt,
        };
      });
    },

    detail(runId) {
      const r = record(runId);
      const state = readStateFile(r.projectDir);
      const completion = readCompletionFile(r.projectDir, false);
      const completionFailed = readCompletionFile(r.projectDir, true);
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

    start({ projectDir, manifestSha256 = null, command = null, argv = null } = {}) {
      if (!projectDir || !existsSync(join(projectDir, '.pi', 'workflow.json'))) {
        throw new Error(`项目目录缺少 .pi/workflow.json:${projectDir ?? '(空)'}`);
      }
      // §5.2:manifest schemaVersion 若提供必须为 1,缺失允许
      const manifest = readManifest(projectDir);
      if (!manifest) throw new Error(`.pi/workflow.json 无法读取:${projectDir}`);
      if (manifest.schemaVersion !== null && manifest.schemaVersion !== 1) {
        throw new Error(`.pi/workflow.json schemaVersion=${manifest.schemaVersion},期望 1`);
      }
      command ??= resolvePiCommand(env);
      const rec = createRunRecord(env, { projectDir, manifestSha256, sessionId: `pis-${Date.now().toString(36)}` });
      const lease = acquireLease(env, rec, `pid-${process.pid}`);
      if (!lease.ok) throw new Error(`run 已被 ${lease.owner} 占用`);
      const routeFile = routeFilePath(projectDir);
      const runArgv = argv ?? buildRunArgv({ sessionId: rec.sessionId });
      const runEnv = buildRunEnv({ runId: rec.runId, sessionId: rec.sessionId, agentRouteFile: existsSync(routeFile) ? routeFile : null });
      const result = spawnAttempt({ runId: rec.runId, command, argv: runArgv, cwd: projectDir, env: runEnv });
      appendAttempt(env, rec, { pid: result.child.pid });
      children.set(rec.runId, { child: result.child, startedAt: Date.now() });
      attachChildHandlers({ env, children, log, runId: rec.runId, result, attempt: rec.attempts.at(-1).attempt });
      log?.info(`runs.start ${rec.runId} project=${projectDir}`);
      return { runId: rec.runId, pid: result.child.pid, status: 'running' };
    },

    pause(runId) {
      const r = record(runId);
      const current = children.get(runId);
      if (r.status === 'suspended') return { runId, status: 'suspended', note: 'already-suspended' };
      if (!childAlive(current?.child)) throw new Error(`run "${runId}" 当前不在运行`);
      // Windows 无法向控制台子进程投递 SIGINT;优雅暂停不可用时不伪造
      if (process.platform === 'win32') {
        throw new Error('当前平台不支持优雅暂停(SIGINT 不可投递);可 cancel 或等待完成');
      }
      const acknowledged = current.child.kill('SIGINT');
      setRunStatus(env, r, 'suspended');
      log?.info(`runs.pause ${runId} acknowledged=${acknowledged}`);
      return { runId, status: 'suspended', acknowledged };
    },

    approve(runId, { requirementId = 'attempt' } = {}) {
      const r = record(runId);
      if (r.status !== 'waiting_approval' && !r.approvalPending) {
        throw new Error(`run "${runId}" 当前不在待审批状态`);
      }
      addGrant(env, r, { requirementId });
      setRunStatus(env, r, 'suspended', { approvalPending: null });
      log?.info(`runs.approve ${runId} requirement=${requirementId}`);
      return { runId, grant: { requirementId, scope: 'once' } };
    },

    reject(runId, reason = 'user rejected approval') {
      const r = record(runId);
      const safeReason = redact(String(reason)).slice(0, 500);
      rejectApproval(env, r, { reason: safeReason });
      log?.info(`runs.reject ${runId}`);
      return { runId, status: 'failed' };
    },

    approvalHistory(runId = null) {
      const records = runId ? [record(runId)] : listRunRecords(env);
      return records.map((r) => ({
        runId: r.runId,
        projectDir: r.projectDir,
        history: (r.approvalHistory ?? []).map((entry) => ({ ...entry })),
      }));
    },

    resume(runId, { command = null, argv = null } = {}) {
      const r = record(runId);
      if (!isResumable(r.status)) throw new Error(`run "${runId}" 状态 ${r.status} 不可恢复`);
      // 被拒绝的 run 不可绕过恢复(§5.5)
      if ((r.failReason ?? '').startsWith('approval rejected:')) {
        throw new Error(`run "${runId}" 已被拒绝,不可恢复`);
      }
      // claim 存活检查:上次 attempt 仍存活则拒绝并发 resume(T-5)
      const last = r.attempts.at(-1);
      if (last?.pid && pidAlive(last.pid)) {
        throw new Error(`run "${runId}" 上次 attempt(pid=${last.pid})仍存活,拒绝并发 resume`);
      }
      command ??= resolvePiCommand(env);
      const lease = acquireLease(env, r, `pid-${process.pid}`);
      if (!lease.ok) throw new Error(`run 已被 ${lease.owner} 占用`);
      // approval 单次许可:必落账再消费(§5.5 可审计)。waiting_approval 直接恢复
      // = 隐式批准,同样落账;无 grant 背景的 crashed/suspended 恢复不注入 allowGates。
      let allowGates = false;
      if (pendingGrant(r)) {
        allowGates = Boolean(consumePendingGrant(env, r));
      } else if (r.status === 'waiting_approval') {
        addGrant(env, r, { requirementId: r.approvalPending?.requirementId ?? 'attempt' });
        allowGates = Boolean(consumePendingGrant(env, r));
      }
      const routeFile = routeFilePath(r.projectDir);
      const runArgv = argv ?? buildRunArgv({ resume: true, sessionId: r.sessionId ?? r.runId });
      const runEnv = buildRunEnv({
        allowGates,
        runId,
        sessionId: r.sessionId ?? r.runId,
        agentRouteFile: existsSync(routeFile) ? routeFile : null,
      });
      const result = spawnAttempt({ runId, command, argv: runArgv, cwd: r.projectDir, env: runEnv, allowGates });
      appendAttempt(env, r, { pid: result.child.pid });
      setRunStatus(env, r, 'running');
      children.set(runId, { child: result.child, startedAt: Date.now() });
      attachChildHandlers({ env, children, log, runId, result, attempt: r.attempts.at(-1).attempt });
      log?.info(`runs.resume ${runId} allowGates=${allowGates}`);
      return { runId, pid: result.child.pid, status: 'running', allowGates };
    },

    cancel(runId) {
      const r = record(runId);
      const current = children.get(runId);
      if (childAlive(current?.child)) {
        current.child.kill();
        endAttempt(env, r, { exitCode: 'SIGTERM' });
      }
      setRunStatus(env, r, 'cancelled');
      children.delete(runId);
      log?.info(`runs.cancel ${runId}`);
      return { runId, status: 'cancelled' };
    },

    // 崩溃检测:心跳缺失(仅状态轮询)由 GUI 侧按 CRASH_PROBE_MS 驱动;
    // 此处提供显式标记供 service/watchdog 使用。
    markCrashed(runId) {
      const r = record(runId);
      if (r.status === 'running') setRunStatus(env, r, 'crashed');
      children.delete(runId);
      return { runId, status: 'crashed' };
    },

    poll,
    close() {
      for (const runId of [...children.keys()]) {
        try { renewLease(env, record(runId)); } catch { /* 记录可能已删 */ }
      }
    },
  };
  return domain;
}
