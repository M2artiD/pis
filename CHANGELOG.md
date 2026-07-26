# Changelog

## [0.1.0] - 2026-07-26

首个可用版本(v1):

- `add/ls/use/off/current/show/rm`:profile 管理与一键激活(写 pi 的 `models.json` + `settings.json` 默认模型)
- `import-ccs`:从 cc-switch 的 SQLite(`~/.cc-switch/cc-switch.db`)导入 claude 类供应商;本机实测导入 5 个中转站、正确跳过官方直连条目
- `restore`/自动备份:写前备份至 `~/.pis/backups/`(轮转 20 份),原子写入
- `doctor`:只读环境体检(pi 版本、models.json 合法性、托管一致性、fd/rg、可选 `--net` 连通性)
- 安全:终端输出全程 key 脱敏;只托管自己创建的 provider 条目,同名非托管条目拒绝覆盖
- 测试:29 个 node:test(单元 + CLI 子进程 + 真实 pi 0.82.1 端到端,沙箱 `PI_CODING_AGENT_DIR`)
- 2026-07-26 项目启动:实现计划见 docs/plans/2026-07-26-pis-v1.md
