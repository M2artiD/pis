// IPC channel contract shared by Electron main and the stdio daemon.
// Validation lives here so a renderer cannot reach a service method with an
// unexpected shape or an unbounded string.
const MAX_PAYLOAD_BYTES = 256 * 1024;
const SAFE_NAME = /^[A-Za-z0-9._-]{1,128}$/;
const SAFE_SEGMENT = /^[A-Za-z0-9_-][A-Za-z0-9._-]{0,255}$/;

const ROUTE_AGENTS = ['planner', 'worker', 'scout', 'reviewer', 'verifier', 'triton-expert'];

type AnyRecord = Record<string, unknown>;
type FieldOptions = { required?: boolean; max?: number };
type ProvidersImportOpts = { appType?: 'claude' | 'codex'; dbPath?: string; dryRun?: boolean };
type DiagnosticsDoctorOpts = { net?: boolean };
type RouteOverride = Record<string, string>;

export type IpcRequestId = number | string;
export type IpcFrame = { requestId: IpcRequestId; channel: string; payload: AnyRecord };

type ServiceShape = {
  providers: {
    list: () => unknown;
    importCcSwitch: (opts: ProvidersImportOpts) => unknown;
    use: (name: string | undefined, options: { setDefault: boolean }) => unknown;
    off: () => unknown;
    getStack: () => unknown;
    setStack: (names: string[], options: { defaultName?: string }) => unknown;
    ping: (name: string | undefined) => unknown;
    restore: () => unknown;
    doctor: (opts: DiagnosticsDoctorOpts) => unknown;
  };
  runs: {
    start: (options: { projectDir: string }) => unknown;
    pause: (runId: string) => unknown;
    resume: (runId: string) => unknown;
    cancel: (runId: string) => unknown;
    list: () => Array<{ status: string }>;
    detail: (runId: string) => unknown;
    reject: (runId: string, reason: string | undefined) => unknown;
    approve: (runId: string, options: { requirementId?: string }) => unknown;
    approvalHistory: (runId: string) => unknown;
    detectPi: () => unknown;
  };
  routes: {
    list: (projectDir: string) => unknown;
    preview: (projectDir: string, routes: RouteOverride) => unknown;
    apply: (projectDir: string, routes: RouteOverride) => unknown;
  };
  session: { info: (projectDir: string) => { verdict?: unknown; manifest?: { completion?: { requirements?: unknown[] } }; evidence?: unknown } };
  log: { tail: (lines: number) => unknown };
  settings: () => unknown;
  paths: () => unknown;
  backups: () => unknown;
};

type DispatchPayload = {
  opts?: unknown;
  name?: string;
  noDefault?: boolean;
  names?: string[];
  default?: string;
  projectDir?: string;
  routes?: RouteOverride;
  runId?: string;
  approve?: boolean;
  reason?: string;
  requirementId?: string;
  lines?: number;
};

/**
 * @param {unknown} value
 * @returns {boolean}
 */
function safeRouteTarget(value: unknown): boolean {
  if (typeof value !== 'string') return false;
  const parts = value.trim().split('/');
  return parts.length === 2 && SAFE_SEGMENT.test(parts[0]) && SAFE_SEGMENT.test(parts[1]);
}

export const CH = Object.freeze({
  PROVIDERS_LIST: 'providers.list',
  PROVIDERS_IMPORT: 'providers.import',
  PROVIDERS_ACTIVATE: 'providers.activate',
  PROVIDERS_DEACTIVATE: 'providers.deactivate',
  PROVIDERS_STACK_GET: 'providers.stack.get',
  PROVIDERS_STACK_SET: 'providers.stack.set',
  PROVIDERS_PROBE: 'providers.probe',
  PROVIDERS_RESTORE: 'providers.restore',
  ROUTES_LIST: 'routes.list',
  ROUTES_PREVIEW: 'routes.preview',
  ROUTES_APPLY: 'routes.apply',
  RUNS_START: 'runs.start',
  RUNS_PAUSE: 'runs.pause',
  RUNS_RESUME: 'runs.resume',
  RUNS_CANCEL: 'runs.cancel',
  RUNS_LIST: 'runs.list',
  RUNS_DETAIL: 'runs.detail',
  RUNS_ATTACH: 'runs.attach',
  EVIDENCE_INFO: 'evidence.info',
  EVIDENCE_VERDICT: 'evidence.verdict',
  EVIDENCE_REQUIREMENTS: 'evidence.requirements',
  EVIDENCE_ARTIFACTS: 'evidence.artifacts',
  APPROVAL_LIST: 'approval.list',
  APPROVAL_DECIDE: 'approval.decide',
  APPROVAL_HISTORY: 'approval.history',
  SETTINGS_GET: 'settings.get',
  SETTINGS_PATHS: 'settings.paths',
  SETTINGS_BACKUPS_OPEN: 'settings.backups.open',
  DIAGNOSTICS_DOCTOR: 'diagnostics.doctor',
  DIAGNOSTICS_LOGS: 'diagnostics.logs',
  DIAGNOSTICS_PI_DETECT: 'diagnostics.pi.detect',
});

/** @type {Set<string>} */
const CHANNELS: ReadonlySet<string> = new Set(Object.values(CH));

export class IpcError extends Error {
  code: string;

  /**
   * @param {string} code
   * @param {string} message
   */
  constructor(code: string, message: string) {
    super(message);
    this.name = 'IpcError';
    this.code = code;
  }
}

/**
 * @param {unknown} value
 * @returns {value is Record<string, unknown>}
 */
function plainObject(value: unknown): value is AnyRecord {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
}

/**
 * @param {unknown} value
 * @param {Set<string>} allowed
 * @param {string} label
 */
function keysOnly(value: unknown, allowed: ReadonlySet<string>, label: string): asserts value is AnyRecord {
  if (!plainObject(value)) throw new IpcError('BAD_PAYLOAD', `${label} must be an object`);
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) throw new IpcError('BAD_PAYLOAD', `${label}.${key} is not allowed`);
  }
}

/**
 * @param {unknown} value
 * @param {string} label
 * @param {{ required?: boolean; max?: number }} [options]
 */
function stringField(value: unknown, label: string, options: FieldOptions = {}) {
  const { required = false, max = 4096 } = options;
  if (value === undefined && !required) return;
  if (typeof value !== 'string' || !value.trim() || value.length > max || /[\u0000-\u001f\u007f]/.test(value)) {
    throw new IpcError('BAD_PAYLOAD', `${label} must be a bounded string`);
  }
}

/**
 * @param {unknown} value
 * @param {string} label
 * @param {{ required?: boolean }} [options]
 */
function nameField(value: unknown, label: string, options: Pick<FieldOptions, 'required'> = {}) {
  const { required = false } = options;
  if (value === undefined && !required) return;
  if (typeof value !== 'string' || !SAFE_NAME.test(value)) throw new IpcError('BAD_PAYLOAD', `${label} is invalid`);
}

/**
 * @param {unknown} value
 */
function routeMap(value: unknown) {
  if (!plainObject(value) || Object.keys(value).length > 6) throw new IpcError('BAD_PAYLOAD', 'routes must be an object with at most six entries');
  for (const [agent, model] of Object.entries(value)) {
    if (!ROUTE_AGENTS.includes(agent)) throw new IpcError('BAD_PAYLOAD', `unknown Agent route: ${agent}`);
    if (!safeRouteTarget(model)) throw new IpcError('BAD_PAYLOAD', `invalid route target for ${agent}`);
  }
}

/**
 * @param {string} channel
 * @param {Record<string, unknown>} [payload]
 * @returns {Record<string, unknown>}
 */
export function validatePayload(channel: string, payload: AnyRecord = {}): AnyRecord {
  if (!plainObject(payload)) throw new IpcError('BAD_PAYLOAD', 'payload must be an object');
  switch (channel) {
    case CH.PROVIDERS_LIST:
    case CH.PROVIDERS_DEACTIVATE:
    case CH.PROVIDERS_STACK_GET:
    case CH.RUNS_LIST:
    case CH.APPROVAL_LIST:
    case CH.SETTINGS_GET:
    case CH.SETTINGS_PATHS:
    case CH.SETTINGS_BACKUPS_OPEN:
      keysOnly(payload, new Set(), channel);
      break;
    case CH.PROVIDERS_IMPORT:
      keysOnly(payload, new Set(['opts']), channel);
      if (payload.opts !== undefined) {
        keysOnly(payload.opts, new Set(['appType', 'dbPath', 'dryRun']), `${channel}.opts`);
        const opts = payload.opts as ProvidersImportOpts;
        if (opts.appType !== undefined && !['claude', 'codex'].includes(opts.appType)) throw new IpcError('BAD_PAYLOAD', 'opts.appType is invalid');
        stringField(opts.dbPath, 'opts.dbPath', { max: 4096 });
        if (opts.dryRun !== undefined && typeof opts.dryRun !== 'boolean') throw new IpcError('BAD_PAYLOAD', 'opts.dryRun must be boolean');
      }
      break;
    case CH.PROVIDERS_ACTIVATE:
      keysOnly(payload, new Set(['name', 'noDefault']), channel);
      nameField(payload.name, 'name', { required: true });
      if (payload.noDefault !== undefined && typeof payload.noDefault !== 'boolean') throw new IpcError('BAD_PAYLOAD', 'noDefault must be boolean');
      break;
    case CH.PROVIDERS_STACK_SET: {
      keysOnly(payload, new Set(['names', 'default']), channel);
      const names = payload.names;
      if (!Array.isArray(names) || names.length < 1 || names.length > 64) throw new IpcError('BAD_PAYLOAD', 'names must be a bounded non-empty array');
      names.forEach((name) => nameField(name, 'names[]', { required: true }));
      nameField(payload.default, 'default');
      break;
    }
    case CH.PROVIDERS_PROBE:
      keysOnly(payload, new Set(['name']), channel);
      nameField(payload.name, 'name');
      break;
    case CH.PROVIDERS_RESTORE:
      keysOnly(payload, new Set(), channel);
      break;
    case CH.ROUTES_LIST:
      keysOnly(payload, new Set(['projectDir']), channel);
      stringField(payload.projectDir, 'projectDir', { required: true, max: 4096 });
      break;
    case CH.ROUTES_PREVIEW:
    case CH.ROUTES_APPLY:
      keysOnly(payload, new Set(['projectDir', 'routes']), channel);
      stringField(payload.projectDir, 'projectDir', { required: true, max: 4096 });
      routeMap(payload.routes ?? {});
      break;
    case CH.RUNS_START:
      keysOnly(payload, new Set(['projectDir']), channel);
      stringField(payload.projectDir, 'projectDir', { required: true, max: 4096 });
      break;
    case CH.RUNS_PAUSE:
    case CH.RUNS_CANCEL:
    case CH.RUNS_DETAIL:
    case CH.RUNS_ATTACH:
    case CH.APPROVAL_HISTORY:
      keysOnly(payload, new Set(['runId']), channel);
      nameField(payload.runId, 'runId', { required: true });
      break;
    case CH.RUNS_RESUME:
      keysOnly(payload, new Set(['runId']), channel);
      nameField(payload.runId, 'runId', { required: true });
      break;
    case CH.EVIDENCE_INFO:
    case CH.EVIDENCE_VERDICT:
    case CH.EVIDENCE_REQUIREMENTS:
    case CH.EVIDENCE_ARTIFACTS:
      keysOnly(payload, new Set(['projectDir']), channel);
      stringField(payload.projectDir, 'projectDir', { required: true, max: 4096 });
      break;
    case CH.APPROVAL_DECIDE:
      keysOnly(payload, new Set(['runId', 'approve', 'reason', 'requirementId']), channel);
      nameField(payload.runId, 'runId', { required: true });
      if (typeof payload.approve !== 'boolean') throw new IpcError('BAD_PAYLOAD', 'approve must be boolean');
      stringField(payload.reason, 'reason', { max: 500 });
      nameField(payload.requirementId, 'requirementId');
      break;
    case CH.DIAGNOSTICS_DOCTOR:
      keysOnly(payload, new Set(['opts']), channel);
      if (payload.opts !== undefined) {
        keysOnly(payload.opts, new Set(['net']), `${channel}.opts`);
        const opts = payload.opts as DiagnosticsDoctorOpts;
        if (opts.net !== undefined && typeof opts.net !== 'boolean') throw new IpcError('BAD_PAYLOAD', 'opts.net must be boolean');
      }
      break;
    case CH.DIAGNOSTICS_LOGS: {
      keysOnly(payload, new Set(['lines']), channel);
      const lines = payload.lines as number | undefined;
      if (lines !== undefined && (!Number.isInteger(lines) || lines < 1 || lines > 1000)) throw new IpcError('BAD_PAYLOAD', 'lines must be an integer from 1 to 1000');
      break;
    }
    case CH.DIAGNOSTICS_PI_DETECT:
      keysOnly(payload, new Set(), channel);
      break;
    default:
      throw new IpcError('UNKNOWN_CHANNEL', `unknown channel: ${channel}`);
  }
  const bytes = Buffer.byteLength(JSON.stringify(payload));
  if (bytes > MAX_PAYLOAD_BYTES) throw new IpcError('BAD_PAYLOAD', 'payload too large');
  return payload;
}

/**
 * @param {unknown} frame
 * @returns {{ requestId: number | string; channel: string; payload: Record<string, unknown> }}
 */
export function validateFrame(frame: unknown): IpcFrame {
  if (!plainObject(frame)) throw new IpcError('BAD_FRAME', 'frame must be an object');
  const f = frame as AnyRecord & { id?: IpcRequestId; requestId?: IpcRequestId; channel?: unknown; payload?: unknown };
  for (const key of Object.keys(f)) {
    if (!['id', 'requestId', 'channel', 'payload'].includes(key)) throw new IpcError('BAD_FRAME', `frame.${key} is not allowed`);
  }
  const requestId = f.requestId ?? f.id;
  if ((typeof requestId !== 'string' && !Number.isSafeInteger(requestId)) || (typeof requestId === 'string' && !/^[A-Za-z0-9._:-]{1,128}$/.test(requestId))) {
    throw new IpcError('BAD_FRAME', 'requestId is required');
  }
  if (f.id !== undefined && f.requestId !== undefined && String(f.id) !== String(f.requestId)) throw new IpcError('BAD_FRAME', 'id and requestId disagree');
  if (typeof f.channel !== 'string' || !CHANNELS.has(f.channel)) throw new IpcError('UNKNOWN_CHANNEL', `unknown channel: ${String(f.channel)}`);
  if (f.payload === null) throw new IpcError('BAD_PAYLOAD', 'payload must be an object');
  validatePayload(f.channel, (f.payload ?? {}) as AnyRecord);
  return {
    requestId: requestId as IpcRequestId,
    channel: f.channel,
    payload: (f.payload ?? {}) as AnyRecord,
  };
}

/**
 * 服务边界的静态镜像;dispatch 只经此访问 service,各通道载荷均已由
 * validatePayload 校验,故这里按通道将 payload 收窄为已校验形状。
 * @typedef {{
 *   providers: {
 *     list: () => unknown;
 *     importCcSwitch: (opts: import('../contracts.d.ts').ProvidersImportOpts) => unknown;
 *     use: (name: string | undefined, options: { setDefault: boolean }) => unknown;
 *     off: () => unknown;
 *     getStack: () => unknown;
 *     setStack: (names: string[], options: { defaultName?: string }) => unknown;
 *     ping: (name: string | undefined) => unknown;
 *     restore: () => unknown;
 *     doctor: (opts: import('../contracts.d.ts').DiagnosticsDoctorOpts) => unknown;
 *   };
 *   runs: {
 *     start: (options: { projectDir: string }) => unknown;
 *     pause: (runId: string) => unknown;
 *     resume: (runId: string) => unknown;
 *     cancel: (runId: string) => unknown;
 *     list: () => Array<{ status: string }>;
 *     detail: (runId: string) => unknown;
 *     reject: (runId: string, reason: string | undefined) => unknown;
 *     approve: (runId: string, options: { requirementId?: string }) => unknown;
 *     approvalHistory: (runId: string) => unknown;
 *     detectPi: () => unknown;
 *   };
 *   routes: {
 *     list: (projectDir: string) => unknown;
 *     preview: (projectDir: string, routes: import('../contracts.d.ts').RouteOverride) => unknown;
 *     apply: (projectDir: string, routes: import('../contracts.d.ts').RouteOverride) => unknown;
 *   };
 *   session: {
 *     info: (projectDir: string) => import('../contracts.d.ts').SessionInfo;
 *   };
 *   log: {
 *     tail: (lines: number) => unknown;
 *   };
 *   settings: () => unknown;
 *   paths: () => unknown;
 *   backups: () => unknown;
 * }} ServiceShape
 */

/**
 * validatePayload 已按通道校验通过后的载荷形状;字段均为可选,仅表"已校验存在性"。
 * @typedef {{
 *   opts?: unknown;
 *   name?: string;
 *   noDefault?: boolean;
 *   names?: string[];
 *   default?: string;
 *   projectDir?: string;
 *   routes?: import('../contracts.d.ts').RouteOverride;
 *   runId?: string;
 *   approve?: boolean;
 *   reason?: string;
 *   requirementId?: string;
 *   lines?: number;
 * }} DispatchPayload
 */

/**
 * @param {ServiceShape} service
 * @param {string} channel
 * @param {Record<string, unknown>} [payload]
 */
export function dispatch(service: ServiceShape, channel: string, payload: AnyRecord = {}): unknown {
  if (!service || typeof service !== 'object' || !service.providers || !service.runs) throw new IpcError('INTERNAL', 'invalid service boundary');
  validatePayload(channel, payload);
  const p = payload as DispatchPayload;
  switch (channel) {
    case CH.PROVIDERS_LIST: return service.providers.list();
    case CH.PROVIDERS_IMPORT: return service.providers.importCcSwitch((p.opts ?? {}) as ProvidersImportOpts);
    case CH.PROVIDERS_ACTIVATE: return service.providers.use(p.name, { setDefault: p.noDefault ? false : true });
    case CH.PROVIDERS_DEACTIVATE: return service.providers.off();
    case CH.PROVIDERS_STACK_GET: return service.providers.getStack();
    case CH.PROVIDERS_STACK_SET: return service.providers.setStack(p.names!, { defaultName: p.default });
    case CH.PROVIDERS_PROBE: return service.providers.ping(p.name);
    case CH.PROVIDERS_RESTORE: return service.providers.restore();
    case CH.ROUTES_LIST: return service.routes.list(p.projectDir!);
    case CH.ROUTES_PREVIEW: return service.routes.preview(p.projectDir!, p.routes ?? {});
    case CH.ROUTES_APPLY: return service.routes.apply(p.projectDir!, p.routes ?? {});
    case CH.RUNS_START: return service.runs.start({ projectDir: p.projectDir! });
    case CH.RUNS_PAUSE: return service.runs.pause(p.runId!);
    case CH.RUNS_RESUME: return service.runs.resume(p.runId!);
    case CH.RUNS_CANCEL: return service.runs.cancel(p.runId!);
    case CH.RUNS_LIST: return { runs: service.runs.list() };
    case CH.RUNS_DETAIL:
    case CH.RUNS_ATTACH: return service.runs.detail(p.runId!);
    case CH.EVIDENCE_INFO: return service.session.info(p.projectDir!);
    case CH.EVIDENCE_VERDICT: return service.session.info(p.projectDir!).verdict;
    case CH.EVIDENCE_REQUIREMENTS: return service.session.info(p.projectDir!).manifest?.completion?.requirements ?? [];
    case CH.EVIDENCE_ARTIFACTS: return service.session.info(p.projectDir!).evidence;
    case CH.APPROVAL_LIST: {
      const runs = service.runs.list();
      return { pending: runs.filter((r: { status: string }) => r.status === 'waiting_approval') };
    }
    case CH.APPROVAL_DECIDE:
      return p.approve === false
        ? service.runs.reject(p.runId!, p.reason)
        : service.runs.approve(p.runId!, { requirementId: p.requirementId });
    case CH.APPROVAL_HISTORY: return { history: service.runs.approvalHistory(p.runId!) };
    case CH.SETTINGS_GET: return service.settings();
    case CH.SETTINGS_PATHS: return service.paths();
    case CH.SETTINGS_BACKUPS_OPEN: return service.backups();
    case CH.DIAGNOSTICS_DOCTOR: return service.providers.doctor((p.opts ?? {}) as DiagnosticsDoctorOpts);
    case CH.DIAGNOSTICS_PI_DETECT: return service.runs.detectPi();
    case CH.DIAGNOSTICS_LOGS: return service.log.tail(p.lines ?? 200);
    default: throw new IpcError('UNKNOWN_CHANNEL', `unknown channel: ${channel}`);
  }
}
