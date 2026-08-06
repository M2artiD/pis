# CURRENT_CONTEXT — pis

一页纸现状(2026-08-05):

- **是什么:** 面向 ccs/cc-switch 用户的 pi coding agent 供应商管理器,反代一键接入。仓库:`C:\Users\qiyan\Desktop\pi\pis`(git main 分支)。
- **状态:** v1.2.0 之上的未发布开发态,Pi/Codex/CC 工作流迁移与完成门安全收口已完成。**阶段 9(桌面控制面)Wave 0 产品契约已定稿**:`docs/plans/stage9-requirements/architecture/ui-flows/threat-model.md`,经独立审查 11 finding 全闭合;目标 `dist/pis-desktop.exe`(Electron GUI + 本地 service/IPC,Pi 不重写、pi-workflow 不塞 GUI)。`pis` 92 个测试:86 pass / 6 Windows skip;`pi-workflow` 92 pass / 0 fail / 2 Windows skip。
- **阶段 9 关键决策:** key 显示=长度掩码(首4+末3)+ pattern 识别(`pi-workflow redact()`,pattern 集不在 src/mask.js);GUI 状态徽章三层映射(crashed/suspended/waiting approval 由 harness run 记录派生,`BLOCKED` 是 pi-workflow 终态);pause=run 记录 suspended 不写 state.json;approval"批准一次"= run 记录 grant + 重放 attempt;路由覆盖写项目级 `.pi/agent-route.json`(不改 .agent frontmatter);存活信号=子进程 alive + state.json 轮询(JSONL 不承诺)。
- **完成门(阶段 8):** `workflow_complete` 由独立 verifier 计算 verdict,`.pi/workflow.json` 的 `completion.requirements` 是唯一完成来源,本仓库已迁移为四条:node-tests(command)、bundle-built(file)、no-secrets(secret-scan git HEAD)、change-scope(git-scope)。模型 summary/evidence 只是 display-only claims。安全收口:claim 事务协议可自恢复(自 pid 投毒/pid=0 不再永久 LOCKED)、ReDoS 运行时探针、FAIL 保留绑定 runId+sha256、git 身份校验防环境欺骗、有界读。
- **用户侧现状:** 已挂载 `botcf-4`、`my-codex`、`deepseek-official`、`xixiapi`,默认 `botcf-4`;四项 key 均在 store/live 间保持一致。`xixiapi` 使用 `openai-responses` 与 `gpt-5.6-sol`,已通过模型发现、文本、视觉和 read tool-call 实测;DeepSeek completion 仍为 402 余额不足,按用户要求继续保留现有 key。
- **真实数据:** `~/.pis/pis.json` 保存全部 profile;活动 `models.json` 只包含当前 stack。无效/失效 profile 仍保留在 store,未删除。
- **关键机制:** 托管所有权在 `~/.pis/pis.json` 的 `managedProviders`;写 `models.json`/`settings.json` 前自动备份到 `~/.pis/backups/`;`PI_CODING_AGENT_DIR`/`PIS_HOME` 可重定向(测试沙箱用)。
- **技能迁移:** `@qiyan/pi-workflow` 0.3.x 挂载完整可信 `~/.agent/skills` 根目录和项目 `.pi/skills`;planner、worker、scout、reviewer、verifier 统一路由到 `xixiapi/gpt-5.6-sol`。共享同步基线 `.agent@9720d22`。
- **事实来源:** pi 配置 schema 取自本机安装包 `docs/models.md`/`docs/settings.md`/`dist/config.js`(0.83.0);xixi 以 `~/.cc-switch/cc-switch.db` 的 `providers` 表为权威,限定 `app_type=codex`、`name=xixiapi.cc`,同名行优先 `is_current=1`。
- **依赖完整性:** `pi-workflow` 通过 Corepack 固定 npm 12.0.2,将 Pi 0.83.0 的本地 `brace-expansion` 实际解析为 5.0.9;旧 npm 被 `devEngines` 拒绝。当前 audit 余项为 `pi-coding-agent` 上游 `undici`(1 high/1 moderate,修复需破坏性降级,与 brace-expansion 同类上游边界);全局 Pi CLI 仍带上游 shrinkwrap 的 5.0.7,继续由 `defaultProjectTrust=ask`、64 KiB 普通 Agent 文件上限、frontmatter 类型检查、非 pattern model 引用和精确 resource 路径降低暴露面。
- **安全收口:** `pis env` 默认拒绝明文 stdout,显式 `--reveal` 才允许;`--out` 继续安全写文件。restore 会先验证备份再原子替换,失败清理临时文件且不污染 live。项目任务预算为 16,并发保持 4;根 lock 版本已与 package 1.2.0 对齐,fast-uri 3.1.5 已锁内升级,`pis npm audit` 0。
- **后续候选:** 收紧 add/modify 的命令行 key 历史暴露;Pi 发布修复版后升级全局 CLI 并移除临时 override;DeepSeek 充值后复测 completion。
## 2026-08-06 Stage 9 security and concurrency closure

- Renderer IPC is constrained: `runs.start`/`runs.resume` accept only project/run identity; preload has a fixed channel allowlist; frame IDs reject control characters/unsafe integers/null payloads; Electron rejects unexpected navigation, redirects, and webviews and checks the expected renderer URL.
- Pi launch policy requires an absolute regular-file executable. Default discovery ignores relative PATH entries; Windows npm `.cmd` shims are launched as `node + script argv` with shell disabled.
- `src/ipc/stdio.js` uses a 4 MiB byte framer and bounded in-flight queue. Run-record mutations use per-run lock-protected read-modify-write transactions.
- Approval rejection is persisted transactionally with failed status; `approval.decide` requires an explicit boolean; stdio response writes are bounded under output backpressure. Fresh evidence: `npm test` 155 tests / 149 pass / 0 fail / 6 Windows skip; audit 0; desktop static smoke, package dry-run, desktop build, packaged startup smoke, and diff check pass. Remaining external risks: clean-machine Electron download needs network; add/modify CLI key history and upstream Pi dependency fixes remain candidates.
- Private-machine GUI install is reproducible via `scripts/install-desktop-shortcut.ps1`: it installs the complete Electron runtime under `%LOCALAPPDATA%\\pis-desktop`, creates Desktop/Start Menu shortcuts, and binds `Ctrl+Alt+P`; generated `.lnk` and installed binaries stay outside Git.

## 2026-08-06 desktop launch/package correction

- The packaged Electron Pi shim path no longer uses the Electron host as a Node fallback, so Pi detection cannot recursively start the desktop executable.
- Packaging filters normalize Packager's relative paths and Windows/UNC/POSIX absolute paths; development-only `dist`, Electron dependencies, tests, docs, and `.pi` content are excluded.
- Fresh verification: 158 tests / 152 pass / 0 fail / 6 Windows skip; audit 0; desktop smoke/build/startup smoke pass; no secret-shaped matches in the scoped release diff.
