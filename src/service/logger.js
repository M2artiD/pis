// sanitized 日志:任何经 logger 的文本先过 redact() 再落盘/输出,调用方无豁免。
// 双层保障(NFR-1.2):显示层用 maskValue(长度掩码,CLI 同源),自由文本/日志层
// 用 redact(模式识别)。日志管线不落明文 key:模式集未覆盖的裸 token 属显示层
// 场景,不在日志管线承诺内。
import { redact } from './redact.js';
import { mkdirSync, appendFileSync, existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const LEVELS = { debug: 0, info: 1, warn: 2, error: 3 };

export function createLogger({ level = 'info', dir = null, stream = process.stderr } = {}) {
  const threshold = LEVELS[level] ?? LEVELS.info;
  let file = null;
  if (dir) {
    mkdirSync(dir, { recursive: true });
    file = join(dir, 'pis-service.log');
  }
  const emit = (lvl, message) => {
    if (LEVELS[lvl] < threshold) return;
    const line = `[${new Date().toISOString()}] [${lvl}] ${redact(message)}`;
    if (file) appendFileSync(file, line + '\n');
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
      const lines = readFileSync(file, 'utf8').split('\n').filter(Boolean).slice(-n);
      return { file, lines };
    },
  };
}
