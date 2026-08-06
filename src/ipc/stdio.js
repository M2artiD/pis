// JSONL transport for the headless service. The same validated dispatch is
// used by Electron main; stdio never exposes provider secrets.
import { dispatch, IpcError, validateFrame } from './channels.js';

const LINE_CAP = 4 * 1024 * 1024;
const MAX_IN_FLIGHT = 8;
const OUTPUT_BUFFER_CAP = 4 * 1024 * 1024;

function badFrame(message) {
  return { ok: false, error: { code: 'BAD_FRAME', message } };
}

export async function handleFrame(service, frame) {
  let request;
  try {
    request = validateFrame(frame);
    const result = await dispatch(service, request.channel, request.payload);
    return {
      ...(frame.id !== undefined ? { id: frame.id } : {}),
      requestId: request.requestId,
      channel: request.channel,
      ok: true,
      result,
    };
  } catch (e) {
    const code = e instanceof IpcError ? e.code : 'INTERNAL';
    const message = e instanceof IpcError ? e.message : String(e?.message ?? e);
    return {
      ...(frame?.id !== undefined ? { id: frame.id } : {}),
      ...(frame?.requestId !== undefined ? { requestId: frame.requestId } : {}),
      ...(typeof frame?.channel === 'string' ? { channel: frame.channel } : {}),
      ok: false,
      error: { code, message },
    };
  }
}

async function parseLine(service, line) {
  if (Buffer.byteLength(line) > LINE_CAP) return badFrame('frame too large');
  let frame;
  try { frame = JSON.parse(line); } catch { return badFrame('invalid JSON'); }
  return handleFrame(service, frame);
}

export function serveStdio(service, { input = process.stdin, output = process.stdout } = {}) {
  let buffered = Buffer.alloc(0);
  let dropping = false;
  let accepting = true;
  let closed = false;
  let draining = false;
  let inFlight = 0;
  let outputBlocked = false;
  const queue = [];

  const onOutputError = () => { /* EPIPE: client disconnected */ };
  const onOutputDrain = () => { outputBlocked = false; };
  output.on?.('error', onOutputError);
  output.on?.('drain', onOutputDrain);
  const send = (obj) => {
    if (closed || outputBlocked) return false;
    let line;
    try { line = `${JSON.stringify(obj)}\n`; } catch {
      line = `${JSON.stringify({ ok: false, error: { code: 'INTERNAL', message: 'response serialization failed' } })}\n`;
    }
    if (Buffer.byteLength(line) > LINE_CAP) {
      line = `${JSON.stringify({ ok: false, error: { code: 'INTERNAL', message: 'response too large' } })}\n`;
    }
    const pending = Number(output.writableLength ?? 0);
    if (pending + Buffer.byteLength(line) > OUTPUT_BUFFER_CAP) {
      outputBlocked = true;
      return false;
    }
    try {
      if (output.write(line) === false) outputBlocked = true;
      return true;
    } catch {
      outputBlocked = true;
      return false;
    }
  };

  const drain = async () => {
    if (draining) return;
    draining = true;
    while (!closed && queue.length) {
      const line = queue.shift();
      inFlight += 1;
      try { send(await parseLine(service, line)); } finally { inFlight -= 1; }
    }
    draining = false;
  };

  const enqueue = (line) => {
    if (closed || !accepting || outputBlocked) return;
    if (inFlight + queue.length >= MAX_IN_FLIGHT) {
      send({ ok: false, error: { code: 'BUSY', message: 'too many in-flight frames' } });
      return;
    }
    queue.push(line);
    void drain();
  };

  const onData = (chunk) => {
    if (closed || !accepting) return;
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    let start = 0;
    while (start < bytes.length) {
      const end = bytes.indexOf(0x0a, start);
      if (dropping) {
        if (end < 0) return;
        dropping = false;
        buffered = Buffer.alloc(0);
        send(badFrame('frame too large'));
        start = end + 1;
        continue;
      }
      if (end < 0) {
        const segment = bytes.subarray(start);
        if (buffered.length + segment.length > LINE_CAP) {
          buffered = Buffer.alloc(0);
          dropping = true;
        } else buffered = Buffer.concat([buffered, segment]);
        return;
      }
      const segment = bytes.subarray(start, end);
      start = end + 1;
      if (buffered.length + segment.length > LINE_CAP) {
        buffered = Buffer.alloc(0);
        send(badFrame('frame too large'));
        continue;
      }
      const line = Buffer.concat([buffered, segment]);
      buffered = Buffer.alloc(0);
      enqueue(line.toString('utf8'));
    }
  };

  const onEnd = () => {
    if (closed) return;
    accepting = false;
    input.off?.('data', onData);
    input.off?.('end', onEnd);
    if (dropping || buffered.length) send(badFrame('incomplete frame'));
    buffered = Buffer.alloc(0);
    dropping = false;
  };

  input.on?.('data', onData);
  input.on?.('end', onEnd);

  return {
    close() {
      closed = true;
      accepting = false;
      input.off?.('data', onData);
      input.off?.('end', onEnd);
      output.off?.('error', onOutputError);
      output.off?.('drain', onOutputDrain);
      input.pause?.();
      queue.length = 0;
      buffered = Buffer.alloc(0);
    },
    async handleLine(line) {
      return JSON.stringify(await parseLine(service, line));
    },
  };
}
