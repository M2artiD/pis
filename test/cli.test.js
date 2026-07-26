import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const BIN = fileURLToPath(new URL('../bin/pis.js', import.meta.url));
const KEY = 'sk-testtesttest1234';

function run(args, env) {
  const r = spawnSync(process.execPath, [BIN, ...args], {
    env: { ...process.env, ...env }, encoding: 'utf8',
  });
  return { code: r.status, out: r.stdout + r.stderr };
}

function freshEnv() {
  const d = mkdtempSync(join(tmpdir(), 'pis-cli-'));
  return { PIS_HOME: join(d, '.pis'), PI_CODING_AGENT_DIR: join(d, 'agent') };
}

test('无参数 + 非 TTY:打印帮助并退出 1(不进入交互)', () => {
  const r = run([], freshEnv());
  assert.equal(r.code, 1);
  assert.match(r.out, /用法/);
});

test('help 与未知命令', () => {
  const env = freshEnv();
  const help = run(['help'], env);
  assert.equal(help.code, 0);
  assert.match(help.out, /用法/);
  assert.equal(run(['nope'], env).code, 1);
});

test('add → ls → use → current → off → rm 全链路', () => {
  const env = freshEnv();
  const add = run(['add', 'MyRelay', '--url', 'https://r.example.com', '--key', KEY, '--models', 'claude-sonnet-5'], env);
  assert.equal(add.code, 0, add.out);
  assert.ok(!add.out.includes(KEY), 'key 不得出现在输出中');

  const ls = run(['ls'], env);
  assert.match(ls.out, /myrelay/);
  assert.ok(!ls.out.includes(KEY));

  const use = run(['use', 'myrelay'], env);
  assert.equal(use.code, 0, use.out);
  const models = JSON.parse(readFileSync(join(env.PI_CODING_AGENT_DIR, 'models.json'), 'utf8'));
  assert.equal(models.providers.myrelay.baseUrl, 'https://r.example.com');
  const settings = JSON.parse(readFileSync(join(env.PI_CODING_AGENT_DIR, 'settings.json'), 'utf8'));
  assert.equal(settings.defaultProvider, 'myrelay');

  assert.match(run(['current'], env).out, /myrelay/);

  assert.equal(run(['off'], env).code, 0);
  const after = JSON.parse(readFileSync(join(env.PI_CODING_AGENT_DIR, 'models.json'), 'utf8'));
  assert.equal(after.providers.myrelay, undefined);

  assert.equal(run(['rm', 'myrelay'], env).code, 0);
  assert.match(run(['ls'], env).out, /没有任何 profile/);
});

test('use 不存在的 profile → 报错退出 1', () => {
  const env = freshEnv();
  const r = run(['use', 'ghost'], env);
  assert.equal(r.code, 1);
  assert.match(r.out, /不存在/);
});

test('restore 恢复 models.json 并同步托管状态(off 可清掉恢复的条目)', () => {
  const env = freshEnv();
  run(['add', 'r1', '--url', 'https://a.example.com', '--key', KEY, '--models', 'm1'], env);
  run(['use', 'r1'], env); // 第一次写入(此前无文件,无备份)
  run(['add', 'r2', '--url', 'https://b.example.com', '--key', KEY, '--models', 'm2'], env);
  run(['use', 'r2'], env); // 备份了 r1 版本
  const restored = run(['restore'], env);
  assert.equal(restored.code, 0, restored.out);
  const models = JSON.parse(readFileSync(join(env.PI_CODING_AGENT_DIR, 'models.json'), 'utf8'));
  assert.ok(models.providers.r1, '应恢复到 r1 版本');
  // 所有权必须跟着恢复后的文件走(cc-switch #5757 状态失同步类问题)
  const cur = run(['current'], env);
  assert.equal(cur.code, 0, '恢复后 current 应确认已落盘:' + cur.out);
  assert.match(cur.out, /r1/);
  assert.equal(run(['off'], env).code, 0);
  const after = JSON.parse(readFileSync(join(env.PI_CODING_AGENT_DIR, 'models.json'), 'utf8'));
  assert.equal(after.providers.r1, undefined, 'off 必须能清掉恢复回来的托管条目,不留孤儿');
});

test('add/modify 的 baseUrl 尾斜杠规范化落库', () => {
  const env = freshEnv();
  run(['add', 'r1', KEY, 'https://a.example.com/', '--models', 'm1'], env);
  assert.match(run(['show', 'r1'], env).out, /"baseUrl": "https:\/\/a\.example\.com"/);
  run(['add', 'r2', KEY, 'https://b.example.com', '--models', 'm1'], env);
  run(['modify', 'r1', 'sk-newkeynewkey99', 'https://a2.example.com//'], env);
  assert.match(run(['show', 'r1'], env).out, /"baseUrl": "https:\/\/a2\.example\.com"/);
});

test('import-ccs:纯中文名供应商用 ccs-N 兜底导入而非跳过', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const { mkdirSync } = await import('node:fs');
  const env = freshEnv();
  mkdirSync(env.PIS_HOME, { recursive: true });
  const dbPath = join(env.PIS_HOME, 'cc.db');
  const db = new DatabaseSync(dbPath);
  db.exec('CREATE TABLE providers (id TEXT, app_type TEXT, name TEXT, settings_config TEXT, is_current BOOLEAN DEFAULT 0, sort_index INTEGER)');
  db.prepare('INSERT INTO providers (id, app_type, name, settings_config, is_current, sort_index) VALUES (?,?,?,?,?,?)')
    .run('1', 'claude', '星辰中转', JSON.stringify({ env: { ANTHROPIC_BASE_URL: 'https://star.example.com', ANTHROPIC_AUTH_TOKEN: 'sk-starstarstar1' } }), 0, 0);
  db.close();
  const r = run(['import-ccs', '--db', dbPath], env);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /ccs-1/, '应以 ccs-1 兜底命名导入:' + r.out);
  const ls = run(['ls'], env);
  assert.match(ls.out, /ccs-1/);
  assert.match(ls.out, /star\.example\.com/);
});

test('import-ccs --codex:导入 OpenAI 格式中转(responses 线协议)', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const { mkdirSync } = await import('node:fs');
  const env = freshEnv();
  mkdirSync(env.PIS_HOME, { recursive: true });
  const dbPath = join(env.PIS_HOME, 'cc.db');
  const db = new DatabaseSync(dbPath);
  db.exec('CREATE TABLE providers (id TEXT, app_type TEXT, name TEXT, settings_config TEXT, is_current BOOLEAN DEFAULT 0, sort_index INTEGER)');
  const toml = 'model = "gpt-5.6-luna"\n[model_providers.custom]\nwire_api = "responses"\nbase_url = "https://oai.example.com/v1"\n';
  db.prepare('INSERT INTO providers (id, app_type, name, settings_config, is_current, sort_index) VALUES (?,?,?,?,?,?)')
    .run('1', 'codex', 'OaiRelay', JSON.stringify({ auth: { OPENAI_API_KEY: 'sk-oai-relay-key01' }, config: toml }), 0, 0);
  db.close();
  const r = run(['import-ccs', '--codex', '--db', dbPath], env);
  assert.equal(r.code, 0, r.out);
  assert.ok(!r.out.includes('sk-oai-relay-key01'), 'key 脱敏');
  const show = run(['show', 'oairelay'], env);
  assert.match(show.out, /"api": "openai-responses"/);
  assert.match(show.out, /oai\.example\.com\/v1/);
  assert.match(show.out, /gpt-5\.6-luna/);
});

test('import-ccs --codex:与 claude 类同名时加 -oai 后缀,不覆盖既有配置', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const { mkdirSync } = await import('node:fs');
  const env = freshEnv();
  mkdirSync(env.PIS_HOME, { recursive: true });
  run(['add', 'dup', KEY, 'https://claude-relay.example.com', '--models', 'claude-sonnet-5'], env);
  const dbPath = join(env.PIS_HOME, 'cc.db');
  const db = new DatabaseSync(dbPath);
  db.exec('CREATE TABLE providers (id TEXT, app_type TEXT, name TEXT, settings_config TEXT, is_current BOOLEAN DEFAULT 0, sort_index INTEGER)');
  const toml = 'model = "gpt-5.6-luna"\n[model_providers.custom]\nwire_api = "responses"\nbase_url = "https://oai.example.com/v1"\n';
  db.prepare('INSERT INTO providers (id, app_type, name, settings_config, is_current, sort_index) VALUES (?,?,?,?,?,?)')
    .run('1', 'codex', 'dup', JSON.stringify({ auth: { OPENAI_API_KEY: 'sk-oai-relay-key01' }, config: toml }), 0, 0);
  db.close();
  const r = run(['import-ccs', '--codex', '--db', dbPath], env);
  assert.equal(r.code, 0, r.out);
  assert.match(run(['show', 'dup'], env).out, /claude-relay\.example\.com/, 'claude 类原配置必须原样保留');
  const oai = run(['show', 'dup-oai'], env);
  assert.match(oai.out, /"api": "openai-responses"/);
  assert.match(oai.out, /oai\.example\.com/);
});

test('import-ccs 遇到坏库/锁库给出可操作提示', async () => {
  const { writeFileSync, mkdirSync } = await import('node:fs');
  const env = freshEnv();
  mkdirSync(env.PIS_HOME, { recursive: true });
  const fake = join(env.PIS_HOME, 'fake.db');
  writeFileSync(fake, 'not a sqlite db');
  const r = run(['import-ccs', '--db', fake], env);
  assert.equal(r.code, 1);
  assert.match(r.out, /cc-switch 数据库失败/);
  assert.match(r.out, /锁库|副本/);
});

test('show 输出脱敏 key(ccs 星号风格)', () => {
  const env = freshEnv();
  run(['add', 'r1', '--url', 'https://a.example.com', '--key', KEY, '--models', 'm1'], env);
  const r = run(['show', 'r1'], env);
  assert.equal(r.code, 0);
  assert.ok(!r.out.includes(KEY));
  assert.match(r.out, /sk-t\*{4}234/);
});

test('ccs 式位置参数 add:pis add <name> <key> <url>', () => {
  const env = freshEnv();
  const r = run(['add', 'posrelay', KEY, 'https://pos.example.com', '--models', 'm1'], env);
  assert.equal(r.code, 0, r.out);
  assert.ok(!r.out.includes(KEY));
  const show = run(['show', 'posrelay'], env);
  assert.match(show.out, /https:\/\/pos\.example\.com/);
});

test('ccs 式别名:switch/sw 等价 use,status 等价 current', () => {
  const env = freshEnv();
  run(['add', 'r1', KEY, 'https://a.example.com', '--models', 'm1'], env);
  assert.equal(run(['switch', 'r1'], env).code, 0);
  assert.match(run(['status'], env).out, /r1/);
  assert.equal(run(['off'], env).code, 0);
  assert.equal(run(['sw', 'r1'], env).code, 0);
  assert.match(run(['current'], env).out, /r1/);
});

test('ccs 原理:激活中的配置禁止删除,提示先切换', () => {
  const env = freshEnv();
  run(['add', 'r1', KEY, 'https://a.example.com', '--models', 'm1'], env);
  run(['use', 'r1'], env);
  const r = run(['rm', 'r1'], env);
  assert.equal(r.code, 1);
  assert.match(r.out, /无法删除当前激活的配置/);
  assert.match(r.out, /先切换/);
  // 切走后可删
  run(['off'], env);
  assert.equal(run(['rm', 'r1'], env).code, 0);
});

test('rename/mv:改名;激活中的配置禁止改名', () => {
  const env = freshEnv();
  run(['add', 'old-name', KEY, 'https://a.example.com', '--models', 'm1'], env);
  assert.equal(run(['rename', 'old-name', 'new-name'], env).code, 0);
  assert.match(run(['ls'], env).out, /new-name/);
  run(['use', 'new-name'], env);
  const r = run(['mv', 'new-name', 'x2'], env);
  assert.equal(r.code, 1);
  assert.match(r.out, /先切换/);
});

test('modify:仅允许修改非激活配置(ccs 原理)', () => {
  const env = freshEnv();
  run(['add', 'r1', KEY, 'https://a.example.com', '--models', 'm1'], env);
  run(['add', 'r2', KEY, 'https://b.example.com', '--models', 'm1'], env);
  run(['use', 'r1'], env);
  const okMod = run(['modify', 'r2', 'sk-newkeynewkey99', 'https://b2.example.com'], env);
  assert.equal(okMod.code, 0, okMod.out);
  assert.match(run(['show', 'r2'], env).out, /https:\/\/b2\.example\.com/);
  const refuse = run(['modify', 'r1', 'sk-newkeynewkey99', 'https://a2.example.com'], env);
  assert.equal(refuse.code, 1);
  assert.match(refuse.out, /先切换/);
});

test('ping:可达 profile 退出 0,不可达退出 1', async () => {
  const { default: http } = await import('node:http');
  const { execFile } = await import('node:child_process');
  const { promisify } = await import('node:util');
  const pexec = promisify(execFile);
  // 注意:ping 必须用异步 spawn——spawnSync 会阻塞本进程事件循环,测试服务器将无法应答(死锁)
  const runAsync = async (args, env) => {
    try {
      const { stdout, stderr } = await pexec(process.execPath, [BIN, ...args], { env: { ...process.env, ...env }, encoding: 'utf8' });
      return { code: 0, out: stdout + stderr };
    } catch (e) {
      return { code: typeof e.code === 'number' ? e.code : 1, out: (e.stdout ?? '') + (e.stderr ?? '') };
    }
  };
  const srv = http.createServer((req, res) => { res.statusCode = 404; res.end(); });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const port = srv.address().port;
  try {
    const env = freshEnv();
    run(['add', 'up', KEY, `http://127.0.0.1:${port}`, '--models', 'm1'], env);
    run(['add', 'down', KEY, 'http://127.0.0.1:1', '--models', 'm1'], env);
    const okPing = await runAsync(['ping', 'up'], env);
    assert.equal(okPing.code, 0, okPing.out);
    assert.match(okPing.out, /HTTP 404/);
    const badPing = await runAsync(['ping', 'down'], env);
    assert.equal(badPing.code, 1);
    const all = await runAsync(['ping'], env);
    assert.equal(all.code, 1, '有任一不可达则整体退出 1');
    assert.match(all.out, /up/);
    assert.match(all.out, /down/);
  } finally { srv.close(); }
});

test('env:--out 写入合并且 stdout 不泄漏 key;无 --out 时输出 export 内容', async () => {
  const { writeFileSync, readFileSync } = await import('node:fs');
  const env = freshEnv();
  run(['add', 'r1', KEY, 'https://relay.example.com', '--models', 'm1'], env);
  const outPath = join(env.PIS_HOME, 'test.env');
  writeFileSync(outPath, 'KEEP_ME=1\nANTHROPIC_BASE_URL=https://old.example.com\n');
  const r = run(['env', 'r1', '--out', outPath], env);
  assert.equal(r.code, 0, r.out);
  assert.ok(!r.out.includes(KEY), '--out 模式 stdout 必须脱敏');
  const content = readFileSync(outPath, 'utf8');
  assert.match(content, /^KEEP_ME=1$/m);
  assert.match(content, /^ANTHROPIC_BASE_URL=https:\/\/relay\.example\.com$/m);
  assert.ok(content.includes(`ANTHROPIC_AUTH_TOKEN=${KEY}`));
  // 无 --out:stdout 即 env 内容(导出模式,含真实值)
  const p = run(['env', 'r1'], env);
  assert.equal(p.code, 0);
  assert.ok(p.out.includes(`ANTHROPIC_API_KEY=${KEY}`));
});

test('ls 输出 ccs 版式:当前配置/可用配置/✓(激活)/➤ 明细', () => {
  const env = freshEnv();
  run(['add', 'r1', KEY, 'https://a.example.com', '--models', 'm1'], env);
  run(['add', 'r2', KEY, 'https://b.example.com', '--models', 'm2'], env);
  run(['use', 'r1'], env);
  const r = run(['ls'], env);
  assert.match(r.out, /当前配置/);
  assert.match(r.out, /可用配置/);
  assert.match(r.out, /✓ r1.*(激活)/);
  assert.match(r.out, /• r2/);
  assert.match(r.out, /➤ Base URL: https:\/\/b\.example\.com/);
  assert.ok(!r.out.includes(KEY));
});
