# CURRENT_CONTEXT — pis

一页纸现状(2026-08-01):

- **是什么:** 面向 ccs/cc-switch 用户的 pi coding agent 供应商管理器,反代一键接入。仓库:`C:\Users\qiyan\Desktop\pi\pis`(git main 分支)。
- **状态:** v1.2.0 之上的未发布开发态,Pi/Codex/CC 工作流迁移已完成。`stack` CLI/TUI、逐模型 capability metadata、无 key 更新、共享技能与有界多 Agent 均已落地。82 个测试:78 pass / 4 Windows skip。
- **用户侧现状:** 已挂载 `botcf-4`、`my-codex`、`deepseek-official`,默认 `botcf-4`;三项 key 均在 store/live 间保持一致。两个 GPT 模型已用真实 PNG 验证 reasoning+image;DeepSeek `/models` 为 200、completion 为 402 余额不足,按用户要求继续保留现有 key。
- **真实数据:** `~/.pis/pis.json` 保存全部 profile;活动 `models.json` 只包含当前 stack。无效/失效 profile 仍保留在 store,未删除。
- **关键机制:** 托管所有权在 `~/.pis/pis.json` 的 `managedProviders`;写 `models.json`/`settings.json` 前自动备份到 `~/.pis/backups/`;`PI_CODING_AGENT_DIR`/`PIS_HOME` 可重定向(测试沙箱用)。
- **技能迁移:** `@qiyan/pi-workflow` 0.2.0 挂载完整可信 `~/.agent/skills` 根目录和项目 `.pi/skills`;不再靠静态白名单同步 Codex/CC 技能。
- **事实来源:** pi 配置 schema 取自本机安装包 `docs/models.md`/`docs/settings.md`/`dist/config.js`(0.83.0);cc-switch 表结构实测于本机 db。
- **后续候选:** DeepSeek 充值后复测 completion;Pi 发布修复版后升级以清除 shrinkwrap 的 `brace-expansion` 5.0.7 高危 DoS;保持请求级自动故障转移不在 pis 职责内。
