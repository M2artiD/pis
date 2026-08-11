/**
 * @param {string} value
 * @returns {string}
 */
export function maskSecret(value) {
  if (typeof value !== 'string' || value.length === 0) return '(空)';
  if (value.startsWith('$') || value.startsWith('!')) return value;
  if (value.length < 12) return '***';
  return `${value.slice(0, 4)}****${value.slice(-3)}`; // ccs 风格星号掩码
}
