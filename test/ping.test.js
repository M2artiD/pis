import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { pingUrl } from '../src/ping.js';

test('pingUrl: redirects are not followed', async () => {
  let targetHits = 0;
  const srv = http.createServer((req, res) => {
    if (req.url === '/target') targetHits++;
    res.writeHead(req.url === '/target' ? 200 : 302, req.url === '/target' ? undefined : { location: '/target' });
    res.end();
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const port = srv.address().port;
  try {
    const r = await pingUrl(`http://127.0.0.1:${port}/redirect`);
    assert.equal(r.ok, true);
    assert.equal(r.status, 302);
    assert.equal(targetHits, 0);
  } finally { srv.close(); }
});

test('pingUrl: 本地服务可达(非 2xx 也算通,报 status 与耗时)', async () => {
  const srv = http.createServer((req, res) => { res.statusCode = 404; res.end(); });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const port = srv.address().port;
  try {
    const r = await pingUrl(`http://127.0.0.1:${port}`);
    assert.equal(r.ok, true);
    assert.equal(r.status, 404);
    assert.equal(typeof r.ms, 'number');
  } finally { srv.close(); }
});

test('pingUrl: 端口不通 → ok:false 带错误码', async () => {
  const r = await pingUrl('http://127.0.0.1:1', 1500);
  assert.equal(r.ok, false);
  assert.ok(r.error, '应有错误标识');
});
