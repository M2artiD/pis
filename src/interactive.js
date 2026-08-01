import chalk from 'chalk';
import { loadStore } from './store.js';
import { fmtProfile, cmdUse, cmdStack, cmdOff, cmdImportCcs, cmdDoctor, cmdAdd, cmdPing, pkgVersion } from './cli.js';

// 交互式主菜单(仅 TTY 下由 `pis` 无参进入)。驻留式:查看类操作完成后回到菜单,
// 切换成功或选择退出才结束——贴近 ccs/cc-switch 的"面板"使用感。
export async function interactiveHome(env = process.env, promptApi) {
  const { select, checkbox, input, password, confirm, Separator } = promptApi ?? await import('@inquirer/prompts');
  const pause = async () => { await input({ message: chalk.dim('回车返回菜单…') }); };
  try {
    for (;;) {
      const store = loadStore(env);
      const names = Object.keys(store.profiles).sort();
      const header = store.active
        ? `pis v${pkgVersion()} · 当前:${chalk.cyan(store.active)}`
        : `pis v${pkgVersion()} · ${chalk.dim('未激活任何配置')}`;
      const choices = [
        ...names.map((n) => ({
          name: fmtProfile(store.profiles[n], n === store.active),
          value: { t: 'use', n },
          short: n,
        })),
        ...(names.length ? [new Separator()] : []),
        ...(names.length > 1 ? [{ name: '☗ 组合多个 profile(stack)', value: { t: 'stack' } }] : []),
        { name: '⇩ 从 cc-switch 导入', value: { t: 'import' } },
        { name: '+ 添加新 profile', value: { t: 'add' } },
        ...(store.managedProviders.length ? [{ name: '⏻ 取消激活(off)', value: { t: 'off' } }] : []),
        ...(names.length ? [{ name: '⚡ 测试全部反代连通性(ping)', value: { t: 'ping' } }] : []),
        { name: '♥ 体检(doctor)', value: { t: 'doctor' } },
        { name: '退出', value: { t: 'quit' } },
      ];
      const pick = await select({ message: `${header} — 选择配置或操作:`, choices, pageSize: 15 });
      switch (pick.t) {
        case 'use': {
          const yes = await confirm({ message: `激活 "${pick.n}" 并设为 pi 默认?`, default: true });
          if (!yes) continue;
          return cmdUse(pick.n, { default: true }, env); // 切换即收尾,直接去开 pi
        }
        case 'stack': {
          const selected = await checkbox({
            message: '选择要同时挂载的 profile:',
            choices: names.map((n) => ({
              name: fmtProfile(store.profiles[n], n === store.active),
              value: n,
              short: n,
              checked: store.managedProviders.includes(n),
            })),
            required: true,
            pageSize: 15,
          });
          const defaultName = await select({
            message: '选择 pi 默认 profile:',
            choices: selected.map((n) => ({ name: n, value: n })),
            default: selected.includes(store.active) ? store.active : selected[0],
            pageSize: 15,
          });
          const yes = await confirm({
            message: `挂载 [${selected.join(', ')}],默认 "${defaultName}"?`,
            default: true,
          });
          if (!yes) continue;
          return cmdStack(selected, { default: defaultName }, env);
        }
        case 'import':
          await cmdImportCcs({ dryRun: false }, env);
          await pause();
          continue;
        case 'add': {
          const name = await input({ message: 'profile 名称:', validate: (v) => v.trim() ? true : '必填' });
          const api = await select({
            message: '接口格式:',
            choices: [
              { name: 'Anthropic 格式(Claude 系中转)', value: 'anthropic' },
              { name: 'OpenAI Chat Completions(/v1/chat/completions)', value: 'openai' },
              { name: 'OpenAI Responses(codex 系中转常用)', value: 'openai-responses' },
            ],
          });
          const url = await input({ message: '反代 baseUrl(https://…):', validate: (v) => /^https?:\/\//.test(v) ? true : '需以 http(s):// 开头' });
          const key = await password({ message: 'API key(输入不回显):', mask: '*' });
          const models = await input({
            message: `模型 id(逗号分隔${api === 'anthropic' ? ',回车用默认 claude 三件套' : ',OpenAI 系必填实际模型名'}):`,
            validate: (v) => api === 'anthropic' || v.trim() ? true : 'OpenAI profile 必须填写模型 id',
          });
          try {
            cmdAdd(name, { url, key, models: models.trim() || undefined, api, force: false }, env);
          } catch (e) { console.error(chalk.red('✗') + ' ' + (e?.message ?? e)); }
          await pause();
          continue;
        }
        case 'off':
          cmdOff(env);
          await pause();
          continue;
        case 'ping':
          await cmdPing(undefined, env);
          await pause();
          continue;
        case 'doctor':
          await cmdDoctor({ net: true }, env);
          await pause();
          continue;
        default:
          return 0;
      }
    }
  } catch (e) {
    if (e?.name === 'ExitPromptError') { console.log(chalk.dim('已取消')); return 0; }
    console.error(chalk.red('✗') + ' ' + (e?.message ?? e));
    return 1;
  }
}
