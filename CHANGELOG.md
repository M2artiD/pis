# Changelog

## Unreleased - 2026-08-06 CCS subscription resync

- Re-imported the current cc-switch subscriptions for both Claude and Codex formats: 4 Claude profiles and 10 Codex profiles, with official direct rows skipped as before.
- Removed the obsolete private `deepseek` and `deepseek-official` profiles. Active/default provider remains `botcf-4`; no DeepSeek provider remains in the private store or active `models.json`.
- This is runtime data synchronization only; the reusable workflow control skill contract is unchanged.

## Unreleased - 2026-08-06 security/concurrency verification

- Restored the async mutation-lock API contract so lock contention is returned as a rejected Promise; added regression coverage for same-process async contention.
- Fresh verification: `corepack npm test` = 101 tests / 95 pass / 0 fail / 6 Windows skip. `npm audit` remains deferred because registry TLS is unavailable in this phase.

## Unreleased - 2026-08-06 provider input and mutation safety

- Added a process-wide mutation lock with a recovery journal around CLI and `piconfig` writes; stale locks are PID/age checked and interrupted journals are preserved.
- Bounded cc-switch imports: regular-file database validation, 64 MiB database cap, 512-row query cap, and 256 KiB `settings_config` cap before parsing.
- Hardened `ping` URL handling with HTTP(S)-only validation, credential rejection, a 2 KiB URL cap, and manual redirect handling.
- Fresh verification after the async lock contract fix: `corepack npm test` = 101 tests / 95 pass / 0 fail / 6 Windows skip. `npm audit` is intentionally deferred because the registry TLS check is unavailable.

## Unreleased - 2026-08-06 Stage 9 security/concurrency closure and Stage 10 completion

- Synced the final Stage 9 closure from `stage9/w1@a28bc83`: renderer IPC cannot choose an executable or argv; Electron navigation and preload channel boundaries are explicit; Pi launch resolves absolute regular-file executables and Windows npm shims without shell; stdio input/output are bounded; run-record mutations are lock-protected transactions; approval decisions are explicit and rejection audit is transactional.
- Fresh Stage 9 evidence: `npm test` 155 tests / 149 pass / 0 fail / 6 Windows skip; audit 0; desktop static smoke, package dry-run, desktop build, packaged startup smoke, and diff check pass; staged secret scan found 0 hits.
- Private GUI shortcut synchronization is finalized at `stage9/w1@554083c`: the complete Electron runtime is installed under `%LOCALAPPDATA%\\pis-desktop`, and Desktop/Start Menu shortcuts plus `Ctrl+Alt+P` are verified locally. The runtime stayed alive for 6 seconds in a packaged startup smoke and exited with no residual `pis-desktop.exe` processes. These generated artifacts are intentionally not in Git.
- GitHub sync is complete for `M2artiD/pis`: `main` is `183b177` and the sanitized private Stage 9 consumer is `stage9/w1` at `88f7632`; npm was not published or changed. `pis-harness` remains local-only and untouched by this sync.
- Stage 10 public extraction is complete at `pis-harness@75f96bc` (10.0-10.6): 40 tests green, audit 0, secret scan 0, public-release gate passed; public harness core/service/adapters/desktop, DSH contract adapter, examples, skill, docs, and CI are delivered. Private provider records, paths, memory, and skills were not exported.

## Unreleased - 2026-08-05 Stage 9 Wave 1 closure

- Synced the A07 bounded run-record consumer fix from `stage9/w1@7aba0e8`: persisted run JSON is capped at 1 MiB and read through a file descriptor; oversized or malformed records are ignored.
- Synced shared workflow contract/docs from `.agent@a70d375` (`pi-workflow-control` and changelog).
- Fresh evidence: `stage9/w1` has 143 tests / 137 pass / 0 fail / 6 Windows skip, executable build and `npm audit --omit=dev` (0 vulnerabilities); `pi-workflow` has 94 tests / 92 pass / 0 fail / 2 Windows skip under Corepack npm 12.0.2, typecheck, UTF-8, and RPC smoke all pass.

## [Unreleased] - 2026-08-05(阶段 9 Wave 1)

- Wave 1 headless service 核心(A05–A10)全部落地并经主 Agent复核,代码位于 worktree `stage9/w1`(branch `stage9/w1`),实现提交 `198d857`,安全复核提交 `221287d`;pi-workflow 仓库零改动(纯只读消费)。
- A05 service facade:`src/service/index.js` 组合根,无 Electron 依赖,可被 `pis service` daemon 或未来 GUI main 托管;settings()/paths() 提供查询面。
- A06 providers 域:`src/service/providers.js` 18 个操作(list/current/getStack/show/ping/add/use/setStack/metadata/off/remove/rename/modify/importCcSwitch/restore/doctor),maskedProfile 永不回传 apiKey;import-ccs dry-run/结果同样只回传 maskedProfile,service 层可被 GUI renderer 经 IPC 间接调用,明文 key 不出 service。
- A07 runs 域:`src/harness/runs/`。run 记录 `~/.pis/runs/<runId>.json`(writeTextAtomic 原子写);lease 同 owner 复活可重取、异 owner 60s 心跳新鲜期拒绝;start/pause(win32 不支持优雅暂停,明示)/resume/cancel/poll;状态派生(GATE 拦截→waiting_approval、暂停→suspended、崩溃→crashed)。
- A08 Pi 适配:`src/harness/pi-client/`。spawn argv 数组 + 显式安全 env 白名单 + detached;diagnostics/doctor 检查复用同一白名单;`allowGates` 只从受信 option 注入;GATE_BLOCK_MARKER 与 `.agent/pi-workflow/extensions/completion-gate.ts` 逐字一致;权威路径核验为 `<project>/.pi/workflow/state.json` 与 completion.json(.failed.json),修正 wave 0 architecture 文档的 `.pi/state.json` 笔误。
- A09 会话观察:`src/harness/session/` 只读 manifest/evidence jsonl/心跳,evidence 单文件 4 MiB 有界读。
- A10 IPC:`src/ipc/channels.js` 五通道(providers/runs/approval/evidence/settings/diagnostics)契约 + dispatch;`src/ipc/stdio.js` 行协议 daemon;`pis service` 子命令已挂进 `src/cli.js`。
- approval 审计闭环:waiting_approval 直接恢复 = 隐式批准,必落账 grant 再消费;rejected run 拒绝 resume;spawn 失败(含同步参数错误)结构化落账不崩 daemon;close/error 按 child+attempt 身份收敛并清理 finished child,不覆写 cancelled/旧 attempt。
- 防御性边界:state/completion JSON 1 MiB 有界读,session heartbeat/runId 与 runs 文件路径拒绝 traversal/ADS 形态;所有新增回归均不回传原始 key。
- 验证:全量 **142 tests / 136 pass / 0 fail / 6 Windows skip**;focused A05–A10 45/45;真实 `pis service` 进程端到端帧往返通过;`npm.cmd run build:exe` 成功,`dist/pis.exe --version` 返回 `1.2.0`;`npm.cmd audit --omit=dev --audit-level=high` 为 0 vulnerabilities;diff check 与新增行 secret scan 全过。
- Wave 2 遗留:路由域(A11)、approval UI 面(GUI 未开工)、IPC 身份与 payload shape 校验、resume argv/会话参数、Pi executable 绝对路径、双进程 runs 写竞争、`dist/pis-desktop.exe` 打包与 Electron preload CJS;detached 孤儿孙进程和 Windows ACL 仍为既有接受风险。

## [Unreleased] - 2026-08-05(阶段 9 Wave 0)

- 阶段 9 启动:Pi-native Agent Harness Desktop Control Plane。目标产物 `dist/pis-desktop.exe`(Electron GUI + 本地 service/IPC + provider/stack 管理 + Pi 子进程适配,复用 `@qiyan/pi-workflow`);Pi 不重写、pi-workflow 不塞 GUI 代码。
- Wave 0 交付四份产品契约(`docs/plans/stage9-*.md`):产品需求(FR-1 provider/stack、FR-2 五 Agent 路由、FR-3 运行生命周期、FR-4 verdict/evidence、FR-5 Pi/provider 故障、NFR-1 密钥与隐私、NFR-2 数据恢复、NFR-3 回归)、系统架构(分层/进程模型/单写路径/IPC 通道草案/模块所有权 A05–A14)、GUI 流程(七页面 + 状态三层映射 + 四流程)、安全威胁模型(STRIDE 10 项 + 已继承缓解 + 明确接受风险)。
- 独立审查 11 finding(2 HIGH/4 MED)全部闭合:mask.js 与 `redact()` 双层 sanitize 事实化、状态徽章三层映射表、pause 与 `BLOCKED` 终态解耦、approval 单次授权机制(architecture §5.5)、路由覆盖写 `.pi/agent-route.json`、存活信号以子进程+state.json 为准。
- 验证:Wave 0 为纯文档,无代码改动;下一波 Wave 1 起每个 API 配 focused tests。

## [Unreleased] - 2026-08-05

- `.pi/workflow.json` 完成门迁移到 `completion.requirements`(schemaVersion 1):node-tests(command)、bundle-built(file)、no-secrets(secret-scan on git HEAD)、change-scope(git-scope subdir);`contextFiles`/`agents`/`limits` 原样保留,legacy `completion.commands` 移除
- `pi-workflow` 0.3.x 安全收口(独立 adversarial review 14 项全修):claim 自 pid 投毒与 pid=0 永久 LOCKED 修复、ReDoS 运行时探针(嵌套歧义不再挂死 gate)、FAIL 保留绑定 runId+verdict sha256、verdict 写入前 runId 门禁、git 仓库身份校验(防 GIT_DIR 环境欺骗)、有界读、落地前 confinement 重验
- 验证:`pi-workflow` 92 pass / 0 fail / 2 Windows skip,typecheck、UTF-8、RPC smoke 全过;`pis` 86 pass / 0 fail / 6 Windows skip;共享同步提交 `.agent@9720d22`
- 清理 Windows 保留名残留 `nul` 文件并加入 `.gitignore`

## [Unreleased] - 2026-08-04

- npm 发布包改为 scoped 名称 `@m2atrid/pis`，CLI 命令仍保持为 `pis`。
- `@qiyan/pi-workflow` 0.3.0:完成门从信任模型改为独立 verifier。`.pi/workflow.json` 的 `completion.requirements`(schemaVersion 1,≤32 条)为唯一完成来源,六类 requirement(command/file/review/secret-scan/git-scope/live-equality)全部由 verifier 自行计算 verdict;模型 summary/evidence 只作为 redacted+sha256 的 display-only claims,永不满足 requirement
- legacy `completion.commands` 在 requirements 缺失时 coerce,两者同时存在 → SCHEMA_VERSION,均缺失 → MANIFEST_MISSING
- 完成协议:全部通过 → 独占 `completion.claimed`(wx)→ state.json DONE(round-state 冲突规则)→ 原子 completion.json;失败 → VERIFY_FAILED、无 claim/DONE/terminate,落 FAIL verdict
- 独立安全审查后加固:secret-scan 4 MiB 总预算 + ReDoS 嵌套量词拒绝、读后 size 复核、redact 扩展(AKIA/JWT/ghp_/github_pat_/xoxb-/40-hex)、win32 大小写折叠路径围栏与 ADS 冒号拒绝、随机独占原子写、ANSI 转义审批提示
- 验证:`pi-workflow` 55 pass / 0 fail / 1 Windows skip,typecheck、UTF-8、RPC smoke 全过;共享同步提交 `.agent@75b3bec`

## [Unreleased] - 2026-08-01

- 新增 `pis stack <names...> [--default name]`:原子写入多个托管 provider,为 Pi 多 Agent 的跨模型分工提供配置底座
- `pis use` 保持单 profile 兼容语义;`current` 同时核对默认项和全部挂载项
- 删除、重命名和修改保护扩展到所有已挂载 profile,不只默认项
- `applyProviders` / `activateProfiles` 复用现有写前备份、所有权边界与原子写机制
- TUI 新增 stack 多选、默认 profile 选择与确认流程
- profile 支持逐模型 `reasoning`/`input`/`contextWindow`/`maxTokens`;旧数据不再统一虚报 reasoning/image
- `pis add --model-metadata <json|@file>` 写入新 profile 能力;`pis metadata <name> <json|@file>` 无需再次传 key 即可更新存量或活动 stack
- `.pi/model-metadata/` 保存不含凭据的可复现 capability 配置;live 迁移会校验 store/live key 一致而不输出值
- 接入 `@qiyan/pi-workflow` 0.2.0:完整共享技能根、任务/并发/超时限制、三轮 checkpoint 和阶段同步契约
- `import-ccs` 对同一 app type 的同名 SQLite 记录明确优先 `is_current=1`,不再依赖 `sort_index` 或 SQL 返回顺序
- 新增无凭据的 `xixiapi/gpt-5.6-sol` capability metadata;四 provider stack 的项目 metadata、私有 store 与 live Pi 三方一致
- 本机真实验证三个 GPT profile(两个模型 ID)的推理、PNG 视觉和跨 provider 父/子 Agent 链;DeepSeek `/models` 200、completion 402,按用户要求保留当前 key
- `@qiyan/pi-workflow` 五个 bundled Agent 统一路由到 `xixiapi/gpt-5.6-sol`;delegated checks 后必须由主 Agent亲自复核 diff、测试与 live 状态再 recap
- `pi-workflow` 固定 Corepack npm 12.0.2 与版本化 override,本地 installed tree 使用 `brace-expansion` 5.0.9 且 audit 为 0;旧 npm 被硬拒绝,install scripts 默认拒绝
- 子 Agent 定义限制为 64 KiB 普通文件,畸形 YAML/非字符串字段只跳过单个 Agent,并拒绝符号链接、控制字符、glob-like 或无界 model 引用;package resource 路由要求精确路径
- `pis env <name>` 默认拒绝向 stdout 输出凭据;`--out` 保持备份+原子写与终端脱敏,只有显式 `--reveal` 才输出真实值,且拒绝与 `--out` 同时使用
- `pis restore` 先校验备份正文与元数据,再以独占随机临时文件原子替换;写入/rename 失败清理临时文件,损坏备份不修改 live 或 store
- 项目多 Agent 任务预算从 8 提升到硬上限 16,实际并发仍保持 4;package-lock 根版本通过 npm 对齐到 1.2.0,旧实现计划标记为历史基线
- 测试 92 个:86 pass / 6 个 POSIX 权限测试在 Windows skip
- 收口阶段新披露的 `fast-uri` 3.0.0–3.1.4(GHSA-7p8r-x3mc-p8w7,dev 链 ajv 传递依赖):lockfile 内升到 3.1.5 并在干净安装沙箱复核,`pis npm audit` 恢复 0
- 完成六阶段迁移审计:`pis npm audit` 0;`pi-workflow` 20/20 + typecheck + UTF-8 + RPC + skill validator 全过,audit 新报 undici 1 high/1 moderate(pi-coding-agent ≥0.75.4 上游依赖,修复需破坏性降级,列为上游残余);项目 metadata、私有 store、live Pi 三方一致(api/baseUrl/model/key/metadata 五等)

## [1.2.0] - 2026-07-26

**OpenAI 格式中转适配**:

- `--api` 支持三种:`anthropic` / `openai`(chat completions)/ `openai-responses`(codex 系中转常用的 Responses 线协议)
- **`pis import-ccs --codex`**:导入 cc-switch 的 codex 类(OpenAI 格式)中转——解析 config.toml 的 `base_url`/`model`/`wire_api` 自动选择 api 类型;本机实测导入 8 个(含 responses 协议识别、官方直连跳过)
- **跨类型同名保护**:codex 导入撞上 claude 类同名 profile 时自动加 `-oai` 后缀,绝不覆盖(实测 amiya/any/flowith 双版本并存)
- `pis env` 对 openai 系 profile 导出 `OPENAI_BASE_URL/OPENAI_API_KEY/OPENAI_MODEL`
- openai 系 add 时缺 `/v1` 结尾给出提示;ls/交互菜单显示 `oai-resp`/`openai` 类型标签;交互添加流程增加接口格式选择
- E2E:真实 pi 0.82.1 确认 `openai-responses` 托管条目可被 `--list-models` 列出
- 测试 58 个全绿

## [1.1.0] - 2026-07-26

第二轮自查修复 + UI 升级:

- **fix:备份文件名加入 pid**——两次独立 pis 命令同秒执行时,备份曾会同名静默覆盖,restore 丢一代快照
- **fix:`mergeEnv` 识别 `export KEY=` 前缀行**,不再追加重复键
- **fix:纯中文名供应商导入用 `ccs-N` 别名兜底**,不再整条跳过(中文圈 cc-switch 常见命名)
- **feat(tui):驻留式交互菜单**——标题栏显示版本与当前激活项;导入/新增/ping/体检等查看类操作完成后回到菜单,切换成功或选退出才结束(贴近 cc-switch 面板使用感)
- 提交钩子实战检验:一条 75 字符的提交头被 commitlint 当场拒绝(header-max-length),规则真实生效
- 测试 51 个全绿

## [1.0.1] - 2026-07-26

按 ccs 家族(cc-switch 等)真实 issue 清单做的部署审计与修复:

- **fix(store):baseUrl 尾斜杠规范化**(add/modify/激活兜底三处)——沙箱实证曾原样透传 `https://x/`,有双斜杠请求风险(cc-switch #5758 同类)
- **fix(cli):restore 后托管状态同步**——沙箱实证曾出现 `off` 清不掉恢复条目的孤儿(cc-switch #5757 "provider not found" 同类根源);现在恢复后 managedProviders/active 以文件为准
- **fix(import):锁库/坏库给出可操作提示**(cc-switch #5745 "database is locked" 同类)
- 审计通过项:合并式写入不覆盖用户配置(#5783/#5770 类,顶层键与手写 provider 实测保留)、空 key 校验(#5763 类)、激活删除保护、掩码显示(#5743 类)
- docs:ping 标注"可达≠可用"(#5747 误报类)
- 测试 48 个全绿

## [1.0.0] - 2026-07-26

**1.0 里程碑:ccs 对齐完成。**

- **`pis env <name> [--out .env]`**:导出 ANTHROPIC_BASE_URL / AUTH_TOKEN / API_KEY / MODEL;`--out` 时与既有 .env 合并(替换同名键、保留无关行、写前备份、原子写、stdout 脱敏),无 `--out` 时输出到 stdout 便于重定向
- ccs 对齐终态:add(位置参数)/ls 版式/switch/sw/delete/del/rename/mv/modify/激活保护/星号掩码/✅ 反馈 ✓;测活(ping)✓;env 导出 ✓;交互 TUI 与单文件 exe 为 pis 增强项。ccs 的 template/update/uninstall 不做——由 npm / build:exe 天然覆盖(README 有映射说明)
- 测试 44 个全绿(单元 + CLI 子进程 + 真实 pi E2E)

## [0.5.0] - 2026-07-26

- **`pis ping [name]`**:反代连通性测试(仿 cc-switch 测活),并发 HEAD、显示 HTTP 状态与延迟,任一不可达退出码 1;交互菜单同步新增"⚡ 测试全部反代连通性";`doctor --net` 复用同一实现
- 本机实测:5 个中转站 4 可达(amiya 37ms / any ~1.2s / botcf ~3.8s / deepseek 401 正常),flowith 本地代理未启动(ECONNREFUSED)
- fix:仅 `import-ccs` 时探测 sqlite,其余命令不再打印 ExperimentalWarning
- 测试 40 个全绿;修复测试死锁(spawnSync 阻塞父进程事件循环导致本地测试服务器无法应答,已改异步 spawn 并留注释)

## [0.4.0] - 2026-07-26

- **单文件终端 exe**:`npm run build:exe` 产出 `dist/pis.exe`(~84 MB,内含 Node 运行时,免装 Node 直接运行;纯终端界面,无 GUI 窗口)。工具链为 Node 官方 SEA + esbuild + postject
- exe 内实测:version/help/ls/doctor/import-ccs(含 node:sqlite)全部正常
- 入口改造:去顶层 await(SEA 的 CJS 打包要求)、SEA 环境跳过 sqlite respawn、版本号编译期注入(esbuild define)

## [0.3.0] - 2026-07-26

界面与工作原理对齐 ccs(shuiyihan12/ccs):

- **命令面对齐**:`add <name> <key> <url>` 位置参数;别名 `switch`/`sw`(=use)、`delete`/`del`(=rm)、`rename`/`mv`、`status`(=current);新增 `modify <name> <key> <url>`
- **列表版式对齐**:`🔄 当前配置` + `⚙️ 可用配置`,`✓ (激活)` / `•` 标记,`➤` 明细行(Base URL / API Key / API / Models)
- **保护机制对齐(工作原理)**:激活中的配置**禁止删除/重命名/修改**,提示先切换(ccs 同款防呆);切换反馈 `✅ 已切换到配置: X`,并提示 pi 特性:无需重启、/model 热加载
- key 掩码改为 ccs 星号风格(`sk-1****def`,保持前4后3 高遮蔽)
- 测试 37 个全绿(新增 7 个 ccs 对齐用例)

## [0.2.0] - 2026-07-26

- **交互式 TUI 菜单**:直接运行 `pis` 进入(@inquirer/prompts),上下键选反代激活、导入 cc-switch、新增 profile(key 输入不回显)、体检;非 TTY 下保持打印帮助
- CLI 层迁移到社区标准包:commander(命令解析)+ chalk(着色);核心模块保持零依赖,30 个测试全绿
- **Angular 提交规范强制**:commitlint(config-angular)+ husky commit-msg 钩子(坏消息已实测被拒)

## [0.1.0] - 2026-07-26

首个可用版本(v1):

- `add/ls/use/off/current/show/rm`:profile 管理与一键激活(写 pi 的 `models.json` + `settings.json` 默认模型)
- `import-ccs`:从 cc-switch 的 SQLite(`~/.cc-switch/cc-switch.db`)导入 claude 类供应商;本机实测导入 5 个中转站、正确跳过官方直连条目
- `restore`/自动备份:写前备份至 `~/.pis/backups/`(轮转 20 份),原子写入
- `doctor`:只读环境体检(pi 版本、models.json 合法性、托管一致性、fd/rg、可选 `--net` 连通性)
- 安全:终端输出全程 key 脱敏;只托管自己创建的 provider 条目,同名非托管条目拒绝覆盖
- 测试:29 个 node:test(单元 + CLI 子进程 + 真实 pi 0.82.1 端到端,沙箱 `PI_CODING_AGENT_DIR`)
- 2026-07-26 项目启动:实现计划见 docs/plans/2026-07-26-pis-v1.md
## Unreleased - 2026-08-05 Stage 9 Wave 2A

- Synced consumer commit `stage9/w1@6d748bd`: project Agent route preview/apply, strict IPC payload/frame validation, bounded symlink-resistant session/verdict reads, provider restore/backups, and redacted approval audit history.
- Shared `.agent` route contract now accepts only exact bounded `provider/model` references and never rewrites bundled frontmatter.
- Verification: pis 148 / 142 pass / 0 fail / 6 Windows skip; pi-workflow 95 / 93 pass / 0 fail / 2 Windows skip; typecheck, audit, diff check, and static desktop smoke pass.
## Unreleased - 2026-08-05 Stage 9 Wave 2B

- Consumer delivery now includes the Electron desktop boundary and reproducible `dist/pis-desktop.exe` packaging; generated runtime files remain ignored.
- The shared route/IPC/session contract is synchronized with the desktop security requirements: sandboxed preload, strict IPC, masked provider data, bounded evidence reads, and project-only route writes.
- Fresh evidence: pis 148 / 142 pass / 0 fail / 6 Windows skip; pi-workflow 95 / 93 pass / 0 fail / 2 Windows skip; typecheck, UTF-8, RPC, audit, desktop static smoke, package dry-run, build, and startup smoke pass.
