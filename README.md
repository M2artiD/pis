# pis — pi provider manager for ccs users

给 [pi coding agent](https://pi.dev) 做的供应商管理器,专门服务从 Claude Code + ccs/cc-switch 迁移过来的用户:**一条命令把中转站(反代)配置写进 pi,免 `/login` 直接可用**,支持从 cc-switch 一键导入全部既有供应商。

零依赖(Node ≥ 22 内置能力),零配置文件格式学习成本。

## 三分钟上手

```powershell
# 0. 前提:已装 pi(npm i -g --ignore-scripts @earendil-works/pi-coding-agent)
# 1. 安装 pis
cd pis && npm i -g .

# 2a. 有 cc-switch:一键导入全部 claude 类供应商
pis import-ccs          # 先 --dry-run 可预览
pis ls                  # 看看导进来了什么

# 2b. 或手动添加一个中转站
pis add myrelay --url https://relay.example.com --key sk-xxx --models claude-sonnet-5

# 3. 激活(写入 pi 的 models.json + 默认模型)
pis use myrelay

# 4. 直接开 pi,即刻可用;会话里 /model 可见全部模型
pi
```

## 命令一览

| 命令 | 说明 |
|---|---|
| `pis add <name> --url U --key K [--api anthropic\|openai] [--models a,b] [--default-model m] [--force]` | 新建/覆盖 profile |
| `pis ls` | 列出 profiles(`*` 为激活项,key 全程脱敏) |
| `pis use <name> [--no-default]` | 激活:写 `models.json`(+`settings.json` 默认模型) |
| `pis off` | 取消激活,移除全部 pis 托管条目 |
| `pis current` | 当前激活状态(并核对是否真实落盘) |
| `pis show <name>` | 查看详情(key 脱敏) |
| `pis rm <name>` | 删除 profile(激活中则先取消) |
| `pis import-ccs [--db path] [--dry-run]` | 从 cc-switch SQLite 导入 claude 类供应商 |
| `pis restore` | 用最近备份回滚 `models.json` |
| `pis doctor [--net]` | 只读体检:pi/配置/fd/rg/(可选)反代连通性 |

## 工作原理与安全边界

- **只动自己的条目。** pis 在 `models.json` 里只增删自己创建的 provider(所有权登记在 `~/.pis/pis.json`),你手写的任何配置原样保留;同名冲突直接报错不覆盖。
- **写前必备份。** 每次修改 `models.json`/`settings.json` 前自动备份到 `~/.pis/backups/`(保留最近 20 份),`pis restore` 一键回滚。
- **原子写入。** 临时文件 + rename,不会留下写了一半的配置。
- **热重载。** pi 的 `/model` 打开时会重新读 `models.json`,切换无需重启 pi;默认模型对新会话生效。
- **key 存储与展示。** API key 明文存于 `~/.pis/pis.json` 与 `models.json`(与 cc-switch、pi 自身的 `auth.json` 同等安全级别,都在你的用户目录);但所有终端输出一律脱敏(`sk-1…abc`)。`--key '$MY_ENV'` 可存环境变量引用,pi 请求时才解析。
- **环境变量。** `PIS_HOME` 覆盖 pis 数据目录;`PI_CODING_AGENT_DIR` 与 pi 本体同名同义,测试/多环境隔离用。

## 与 cc-switch 的关系

| | cc-switch(管 Claude Code) | pis(管 pi) |
|---|---|---|
| 切换模型 | 改 `~/.claude/settings.json` + 重启 | 写 `models.json`,`/model` 热切换 |
| 多供应商共存 | 单活切换 | pi 原生多供应商,`use` 只决定默认项 |
| 数据来源 | 自建 SQLite | 可直接导入 cc-switch 的 db |
| 故障转移 | 内置代理 | 不做(单一职责);可配合 cc-switch 本地代理:`pis add proxy --url http://127.0.0.1:15721 ...` |

## 开发

```powershell
npm test          # node:test,29 个测试,含真实 pi 的端到端(无 pi 自动跳过)
```

架构:纯函数核心(`store/piconfig/ccswitch/mask`)+ 原子 IO(`jsonfile`)+ 薄 CLI(`cli`)。实现计划见 `docs/plans/2026-07-26-pis-v1.md`。

MIT License.
