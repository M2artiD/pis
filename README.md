# pis — pi provider manager for ccs users

给 [pi coding agent](https://pi.dev) 做的供应商管理器,专门服务从 Claude Code + ccs/cc-switch 迁移过来的用户:**一条命令把中转站(反代)配置写进 pi,免 `/login` 直接可用**,支持从 cc-switch 一键导入全部既有供应商。

技术栈:核心模块零依赖(Node ≥ 22 内置能力);CLI 层用社区标准包 commander(命令解析)、chalk(着色)、@inquirer/prompts(交互菜单)。

## 三分钟上手

```powershell
# 0. 前提:已装 pi(npm i -g --ignore-scripts @earendil-works/pi-coding-agent)
# 1. 安装 pis
npm i -g @m2atrid/pis

# 2a. 有 cc-switch:一键导入全部 claude 类供应商
pis import-ccs          # 先 --dry-run 可预览
pis ls                  # 看看导进来了什么

# 2b. 或手动添加一个中转站
pis add myrelay --url https://relay.example.com --key sk-xxx --models claude-sonnet-5

# 3. 激活(写入 pi 的 models.json + 默认模型)
pis use myrelay        # 或者:直接敲 pis,进入交互菜单上下键选

# 4. 直接开 pi,即刻可用;会话里 /model 可见全部模型
pi
```

## OpenAI 格式中转

三种接口格式一等公民支持:`--api anthropic`(默认)、`--api openai`(/v1/chat/completions)、`--api openai-responses`(codex 系中转常用):

```powershell
pis add myoai sk-xxx https://relay.example.com/v1 --api openai-responses --models gpt-5.6-luna
pis import-ccs --codex     # 或者直接把 cc-switch 里的 codex 类中转全部导进来
pis env myoai --out .env   # openai 系 profile 写入 OPENAI_BASE_URL / OPENAI_API_KEY
```

注意:OpenAI 兼容网关的 baseUrl 通常需以 `/v1` 结尾(缺了会提示);模型名填中转实际提供的(如 `gpt-5.6-sol`、`grok-4.5`)。

## 交互模式(类 GUI 的终端菜单)

不带参数直接运行 `pis`,会打开交互式菜单(TUI):上下键选择要激活的反代、组合 stack 并指定默认项,也可以导入 cc-switch、新增 profile(key 输入不回显)、跑体检。所有子命令仍可脚本化调用,交互只是入口糖。

## 命令一览

命令与别名对齐 ccs,肌肉记忆直接迁移:

| 命令(别名) | 说明 |
|---|---|
| `pis add <name> <key> <url>`(或 `--url/--key` flags) | 新建配置(ccs 同款位置参数;`--force` 覆盖) |
| `pis ls`(`list`) | `🔄 当前配置` + `⚙️ 可用配置`,`✓ (激活)`/`•` 标记,`➤` 明细,key 脱敏 |
| `pis use <name>`(`switch`/`sw`,`--no-default`) | 切换:写 `models.json`(+默认模型),`✅ 已切换`,**无需重启** |
| `pis stack <names...> [--default name]` | 同时挂载多个 profile,为多 Agent 提供跨 provider/model 分工;`use` 仍保留单 profile 兼容语义 |
| `pis metadata <name> <json\|@file>` | 更新逐模型 reasoning/input/contextWindow/maxTokens;活动 stack 自动安全重载,无需再次在命令行传 key |
| `pis off` | 取消激活,移除全部 pis 托管条目 |
| `pis current`(`status`) | 当前默认项和全部挂载项(并核对是否完整落盘) |
| `pis show <name>` | 查看详情(key 脱敏) |
| `pis rm <name>`(`delete`/`del`) | 删除配置;**已挂载的禁止删除,先切换或 off** |
| `pis rename <old> <new>`(`mv`) | 重命名;已挂载的禁止 |
| `pis modify <name> <key> <url>` | 修改未挂载配置的 key/url |
| `pis import-ccs [--codex] [--db path] [--dry-run]` | 从 cc-switch 导入:默认 claude 类(Anthropic 格式);`--codex` 导入 codex 类(OpenAI 格式,自动识别 responses/chat 协议,跨类型同名自动 `-oai` 后缀,同类同名多行优先 `is_current=1`) |
| `pis ping [name]` | 反代连通性测试(全部或指定):HTTP 状态 + 延迟,任一不可达退出 1。注意可达≠可用(401/404 也计为可达,鉴权要发真实请求才知道) |
| `pis env <name> [--out .env \| --reveal]` | 默认拒绝明文 stdout;`--out` 合并写入文件(备份+原子写,终端脱敏),只有显式 `--reveal` 才输出真实值;两者不能同时使用 |
| `pis restore` | 用最近备份回滚 `models.json` |
| `pis doctor [--net]` | 只读体检:pi/配置/fd/rg/(可选)反代连通性 |

能力配置建议使用不含凭据的 JSON 文件并纳入项目版本管理,例如
`pis metadata relay @.pi/model-metadata/relay.json`。key 继续由 `~/.pis/pis.json`
持有,无需出现在 shell history、metadata 文件或 Git 中。

## 工作原理与安全边界

- **只动自己的条目。** pis 在 `models.json` 里只增删自己创建的 provider(所有权登记在 `~/.pis/pis.json`),你手写的任何配置原样保留;同名冲突直接报错不覆盖。
- **写前必备份。** 每次修改 `models.json`/`settings.json` 前自动备份到 `~/.pis/backups/`(保留最近 20 份),`pis restore` 一键回滚。
- **原子写入。** 临时文件 + rename,不会留下写了一半的配置;`restore` 先校验备份,替换失败会清理临时文件并保留旧目标。
- **热重载。** pi 的 `/model` 打开时会重新读 `models.json`,切换无需重启 pi;默认模型对新会话生效。
- **key 存储与展示。** API key 明文存于 `~/.pis/pis.json` 与 `models.json`(与 cc-switch、pi 自身的 `auth.json` 同等安全级别,都在你的用户目录);默认终端输出脱敏(`sk-1…abc`)。`pis env --reveal` 是唯一显式明文导出入口,会进入终端回滚区或 CI 日志,仅在确实需要 stdout 管道时使用。`--key '$MY_ENV'` 可存环境变量引用,pi 请求时才解析。
- **环境变量。** `PIS_HOME` 覆盖 pis 数据目录;`PI_CODING_AGENT_DIR` 与 pi 本体同名同义,测试/多环境隔离用。

## 与 cc-switch 的关系

| | cc-switch(管 Claude Code) | pis(管 pi) |
|---|---|---|
| 切换模型 | 改 `~/.claude/settings.json` + 重启 | 写 `models.json`,`/model` 热切换 |
| 多供应商共存 | 单活切换 | `pis stack ... --default ...` 同时挂载;`use` 快速回到单 profile |
| 数据来源 | 自建 SQLite | 可直接导入 cc-switch 的 db |
| 故障转移 | 内置代理 | 不做(单一职责);可配合 cc-switch 本地代理:`pis add proxy --url http://127.0.0.1:15721 ...` |
| template / update / uninstall | 内置命令 | 不做:`add --models` 即模板;更新/卸载走 npm(`npm i -g @m2atrid/pis` / `npm uninstall -g @m2atrid/pis`)或重建 exe |

## 单文件 exe(免装 Node)

```powershell
npm run build:exe    # 产出 dist\pis.exe(~84 MB,内含 Node 运行时)
```

把 `dist\pis.exe` 拷到任意机器/任意目录(建议放进 PATH)直接运行,所有命令与交互菜单和 npm 版完全一致——纯终端程序,不弹任何 GUI 窗口。构建用的是 Node 官方 SEA(esbuild 打包 + postject 注入),`import-ccs` 的 SQLite 读取在 exe 内同样可用。

## 开发

```powershell
npm install       # 会自动装好 husky 钩子(prepare)
npm test          # node:test,92 个测试,含真实 pi 的端到端(无 pi 自动跳过)
```

架构:纯函数核心(`store/piconfig/ccswitch/mask`,零依赖)+ 原子 IO(`jsonfile`)+ CLI 层(`cli`/`interactive`,commander + chalk + @inquirer/prompts)。历史实现基线见 `docs/plans/2026-07-26-pis-v1.md`;该计划已完成,当前行为以 README、CHANGELOG 和测试为准。

提交规范:**Angular commit**(`feat(scope): …` / `fix:` / `build:` / `docs:` …),由 commitlint(`@commitlint/config-angular`)+ husky 的 commit-msg 钩子强制,不合规的提交会被直接拒绝。

MIT License.
