# CURRENT_CONTEXT — pis

一页纸现状(2026-07-26):

- **是什么:** 面向 ccs/cc-switch 用户的 pi coding agent 供应商管理器,反代一键接入。仓库:`C:\Users\qiyan\Desktop\pi\pis`(git main 分支)。
- **状态:** v0.4.0 完成并全局安装。界面/工作原理对齐 ccs;无参进入交互 TUI;**可构建单文件终端 exe**(`npm run build:exe` → `dist/pis.exe`,SEA+esbuild+postject,exe 内 sqlite 实测可用)。37/37 测试绿(含真实 pi 0.82.1 E2E)。提交规范:Angular commit(commitlint+husky 强制)。
- **真实数据:** 已从 `~/.cc-switch/cc-switch.db` 导入 5 个 profile(amiya/any/botcf-65/deepseek/flowith)到 `~/.pis/pis.json`;**尚未激活任何一个**(用户自行 `pis use <name>`)。
- **关键机制:** 托管所有权在 `~/.pis/pis.json` 的 `managedProviders`;写 `models.json`/`settings.json` 前自动备份到 `~/.pis/backups/`;`PI_CODING_AGENT_DIR`/`PIS_HOME` 可重定向(测试沙箱用)。
- **事实来源:** pi 配置 schema 取自本机安装包 `docs/models.md`/`docs/settings.md`/`dist/config.js`(0.82.1);cc-switch 表结构实测于本机 db。
- **下一步候选:** 用户激活首个 profile;`pis edit`;openai/codex 类导入;失败自动切换(明确不做,交给 pi-switch/cc-switch 代理)。
