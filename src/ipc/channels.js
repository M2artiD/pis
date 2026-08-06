// IPC channel contract shared by Electron main and the stdio daemon.
// Validation lives here so a renderer cannot reach a service method with an
// unexpected shape or an unbounded string.
const MAX_PAYLOAD_BYTES = 256 * 1024;
const SAFE_NAME = /^[A-Za-z0-9._-]{1,128}$/;
const SAFE_SEGMENT = /^[A-Za-z0-9_-][A-Za-z0-9._-]{0,255}$/;

function safeRouteTarget(value) {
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

const CHANNELS = new Set(Object.values(CH));

export class IpcError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'IpcError';
    this.code = code;
  }
}

function plainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
}

function keysOnly(value, allowed, label) {
  if (!plainObject(value)) throw new IpcError('BAD_PAYLOAD', `${label} must be an object`);
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) throw new IpcError('BAD_PAYLOAD', `${label}.${key} is not allowed`);
  }
}

function stringField(value, label, { required = false, max = 4096 } = {}) {
  if (value === undefined && !required) return;
  if (typeof value !== 'string' || !value.trim() || value.length > max || /[\u0000-\u001f\u007f]/.test(value)) {
    throw new IpcError('BAD_PAYLOAD', `${label} must be a bounded string`);
  }
}

function nameField(value, label, { required = false } = {}) {
  if (value === undefined && !required) return;
  if (typeof value !== 'string' || !SAFE_NAME.test(value)) throw new IpcError('BAD_PAYLOAD', `${label} is invalid`);
}

function routeMap(value) {
  if (!plainObject(value) || Object.keys(value).length > 5) throw new IpcError('BAD_PAYLOAD', 'routes must be an object with at most five entries');
  for (const [agent, model] of Object.entries(value)) {
    if (!['planner', 'worker', 'scout', 'reviewer', 'verifier'].includes(agent)) throw new IpcError('BAD_PAYLOAD', `unknown Agent route: ${agent}`);
    if (!safeRouteTarget(model)) throw new IpcError('BAD_PAYLOAD', `invalid route target for ${agent}`);
  }
}

export function validatePayload(channel, payload = {}) {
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
        if (payload.opts.appType !== undefined && !['claude', 'codex'].includes(payload.opts.appType)) throw new IpcError('BAD_PAYLOAD', 'opts.appType is invalid');
        stringField(payload.opts.dbPath, 'opts.dbPath', { max: 4096 });
        if (payload.opts.dryRun !== undefined && typeof payload.opts.dryRun !== 'boolean') throw new IpcError('BAD_PAYLOAD', 'opts.dryRun must be boolean');
      }
      break;
    case CH.PROVIDERS_ACTIVATE:
      keysOnly(payload, new Set(['name', 'noDefault']), channel);
      nameField(payload.name, 'name', { required: true });
      if (payload.noDefault !== undefined && typeof payload.noDefault !== 'boolean') throw new IpcError('BAD_PAYLOAD', 'noDefault must be boolean');
      break;
    case CH.PROVIDERS_STACK_SET:
      keysOnly(payload, new Set(['names', 'default']), channel);
      if (!Array.isArray(payload.names) || payload.names.length < 1 || payload.names.length > 64) throw new IpcError('BAD_PAYLOAD', 'names must be a bounded non-empty array');
      payload.names.forEach((name) => nameField(name, 'names[]', { required: true }));
      nameField(payload.default, 'default');
      break;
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
        if (payload.opts.net !== undefined && typeof payload.opts.net !== 'boolean') throw new IpcError('BAD_PAYLOAD', 'opts.net must be boolean');
      }
      break;
    case CH.DIAGNOSTICS_LOGS:
      keysOnly(payload, new Set(['lines']), channel);
      if (payload.lines !== undefined && (!Number.isInteger(payload.lines) || payload.lines < 1 || payload.lines > 1000)) throw new IpcError('BAD_PAYLOAD', 'lines must be an integer from 1 to 1000');
      break;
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

export function validateFrame(frame) {
  if (!plainObject(frame)) throw new IpcError('BAD_FRAME', 'frame must be an object');
  for (const key of Object.keys(frame)) {
    if (!['id', 'requestId', 'channel', 'payload'].includes(key)) throw new IpcError('BAD_FRAME', `frame.${key} is not allowed`);
  }
  const requestId = frame.requestId ?? frame.id;
  if ((typeof requestId !== 'string' && !Number.isSafeInteger(requestId)) || (typeof requestId === 'string' && !/^[A-Za-z0-9._:-]{1,128}$/.test(requestId))) {
    throw new IpcError('BAD_FRAME', 'requestId is required');
  }
  if (frame.id !== undefined && frame.requestId !== undefined && String(frame.id) !== String(frame.requestId)) throw new IpcError('BAD_FRAME', 'id and requestId disagree');
  if (typeof frame.channel !== 'string' || !CHANNELS.has(frame.channel)) throw new IpcError('UNKNOWN_CHANNEL', `unknown channel: ${String(frame.channel)}`);
  if (frame.payload === null) throw new IpcError('BAD_PAYLOAD', 'payload must be an object');
  validatePayload(frame.channel, frame.payload ?? {});
  return { requestId, channel: frame.channel, payload: frame.payload ?? {} };
}

export function dispatch(service, channel, payload = {}) {
  if (!service || typeof service !== 'object' || !service.providers || !service.runs) throw new IpcError('INTERNAL', 'invalid service boundary');
  validatePayload(channel, payload);
  const p = payload;
  switch (channel) {
    case CH.PROVIDERS_LIST: return service.providers.list();
    case CH.PROVIDERS_IMPORT: return service.providers.importCcSwitch(p.opts ?? {});
    case CH.PROVIDERS_ACTIVATE: return service.providers.use(p.name, { setDefault: p.noDefault ? false : true });
    case CH.PROVIDERS_DEACTIVATE: return service.providers.off();
    case CH.PROVIDERS_STACK_GET: return service.providers.getStack();
    case CH.PROVIDERS_STACK_SET: return service.providers.setStack(p.names, { defaultName: p.default });
    case CH.PROVIDERS_PROBE: return service.providers.ping(p.name);
    case CH.PROVIDERS_RESTORE: return service.providers.restore();
    case CH.ROUTES_LIST: return service.routes.list(p.projectDir);
    case CH.ROUTES_PREVIEW: return service.routes.preview(p.projectDir, p.routes ?? {});
    case CH.ROUTES_APPLY: return service.routes.apply(p.projectDir, p.routes ?? {});
    case CH.RUNS_START: return service.runs.start({ projectDir: p.projectDir });
    case CH.RUNS_PAUSE: return service.runs.pause(p.runId);
    case CH.RUNS_RESUME: return service.runs.resume(p.runId);
    case CH.RUNS_CANCEL: return service.runs.cancel(p.runId);
    case CH.RUNS_LIST: return { runs: service.runs.list() };
    case CH.RUNS_DETAIL:
    case CH.RUNS_ATTACH: return service.runs.detail(p.runId);
    case CH.EVIDENCE_INFO: return service.session.info(p.projectDir);
    case CH.EVIDENCE_VERDICT: return service.session.info(p.projectDir).verdict;
    case CH.EVIDENCE_REQUIREMENTS: return service.session.info(p.projectDir).manifest?.completion?.requirements ?? [];
    case CH.EVIDENCE_ARTIFACTS: return service.session.info(p.projectDir).evidence;
    case CH.APPROVAL_LIST: {
      const runs = service.runs.list();
      return { pending: runs.filter((r) => r.status === 'waiting_approval') };
    }
    case CH.APPROVAL_DECIDE:
      return p.approve === false
        ? service.runs.reject(p.runId, p.reason)
        : service.runs.approve(p.runId, { requirementId: p.requirementId });
    case CH.APPROVAL_HISTORY: return { history: service.runs.approvalHistory(p.runId) };
    case CH.SETTINGS_GET: return service.settings();
    case CH.SETTINGS_PATHS: return service.paths();
    case CH.SETTINGS_BACKUPS_OPEN: return service.backups();
    case CH.DIAGNOSTICS_DOCTOR: return service.providers.doctor(p.opts ?? {});
    case CH.DIAGNOSTICS_PI_DETECT: return service.runs.detectPi();
    case CH.DIAGNOSTICS_LOGS: return service.log.tail(p.lines ?? 200);
    default: throw new IpcError('UNKNOWN_CHANNEL', `unknown channel: ${channel}`);
  }
}
