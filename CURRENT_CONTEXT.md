# CURRENT_CONTEXT — pis

一页纸现状(2026-07-26):

- **是什么:** 面向 ccs/cc-switch 用户的 pi coding agent 供应商管理器,反代一键接入。仓库:`C:\Users\qiyan\Desktop\pi\pis`(git main 分支)。
- **状态:** **v1.2.0(OpenAI 格式中转适配)**。三种 api(anthropic/openai/openai-responses);`import-ccs --codex` 已真实导入 8 个 OpenAI 系中转(跨类型同名自动 -oai 后缀,星辰→ccs-1);现共 13 个 profile;E2E 确认 pi 认 openai-responses 条目。此前 v1.1.0:二轮自查修复:备份名 pid 防同秒覆盖、mergeEnv 认 export 前缀、中文名导入 ccs-N 兜底;TUI 升级为驻留式菜单(版本+当前项标题栏,查看类操作回菜单)。此前:v1.0.1 ccs-issue 审计(尾斜杠/restore 同步/锁库提示),v1.0.0 ccs 对齐里程碑。51/51 测试绿。命令面/版式/保护/掩码/测活(ping)/env 导出齐备;交互 TUI + 单文件 exe 为增强项;template/update/uninstall 由 npm/exe 域覆盖(README 有映射)。44/44 测试绿(含真实 pi 0.82.1 E2E)。提交规范:Angular commit(commitlint+husky 强制)。
- **用户侧现状:** 工作区 `Desktop\pi\.env` 已注入 amiya(BASE_URL/AUTH_TOKEN/API_KEY/MODEL,2026-07-26);5 个 profile 均未在 pi 激活,待用户 `pis sw <name>`。
- **真实数据:** 已从 `~/.cc-switch/cc-switch.db` 导入 5 个 profile(amiya/any/botcf-65/deepseek/flowith)到 `~/.pis/pis.json`;**尚未激活任何一个**(用户自行 `pis use <name>`)。
- **关键机制:** 托管所有权在 `~/.pis/pis.json` 的 `managedProviders`;写 `models.json`/`settings.json` 前自动备份到 `~/.pis/backups/`;`PI_CODING_AGENT_DIR`/`PIS_HOME` 可重定向(测试沙箱用)。
- **事实来源:** pi 配置 schema 取自本机安装包 `docs/models.md`/`docs/settings.md`/`dist/config.js`(0.82.1);cc-switch 表结构实测于本机 db。
- **下一步候选:** 用户激活首个 profile;`pis edit`;openai/codex 类导入;失败自动切换(明确不做,交给 pi-switch/cc-switch 代理)。
