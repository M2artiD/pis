// Canonical contract types for the pis core domains (Stage 12 Wave 2).
// Shapes are derived from runtime code in src/ — keep in sync with:
//   src/store.js, src/service/providers.js, src/harness/runs/run-record.js,
//   src/harness/session/index.js, src/service/routes.js, src/ipc/channels.ts.
// Runtime validation stays authoritative (channels.validatePayload etc.);
// these types are the static mirror for checkJs and future .ts migration.

export type RunStatus =
  | 'running'
  | 'suspended'
  | 'cancelled'
  | 'crashed'
  | 'failed'
  | 'waiting_approval';

export type DerivedRunStatus = RunStatus | 'DONE' | 'blocked';

export interface RunAttempt {
  attempt: number;
  pid: number | null;
  startedAt: string;
  endedAt: string | null;
  exitCode: number | string | null;
  crash: { at: string; message: string } | null;
}

// 对外视图省略 pid(内部进程标识),细节视图可用。
export type RunAttemptView = Omit<RunAttempt, 'pid'>;

export interface RunLease {
  owner: string;
  attachedAt: string;
  heartbeatAt: string;
}

export interface RunGrant {
  requirementId: string;
  scope: 'once';
  ts: string;
  consumed: boolean;
  consumedAt?: string;
}

export type RunApprovalAction =
  | { action: 'approve'; requirementId: string; scope: 'once'; ts: string }
  | { action: 'reject'; reason: string; ts: string };

export interface RunApprovalPending {
  source: string;
  at: string;
}

export interface RunRecord {
  runId: string;
  projectDir: string;
  manifestSha256: string | null;
  sessionId: string;
  status: DerivedRunStatus;
  createdAt: string;
  updatedAt: string;
  attempts: RunAttempt[];
  lease: RunLease | null;
  grants: RunGrant[];
  approvalHistory: RunApprovalAction[];
  approvalPending: RunApprovalPending | null;
  failReason: string | null;
}

export interface RunPoll {
  runId: string;
  status: DerivedRunStatus;
  projectDir: string;
  stateStatus: string | null;
  attempts: Array<RunAttemptView & { pidExists: boolean }>;
  approvalPending: RunApprovalPending | null;
  failReason: string | null;
}

export interface RunListItem {
  runId: string;
  projectDir: string;
  status: DerivedRunStatus;
  createdAt: string;
  updatedAt: string;
}

export interface RunDetail {
  runId: string;
  projectDir: string;
  status: DerivedRunStatus;
  createdAt: string;
  manifestSha256: string | null;
  sessionId: string | null;
  attempts: RunAttemptView[];
  grants: RunGrant[];
  approvalHistory: RunApprovalAction[];
  approvalPending: RunApprovalPending | null;
  failReason: string | null;
  state: { status: string; runId: string | null } | null;
  completion: { verdict: string; runId: string | null } | null;
  completionFailed: { verdict: string; runId: string | null } | null;
}

export interface ModelMetadata {
  reasoning?: boolean;
  input?: Array<'text' | 'image'>;
  contextWindow?: number;
  maxTokens?: number;
}

export interface ProviderProfile {
  name: string;
  api: 'anthropic-messages' | 'openai-completions' | 'openai-responses';
  baseUrl: string;
  apiKey: string;
  models: string[];
  defaultModel: string;
  modelMetadata?: Record<string, ModelMetadata>;
  source: string;
  createdAt: string;
}

export interface MaskedProfile {
  name: string;
  api: string;
  baseUrl: string;
  key: { masked: string; kind: 'env' | 'literal' };
  models: string[];
  defaultModel: string;
  active: boolean;
  managed: boolean;
  source: string;
  modelMetadata?: Record<string, ModelMetadata>;
}

export interface ModelEntry extends ModelMetadata {
  id: string;
  contextWindow?: number;
}

export interface ProviderEntry {
  baseUrl: string;
  api: ProviderProfile['api'];
  apiKey: string;
  models: ModelEntry[];
}

export interface ProfileStore {
  managedProviders: string[];
  active: string | null;
}

export type RouteAgent =
  | 'planner'
  | 'worker'
  | 'scout'
  | 'reviewer'
  | 'verifier'
  | 'triton-expert';

export type RouteOverride = Partial<Record<RouteAgent, string>>;

export interface RouteTargetInfo {
  target: string | null;
  provider: string | null;
  model: string | null;
  exists: boolean;
  capabilities: { reasoning?: boolean; input?: Array<'text' | 'image'>; source?: string | null };
  warning: string | null;
}

export interface RouteRow {
  name: string;
  description: string;
  tools: string[];
  filePath: string;
  defaultModel: string | null;
  overrideModel: string | null;
  effectiveModel: string | null;
  target: RouteTargetInfo;
  match: 'available' | 'warning';
}

export interface RouteView {
  projectDir: string;
  routeFile: string;
  routes: RouteOverride;
  agents: RouteRow[];
  warnings: string[];
}

export interface Verdict {
  verdict: 'PASS' | 'FAIL';
  runId?: string;
}

export interface CompletionRequirement {
  [key: string]: unknown;
}

export interface ManifestInfo {
  schemaVersion: number | null;
  completion: { requirements?: CompletionRequirement[] } | null;
  warnings: string[];
}

export interface EvidenceSummary {
  files: string[];
  fileCount: number;
  recordCount: number;
  firstTs: string | null;
  lastTs: string | null;
  byEvent: Record<string, number>;
  tools: Record<string, number>;
}

export interface HeartbeatInfo {
  path: string;
  ageMs: number;
  mtime: string;
}

export interface SessionInfo {
  projectDir: string;
  runId: string | null;
  manifest: ManifestInfo | null;
  evidence: EvidenceSummary | null;
  heartbeat: HeartbeatInfo | null;
  verdict: Verdict | null;
  failedVerdict: Verdict | null;
}

export interface ApprovalDecision {
  approve: boolean;
  reason?: string;
  requirementId?: string;
}

export interface IpcFrame {
  id?: number | string;
  requestId?: number | string;
  channel: string;
  payload?: Record<string, unknown> | null;
}

export interface ProvidersImportOpts {
  appType?: 'claude' | 'codex';
  dbPath?: string;
  dryRun?: boolean;
}

export interface DiagnosticsDoctorOpts {
  net?: boolean;
}

export interface StackSetPayload {
  names: string[];
  default?: string;
}

// IPC 载荷契约:与 src/ipc/channels.ts 的 validatePayload 保持同构;
// 运行时校验以 channels.ts 为准,此映射为静态镜像供其他模块消费。
export interface IpcPayloadByChannel {
  'providers.list': Record<string, never>;
  'providers.import': { opts?: ProvidersImportOpts };
  'providers.activate': { name?: string; noDefault?: boolean };
  'providers.deactivate': Record<string, never>;
  'providers.stack.get': Record<string, never>;
  'providers.stack.set': StackSetPayload;
  'providers.probe': { name?: string };
  'providers.restore': Record<string, never>;
  'routes.list': { projectDir: string };
  'routes.preview': { projectDir: string; routes: RouteOverride };
  'routes.apply': { projectDir: string; routes: RouteOverride };
  'runs.start': { projectDir: string };
  'runs.pause': { runId: string };
  'runs.resume': { runId: string };
  'runs.cancel': { runId: string };
  'runs.list': Record<string, never>;
  'runs.detail': { runId: string };
  'runs.attach': { runId: string };
  'evidence.info': { projectDir: string };
  'evidence.verdict': { projectDir: string };
  'evidence.requirements': { projectDir: string };
  'evidence.artifacts': { projectDir: string };
  'approval.list': Record<string, never>;
  'approval.decide': { runId: string; approve: boolean; reason?: string; requirementId?: string };
  'approval.history': { runId: string };
  'settings.get': Record<string, never>;
  'settings.paths': Record<string, never>;
  'settings.backups.open': Record<string, never>;
  'diagnostics.doctor': { opts?: DiagnosticsDoctorOpts };
  'diagnostics.logs': { lines?: number };
  'diagnostics.pi.detect': Record<string, never>;
}

export interface HomeFinding {
  scope: 'home' | 'store' | 'backups' | 'logs';
  path: string;
  kind: 'dir' | 'file';
  status: 'ok' | 'note' | 'risk' | 'fail';
  detail: string;
}
