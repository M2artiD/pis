// 连通性探测:HEAD 请求;任何 HTTP 状态码都视为"网络可达"(反代常对 / 返回 404/405)
const MAX_PING_URL_BYTES = 2048;
export async function pingUrl(url, timeoutMs = 5000) {
  const start = Date.now();
  try {
    const parsed = new URL(String(url));
    if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password
      || Buffer.byteLength(parsed.toString(), 'utf8') > MAX_PING_URL_BYTES) {
      throw new Error('invalid ping URL');
    }
    // Do not follow a provider-controlled redirect into a second network target.
    const res = await fetch(parsed, { method: 'HEAD', redirect: 'manual', signal: AbortSignal.timeout(timeoutMs) });
    return { ok: true, status: res.status, ms: Date.now() - start };
  } catch (e) {
    return { ok: false, error: e?.cause?.code ?? e?.name ?? String(e), ms: Date.now() - start };
  }
}
