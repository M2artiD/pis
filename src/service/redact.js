// 模式识别脱敏(service 层通用)。
// 与 `.agent/pi-workflow/extensions/workflow-utils.ts` 的 redact() 保持同一模式集;
// pis 与 pi-workflow 是独立仓库,无法直接 import 对端模块,故本地镜像并互相验证。
import { maskSecret } from '../mask.js';

/**
 * @param {unknown} value
 * @returns {string}
 */
export function redact(value) {
  return String(value)
    .replace(/(sk-[A-Za-z0-9_-]{6})[A-Za-z0-9_-]+/g, '$1...[redacted]')
    .replace(/(Bearer\s+)[^\s"']+/gi, '$1[redacted]')
    .replace(/([A-Z0-9_]*(?:KEY|TOKEN|SECRET|PASSWORD)[A-Z0-9_]*\s*[=:]\s*)[^\s"']+/gi, '$1[redacted]')
    .replace(/([?&](?:key|token|secret|password|api_key)=)[^&\s]+/gi, '$1[redacted]')
    .replace(/(AKIA)[0-9A-Z]{16}/g, '$1[redacted]')
    .replace(/(eyJ)[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, '$1...[redacted]')
    .replace(/(gh[pousr]_)[A-Za-z0-9]+/g, '$1[redacted]')
    .replace(/(github_pat_)[A-Za-z0-9_]+/g, '$1[redacted]')
    .replace(/(xox[baprs]-)[A-Za-z0-9-]+/g, '$1[redacted]')
    .replace(/\b[0-9a-fA-F]{40}\b/g, '[sha1-redacted]');
}

// 已知敏感值:长度掩码(CLI 同源)
/**
 * @param {unknown} value
 * @returns {string}
 */
export function maskValue(value) {
  return maskSecret(String(value));
}
