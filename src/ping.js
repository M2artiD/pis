// 连通性探测:HEAD 请求;任何 HTTP 状态码都视为"网络可达"(反代常对 / 返回 404/405)
export async function pingUrl(url, timeoutMs = 5000) {
  const start = Date.now();
  try {
    const res = await fetch(url, { method: 'HEAD', signal: AbortSignal.timeout(timeoutMs) });
    return { ok: true, status: res.status, ms: Date.now() - start };
  } catch (e) {
    return { ok: false, error: e?.cause?.code ?? e?.name ?? String(e), ms: Date.now() - start };
  }
}
