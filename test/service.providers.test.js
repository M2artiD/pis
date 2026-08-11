import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';
import { createService } from '../src/service/index.ts';
import { createLogger } from '../src/service/logger.js';
import { redact, maskValue } from '../src/service/redact.js';
import { readJson } from '../src/jsonfile.js';
import { piModelsPath, piSettingsPath, pisStorePath, pisBackupDir } from '../src/paths.js';

function sandbox() {
  const root = mkdtempSync(join(tmpdir(), 'pis-svc-'));
  const env = {
    ...process.env,
    PIS_HOME: join(root, 'home'),
    PI_CODING_AGENT_DIR: join(root, 'agent'),
  };
  mkdirSync(env.PIS_HOME, { recursive: true });
  mkdirSync(env.PI_CODING_AGENT_DIR, { recursive: true });
  const quiet = createLogger({ level: 'error', stream: null });
  const service = createService({ env, logger: quiet });
  return { root, env, service, quiet };
}

function addFixture(svc, name = 'demo', api = 'anthropic') {
  return svc.providers.add({ name, api, baseUrl: 'https://example.invalid/base', apiKey: 'sk-test-secret-key-value-123456', models: ['claude-sonnet-5'] });
}

function backups(env) {
  const dir = pisBackupDir(env);
  try { return readdirSync(dir); } catch { return []; }
}

test('A06 list: 任何输出路径都不含明文 key', () => {
  const { service, env } = sandbox();
  addFixture(service);
  service.providers.use('demo');
  const out = service.providers.list();
  assert.equal(out.profiles.length, 1);
  const p = out.profiles[0];
  assert.equal(p.key.masked.includes('sk-test-secret-key-value-123456'), false);
  assert.equal(p.key.kind, 'literal');
  assert.equal(p.active, true);
  assert.equal(p.managed, true);
  assert.equal(JSON.stringify(out).includes('sk-test-secret-key-value-123456'), false);
  assert.equal(readJson(pisStorePath(env), {}).profiles.demo.apiKey, 'sk-test-secret-key-value-123456');
});

test('A06 use/setStack/off: 写 models.json + 备份 + settings 默认', () => {
  const { service, env } = sandbox();
  addFixture(service, 'a');
  addFixture(service, 'b');
  service.providers.use('a');
  const cur = service.providers.setStack(['a', 'b'], { defaultName: 'b' });
  assert.equal(cur.active, 'b');
  assert.deepEqual(cur.managedProviders, ['a', 'b']);
  const models = readJson(piModelsPath(env), {});
  assert.ok(models.providers.a && models.providers.b);
  const settings = readJson(piSettingsPath(env), {});
  assert.equal(settings.defaultProvider, 'b');
  assert.ok(backups(env).length >= 2, 'use/setStack 每次写前都备份');
  const off = service.providers.off();
  assert.deepEqual(off.managedProviders, []);
  assert.equal(readJson(piModelsPath(env), {}).providers?.a, undefined);
});

test('A06 所有权保护:active/mounted 禁止 rm/rename/modify', () => {
  const { service } = sandbox();
  addFixture(service, 'a');
  addFixture(service, 'b');
  service.providers.setStack(['a'], { defaultName: 'a' });
  assert.throws(() => service.providers.remove('a'), /当前激活|已挂载/);
  assert.throws(() => service.providers.rename('a', 'a2'), /当前激活|已挂载/);
  assert.throws(() => service.providers.modify('a', { baseUrl: 'https://x.invalid' }), /当前激活|已挂载/);
  service.providers.off();
  assert.doesNotThrow(() => service.providers.remove('b'));
});

test('A06 add 校验:重复/坏 url/OpenAI 缺模型', () => {
  const { service } = sandbox();
  addFixture(service, 'a');
  assert.throws(() => addFixture(service, 'a'), /已存在/);
  assert.throws(() => service.providers.add({ name: 'bad', api: 'anthropic', baseUrl: 'not-a-url', apiKey: 'x'.repeat(20), models: ['m'] }), /http/);
  assert.throws(() => service.providers.add({ name: 'oa', api: 'openai', baseUrl: 'https://x.invalid/v1', apiKey: 'x'.repeat(20), models: [] }), /至少一个/);
});

test('A06 metadata:挂载项立即热重载 stack,重载后掩码仍在', () => {
  const { service, env } = sandbox();
  addFixture(service, 'a');
  addFixture(service, 'b');
  service.providers.setStack(['a', 'b'], { defaultName: 'a' });
  const p = service.providers.metadata('a', { 'claude-sonnet-5': { reasoning: true, input: ['text', 'image'] } });
  assert.equal(p.modelMetadata['claude-sonnet-5'].reasoning, true);
  const models = readJson(piModelsPath(env), {});
  assert.equal(models.providers.a.models[0].reasoning, true);
  assert.equal(JSON.stringify(p).includes('sk-test-secret-key-value-123456'), false);
});

test('A06 current:缺落盘 provider 报 missing', () => {
  const { service, env } = sandbox();
  addFixture(service, 'a');
  service.providers.use('a');
  writeFileSync(piModelsPath(env), JSON.stringify({ providers: {} }));
  const cur = service.providers.current();
  assert.deepEqual(cur.missing, ['a']);
});

test('A06 importCcSwitch:dry-run 不写 store;中文名 ccs-N 兜底;跨类型 -oai 保护', async () => {
  const { service, env } = sandbox();
  const dbPath = join(env.PIS_HOME, 'cc-switch.db');
  const { DatabaseSync } = await import('node:sqlite');
  const db = new DatabaseSync(dbPath);
  db.exec('CREATE TABLE providers (name TEXT, settings_config TEXT, app_type TEXT, is_current INTEGER, sort_index INTEGER);');
  const claude = { env: { ANTHROPIC_BASE_URL: 'https://claude.invalid', ANTHROPIC_AUTH_TOKEN: 'sk-c-1234567890abcdef', ANTHROPIC_MODEL: 'claude-sonnet-5' } };
  const codex = { auth: { OPENAI_API_KEY: 'sk-o-2222222222222222' }, config: 'base_url = "https://codex.invalid/v1"\nmodel = "gpt-5.6-sol"\nwire_api = "responses"' };
  db.prepare('INSERT INTO providers VALUES (?,?,?,?,?)').run('中文字段', JSON.stringify(claude), 'claude', 1, 0);
  db.prepare('INSERT INTO providers VALUES (?,?,?,?,?)').run('docs', JSON.stringify(claude), 'claude', 0, 1);
  db.prepare('INSERT INTO providers VALUES (?,?,?,?,?)').run('docs', JSON.stringify(codex), 'codex', 0, 2);
  db.close();

  const dry = await service.providers.importCcSwitch({ appType: 'claude', dbPath, dryRun: true });
  assert.equal(dry.imported.length, 2);
  assert.equal(JSON.stringify(dry).includes('sk-c-1234567890abcdef'), false, 'import preview must be masked');
  assert.equal(dry.imported.every((entry) => entry.apiKey === undefined), true);
  assert.equal(readJson(pisStorePath(env), {}).profiles?.docs, undefined, 'dry-run 不写 store');

  const imported1 = await service.providers.importCcSwitch({ appType: 'claude', dbPath });
  assert.equal(imported1.skipped.length, 0);
  assert.equal(imported1.imported.length, 2);
  assert.equal(JSON.stringify(imported1).includes('sk-c-1234567890abcdef'), false, 'import result must be masked');
  assert.equal(imported1.imported.every((entry) => entry.apiKey === undefined), true);
  assert.ok(readJson(pisStorePath(env), {}).profiles['ccs-1'], '中文名 → ccs-N 兜底');

  const imported2 = await service.providers.importCcSwitch({ appType: 'codex', dbPath });
  assert.ok(readJson(pisStorePath(env), {}).profiles['docs-oai'], 'codex 撞 claude 同名 → -oai 后缀');
});

test('A06 restore:正常恢复成功;损坏备份不污染 live', () => {
  const { service, env } = sandbox();
  addFixture(service, 'a');
  addFixture(service, 'b');
  writeFileSync(piModelsPath(env), '{}');
  service.providers.setStack(['a', 'b'], { defaultName: 'a' });
  service.providers.setStack(['a', 'b'], { defaultName: 'a' });
  writeFileSync(piModelsPath(env), JSON.stringify({ providers: { foreign: {} } }));
  const r = service.providers.restore();
  assert.equal(r.backup.startsWith('models.json'), true);
  const models = readJson(piModelsPath(env), {});
  assert.ok(models.providers.a && models.providers.b, 'restore 恢复托管 stack');
  assert.equal(r.active, 'a');
  const snapshot = readFileSync(piModelsPath(env), 'utf8');
  const dir = pisBackupDir(env);
  const latest = backups(env).filter((f) => f.startsWith('models.json') && !f.endsWith('.meta.json')).sort().pop();
  assert.ok(latest, '存在 models.json 备份');
  writeFileSync(join(dir, latest), '{ broken json');
  writeFileSync(join(dir, latest + '.meta.json'), 'not-json');
  assert.throws(() => service.providers.restore(), /损坏/);
  assert.equal(readFileSync(piModelsPath(env), 'utf8'), snapshot, '失败不污染 live');
});

test('A06 doctor:结构化检查 + net ping 本地服务', async () => {
  const { service } = sandbox();
  const server = createServer((_req, res) => { res.writeHead(204); res.end(); });
  try {
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = server.address().port;
    service.providers.add({ name: 'a', api: 'anthropic', baseUrl: `http://127.0.0.1:${port}`, apiKey: 'sk-x'.repeat(10), models: ['claude-sonnet-5'] });
    service.providers.use('a');
    const doc = await service.providers.doctor({ net: true });
    assert.ok(Array.isArray(doc.checks));
    const net = doc.checks.find((c) => c.id === 'net');
    assert.ok(net, 'net 检查存在');
    assert.equal(net.pass, true, `net 检查应通过:${JSON.stringify(net)}`);
  } finally {
    server.close();
  }
});

test('A05 facade:createService 组合根可用且版本来自 package.json', () => {
  const { service } = sandbox();
  assert.equal(typeof service.providers.list, 'function');
  assert.match(String(service.version), /^\d+\.\d+\.\d+/);
  assert.equal(typeof service.log.info, 'function');
});

test('A05 logger:任何文本先 redact 再落盘', () => {
  const root = mkdtempSync(join(tmpdir(), 'pis-log-'));
  const logger = createLogger({ level: 'info', dir: root });
  const secret = ['sk-', 'abcdefghijklmnopqrstuvwxyz123456'].join('');
  const jwt = 'eyJhbGciOiJIb3d5eSI.eyJzdWIiOiIxMjMifQ.signature12345';
  logger.info(`token=${secret} auth=${jwt} url=${'https://x.invalid/api?key=' + 'ABCDEFGHIJKLMNOP'}`);
  const content = readFileSync(join(root, 'pis-service.log'), 'utf8');
  assert.equal(content.includes(secret), false);
  assert.equal(content.includes('eyJhbGci'), false);
  assert.equal(content.includes('[redacted]'), true);
});

test('A05 logger:文件轮转且 tail 不读取无限历史', () => {
  const root = mkdtempSync(join(tmpdir(), 'pis-log-rotate-'));
  const logger = createLogger({ level: 'info', dir: root, stream: null });
  writeFileSync(join(root, 'pis-service.log'), 'x'.repeat(9 * 1024 * 1024));
  logger.info('rotation trigger');
  const files = readdirSync(root).filter((name) => name.startsWith('pis-service.log'));
  assert.ok(files.includes('pis-service.log.1'));
  assert.ok(files.length <= 4);
  assert.ok(statSync(join(root, 'pis-service.log')).size <= 8 * 1024 * 1024);
  assert.ok(logger.tail(1000).lines.length <= 1000);
});

test('A05 redact:模式集与 pi-workflow workflow-utils 对齐', () => {
  assert.equal(redact('sk-abc123Zz_#-XyW'), 'sk-abc123...[redacted]#-XyW');
  const awsFixture = ['AKIA', 'ABCDEFGHIJKLMNOP'].join('');
  assert.equal(redact(awsFixture), 'AKIA[redacted]');
  assert.equal(redact('eyJfoo.eyJbar.baz'), 'eyJ...[redacted]');
  const ghpFixture = ['ghp_', 'VErYlOnGreAKIaNtOkEnAbCdEf'].join('');
  const githubPatFixture = ['github_pat_', 'abc123XYZ___ghi789jklm'].join('');
  assert.equal(redact(ghpFixture), 'ghp_[redacted]');
  assert.equal(redact(githubPatFixture), 'github_pat_[redacted]');
  const slackFixture = ['xoxb', '12345678', 'abcdefghijklmnop'].join('-');
  assert.equal(redact(slackFixture), 'xoxb-[redacted]');
  assert.equal(redact('0123456789abcdef0123456789abcdef01234567'), '[sha1-redacted]');
  assert.equal(maskValue('0123456789abcdef0123456789abcdef01234567'), '0123****567');
});
