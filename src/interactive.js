import chalk from 'chalk';
import { loadStore } from './store.js';
import { fmtProfile, cmdUse, cmdOff, cmdImportCcs, cmdDoctor, cmdAdd, cmdPing } from './cli.js';

// 交互式主菜单(仅 TTY 下由 `pis` 无参进入)
export async function interactiveHome(env = process.env) {
  const { select, input, password, confirm, Separator } = await import('@inquirer/prompts');
  try {
    const store = loadStore(env);
    const names = Object.keys(store.profiles).sort();
    const choices = [
      ...names.map((n) => ({
        name: fmtProfile(store.profiles[n], n === store.active),
        value: { t: 'use', n },
        short: n,
      })),
      ...(names.length ? [new Separator()] : []),
      { name: '⇩ 从 cc-switch 导入', value: { t: 'import' } },
      { name: '+ 添加新 profile', value: { t: 'add' } },
      ...(store.managedProviders.length ? [{ name: '⏻ 取消激活(off)', value: { t: 'off' } }] : []),
      ...(names.length ? [{ name: '⚡ 测试全部反代连通性(ping)', value: { t: 'ping' } }] : []),
      { name: '♥ 体检(doctor)', value: { t: 'doctor' } },
      { name: '退出', value: { t: 'quit' } },
    ];
    const pick = await select({
      message: 'pis — 选择要激活的反代,或执行操作:',
      choices,
      pageSize: 15,
    });
    switch (pick.t) {
      case 'use': {
        const yes = await confirm({ message: `激活 "${pick.n}" 并设为 pi 默认?`, default: true });
        if (!yes) return 0;
        return cmdUse(pick.n, { default: true }, env);
      }
      case 'import':
        return await cmdImportCcs({ dryRun: false }, env);
      case 'add': {
        const name = await input({ message: 'profile 名称:', validate: (v) => v.trim() ? true : '必填' });
        const url = await input({ message: '反代 baseUrl(https://…):', validate: (v) => /^https?:\/\//.test(v) ? true : '需以 http(s):// 开头' });
        const key = await password({ message: 'API key(输入不回显):', mask: '*' });
        const models = await input({ message: '模型 id(逗号分隔,回车用默认 claude 三件套):' });
        return cmdAdd(name, { url, key, models: models.trim() || undefined, api: 'anthropic', force: false }, env);
      }
      case 'off':
        return cmdOff(env);
      case 'ping':
        return await cmdPing(undefined, env);
      case 'doctor':
        return await cmdDoctor({ net: true }, env);
      default:
        return 0;
    }
  } catch (e) {
    if (e?.name === 'ExitPromptError') { console.log(chalk.dim('已取消')); return 0; }
    console.error(chalk.red('✗') + ' ' + (e?.message ?? e));
    return 1;
  }
}
