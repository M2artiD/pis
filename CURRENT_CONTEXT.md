# CURRENT_CONTEXT — pis

## 2026-08-05 Wave 1 closure (authoritative handoff)

- Stage 9 consumer fix is `stage9/w1@7aba0e8`: A07 run-record reads are descriptor-bounded with a 1 MiB cap; oversized and malformed records are unavailable rather than parsed.
- Shared workflow contract sync is `.agent@a70d375`: `pi-workflow-control` now documents the same run-record read limit. `.agent` user-existing changes remain untouched.
- Verification evidence: `stage9/w1` `npm test` = 143 / 137 pass / 0 fail / 6 Windows skip; `npm run build:exe`; `npm audit --omit=dev` = 0; `dist/pis.exe --version` and `--help`; no-NUL scan and `git diff --check` pass. `pi-workflow` under Corepack npm 12.0.2 = 94 / 92 pass / 0 fail / 2 skip; typecheck, UTF-8, and RPC smoke (33 commands/resources, risk gate 126) pass.
- Git boundary: `stage9/w1` is clean on branch `stage9/w1`; `.agent` retains only the user's pre-existing modifications/untracked skill files; this `pis` synchronization is scoped to the three handoff documents.
- Remaining Wave 2 work is unchanged: A11 routing, approval UI, IPC identity/payload validation, resume argv/session parameters, absolute Pi executable policy, cross-process run-write coordination, and Electron `dist/pis-desktop.exe`/preload CJS.

一页纸现状(2026-08-05):

- **是什么:** 面向 ccs/cc-switch 用户的 pi coding agent 供应商管理器,反代一键接入。仓库:`C:\Users\qiyan\Desktop\pi\pis`(git main 分支)。
- **状态:** v1.2.0 之上的未发布开发态,Pi/Codex/CC 工作流迁移与完成门安全收口已完成。**阶段 9(桌面控制面)Wave 0–2 已交付**:产品契约(`docs/plans/stage9-*.md`,独立审查 11 finding 全闭合)、Wave 1 headless service 核心(A05–A10,`stage9/w1@221287d`)、Wave 2A 项目路由域(`stage9/w1@6d748bd`,`.pi/agent-route.json` 精确 `provider/model` 覆盖层 + 严格 IPC)、Wave 2B Electron 桌面消费端(`stage9/w1@cac635f`,sandboxed main/preload + renderer 七视图 + `dist/pis-desktop.exe` 打包)。代码在 worktree `stage9/w1`(branch `stage9/w1`,路径仅本机记录);文档以 main 为准。全量 **148 tests / 142 pass / 0 fail / 6 Windows skip**,desktop static smoke、打包启动 smoke、`npm audit --audit-level=high`(0)全过;`pi-workflow` 95 tests / 93 pass / 0 fail / 2 Windows skip。
- **阶段 9 关键决策:** key 显示=长度掩码(首4+末3)+ pattern 识别(`pi-workflow redact()`,pattern 集不在 src/mask.js);GUI 状态徽章三层映射(crashed/suspended/waiting approval 由 harness run 记录派生,`BLOCKED` 是 pi-workflow 终态);pause=run 记录 suspended 不写 state.json;approval"批准一次"= run 记录 grant 落账再消费(§5.5 审计闭环,waiting_approval 直接恢复=隐式批准同样落账);路由覆盖写项目级 `.pi/agent-route.json`(不改 .agent frontmatter);存活信号=子进程 alive + state.json 轮询(JSONL 不承诺)。**权威状态路径是 `.pi/workflow/state.json`(非 `.pi/state.json`,wave 1 实测核验,已修 architecture 文档)**。
- **完成门(阶段 8):** `workflow_complete` 由独立 verifier 计算 verdict,`.pi/workflow.json` 的 `completion.requirements` 是唯一完成来源,本仓库已迁移为四条:node-tests(command)、bundle-built(file)、no-secrets(secret-scan git HEAD)、change-scope(git-scope)。模型 summary/evidence 只是 display-only claims。安全收口:claim 事务协议可自恢复(自 pid 投毒/pid=0 不再永久 LOCKED)、ReDoS 运行时探针、FAIL 保留绑定 runId+sha256、git 身份校验防环境欺骗、有界读。
- **用户侧现状:** 已挂载 `botcf-4`、`my-codex`、`deepseek-official`、`xixiapi`,默认 `botcf-4`;四项 key 均在 store/live 间保持一致。`xixiapi` 使用 `openai-responses` 与 `gpt-5.6-sol`,已通过模型发现、文本、视觉和 read tool-call 实测;DeepSeek completion 仍为 402 余额不足,按用户要求继续保留现有 key。
- **真实数据:** `~/.pis/pis.json` 保存全部 profile;活动 `models.json` 只包含当前 stack。无效/失效 profile 仍保留在 store,未删除。
- **关键机制:** 托管所有权在 `~/.pis/pis.json` 的 `managedProviders`;写 `models.json`/`settings.json` 前自动备份到 `~/.pis/backups/`;`PI_CODING_AGENT_DIR`/`PIS_HOME` 可重定向(测试沙箱用)。
- **技能迁移:** `@qiyan/pi-workflow` 0.3.x 挂载完整可信 `~/.agent/skills` 根目录和项目 `.pi/skills`;planner、worker、scout、reviewer、verifier 统一路由到 `xixiapi/gpt-5.6-sol`。共享同步基线 `.agent@840ea7d`(本轮仅更新控制 skill/CHANGELOG,用户既有改动保留)。
- **事实来源:** pi 配置 schema 取自本机安装包 `docs/models.md`/`docs/settings.md`/`dist/config.js`(0.83.0);xixi 以 `~/.cc-switch/cc-switch.db` 的 `providers` 表为权威,限定 `app_type=codex`、`name=xixiapi.cc`,同名行优先 `is_current=1`。
- **依赖完整性:** `pi-workflow` 通过 Corepack 固定 npm 12.0.2,将 Pi 0.83.0 的本地 `brace-expansion` 实际解析为 5.0.9;旧 npm 被 `devEngines` 拒绝。当前 audit 余项为 `pi-coding-agent` 上游 `undici`(1 high/1 moderate,修复需破坏性降级,与 brace-expansion 同类上游边界);全局 Pi CLI 仍带上游 shrinkwrap 的 5.0.7,继续由 `defaultProjectTrust=ask`、64 KiB 普通 Agent 文件上限、frontmatter 类型检查、非 pattern model 引用和精确 resource 路径降低暴露面。
- **安全收口:** `pis env` 默认拒绝明文 stdout,显式 `--reveal` 才允许;`--out` 继续安全写文件。restore 会先验证备份再原子替换,失败清理临时文件且不污染 live。项目任务预算为 16,并发保持 4;根 lock 版本已与 package 1.2.0 对齐,fast-uri 3.1.5 已锁内升级,`pis npm audit` 0。
- **Wave 1 安全收口:** service/IPC 不回传导入明文 key;Pi、diagnostic、doctor 子进程使用显式安全环境;state/completion/session/run 读取有界且路径校验;attempt close/error 按 child+attempt 身份收敛。**Wave 2 已闭合:** A11 路由域(项目级 `.pi/agent-route.json`,原子写 + 备份)、approval UI(approve-once/reject,run 记录 grant 落账)、resume argv/会话参数、Electron preload CJS(sandbox 约束)与 `dist/pis-desktop.exe` 打包。**后续候选:** IPC 身份/payload shape 校验补强、Pi executable 绝对路径策略、双进程 runs 写竞争;另保留 add/modify 命令行 key 历史暴露、Pi 上游修复版升级、DeepSeek 402 余额复测和干净机器 Electron 工件网络下载(缓存只是加速)。
## 2026-08-05 Wave 2A authoritative handoff

- Stage 9 headless consumer is committed at `stage9/w1@6d748bd`(worktree `C:\Users\qiyan\Desktop\pi\stage9-w1` 或同仓库 stage9-* worktree 规则)。
- Routes are project-scoped, exact `provider/model`, atomically written with backups; IPC now covers routes/evidence/approval history/provider restore/backups; readers are bounded and reject symlink inputs.
- Current verification: pis 148 tests / 142 pass / 0 fail / 6 Windows skip; pi-workflow 95 / 93 pass / 0 fail / 2 Windows skip; typecheck, audit, diff check, and desktop static smoke pass.
- Wave 2B implemented Electron main/preload/renderer and `dist/pis-desktop.exe`; user-existing `.agent` files remain preserved.
## 2026-08-05 Wave 2B closure

- Electron desktop consumer is implemented under `stage9-w1/desktop/` with a sandboxed main/preload boundary and strict service IPC. The renderer only receives masked provider data and sanitized evidence.
- `stage9-w1/package.json` includes `desktop/` in its npm package boundary; `.pi/workflow.json` independently verifies the large `dist/pis-desktop.exe` with a bounded size/existence command and allows desktop source paths.
- Fresh verification: stage9 pis 148 / 142 pass / 0 fail / 6 Windows skip; `npm audit --audit-level=high` 0; pi-workflow 95 / 93 pass / 0 fail / 2 skip; typecheck/UTF-8/RPC, package dry-run, static smoke, build, and 5-second packaged startup smoke pass.
- Remaining risk: the Electron cache path is a build acceleration only; a clean machine still needs network access to download the pinned Electron 43.3.0 artifact with normal TLS verification.
