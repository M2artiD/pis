# CURRENT_CONTEXT — pis

一页纸现状(2026-07-26):

- **是什么:** 面向 ccs/cc-switch 用户的 pi coding agent 供应商管理器,反代一键接入。仓库:`C:\Users\qiyan\Desktop\pi\pis`(git main 分支)。
- **状态:** **v1.0.1(ccs-issue 部署审计后)**。审计实证修复:baseUrl 尾斜杠规范化、restore 托管状态同步(孤儿条目)、锁库友好报错;通过项:合并式写入/空 key 校验/激活保护/掩码。此前 v1.0.0 里程碑:ccs 对齐完成。命令面/版式/保护/掩码/测活(ping)/env 导出齐备;交互 TUI + 单文件 exe 为增强项;template/update/uninstall 由 npm/exe 域覆盖(README 有映射)。44/44 测试绿(含真实 pi 0.82.1 E2E)。提交规范:Angular commit(commitlint+husky 强制)。
- **用户侧现状:** 工作区 `Desktop\pi\.env` 已注入 amiya(BASE_URL/AUTH_TOKEN/API_KEY/MODEL,2026-07-26);5 个 profile 均未在 pi 激活,待用户 `pis sw <name>`。
- **真实数据:** 已从 `~/.cc-switch/cc-switch.db` 导入 5 个 profile(amiya/any/botcf-65/deepseek/flowith)到 `~/.pis/pis.json`;**尚未激活任何一个**(用户自行 `pis use <name>`)。
- **关键机制:** 托管所有权在 `~/.pis/pis.json` 的 `managedProviders`;写 `models.json`/`settings.json` 前自动备份到 `~/.pis/backups/`;`PI_CODING_AGENT_DIR`/`PIS_HOME` 可重定向(测试沙箱用)。
- **事实来源:** pi 配置 schema 取自本机安装包 `docs/models.md`/`docs/settings.md`/`dist/config.js`(0.82.1);cc-switch 表结构实测于本机 db。
- **下一步候选:** 用户激活首个 profile;`pis edit`;openai/codex 类导入;失败自动切换(明确不做,交给 pi-switch/cc-switch 代理)。
