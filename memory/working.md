# working.md — pis 交接记录

## 2026-07-26 v0.1.0 落地(本条最新)

- 完成:计划(docs/plans/2026-07-26-pis-v1.md)→ TDD 五模块 → CLI → E2E → 文档,全程 git 提交(git log 可见 8+ 提交)。
- 验证命令:
  - `npm test` → 29 pass / 0 fail / 0 skipped(pi-integration 真跑,沙箱 PI_CODING_AGENT_DIR)
  - `node bin/pis.js doctor` → 真实环境 5 项全 √,exit 0
  - `pis import-ccs --dry-run` → 5 导入 + 1 跳过(Claude Official 无 BASE_URL)
  - `pis import-ccs`(已执行)→ ~/.pis/pis.json 现有 5 个 profile,未激活任何
- 决策:
  - 不写 pi 的 auth.json(未公开 schema),apiKey 直接放 models.json 条目(pi 官方支持,含 $ENV 引用)
  - anthropic-messages 条目统一 contextWindow=200000;openai 留 pi 默认
  - worktree 未用:全新仓库无隔离需求(计划页首有记录)
  - 故障转移明确不做(单一职责,交给 pi-switch / cc-switch 本地代理)
- 风险/注意:
  - node:sqlite 在 Node 22 部分小版本要 --experimental-sqlite;bin/pis.js 有自动 respawn 兜底(PIS_SQLITE_RESPAWN 防环)
  - 卸载路径:npm uninstall -g pis;数据在 ~/.pis/ 可整体删除
- 下一动作:等用户 `pis use <name>` 选定反代;若 pi 报模型不可用,先 `pis doctor --net` 查连通。
