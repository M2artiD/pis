import { Command } from 'commander';
import chalk from 'chalk';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { maskSecret } from './mask.js';
import { loadStore, saveStore, addProfile, removeProfile, renameProfile, normalizeBaseUrl, normalizeModelMetadata, isHttpUrl, slugify } from './store.js';
import { activateProfile, activateProfiles, deactivateAll } from './piconfig.js';
import { readJson, latestBackup, backupFile, replaceFileAtomic, writeTextAtomic } from './jsonfile.js';
import { piAgentDir, piModelsPath, piSettingsPath, pisBackupDir } from './paths.js';
import { mapClaudeRow, mapCodexRow, preferCurrentProviderRows, readCcSwitchProviders } from './ccswitch.js';
import { pingUrl } from './ping.js';
import { renderEnv, mergeEnv } from './envfile.js';
import { buildSafeEnv } from './harness/pi-client/index.js';
import { withPisLockAsync } from './lock.js';
import { inspectHome } from './homeguard.js';

const HELP = `pis — pi provider manager(面向 ccs 用户)

用法(命令与别名对齐 ccs):
  pis                           交互式菜单(上下键选反代)
  pis add <name> <apiKey> <baseUrl>        新增配置(ccs 同款位置参数)
      也支持 flags:--url --key [--api anthropic|openai|openai-responses]
                    [--models a,b] [--default-model m]
                    [--model-metadata <json|@file>] [--force]
      安全传 key:--key-stdin(管道第一行)或 --key-file <path>
                    (命令行参数传 key 会留在 shell 历史,已不建议)
  pis ls | list                 列出配置:当前配置 + 可用配置(✓ 激活 / • 未激活)
  pis use|switch|sw <name> [--no-default]  切换配置:写入 pi 的 models.json(+默认模型)
  pis stack <names...> [--default name]     同时挂载多个配置并选择默认项
  pis metadata <name> <json|@file>          更新逐模型能力;已挂载项立即安全重载
  pis off                       取消激活,移除 pis 托管的 provider
  pis current | status          显示当前激活状态
  pis show <name>               查看配置详情(key 脱敏)
  pis rm|delete|del <name>      删除配置(激活中的禁止删除,先切换)
  pis rename|mv <old> <new>     重命名(激活中的禁止,先切换)
  pis modify <name> [key] [url] 修改非激活配置的 key/url(位置参数兼容旧写法)
                    --url <url> --key-stdin|--key-file <path> 安全传参
  pis import-ccs [--codex] [--db path] [--dry-run]
                                从 cc-switch 导入供应商:默认 claude 类(Anthropic 格式),
                                --codex 导入 codex 类(OpenAI 格式,自动识别 responses/chat)
  pis restore                   用最近备份恢复 models.json
  pis ping [name]               测试反代连通性(全部或指定,带延迟)
  pis env <name> [--out .env | --reveal]
                                安全写入 .env;显式 --reveal 才在 stdout 显示真实值
  pis doctor [--net]            环境体检(只读)
  pis help | version

说明:pis 只管理自己创建的 provider 条目,不碰你手写的 models.json 内容;
每次写入前自动备份到 ~/.pis/backups/。models.json 在 pi 的 /model 打开时热重载。`;

const WIN = process.platform === 'win32';
const DEFAULT_ANTHROPIC_MODELS = 'claude-sonnet-5,claude-opus-4-8,claude-haiku-4-5-20251001';

function ok(msg) { console.log(chalk.green('√') + ' ' + msg); }
function info(msg) { console.log('  ' + msg); }

export function parseModelMetadataArg(value) {
  if (value === undefined) return undefined;
  const raw = String(value);
  let json = raw;
  let source = '--model-metadata';
  if (raw.startsWith('@')) {
    const path = raw.slice(1);
    if (!path) throw new Error('--model-metadata 的 @file 路径不能为空');
    source = `--model-metadata 文件 "${path}"`;
    try {
      json = readFileSync(path, 'utf8');
    } catch (error) {
      const detail = error?.code ? ` (${error.code})` : '';
      throw new Error(`无法读取 ${source}${detail}`);
    }
  }
  try {
    return JSON.parse(json.replace(/^\uFEFF/, ''));
  } catch {
    throw new Error(`${source} 必须包含有效 JSON`);
  }
}

function apiLabel(p) {
  if (p.api === 'anthropic-messages') return 'anthropic';
  return p.api === 'openai-responses' ? 'oai-resp' : 'openai';
}

export function fmtProfile(p, active) {
  const mark = active ? chalk.cyan('*') : ' ';
  const name = active ? chalk.cyan(p.name.padEnd(16)) : p.name.padEnd(16);
  return `${mark} ${name} ${apiLabel(p).padEnd(9)} ${p.baseUrl}  key=${maskSecret(p.apiKey)}  models=[${p.models.join(', ')}]`;
}

function resolveApiKey({ argvKey, keyStdin, keyFile, command }) {
  if (keyStdin && keyFile) throw new Error('--key-stdin 与 --key-file 不能同时使用');
  if (argvKey !== undefined && argvKey !== null && String(argvKey).length > 0) {
    console.error(chalk.yellow(`⚠ 警告:${command}:apiKey 经命令行参数传入,会留在 shell 历史/进程参数;建议改用 --key-stdin 或 --key-file`));
    return argvKey;
  }
  if (keyStdin) return readKeyLineFromStdin();
  if (keyFile) {
    const st = statSync(keyFile, { throwIfNoEntry: false });
    if (!st) throw new Error(`--key-file 不存在:${keyFile}`);
    if (!st.isFile()) throw new Error('--key-file 必须是普通文件');
    if (st.size > 8192) throw new Error('--key-file 内容超过 8KiB');
    const key = readFileSync(keyFile, 'utf8').trim();
    if (!key) throw new Error('--key-file 内容为空');
    return key;
  }
  return undefined;
}

const MAX_KEY_STDIN_BYTES = 64 * 1024;

function readKeyLineFromStdin() {
  let buf = Buffer.alloc(0);
  let truncated = false;
  const chunk = Buffer.alloc(4096);
  for (;;) {
    const n = readSync(0, chunk, 0, chunk.length, null);
    if (n <= 0) break;
    buf = Buffer.concat([buf, chunk.subarray(0, n)]);
    if (buf.includes(0x0a) || buf.includes(0x0d)) break;
    if (buf.length >= MAX_KEY_STDIN_BYTES) { truncated = true; break; }
  }
  const line = buf.toString('utf8').split(/\r?\n/, 1)[0] ?? '';
  const key = line.trim();
  if (truncated || !key) throw new Error('stdin 首行未读到合法 apiKey(限 ' + MAX_KEY_STDIN_BYTES + ' 字节)');
  return key;
}

export function cmdAdd(name, opts, env, posKey, posUrl) {
  const store = loadStore(env);
  const api = opts.api ?? 'anthropic';
  if (opts.models === undefined && api !== 'anthropic') {
    throw new Error('OpenAI profile 必须通过 --models 指定至少一个实际模型 id');
  }
  const profile = addProfile(store, {
    name, baseUrl: opts.url ?? posUrl,
    apiKey: resolveApiKey({ argvKey: posKey ?? opts.key, keyStdin: opts.keyStdin, keyFile: opts.keyFile, command: 'pis add' }), api,
    models: (opts.models ?? DEFAULT_ANTHROPIC_MODELS).split(',').map((s) => s.trim()),
    defaultModel: opts.defaultModel,
    modelMetadata: parseModelMetadataArg(opts.modelMetadata),
  }, { force: opts.force });
  saveStore(store, env);
  ok(`已保存 profile "${profile.name}"(key=${maskSecret(profile.apiKey)})`);
  if (profile.api !== 'anthropic-messages' && !/\/v\d+$/.test(profile.baseUrl)) {
    info('提示:多数 OpenAI 兼容网关的 baseUrl 需以 /v1 结尾(pi 会在其后拼接请求路径)。');
  }
  info(`激活:pis use ${profile.name}`);
  return 0;
}

export function cmdLs(env) {
  const store = loadStore(env);
  const names = Object.keys(store.profiles);
  if (names.length === 0) { console.log('(没有任何 profile,先 pis add 或 pis import-ccs)'); return 0; }
  console.log('🔄 当前配置:');
  if (store.active && store.profiles[store.active]) {
    console.log('  ' + chalk.green('✓') + ' ' + chalk.cyan(store.active) + ' ' + chalk.green('(激活)'));
  } else {
    console.log('  (未激活任何配置)');
  }
  console.log('');
  console.log('⚙️ 可用配置:');
  for (const n of names.sort()) {
    const p = store.profiles[n];
    const active = n === store.active;
    const mark = active ? chalk.green('✓') : '•';
    const tag = active ? ' ' + chalk.green('(激活)') : '';
    console.log(`  ${mark} ${active ? chalk.cyan(n) : n}${tag}`);
    console.log(`    ➤ Base URL: ${p.baseUrl}`);
    console.log(`    ➤ API Key:  ${maskSecret(p.apiKey)}`);
    console.log(`    ➤ API:      ${apiLabel(p)}`);
    console.log(`    ➤ Models:   ${p.models.join(', ')}`);
  }
  return 0;
}

export function cmdUse(name, opts, env) {
  const store = loadStore(env);
  const profile = store.profiles[name];
  if (!profile) throw new Error(`profile "${name ?? ''}" 不存在,pis ls 查看`);
  const setDefault = opts.default !== false;
  activateProfile(store, profile, { setDefault, env });
  saveStore(store, env);
  console.log(chalk.green('✅ 已切换到配置: ') + chalk.cyan(name));
  info(`写入:${piModelsPath(env)}`);
  info(`默认模型:${setDefault ? profile.defaultModel : '(未修改)'}`);
  info('ℹ️ 无需重启:pi 内 /model 热加载;新会话自动使用默认模型。');
  return 0;
}

export function cmdStack(names, opts, env) {
  const store = loadStore(env);
  const uniqueNames = [...new Set(names)];
  if (uniqueNames.length === 0) throw new Error('至少指定一个 profile');
  const profiles = uniqueNames.map((name) => {
    const profile = store.profiles[name];
    if (!profile) throw new Error(`profile "${name}" 不存在,pis ls 查看`);
    return profile;
  });
  const defaultName = opts.default ?? uniqueNames[0];
  if (!uniqueNames.includes(defaultName)) throw new Error(`默认 profile "${defaultName}" 必须包含在 stack 列表中`);
  activateProfiles(store, profiles, { defaultName, env });
  saveStore(store, env);
  ok(`已挂载 ${uniqueNames.length} 个配置:${uniqueNames.join(', ')}`);
  info(`默认配置:${defaultName}`);
  info(`写入:${piModelsPath(env)}`);
  return 0;
}

export function cmdMetadata(name, value, env) {
  const store = loadStore(env);
  const profile = store.profiles[name];
  if (!profile) throw new Error(`profile "${name ?? ''}" 不存在,pis ls 查看`);

  const next = structuredClone(store);
  next.profiles[name].modelMetadata = normalizeModelMetadata(parseModelMetadataArg(value), profile.models);

  if (store.managedProviders.includes(name)) {
    const mounted = store.managedProviders.map((mountedName) => {
      const mountedProfile = next.profiles[mountedName];
      if (!mountedProfile) throw new Error(`已挂载 profile "${mountedName}" 在 store 中缺失`);
      return mountedProfile;
    });
    activateProfiles(next, mounted, { defaultName: store.active ?? mounted[0].name, env });
  }

  saveStore(next, env);
  ok(`已更新 profile "${name}" 的模型能力${store.managedProviders.includes(name) ? ',并重载当前 stack' : ''}`);
  return 0;
}

export function cmdOff(env) {
  const store = loadStore(env);
  if (store.managedProviders.length === 0) { console.log('当前没有 pis 托管的 provider。'); return 0; }
  deactivateAll(store, { env });
  saveStore(store, env);
  ok('已移除全部 pis 托管 provider(备份在 ' + pisBackupDir(env) + ')');
  return 0;
}

export function cmdCurrent(env) {
  const store = loadStore(env);
  if (!store.active) { console.log('(未激活任何 profile)'); return 0; }
  const models = readJson(piModelsPath(env), {});
  const missing = store.managedProviders.filter((name) => !models.providers?.[name]);
  console.log(`当前默认:${store.active};已挂载:[${store.managedProviders.join(', ')}](models.json ${missing.length === 0 ? '已' : '未完整'}落盘)`);
  if (missing.length) info(`缺失:${missing.join(', ')}`);
  return missing.length === 0 ? 0 : 1;
}

export function cmdShow(name, env) {
  const store = loadStore(env);
  const p = store.profiles[name];
  if (!p) throw new Error(`profile "${name ?? ''}" 不存在`);
  console.log(JSON.stringify({ ...p, apiKey: maskSecret(p.apiKey) }, null, 2));
  return 0;
}

export function cmdRm(name, env) {
  const store = loadStore(env);
  if (store.active === name) {
    throw new Error(`无法删除当前激活的配置 '${name}',请先切换到其他配置(pis use <其他> 或 pis off)`);
  }
  if (store.managedProviders.includes(name)) {
    throw new Error(`无法删除已挂载的配置 '${name}',请先切换或 pis off`);
  }
  removeProfile(store, name);
  saveStore(store, env);
  ok(`已删除 profile "${name}"`);
  return 0;
}

export function cmdRename(oldName, newName, env) {
  const store = loadStore(env);
  if (store.active === oldName) {
    throw new Error(`无法重命名当前激活的配置 '${oldName}',请先切换(pis use <其他> 或 pis off)`);
  }
  if (store.managedProviders.includes(oldName)) {
    throw new Error(`无法重命名已挂载的配置 '${oldName}',请先切换或 pis off`);
  }
  const p = renameProfile(store, oldName, newName);
  saveStore(store, env);
  ok(`已重命名 "${oldName}" → "${p.name}"`);
  return 0;
}

export function cmdModify(name, key, url, env) {
  const store = loadStore(env);
  const p = store.profiles[name];
  if (!p) throw new Error(`profile "${name}" 不存在`);
  if (store.active === name) {
    throw new Error(`无法修改当前激活的配置 '${name}',请先切换(pis use <其他> 或 pis off),改完再切回来`);
  }
  if (store.managedProviders.includes(name)) {
    throw new Error(`无法修改已挂载的配置 '${name}',请先切换或 pis off,改完再挂载`);
  }
  const baseUrl = normalizeBaseUrl(url);
  if (!baseUrl || !isHttpUrl(baseUrl)) throw new Error('baseUrl 必须是 http(s) URL');
  if (!key || !String(key).trim()) throw new Error('apiKey 不能为空');
  p.apiKey = key;
  p.baseUrl = baseUrl;
  saveStore(store, env);
  ok(`已修改 "${name}"(key=${maskSecret(key)}, url=${baseUrl})`);
  return 0;
}

export async function cmdImportCcs(opts, env) {
  const dbPath = opts.db ?? join(homedir(), '.cc-switch', 'cc-switch.db');
  if (!existsSync(dbPath)) throw new Error(`找不到 cc-switch 数据库:${dbPath}(--db 指定路径)`);
  const appType = opts.codex ? 'codex' : 'claude';
  const mapRow = opts.codex ? mapCodexRow : mapClaudeRow;
  let rows;
  try {
    rows = preferCurrentProviderRows(await readCcSwitchProviders(dbPath, appType));
  } catch (e) {
    throw new Error(`读取 cc-switch 数据库失败:${e?.message ?? e}。cc-switch 正在运行时可能锁库,请关闭后重试,或复制 db 文件后用 --db 指向副本`);
  }
  if (rows.length === 0) { console.log(`cc-switch 中没有 ${appType} 类供应商。`); return 0; }
  const store = loadStore(env);
  let imported = 0;
  let fallbackN = 1;
  for (const row of rows) {
    const r = mapRow(row.name, row.settings_config);
    if (r.skipped) { info(`跳过 "${r.skipped}":${r.reason}`); continue; }
    const label = `${r.profile.name} → ${r.profile.baseUrl} key=${maskSecret(r.profile.apiKey)}` +
      (r.seededDefaults ? '(未配模型,已用默认 claude 模型种子)' : '') +
      (row.is_current ? ' [cc-switch 当前项]' : '');
    if (opts.dryRun) { console.log('将导入: ' + label); continue; }
    // 跨类型同名保护:codex 导入撞上 claude 类既有配置时加 -oai 后缀,绝不覆盖
    let profileInput = r.profile;
    try {
      const slug = slugify(profileInput.name);
      const existing = store.profiles[slug];
      if (existing && existing.source !== profileInput.source) {
        let alias = `${slug}-oai`;
        for (let n = 2; store.profiles[alias] && store.profiles[alias].source !== profileInput.source; n++) alias = `${slug}-oai${n}`;
        profileInput = { ...profileInput, name: alias };
      }
    } catch { /* 中文名等 slug 失败,交给下方 ccs-N 兜底 */ }
    try {
      const p = addProfile(store, profileInput, { force: true });
      ok(`导入 ${label}(profile 名:${p.name})`);
      imported++;
    } catch (e) {
      if (/生成合法/.test(String(e?.message))) {
        // 纯中文等无法 slug 化的名字:用 ccs-N 别名兜底导入,而不是丢弃(中文圈 cc-switch 常见命名)
        while (store.profiles[`ccs-${fallbackN}`]) fallbackN++;
        const p = addProfile(store, { ...profileInput, name: `ccs-${fallbackN}` }, { force: true });
        ok(`导入 ${label}(中文名不能作 provider id,已用别名 "${p.name}")`);
        imported++;
      } else { info(`跳过 "${row.name}":${e.message}`); }
    }
  }
  if (!opts.dryRun) {
    saveStore(store, env);
    console.log(`\n共导入 ${imported} 个 profile。激活:pis use <name>`);
  }
  return 0;
}

export async function cmdPing(name, env) {
  const store = loadStore(env);
  const targets = name
    ? (store.profiles[name] ? [store.profiles[name]] : (() => { throw new Error(`profile "${name}" 不存在`); })())
    : Object.keys(store.profiles).sort().map((n) => store.profiles[n]);
  if (targets.length === 0) { console.log('(没有任何 profile,先 pis add 或 pis import-ccs)'); return 0; }
  console.log('⚡ 测试连通性(HEAD,5s 超时):');
  const results = await Promise.all(targets.map(async (p) => ({ p, r: await pingUrl(p.baseUrl) })));
  let bad = 0;
  for (const { p, r } of results) {
    const mark = r.ok ? chalk.green('✓') : chalk.red('✗');
    const active = p.name === store.active ? chalk.green(' (激活)') : '';
    const detail = r.ok ? `HTTP ${r.status}  ${r.ms}ms` : chalk.red(String(r.error));
    console.log(`  ${mark} ${p.name.padEnd(16)} ${p.baseUrl}  ${detail}${active}`);
    if (!r.ok) bad++;
  }
  console.log(bad === 0 ? '\n全部可达。' : `\n${bad}/${results.length} 不可达。`);
  return bad === 0 ? 0 : 1;
}

export async function cmdEnv(name, opts, env) {
  const store = loadStore(env);
  const p = store.profiles[name];
  if (!p) throw new Error(`profile "${name ?? ''}" 不存在,pis ls 查看`);
  if (opts.out && opts.reveal) throw new Error('--out 与 --reveal 不能同时使用');
  if (!opts.out && !opts.reveal) {
    throw new Error('默认不向 stdout 输出凭据;请使用 --out <path> 安全写入文件,或显式 --reveal');
  }
  const entries = renderEnv(p);
  if (!opts.out) {
    for (const [k, v] of Object.entries(entries)) console.log(`${k}=${v}`);
    return 0;
  }
  const { existsSync: exists, readFileSync: readF } = await import('node:fs');
  const outPath = opts.out;
  if (exists(outPath)) backupFile(outPath, pisBackupDir(env));
  const existing = exists(outPath) ? readF(outPath, 'utf8') : '';
  writeTextAtomic(outPath, mergeEnv(existing, entries));
  ok(`已把 "${name}" 注入 ${outPath}(key=${maskSecret(p.apiKey)})`);
  for (const k of Object.keys(entries)) info(`➤ ${k}=${k.includes('KEY') || k.includes('TOKEN') ? maskSecret(entries[k]) : entries[k]}`);
  info('提示:pi 本体不读 .env(pis use 已直写 models.json);.env 供其他工具/脚本使用。');
  return 0;
}

export function cmdRestore(env) {
  const backups = pisBackupDir(env);
  const modelsPath = piModelsPath(env);
  const backup = latestBackup(backups, 'models.json');
  if (!backup) throw new Error('没有可用的 models.json 备份');
  const store = loadStore(env);
  let backupState;
  let models;
  try {
    backupState = readJson(backup + '.meta.json', null);
    models = readJson(backup, {});
    if (!models || typeof models !== 'object' || Array.isArray(models)) throw new Error('invalid root');
  } catch {
    throw new Error('最近的 models.json 备份或元数据损坏,未修改当前配置');
  }
  backupFile(modelsPath, backups, {
    managedProviders: [...store.managedProviders],
    active: store.active,
  }); // 恢复前先备份当前状态
  replaceFileAtomic(backup, modelsPath);
  const owned = Array.isArray(backupState?.managedProviders)
    ? backupState.managedProviders
    : store.managedProviders;
  const present = owned.filter((n) => Boolean(models.providers?.[n]));
  const settings = (() => { try { return readJson(piSettingsPath(env), {}); } catch { return {}; } })();
  const preferredActive = backupState?.active ?? settings.defaultProvider ?? store.active;
  store.managedProviders = present;
  store.active = present.includes(preferredActive) ? preferredActive : (present[0] ?? null);
  saveStore(store, env);
  ok(`已从 ${basename(backup)} 恢复 ${modelsPath}`);
  info(`托管状态已同步:active=${store.active ?? '(无)'}${present.length ? ',托管=[' + present.join(', ') + ']' : ''}`);
  return 0;
}

export async function cmdDoctor(opts, env) {
  let bad = 0;
  const safeEnv = buildSafeEnv({ base: env });
  const check = (label, pass, hint) => {
    console.log(`${pass ? chalk.green('√') : chalk.red('✗')} ${label}${pass || !hint ? '' : ' — ' + hint}`);
    if (!pass) bad++;
  };
  const pi = spawnSync('pi', ['--version'], { encoding: 'utf8', shell: WIN, env: safeEnv });
  check(`pi 可执行${pi.status === 0 ? '(v' + pi.stdout.trim() + ')' : ''}`, pi.status === 0, '安装:npm i -g --ignore-scripts @earendil-works/pi-coding-agent');
  const agentDir = piAgentDir(env);
  check(`agent 目录 ${agentDir}`, existsSync(agentDir), '先运行一次 pi');
  let models = null;
  try { models = readJson(piModelsPath(env), {}); check('models.json 可解析', true); }
  catch { check('models.json 可解析', false, '手动修复或 pis restore'); }
  const store = loadStore(env);
  if (models) {
    for (const key of store.managedProviders) {
      check(`托管 provider "${key}" 已落盘`, Boolean(models.providers?.[key]), '重新 pis use ' + (store.active ?? key));
    }
  }
  const settings = (() => { try { return readJson(piSettingsPath(env), {}); } catch { return {}; } })();
  if (settings.defaultProvider) {
    const known = Boolean(models?.providers?.[settings.defaultProvider]);
    check(`settings.defaultProvider="${settings.defaultProvider}" 在 models.json 中存在`, known, '内置 provider 可忽略本项');
  }
  for (const f of inspectHome(env)) {
    const icon = f.status === 'ok' ? chalk.green('√') : f.status === 'note' ? chalk.yellow('⚠') : chalk.red('✗');
    console.log(`${icon} 权限 ${f.scope}(${f.kind})${f.status === 'ok' ? '' : ` — ${f.detail}`}`);
    if (f.status !== 'ok' && f.status !== 'note') bad++;
  }
  for (const tool of ['fd', 'rg']) {
    const local = join(homedir(), '.pi', 'agent', 'bin', tool + (WIN ? '.exe' : ''));
    const onPath = spawnSync(tool, ['--version'], { encoding: 'utf8', shell: WIN, env: safeEnv }).status === 0;
    check(`${tool} 可用`, existsSync(local) || onPath, 'pi 启动时会尝试下载;或手动放入 ~/.pi/agent/bin');
  }
  if (opts.net && store.active) {
    const p = store.profiles[store.active];
    const r = await pingUrl(p.baseUrl);
    check(`反代连通 ${p.baseUrl}${r.ok ? `(HTTP ${r.status}, ${r.ms}ms)` : ''}`, r.ok, r.ok ? undefined : String(r.error));
  }
  console.log(bad === 0 ? '\n一切正常。' : `\n${bad} 项异常。`);
  return bad === 0 ? 0 : 1;
}

export function pkgVersion() {
  // exe 构建时由 esbuild --define 注入;开发态回退读 package.json
  if (typeof PIS_BUILD_VERSION !== 'undefined') return PIS_BUILD_VERSION;
  const pkg = readJson(fileURLToPath(new URL('../package.json', import.meta.url)), {});
  return pkg.version ?? 'unknown';
}

export async function run(argv, env = process.env) {
  // 特例通道:保持既有行为(中文帮助、version 词命令、无参交互)
  const first = argv[0];
  if (first === undefined) {
    if (process.stdout.isTTY && process.stdin.isTTY) {
      const { interactiveHome } = await import('./interactive.js');
      return interactiveHome(env);
    }
    console.log(HELP);
    return 1;
  }
  if (first === 'help' || first === '-h' || first === '--help') { console.log(HELP); return 0; }
  if (first === 'version' || first === '-v' || first === '--version') { console.log(pkgVersion()); return 0; }
  // A10 service daemon:stdin 每行一个 JSON-RPC 帧,常驻直到 stdin EOF(命令面不同,提前分流)
  if (first === 'service') {
    const { createService } = await import('./service/index.ts');
    const { serveStdio } = await import('./ipc/stdio.js');
    const service = createService({ env });
    const srv = serveStdio(service, { input: process.stdin, output: process.stdout });
    process.stdout.write(JSON.stringify({ id: null, channel: 'system.greeting', ok: true, result: { greeting: `pis service ${pkgVersion()}` } }) + '\n');
    return new Promise((resolve) => {
      process.stdin.on('end', () => { srv.close(); service.close(); resolve(0); });
      process.stdin.on('error', () => { srv.close(); service.close(); resolve(0); });
    });
  }

  let code = 0;
  const guard = (fn, { mutating = false, operation = 'mutation' } = {}) => async (...args) => {
    try {
      const invoke = () => fn(...args);
      code = (await (mutating ? withPisLockAsync(env, invoke, { operation }) : invoke())) ?? 0;
    }
    catch (e) { console.error(chalk.red('✗') + ' ' + (e?.message ?? e)); code = 1; }
  };

  const program = new Command('pis');
  program.helpOption(false).helpCommand(false).exitOverride();

  program.command('add <name> [apiKey] [baseUrl]')
    .option('--url <baseUrl>').option('--key <apiKey>')
    .option('--key-stdin', '从 stdin 第一行读取 apiKey(不落入命令行参数)')
    .option('--key-file <path>', '从普通文件读取 apiKey')
    .option('--api <type>', 'anthropic|openai', 'anthropic')
    .option('--models <ids>').option('--default-model <id>')
    .option('--model-metadata <jsonOrFile>')
    .option('--force', undefined, false)
    .action(guard((name, posKey, posUrl, opts) => cmdAdd(name, opts, env, posKey, posUrl), { mutating: true, operation: 'cli.add' }));

  program.command('ls').alias('list').action(guard(() => cmdLs(env)));

  program.command('use <name>')
    .aliases(['switch', 'sw'])
    .option('--no-default')
    .action(guard((name, opts) => cmdUse(name, opts, env), { mutating: true, operation: 'cli.use' }));

  program.command('stack <names...>')
    .option('--default <name>')
    .action(guard((names, opts) => cmdStack(names, opts, env), { mutating: true, operation: 'cli.stack' }));

  program.command('metadata <name> <jsonOrFile>')
    .description('更新逐模型 reasoning/input/contextWindow/maxTokens;支持 @file')
    .action(guard((name, value) => cmdMetadata(name, value, env), { mutating: true, operation: 'cli.metadata' }));

  program.command('off').action(guard(() => cmdOff(env), { mutating: true, operation: 'cli.off' }));
  program.command('current').alias('status').action(guard(() => cmdCurrent(env)));
  program.command('show <name>').action(guard((name) => cmdShow(name, env)));
  program.command('rm <name>').aliases(['delete', 'del', 'remove']).action(guard((name) => cmdRm(name, env), { mutating: true, operation: 'cli.remove' }));
  program.command('rename <old> <new>').alias('mv').action(guard((o, n) => cmdRename(o, n, env), { mutating: true, operation: 'cli.rename' }));
  program.command('modify <name> [apiKey] [baseUrl]')
    .option('--url <baseUrl>')
    .option('--key-stdin', '从 stdin 第一行读取 apiKey(不落入命令行参数)')
    .option('--key-file <path>', '从普通文件读取 apiKey')
    .action(guard((name, posKey, posUrl, opts) => cmdModify(
      name,
      resolveApiKey({ argvKey: posKey, keyStdin: opts.keyStdin, keyFile: opts.keyFile, command: 'pis modify' }),
      posUrl ?? opts.url,
      env,
    ), { mutating: true, operation: 'cli.modify' }));

  program.command('import-ccs')
    .option('--db <path>').option('--dry-run', undefined, false)
    .option('--codex', undefined, false)
    .action(guard((opts) => cmdImportCcs(opts, env), { mutating: true, operation: 'cli.import-ccs' }));

  program.command('restore').action(guard(() => cmdRestore(env), { mutating: true, operation: 'cli.restore' }));

  program.command('ping [name]').action(guard((name) => cmdPing(name, env)));

  program.command('env <name>')
    .option('--out <path>')
    .option('--reveal', undefined, false)
    .action(guard((name, opts) => cmdEnv(name, opts, env)));

  program.command('doctor')
    .option('--net', undefined, false)
    .action(guard((opts) => cmdDoctor(opts, env)));

  try {
    await program.parseAsync(argv, { from: 'user' });
  } catch (e) {
    // commander 自身错误(未知命令/缺参等):信息已输出到 stderr
    if (e?.code === 'commander.unknownCommand') console.error('✗ pis help 查看用法');
    return typeof e?.exitCode === 'number' && e.exitCode !== 0 ? 1 : 1;
  }
  return code;
}
