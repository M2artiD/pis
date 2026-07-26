import { Command } from 'commander';
import chalk from 'chalk';
import { spawnSync } from 'node:child_process';
import { existsSync, copyFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { maskSecret } from './mask.js';
import { loadStore, saveStore, addProfile, removeProfile } from './store.js';
import { activateProfile, deactivateAll } from './piconfig.js';
import { readJson, latestBackup, backupFile } from './jsonfile.js';
import { piAgentDir, piModelsPath, piSettingsPath, pisBackupDir } from './paths.js';
import { mapClaudeRow, readCcSwitchClaudeProviders } from './ccswitch.js';

const HELP = `pis — pi provider manager(面向 ccs 用户)

用法:
  pis                           交互式菜单(终端里直接选反代,类 ccs 体验)
  pis add <name> --url <baseUrl> --key <apiKey> [--api anthropic|openai]
                 [--models a,b,c] [--default-model m] [--force]
  pis ls                        列出所有 profile(* 为当前激活)
  pis use <name> [--no-default] 激活:写入 pi 的 models.json(+settings 默认模型)
  pis off                       取消激活,移除 pis 托管的 provider
  pis current                   显示当前激活状态
  pis show <name>               查看 profile 详情(key 脱敏)
  pis rm <name>                 删除 profile(若激活中则先取消)
  pis import-ccs [--db path] [--dry-run]   从 cc-switch 导入 claude 类供应商
  pis restore                   用最近备份恢复 models.json
  pis doctor [--net]            环境体检(只读)
  pis help | version

说明:pis 只管理自己创建的 provider 条目,不碰你手写的 models.json 内容;
每次写入前自动备份到 ~/.pis/backups/。models.json 在 pi 的 /model 打开时热重载。`;

const WIN = process.platform === 'win32';

function ok(msg) { console.log(chalk.green('√') + ' ' + msg); }
function info(msg) { console.log('  ' + msg); }

export function fmtProfile(p, active) {
  const mark = active ? chalk.cyan('*') : ' ';
  const api = p.api === 'anthropic-messages' ? 'anthropic' : 'openai';
  const name = active ? chalk.cyan(p.name.padEnd(16)) : p.name.padEnd(16);
  return `${mark} ${name} ${api.padEnd(9)} ${p.baseUrl}  key=${maskSecret(p.apiKey)}  models=[${p.models.join(', ')}]`;
}

export function cmdAdd(name, opts, env) {
  const store = loadStore(env);
  const profile = addProfile(store, {
    name, baseUrl: opts.url, apiKey: opts.key, api: opts.api,
    models: (opts.models ?? 'claude-sonnet-5,claude-opus-4-8,claude-haiku-4-5-20251001').split(',').map((s) => s.trim()),
    defaultModel: opts.defaultModel,
  }, { force: opts.force });
  saveStore(store, env);
  ok(`已保存 profile "${profile.name}"(key=${maskSecret(profile.apiKey)})`);
  info(`激活:pis use ${profile.name}`);
  return 0;
}

export function cmdLs(env) {
  const store = loadStore(env);
  const names = Object.keys(store.profiles);
  if (names.length === 0) { console.log('(没有任何 profile,先 pis add 或 pis import-ccs)'); return 0; }
  for (const n of names.sort()) console.log(fmtProfile(store.profiles[n], n === store.active));
  return 0;
}

export function cmdUse(name, opts, env) {
  const store = loadStore(env);
  const profile = store.profiles[name];
  if (!profile) throw new Error(`profile "${name ?? ''}" 不存在,pis ls 查看`);
  const setDefault = opts.default !== false;
  activateProfile(store, profile, { setDefault, env });
  saveStore(store, env);
  ok(`已激活 "${name}" → ${piModelsPath(env)}`);
  info(`默认模型:${setDefault ? profile.defaultModel : '(未修改)'}`);
  info('pi 里输入 /model 即可看到(models.json 热重载);新会话自动使用默认模型。');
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
  const applied = Boolean(models.providers?.[store.active]);
  console.log(`当前激活:${store.active}(models.json ${applied ? '已' : '未'}落盘)`);
  return applied ? 0 : 1;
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
  if (store.active === name) deactivateAll(store, { env });
  removeProfile(store, name);
  saveStore(store, env);
  ok(`已删除 profile "${name}"`);
  return 0;
}

export async function cmdImportCcs(opts, env) {
  const dbPath = opts.db ?? join(homedir(), '.cc-switch', 'cc-switch.db');
  if (!existsSync(dbPath)) throw new Error(`找不到 cc-switch 数据库:${dbPath}(--db 指定路径)`);
  const rows = await readCcSwitchClaudeProviders(dbPath);
  if (rows.length === 0) { console.log('cc-switch 中没有 claude 类供应商。'); return 0; }
  const store = loadStore(env);
  let imported = 0;
  for (const row of rows) {
    const r = mapClaudeRow(row.name, row.settings_config);
    if (r.skipped) { info(`跳过 "${r.skipped}":${r.reason}`); continue; }
    const label = `${r.profile.name} → ${r.profile.baseUrl} key=${maskSecret(r.profile.apiKey)}` +
      (r.seededDefaults ? '(未配模型,已用默认 claude 模型种子)' : '') +
      (row.is_current ? ' [cc-switch 当前项]' : '');
    if (opts.dryRun) { console.log('将导入: ' + label); continue; }
    try {
      const p = addProfile(store, r.profile, { force: true });
      ok(`导入 ${label}(profile 名:${p.name})`);
      imported++;
    } catch (e) { info(`跳过 "${row.name}":${e.message}`); }
  }
  if (!opts.dryRun) {
    saveStore(store, env);
    console.log(`\n共导入 ${imported} 个 profile。激活:pis use <name>`);
  }
  return 0;
}

export function cmdRestore(env) {
  const backup = latestBackup(pisBackupDir(env), 'models.json');
  if (!backup) throw new Error('没有可用的 models.json 备份');
  backupFile(piModelsPath(env), pisBackupDir(env)); // 恢复前先备份当前状态
  copyFileSync(backup, piModelsPath(env));
  ok(`已从 ${basename(backup)} 恢复 ${piModelsPath(env)}`);
  info('注意:restore 只回滚 models.json,store 的 active 状态请用 pis current 核对。');
  return 0;
}

export async function cmdDoctor(opts, env) {
  let bad = 0;
  const check = (label, pass, hint) => {
    console.log(`${pass ? chalk.green('√') : chalk.red('✗')} ${label}${pass || !hint ? '' : ' — ' + hint}`);
    if (!pass) bad++;
  };
  const pi = spawnSync('pi', ['--version'], { encoding: 'utf8', shell: WIN });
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
  for (const tool of ['fd', 'rg']) {
    const local = join(homedir(), '.pi', 'agent', 'bin', tool + (WIN ? '.exe' : ''));
    const onPath = spawnSync(tool, ['--version'], { encoding: 'utf8', shell: WIN }).status === 0;
    check(`${tool} 可用`, existsSync(local) || onPath, 'pi 启动时会尝试下载;或手动放入 ~/.pi/agent/bin');
  }
  if (opts.net && store.active) {
    const p = store.profiles[store.active];
    try {
      const res = await fetch(p.baseUrl, { method: 'HEAD', signal: AbortSignal.timeout(5000) });
      check(`反代连通 ${p.baseUrl}(HTTP ${res.status})`, true);
    } catch (e) { check(`反代连通 ${p.baseUrl}`, false, String(e?.cause?.code ?? e.message)); }
  }
  console.log(bad === 0 ? '\n一切正常。' : `\n${bad} 项异常。`);
  return bad === 0 ? 0 : 1;
}

function pkgVersion() {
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

  let code = 0;
  const guard = (fn) => async (...args) => {
    try { code = (await fn(...args)) ?? 0; }
    catch (e) { console.error(chalk.red('✗') + ' ' + (e?.message ?? e)); code = 1; }
  };

  const program = new Command('pis');
  program.helpOption(false).helpCommand(false).exitOverride();

  program.command('add <name>')
    .option('--url <baseUrl>').option('--key <apiKey>')
    .option('--api <type>', 'anthropic|openai', 'anthropic')
    .option('--models <ids>').option('--default-model <id>')
    .option('--force', undefined, false)
    .action(guard((name, opts) => cmdAdd(name, opts, env)));

  program.command('ls').alias('list').action(guard(() => cmdLs(env)));

  program.command('use <name>')
    .option('--no-default')
    .action(guard((name, opts) => cmdUse(name, opts, env)));

  program.command('off').action(guard(() => cmdOff(env)));
  program.command('current').action(guard(() => cmdCurrent(env)));
  program.command('show <name>').action(guard((name) => cmdShow(name, env)));
  program.command('rm <name>').alias('remove').action(guard((name) => cmdRm(name, env)));

  program.command('import-ccs')
    .option('--db <path>').option('--dry-run', undefined, false)
    .action(guard((opts) => cmdImportCcs(opts, env)));

  program.command('restore').action(guard(() => cmdRestore(env)));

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
