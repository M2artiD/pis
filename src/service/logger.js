// sanitized 日志:任何经 logger 的文本先过 redact() 再落盘/输出,调用方无豁免。
// 双层保障(NFR-1.2):显示层用 maskValue(长度掩码,CLI 同源),自由文本/日志层
// 用 redact(模式识别)。日志管线不落明文 key:模式集未覆盖的裸 token 属显示层
// 场景,不在日志管线承诺内。
import { redact } from './redact.js';
import { closeSync, constants, existsSync, fstatSync, lstatSync, mkdirSync, openSync, readSync, renameSync, rmSync, statSync, writeSync } from 'node:fs';
import { join } from 'node:path';

const LEVELS = { debug: 0, info: 1, warn: 2, error: 3 };
const MAX_LOG_FILE_BYTES = 8 * 1024 * 1024;
const MAX_LOG_READ_BYTES = 1 * 1024 * 1024;
const MAX_LOG_LINE_BYTES = 64 * 1024;
const MAX_LOG_INPUT_BYTES = 16 * 1024;
const KEEP_ROTATED_LOGS = 3;

function capUtf8(value, maxBytes) {
  let output = String(value);
  if (Buffer.byteLength(output, 'utf8') <= maxBytes) return output;
  output = output.slice(0, maxBytes);
  while (Buffer.byteLength(output, 'utf8') > maxBytes) output = output.slice(0, -1);
  return `${output}\n[truncated]`;
}

function rotate(file) {
  try {
    const link = lstatSync(file);
    if (!link.isFile() || link.isSymbolicLink() || statSync(file).size <= MAX_LOG_FILE_BYTES) return;
    rmSync(`${file}.${KEEP_ROTATED_LOGS}`, { force: true });
    for (let index = KEEP_ROTATED_LOGS - 1; index >= 1; index--) {
      const oldPath = `${file}.${index}`;
      if (existsSync(oldPath)) renameSync(oldPath, `${file}.${index + 1}`);
    }
    renameSync(file, `${file}.1`);
  } catch {
    // A diagnostic log must never break the service; leave the existing file in place.
  }
}

function readTail(file) {
  let fd = null;
  try {
    const link = lstatSync(file);
    if (!link.isFile() || link.isSymbolicLink()) return '';
    fd = openSync(file, 'r');
    const size = fstatSync(fd).size;
    const start = Math.max(0, size - MAX_LOG_READ_BYTES);
    const buffer = Buffer.alloc(size - start);
    let offset = 0;
    while (offset < buffer.length) {
      const count = readSync(fd, buffer, offset, buffer.length - offset, start + offset);
      if (count === 0) break;
      offset += count;
    }
    return buffer.subarray(0, offset).toString('utf8');
  } catch {
    return '';
  } finally {
    if (fd !== null) closeSync(fd);
  }
}

function appendLine(file, line) {
  const noFollow = (constants.O_NOFOLLOW ?? 0);
  const flags = constants.O_WRONLY | constants.O_APPEND | constants.O_CREAT | noFollow;
  let fd = null;
  try {
    const link = lstatSync(file);
    if (link.isSymbolicLink() || !link.isFile()) throw new Error('log file is not regular');
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error;
  }
  try {
    fd = openSync(file, flags, 0o600);
    if (!fstatSync(fd).isFile()) throw new Error('log file is not regular');
    writeSync(fd, line, null, 'utf8');
  } finally {
    if (fd !== null) closeSync(fd);
  }
}

/**
 * @param {{ level?: keyof typeof LEVELS; dir?: string | null; stream?: NodeJS.WritableStream | null }} [options]
 */
export function createLogger({ level = 'info', dir = null, stream = process.stderr } = {}) {
  const threshold = LEVELS[level] ?? LEVELS.info;
  let file = null;
  if (dir) {
    mkdirSync(dir, { recursive: true });
    file = join(dir, 'pis-service.log');
  }
  const emit = (lvl, message) => {
    if (LEVELS[lvl] < threshold) return;
    const line = capUtf8(`[${new Date().toISOString()}] [${lvl}] ${redact(capUtf8(message, MAX_LOG_INPUT_BYTES))}`, MAX_LOG_LINE_BYTES);
    if (file) {
      rotate(file);
      try { appendLine(file, line + '\n'); } catch { /* diagnostics must not break the service */ }
    }
    if (stream) stream.write(line + '\n');
  };
  return {
    debug: (m) => emit('debug', m),
    info: (m) => emit('info', m),
    warn: (m) => emit('warn', m),
    error: (m) => emit('error', m),
    log: (m) => emit('info', m),
    redact,
    file,
    // 读已落盘日志尾部(落盘前已 redact,读回安全);GUI diagnostics 用
    tail(n = 200) {
      if (!file || !existsSync(file)) return { file, lines: [] };
      const lines = readTail(file).split('\n').filter(Boolean).slice(-Math.min(Math.max(Number(n) || 200, 1), 1000));
      return { file, lines };
    },
  };
}
