# working.md — pis 交接记录

## 2026-08-06 current checkpoint

## 2026-08-06 CCS subscription resync

- Ran `node bin/pis.js import-ccs` and `node bin/pis.js import-ccs --codex` against the current cc-switch database; imported 4 Claude profiles and 10 Codex profiles. Official direct rows were skipped because they have no relay base URL.
- Removed obsolete private profiles `deepseek` and `deepseek-official`; active/default remains `botcf-4`, and a masked store/models audit found no DeepSeek provider.
- Runtime data only: no reusable workflow contract changed, so the controlling skill remains unchanged. No credential values were written to project files or logs.

## 2026-08-06 security/concurrency patch verified

- `src/lock.js` adds a process-wide mutation directory lock and journal around CLI and `piconfig` writes. Live owners fail closed; stale owners are recovered only after PID/age checks, and interrupted journals are retained as recovery files.
- `src/ccswitch.js` now rejects symlink/non-file databases, caps the database at 64 MiB, limits imports to 512 rows, and bounds each `settings_config` at 256 KiB before JSON parsing.
- `src/ping.js` accepts only bounded HTTP(S) URLs without embedded credentials and never follows redirects.
- Fresh verification: `corepack npm test` = 101 tests / 95 pass / 0 fail / 6 Windows skip. Committed as `pis@073371b`; the registry TLS audit failure remains an external, non-blocking follow-up.

- Stage 9 final security/concurrency code is `stage9/w1@a28bc83`; private GUI shortcut/install synchronization is finalized at `stage9/w1@554083c`. The complete Electron runtime is installed locally under `%LOCALAPPDATA%\\pis-desktop`, with Desktop/Start Menu links and `Ctrl+Alt+P`; packaged startup stayed alive for 6 seconds and left no residual processes. Both commits are clean. The closure covers renderer command/argv injection, Electron navigation/preload gates, absolute Pi executable resolution, bounded stdio input/output, approval decision validation/transactional rejection audit, and run-record stale-snapshot write races.
- Fresh Stage 9 checks: `npm test` 155 tests / 149 pass / 0 fail / 6 Windows skip; audit 0; desktop static smoke, package dry-run, desktop build, packaged startup smoke, diff check, and staged secret scan (0 hits) pass.
- Shared reusable contract is `.agent@3dc2411`; `.agent` user-existing changes remain untouched. `pi-workflow` fresh checks are 95 tests / 93 pass / 0 fail / 2 skip, typecheck, UTF-8, and RPC smoke 33/risk 126.
- Stage 10 public extraction is complete at clean `pis-harness@75f96bc` (10.0-10.6): 40 tests green, audit 0, secret scan 0, public-release gate passed, and the public harness/service/adapters/desktop/DSH contract/docs/CI surface is delivered.
- GitHub sync: `M2artiD/pis` `main` is `183b177`; sanitized private Stage 9 consumer is remote `stage9/w1@88f7632`. The original local `stage9/w1` history remains unchanged locally; npm was not published and `pis-harness` was not touched.
- Remaining external/future risks: CLI key shell history, upstream Pi dependency update, DeepSeek 402 balance, clean-machine Electron download, Windows ACL, and detached grandchild cleanup.

## 2026-08-05 Stage 9 Wave 1 closure (historical)

- A07 run-record hardening landed in `stage9/w1@7aba0e8`; subsequent Stage 9 waves superseded this checkpoint.

## 2026-08-05 阶段 9 Wave 1:headless service 核心(A05–A10)

- 代码全部落在 worktree `stage9/w1`(branch `stage9/w1`,自 `346520b` 切出,路径 `C:\Users\qiyan\Desktop\pi\stage9-w1`,仅本机记录);主实现提交 `198d857`,本轮安全复核提交 `221287d`;与 pi-workflow 的契约只读消费,pi-workflow 仓库零改动。
- 交付模块:A05 `src/service/index.js`(组合根 facade,无 Electron 依赖,可被 GUI main 托管或 `pis service` 独立托管)、A06 `src/service/providers.js`(list/current/getStack/show/ping/add/use/setStack/metadata/off/remove/rename/modify/importCcSwitch/restore/doctor,maskedProfile 永不回传 apiKey)、A07 `src/harness/runs/`(run 记录 `~/.pis/runs/<runId>.json` + lease(同 owner 复活可重取/异 owner 60s 过期接管)+ start/pause(win32 不支持优雅暂停,明示)/resume/cancel/poll + 状态派生)、A08 `src/harness/pi-client/`(spawnPi argv 数组 + env 白名单 + detached、GATE_BLOCK_MARKER 与 completion-gate.ts:75 逐字一致、state/completion 权威路径 `.pi/workflow/`)、A09 `src/harness/session/`(只读 manifest/evidence jsonl/心跳,绝不写)、A10 `src/ipc/`(channels.js 通道契约 + dispatch 路由;stdio.js `pis service` daemon 行协议 + handleFrame 解耦)。
- **实测核验(修正 wave 0 文档):** 权威状态文件是 `<project>/.pi/workflow/state.json`(round-state.ts:118)与 `.pi/workflow/completion.json`/`completion.failed.json`(manifest.ts:744),**不是** architecture §5.2 写的 `.pi/state.json`;architecture 文档已在收口时修正。evidence ledger = `.pi/workflow/evidence-<pid>.jsonl`(evidence-ledger.ts:27),JSONL 行协议按 §5.2 仍不承诺为信号。
- **独立 review(23 项清单)后修复,全部有测试锚定:** ①approval 审计(HIGH):`waiting_approval` 直接恢复=隐式批准,必落账 grant 再消费(单次许可不绕过,`consumePendingGrant` 落账);②spawn 失败(HIGH):`attachChildHandlers` 挂 'error',结构化落账为 failed 不崩 daemon(`definitely-not-a-real-bin` 测试);③cancel/close 竞态:cancelled/spawn-failed 定局后 close 不再覆写(exitCode 保持 SIGTERM);④run 记录改 `writeTextAtomic` 原子写(NFR-2.1);⑤resume 前 pidAlive 存活检查,上次 attempt 活着拒绝并发(T-5);⑥start 校验 manifest schemaVersion(提供则必须 1);⑦DONE 无 PASS 徽章→failed(FR-4.4);⑧PROVIDERS_IMPORT 补齐 dispatch;⑨stdio LINE_CAP 注释诚实化(readline 先缓冲,阈值非上限);⑩evidence 单文件 4 MiB 有界读;⑪stdout EPIPE 容错;⑫cap 保头截断(gate marker 不丢);⑬logDir 改 `join(pisHome,'logs')`;⑭rejected run 不可 resume。未修(LOW,入 Wave 2 台账):approve requirementId 不校验、detectPi shell 引号脆、detached 孤儿孙进程(接受)、renewLease 每 poll 重写、双进程并发写竞争策略(§5.4)。
- **Wave 1 复核修复:** A06 import 结果改为 maskedProfile,IPC 不回传原始 apiKey;A08 spawn/diagnostic/doctor 子进程统一安全环境白名单,`allowGates` 只由显式受信参数注入;A07 非法同步 spawn 失败落账 failed,attempt close/error 按 child+attempt 身份收敛并清理已结束 child;A08 state/completion 1 MiB 有界读、session state/heartbeat 路径和 runId 校验。
- 测试:全量 **142 tests / 136 pass / 0 fail / 6 Windows skip**。focused A05–A10 回归 **45/45**;真实 `dist/pis.exe --version` 返回 `1.2.0`;`npm.cmd run build:exe`、`npm.cmd audit --omit=dev --audit-level=high`(0 vulnerabilities)、diff check、新增行 secret scan 全过。runs 测试用 `test/fixtures/fake-pi.cjs` 假 Pi 子进程;test script 限定 `node --experimental-sqlite --test "test/*.test.js"`。
- daemon 端到端:真实 `pis service` 进程(真管道)greeting + `settings.get` 帧往返通过。PS 陷阱:`$home` 是只读自动变量、RedirectStandardInput 需文件先存在、文件重定向追加不被 readline 感知(真管道才能验证行协议)。
- 遗留决策给 Wave 2:路由域(A11 routes)、approval UI 面(GUI 未开工)、IPC 身份与 payload shape 校验、resume 的 argv/会话参数、Pi executable 绝对路径策略、`~/.pis/runs` 双进程并发写策略、`dist/pis-desktop.exe` 打包与 Electron preload CJS;detached 孤儿孙进程和 Windows ACL 仍按既有接受风险记录。
- 同步:`.agent` 控制 skill/CHANGELOG 已提交 `840ea7d`;其余用户既有 `.agent` 改动未暂存或覆盖。

## 2026-08-05 阶段 9 Wave 0:桌面控制面产品契约(文档)

- 目标:把 Pi workflow 变成"可操作、可恢复、可审计"的桌面控制产品。三条不可动摇边界:①Pi 不重写(唯一执行引擎);②pi-workflow 不塞 GUI 代码(纯客户端消费);③明文 key 不进界面/日志/ledger/Git/终端。产物:`dist/pis-desktop.exe`(Electron GUI + 本地 service/IPC + provider/stack 管理 + Pi 子进程 → @qiyan/pi-workflow)。
- Wave 0 交付四份契约文档(`pis/docs/plans/stage9-*.md`):requirements(FR-1 provider/stack、FR-2 五 Agent 路由、FR-3 生命周期、FR-4 verdict/evidence、FR-5 Pi/provider 故障、NFR-1 key/telemetry、NFR-2 恢复、NFR-3 回归)、architecture(分层/进程模型/单写路径/IPC 通道/A05–A14 所有权)、ui-flows(七页面 + 状态三层映射 + F1–F4 流程)、threat-model(STRIDE 10 项,含已继承缓解与明确接受风险)。
- 独立审查(11 finding:2 HIGH/4 MED/5 LOW-INFO)全部闭合后的关键决策(防止 Wave 1 返工):①sanitize 是**双层**——`src/mask.js`(长度掩码)+ pi-workflow `redact()`(pattern 集在 workflow-utils.ts:45-58,不在 mask.js);②GUI 状态徽章三层映射(harness 决策 → state.json 权威状态 → 徽章),`crashed/suspended/waiting approval` 由 harness run 记录派生,`BLOCKED` 是 pi-workflow 终态绝不表示"可恢复暂停";③pause = 请求 attempt 检查点 → run 记录 suspended,不写 state.json;④approval"批准一次"= harness run 记录 grant + resume 重放 attempt(仅该 attempt 带 `PI_WORKFLOW_ALLOW_GATES=1`),不碰 completion-gate.ts;⑤路由编辑写**项目级** `.pi/agent-route.json` 覆盖层,绝不改写 .agent frontmatter(精确消费路径 Wave 1 核验);⑥存活信号 primary=子进程 alive + state.json 轮询,JSONL 行协议不承诺(manifest.ts ExtensionAPI 无 stdin/out 原语)。
- 波次进度:Wave 0 完成(独立审查闭合 + 主 Agent 复读),scoped commit 随波次收口落盘;下一波 Wave 1(服务层)从该提交之后继续。Electron 为唯一新增运行时依赖、preload 必须 CJS(sandbox 约束)、子进程 detached:true + run 记录持久化 pid。

## 2026-08-05 阶段 8:完成门安全审查收口 + 实际 manifest 迁移

- 独立 adversarial review(14 项)发现 2 HIGH + 4 MED + 其余 LOW/INFO,全部修复并测试:①claim 自 pid 投毒死锁(claim.runId 与 in-flight state 不符即视为 stale 可恢复,不再仅凭 pid 存活判断;pid 0/负数/超大按 dead,消除永久 LOCKED DoS);②ReDoS 嵌套歧义绕过语法守卫(运行时探针:错误尾字符探针 a*40+b/!/c、ab*20+c、a*40 在超时受限 node 子进程里跑 pattern,实测 safe 34ms / 杀手 pattern REGEX_UNSAFE 不挂父进程);③FAIL 保留不再信任伪造 PASS(仅当 runId 匹配 DONE state 且 sha256 等于 state.completionVerdictSha256 才保留);④torn-state(assertCompletionAllowed 在任何 verdict 写入前拦截异 runId 非终态);⑤GIT_DIR/GIT_WORK_TREE 环境变量欺骗(rev-parse --show-toplevel 身份校验 + core.quotepath=false,secret-scan/git-scope/review 共用);⑥stat 后无限读 OOM(有界 read 循环,cap+1);⑦atomicWriteConfined 落地前重验 realpath;⑧verdict.manifestSha256 改用整配置 hash;⑨runId-less 重试复用 crashed claim 的 runId。
- 验证:`pi-workflow` 94 tests → 92 pass / 0 fail / 2 skip(win32 symlink),typecheck/UTF-8/RPC smoke(33,risk 126)全过;共享同步提交 `.agent@9720d22`。
- 本仓库 `.pi/workflow.json` 已从 legacy `completion.commands` 迁移到 `completion.requirements`(schemaVersion 1):node-tests(command `npm.cmd test` 120s)、bundle-built(file `dist/pis.cjs`)、no-secrets(secret-scan scope git HEAD)、change-scope(git-scope allowedPaths=src/bin/test/memory/docs/scripts/dist/CHANGELOG/context/AGENTS/package/commitlint/.husky/.gitignore/.pi,subdir);`contextFiles`/`agents`/`limits` 原样保留。`npm test` 92 → 86 pass / 0 fail / 6 Windows skip。
- 删除 34 字节残留 `nul` 文件(Windows 保留名垃圾,node fs.unlink 以正常路径删掉;PowerShell \\?\ 与 cmd 均因设备名语义失败)并把 `nul` 写入 `.gitignore`,防止 git-scope 永久误报。
- 本阶段提交:pis `4224067`(refactor(workflow): migrate completion gate to requirements schema),从 `.agent@9720d22` 之后继续;继续排除用户 CHANGELOG/路由/skill/翻译/`triton-expert.md`;undici 上游残余仍只报告不改。

## 2026-08-04 阶段 7:completion manifest + 独立 verifier

- `workflow_complete` 不再信任模型:`.pi/workflow.json` 的 `completion.requirements`(schemaVersion 1,≤32 条)是唯一完成来源,所有 verdict 由 verifier 计算;legacy `completion.commands` 在 requirements 缺失时 coerce(两者都有 → SCHEMA_VERSION,都没有 → MANIFEST_MISSING;schemaVersion 非 1 → SCHEMA_VERSION)。
- 六类 requirement:`command`(argv-only、stdout/stderr 仅存 sha256、expectedExitCode)、`file`(regular 文件、size 上限 1 MiB/硬限 16 MiB、expect:missing、sha256 证据)、`review`(外部 reviewer 证据 JSON,verdict/reviewer 匹配)、`secret-scan`(scope git diff HEAD 或 paths,默认/自定义 pattern)、`git-scope`(changed paths 须在 allowedPaths 前缀内,subdir/exact)、`live-equality`(stdout sha256 与 expectedHash 相等)。
- 完成协议:全部通过 → `completion.claimed` 独占(wx)→ state.json DONE(round-state 冲突:异 runId RUNNING 不覆盖、同 runId 终态 LOCKED)→ 原子写 completion.json;失败 → VERIFY_FAILED 抛错、无 claim/DONE/terminate,但落 FAIL 版 completion.json。模型 summary/evidence 是 display-only claims(redact + sha256)。
- 审批门:仅可执行类(command/live-equality)在 headless 且无 `PI_WORKFLOW_ALLOW_GATES=1` 时拦截,只读类型不提示;TUI 提示渲染已做 ANSI/控制字符转义。
- 安全加固(Agent C 独立 review 后):secret-scan 总量 4 MiB 预算 + git diff 截断、pattern 嵌套量词 ReDoS 拒绝、读后 size 复核(TOCTOU)、redact 扩展 AKIA/JWT/ghp_/github_pat_/xoxb-/40-hex、win32 大小写折叠路径围栏 + 冒号(ADS)拒绝、atomicWrite 随机临时名 + wx + fsync、readBoundedFile 先 stat 后限量读。
- TDD 证据:`pi-workflow` 55 pass / 0 fail / 1 Windows skip(symlink),TypeScript、UTF-8、RPC smoke(33 commands/resources,risk gate 126)全过;typecheck 引入后先 4 fail 修到 0。legacy 两条 completion 测试保持绿(details.gates 只含可执行类)。
- 审计:Agent C 出 1 HIGH(H1 无上限 git diff + ReDoS)、6 MED、7 LOW/INFO → H1/M1/M2/M3/M4/L1/L2/L4/L6 已修;L3(claimed 对 runId 盲,设计即 LOCKED)、L5(git status 引号解析)与 I 级观察保留为已知边界。
- 共享同步:`.agent/pi-workflow` 已提交 `.agent@75b3bec`(`feat(wr): verifier-completed completion manifest with independent gates`),本轮 pis 提交从该 ID 之后继续,继续排除用户 CHANGELOG/路由/skill/翻译/`triton-expert.md` 与 `nul`;undici 上游残余仍只报告不改。

## 2026-08-01 阶段 6:凭据导出与 restore 原子边界

- `pis env <name>` 不再默认把真实环境变量写到 stdout:无 `--out`/`--reveal` 时退出 1 且只给安全提示;只有显式 `--reveal` 才输出真实值。`--out` 保持写前备份、原子写和终端脱敏;两参数同时使用会在渲染凭据前拒绝。
- restore 新增 `replaceFileAtomic`:同目录随机临时名、`wx` 独占创建、保留 POSIX 目标 mode、rename 后替换,任何失败均清理自身临时文件。命令先解析备份正文和 sidecar,损坏时用固定错误退出且 live/store 原样保留。
- `.pi/workflow.json` 将单轮任务数从 8 提升到硬上限 16,并发仍为 4,单任务超时仍为 10 分钟;这是任务预算提升,不是同时运行 16 个进程。
- 通过 `npm version 1.2.0 --no-git-tag-version --allow-same-version --ignore-scripts` 把 package-lock 顶层与根 package 版本从 0.3.0 对齐到 1.2.0,未引入依赖树漂移;旧实现计划已在自身与 README 标记为历史基线。
- TDD 证据:默认 env 泄露测试先以 `0 !== 1` RED,`--out`/`--reveal` 冲突测试也先 RED;原子 helper 缺失测试先以 ESM export 错误 RED。Fresh 完整回归为 92 tests:86 pass / 0 fail / 6 Windows skip,`npm audit` 为 0。
- 两路独立审计分别补出 stdout/stderr 通道断言、参数互斥、凭据渲染前门禁、坏备份先验校验、随机独占临时文件和失败清理。主 Agent 已逐条复核并保留跨文件 saveStore 失败与 Windows 自定义 ACL 继承为已知残余,未虚报为事务性恢复。
- 本阶段继续排除未跟踪 `nul` 与 `.agent` 中用户原有 CHANGELOG、路由、skill、翻译和 `triton-expert.md` 改动;仅同步项目文件与 `pi-workflow-control` 的复用契约。后续候选为 add/modify 命令行 key 的 shell history 暴露。
- 收口审计新披露:`pis` 侧 fast-uri 3.0.0–3.1.4(GHSA-7p8r-x3mc-p8w7,ajv dev 链)用 `npm update fast-uri --package-lock-only` 锁内升到 3.1.5,并在临时沙箱 `npm ci` 复核安装 3.1.5,audit 恢复 0;`pi-workflow` 侧 undici 8.0.0–8.8.0(1 high/1 moderate)为 pi-coding-agent ≥0.75.4 上游依赖,修复需破坏性降级到 0.75.3,与 brace-expansion 同类,列为上游残余不改。
- 主 Agent 亲自复核 live 证据:运行中的 cc-switch(12:57 启动)独占锁住 `~/.cc-switch/cc-switch.db`,node:sqlite 在 Windows 下对锁文件误报 `file is not a database`;改以当日 12:57 启动备份 `backups/db_backup_20260804_125705.db`(Python sqlite3 只读)取权威行 `xixiapicc-1785574178790`(app_type=codex、is_current=1),与 `~/.pis/pis.json`、live `models.json` 三方逐项比对:api/baseUrl/model/key/metadata 五等全为 true,key 仅做 sha256 前缀相等比较,未输出任何值。委托 live 审计 Agent 的 FAIL 报告(声称只有 claude 行)系其 Node 探针同样撞锁失败后产生的虚构结果,已由主 Agent 推翻并重新取证,未轮换、未删除任何 key。
- 控制 skill 复用契约同步提交为 `.agent@f7ba629`(`docs(skill): define secret export and restore contract`),本轮 pis 提交从 `.agent@b19eec4` 之后继续。

## 2026-08-01 阶段 5:依赖完整性与 glob 输入边界

- `pi-workflow` 基线审计为 1 high / 0 critical:`pi-coding-agent@0.83.0` 的发布 tarball 用 shrinkwrap 固定 `brace-expansion@5.0.7`。npm 10 的 audit fix、update、override 与 dedupe 均无法越过该边界。
- 拒绝两种假修复:顶层安装 5.0.9 仍保留 nested 5.0.7;手改根 lockfile 会让 audit 显示 0,但 clean install 实际仍装 5.0.7。
- 采用 Corepack 管理的 npm 12.0.2;npm 12 不再消费依赖 tarball 内的 shrinkwrap。根 override 绑定 `pi-coding-agent@0.83.0`,实际 installed tree 为 `brace-expansion@5.0.9` 且 overridden=true,本地 audit 为 0。旧 npm 10 被 `devEngines` 以 `EBADDEVENGINES` 拒绝。
- 两个现有 install script(`@google/genai` no-op、`protobufjs` 只读告警)均显式 deny,`.npmrc` 启用 strict review,当前 pending script 列表为空。
- 子 Agent loader 只读取不超过 64 KiB 的普通文件,拒绝符号链接,捕获畸形 YAML 并拒绝非字符串 frontmatter 字段;同时拒绝控制字符、glob/brace 元字符、空白或超过 256 字符的 `model:`。package 测试要求资源路由使用精确路径,避免本工作流把不可信展开模式交给上游 minimatch。
- Fresh 验证:clean `corepack npm ci` 后 `pi-workflow` 20/20、TypeScript、UTF-8、RPC smoke 全过;实际 dependency tree、audit、install-script policy 分别独立核对。全局 Pi CLI 仍含 5.0.7,未修改全局 `node_modules`;`defaultProjectTrust=ask` 且当前无 scoped model glob。
- 独立审计另发现 `pis env` 明文 stdout、restore 非原子替换、CLI key 参数、根 lock 版本漂移和历史 plan 未标记等既有问题;均保留为下一阶段,本阶段不虚报已修复。
- 本轮累计启动到第 16 个独立审计角色;其中两个 collaboration 请求遇到 `xixiapi.cc/responses` 瞬时断流,随后最小 live 重试返回 `XI_OK`,四路 Pi 原生 dependency/evidence/docs/Git 审计成功补跑。主 Agent 对有效 finding 逐条复核后才采用上述修复与延期边界。
- 本阶段从 `pis@1e21fc4` 与 `.agent@c9cf714` 开始;共享 workflow/README/控制 skill 已提交为 `.agent@b19eec4`,本次 pis 提交同步 memory/CHANGELOG/context,并继续排除用户其他 skill、`triton-expert.md` 与 `nul`。

## 2026-08-01 阶段 4:xixi/CCS 权威源与全 Agent 路由

- xixi 的权威来源改为 `~/.cc-switch/cc-switch.db` 的 `providers` 表,查询条件为 `app_type=codex`、`name=xixiapi.cc`;同名两行中明确选择 `is_current=1` 的 `gpt-5.6-sol` 记录,不输出或复制凭据。
- `preferCurrentProviderRows` 修复同名 provider 依赖 SQL 顺序覆盖的问题;无论 current 行位于 stale 行之前或之后都稳定优先 current,CLI 回归同时验证模型与 key 选择。
- `xixiapi` profile 为 `source=cc-switch-codex`、`api=openai-responses`、模型 `gpt-5.6-sol`;项目 metadata、私有 store、live Pi 的 URL、模型、能力与 key equality 全部一致。能力仅声明已验证的 `reasoning:true` 与 text/image。
- Live 证据:`/models` 返回 200 且包含目标模型,文本、视觉和 read tool-call 均成功。当前 stack 为默认 `botcf-4`,挂载 `[botcf-4,my-codex,deepseek-official,xixiapi]`。
- `@qiyan/pi-workflow` 的 planner、worker、scout、reviewer、verifier 五个 bundled Agent 已统一路由到 `xixiapi/gpt-5.6-sol`,静态 frontmatter、测试期望与 live provider 一致。
- 多 Agent 审查如实保留失败证据:两轮宽任务外层超时;缩小范围后 verifier 通过,scout 找到 CCS 同名行覆盖缺陷,reviewer 因 read 限制不可采信。缺陷修复后由主 Agent亲自重读 scoped diff、fresh tests 与 live state。
- Fresh 回归:`pis` 84 tests → 80 pass / 0 fail / 4 Windows skip;`pi-workflow` 17/17、TypeScript、UTF-8 与 skill validator 全过;scoped `diff --check` 通过。
- 本阶段从 `pis@321e0e3` 与 `.agent@b7c771b` 开始,本条与代码、metadata、CHANGELOG、控制 skill 一并纳入 scoped commits;用户其他 skill 改动及未跟踪 `nul` 不纳入。

## 2026-08-01 阶段 3:迁移完成审计

- 阶段 2 Git 已同步:`pis` 为 `d820036`(`feat(config): record live model capabilities`),共享 skill 为 `aeea811`(`docs(skill): define provider migration boundary`)。
- Fresh 回归:`pis` 82 tests → 78 pass / 0 fail / 4 Windows skip,`npm audit` 0;`pi-workflow` 17/17、TypeScript、UTF-8、RPC smoke(32 commands/resources,risk gate 126)、标准 skill validator 全过。
- Live completion audit:三个 profile 的项目 metadata → 私有 store → Pi live 配置三方一致,key 仅做 equality 验证且全部保留;`pis current` 确认三 provider 完整挂载。
- Git 审计:`pis` 在阶段 2 后 clean;`.agent` 仅保留用户原有 `ascend-s9-contest`/`karpathy` 修改,本迁移未暂存或覆盖它们。各阶段 staged diff 均通过 `diff --check` 和 secret-shaped 新增行扫描。
- 迁移结论:memory、CHANGELOG、控制 skill 与 Git 已按三个阶段同步;Pi/Codex/CC 共享技能、多 provider、多 Agent、checkpoint、风险门禁和 capability 配置均已实际验证。
- 唯一未闭合项是上游 Pi 0.83.0 的 1 high/0 critical glob DoS 与 DeepSeek 账户余额 402;两者不属于本地迁移数据不一致。

## 2026-08-01 阶段 2:live capability 与真实多 Agent 验证

- 阶段 1 Git 已同步:`pis` 为 `290346f`(`feat(providers): add multi-model stack workflow`),共享 `.agent/pi-workflow` 为 `01df3eb`(`feat(pi): add bounded shared workflow`);两个仓库均未带入其他用户修改或凭据。
- 权威 capability 文件位于 `.pi/model-metadata/`:两个 GPT 中转标 `reasoning:true` + text/image;DeepSeek 两模型仅标 text,未猜测未验证的 reasoning/context/maxTokens。
- 证据:三个 provider 的 `/models` 均使用现有 store key 返回 200;两个 GPT 对同一真实 PNG 分别正确识别画面;DeepSeek completion 仍返回 402 Insufficient Balance。
- `pis metadata` 已把三份文件写入 store 并重载 live stack;逐项验证 `keyPreserved=true`、`storeMetadata=true`、`liveMetadata=true`,默认和托管顺序仍为 botcf-4 → [botcf-4,my-codex,deepseek-official]。
- 真实父/子链:botcf-4 主 Agent 调 my-codex scout,从 `pi-workflow/package.json` 返回 `SCOUT_OK: @qiyan/pi-workflow`;共享 skill 路由、单层 subagent 和跨 provider 模型选择均实际生效。
- 用户要求继续使用当前 DeepSeek key 已执行;不轮换、不删除 live/store/备份,同时继续禁止其值进入文档、测试、Git 和终端输出。

## 2026-08-01 阶段 1:Pi/Codex/CC 工作流迁移落地

- `pis stack` 已覆盖 CLI 和 TUI;`pis add --model-metadata <json|@file>` 可创建逐模型能力,`pis metadata <name> <json|@file>` 可在不把 key 放进命令行的情况下更新存量 profile,已挂载项会立即重载完整 stack。
- 模型能力改为逐模型 `reasoning`/`input`/`contextWindow`/`maxTokens`;旧 profile 使用 Pi 保守默认,不再统一虚报 reasoning/image。
- `@qiyan/pi-workflow` 升到 0.2.0:子 Agent 读取项目并发/任务/超时限制,长任务用 `workflow_checkpoint`,共享技能路由改为完整挂载可信 `~/.agent/skills`。
- 生命周期默认:最多 8 个任务、4 并发、单任务 10 分钟、3 轮;项目 `pis/.pi/workflow.json` 显式采用该策略,递归深度仍为 1。
- 用户明确要求继续使用现有 DeepSeek key:保留 live/store/备份,禁止在 memory、CHANGELOG、skill、Git 或终端输出中记录其值。当前外部状态仍为 402 余额不足。
- 阶段验证:`pis` 82 tests → 78 pass / 0 fail / 4 Windows skip;`pi-workflow` 17/17 + TypeScript + UTF-8 全过。
- 已知上游风险:Pi 0.83.0 自带 shrinkwrap 固定 `brace-expansion` 5.0.7,`npm audit` 报高危 glob 展开 DoS;根级 override 无法越过上游 shrinkwrap。本阶段未用修改全局 `node_modules` 的脆弱补丁伪装修复,保留项目 trust gate 并等待/跟进 Pi 上游更新。
- 阶段同步约定:每个阶段结束前必须同步 memory、CHANGELOG、控制 skill 和 scoped Git;该规则已写入 `pi-workflow-control` 与项目 `AGENTS.md`。

## 2026-08-01 Pi 多 Agent / multi-provider stack

- 新增 `pis stack <names...> --default <name>`;配置层为 `applyProviders`/`activateProfiles`,沿用 managedProviders 所有权、备份元数据和原子写。`use` 仍切回单 profile。
- 保护边界扩展到所有挂载项:非默认但已挂载的 profile 也禁止 modify/rm/rename。
- 真实 profile 探针:botcf-4/gpt-5.6-sol 与 my-codex/gpt-5.6-luna 返回 OK;DeepSeek 返回 402 余额不足;其余探针有模型不支持、401 或连接错误,均未删除原始 profile。
- 当前活动 stack:`botcf-4`(默认)、`my-codex`、`deepseek-official`;`pi --list-models` 可见 5 个模型。
- 验证:`npm test` → 72 tests,68 pass/0 fail/4 Windows skip;真实 Pi 子 Agent 链路由 botcf-4 lead 调 my-codex scout,返回包名 `@qiyan/pi-workflow`。
- 历史待办已收敛:TUI stack 与结构化 model metadata 已在阶段 1 完成;仍未发布、未重建 exe。

## 2026-07-26 release 预备完成(本条最新)

- 已备齐:LICENSE(MIT)、package.json files 白名单(tarball 19.9kB/15 文件,不含测试与钩子)、keywords;`dist/pis-1.2.0.tgz` + `dist/pis.exe` 双工件;tag v1.0.0/v1.1.0(补打在 7a24c9d)/v1.2.0;58/58 测试;全局 1.2.0。
- **对外发布被两个用户决策卡住:①npm 名 `pis` 已被占**(registry 上有 1.0.0)→ 需 scoped 名 `@<npm用户名>/pis` 或改名 + `npm login`;**②无 GitHub 远程** → 需用户建 repo/给 gh 授权后 push + `gh release create v1.2.0` 挂工件。未获批准前不做任何对外发布。
- chalk 6.0.0 major 可升,发布前刻意不动(避免临门换依赖)。

## 2026-07-26 v1.2.0:OpenAI 格式中转适配(本条最新)

- 用户目标:适配中转的 openai 格式。关键发现:cc-switch codex 类条目 settings_config = {auth:{OPENAI_API_KEY}, config:"<toml>"},toml 含 base_url/model/**wire_api=responses**(是 OpenAI Responses 协议,pi 恰好原生支持 openai-responses)。
- 落地:store 三种 api 映射;ccswitch.mapCodexRow(轻量正则取三键,不引 TOML 解析器,注意 ^model 不会误匹配 model_provider);import-ccs --codex;env 按 api 系导出 OPENAI_*/ANTHROPIC_*;/v1 缺失提示;ls 标签 oai-resp。
- **教训:dry-run 救了一次**——codex 与 claude 同名(amiya/any/flowith),force:true 会静默覆盖用户 claude 配置;先红后修:跨类型同名自动 -oai 后缀(source 字段判别),真实导入验证双版本并存。
- 真实数据:8 个 codex 中转导入(星辰→ccs-1),现 13 个 profile;E2E 扩展:pi --list-models 认 openai-responses 条目。
- 待观察:openai-responses 中转的真实对话未验证(需用户 sw 后开 pi 实测);BotCF 三个 key 指向同一 base_url(用户自己的多账号,原样保留)。

## 2026-07-26 v1.1.0:二轮自查 + 驻留式 TUI(本条最新)

- 自查发现并修复 3 个真实 bug:①备份名无 pid → 跨进程同秒静默覆盖(数据丢失类,jsonfile.js);②mergeEnv 不认 `export KEY=` 行 → 追加重复键;③纯中文供应商名 slugify 失败被整条跳过 → 改 ccs-N 别名兜底(import 循环内,fallbackN 自增避让)。
- TUI:interactive.js 改驻留循环——头部 `pis v版本 · 当前:xxx`;use 确认后即退出去开 pi;import/add/off/ping/doctor 执行后"回车返回菜单";每轮循环重读 store 保证状态新鲜。交互画面仍需真 TTY 人工确认。
- 花絮:75 字符提交头被自己的 commitlint 钩子拒绝,缩短后过——规则闭环可信。
- 遗留观察项:GBK 老终端 emoji 乱码(未处理);pi 首轮真实对话仍未验证(等用户 sw + 开 pi)。

## 2026-07-26 v1.0.1:ccs-issue 驱动的部署审计(本条最新)

- 方法:拉 shuiyihan12/ccs、Cupnfish(几乎无 issue)与 cc-switch 最近 100 条 issue/PR 提炼坑类 → 用 dist/pis.exe 在全新沙箱走全生命周期 + 定向探针 → 实证 → TDD 修复 → exe 复验。
- 实证并修复:①尾斜杠透传(A2 探针,#5758 类)→ normalizeBaseUrl 三处(add/modify/激活兜底);②restore 状态失同步产生孤儿条目(A3 探针,#5757 类)→ 恢复后 managedProviders/active 以文件为准;③坏库/锁库报错加可操作提示(#5745 类)。
- 审计通过:合并式写入保留用户顶层键与手写 provider(A5,#5783/#5770 类)、空 key 校验(#5763)、激活保护、逐条掩码(#5743)。
- 已知边界(未改):ping 可达≠可用(#5747 类,已在 README 标注);GBK 老终端 emoji 可能乱码(未处理,等真实反馈)。
- 数据副作用:重跑 import-ccs 洗掉了 amiya 存量尾斜杠;workspace .env 已刷新为无斜杠 BASE_URL。
- 教训(已写进探针脚本习惯):bash 探针里 node -e 别用含反斜杠正则的内联串(转义地狱),路径走 process.argv;exe 用绝对路径(shell cwd 会被重置)。

## 2026-07-26 v1.0.0:env 导出 + 里程碑收官(本条最新)

- 用户插入需求:把"这个中转"(=amiya,上文推荐项)的 api/endpoint 注入 .env → 实现为通用命令 `pis env <name> [--out]`(src/envfile.js:renderEnv/mergeEnv 纯函数,合并保留无关键、替换去重、备份+原子写、--out 模式 stdout 脱敏)。
- 已执行:`pis env amiya --out ~/Desktop/pi/.env`(仓库外,.env/.env.* 已进 .gitignore 双保险);写入四键 BASE_URL/AUTH_TOKEN/API_KEY/MODEL。注意 pi 本体不读 .env,该文件供其他工具用。
- 1.0.0 判定:ccs 命令面全对齐(add 位置参数/ls 版式/switch/delete/rename/modify/保护/掩码)+ ping + env;不做 template/update/uninstall(npm/exe 域,README 映射表)。44/44 测试。
- 下一步候选(未做):npm publish(对外发布需用户点头)、exe 发 GitHub Release、多 profile 并存激活(pi 原生支持,ccs 心智之外)。

## 2026-07-26 v0.5.0:ping 连通性 + 噪音修复(本条最新)

- 新增 `pis ping [name]`(src/ping.js):并发 HEAD、任何 HTTP 状态=可达、显示延迟;doctor --net 复用;交互菜单加 ping 入口。
- fix(bin):sqlite 探测仅 import-ccs 触发,消除 ExperimentalWarning 噪音。
- 测试教训(已留注释):测试内起本地 HTTP 服务器时,子进程必须用**异步** spawn——spawnSync 阻塞父事件循环 → 服务器无法应答 → 假超时死锁。
- 真实 ping 结果(2026-07-26):amiya(127.0.0.1:8081)200/37ms 在跑;any 200 ~1.2s;botcf-65 200 ~3.8s 偏慢;deepseek 401=可达;flowith(127.0.0.1:8787)ECONNREFUSED 未启动。

## 2026-07-26 v0.4.0:单文件终端 exe(本条最新)

- 用户目标:"运行界面也要是 exe 那样的,不要 gui,继续 polish" → 交付免装 Node 的单文件终端 exe(非 GUI)。
- 方案:Node 官方 SEA;esbuild 打包(cjs,禁 TLA → bin 改 async main)+ postject 注入 node.exe 副本;版本号 esbuild define 注入(PIS_BUILD_VERSION),开发态回退读 package.json;SEA 内跳过 sqlite respawn(node:sea isSea)。
- 实测:dist/pis.exe 84.1MB;version/help/ls/doctor/import-ccs --dry-run(sqlite)全通过。postject "signature seems corrupted" 警告 = 覆盖签名的正常现象;esbuild import.meta 警告 = 回退分支,exe 内不执行。
- dist/ 已 gitignore;重建命令 npm run build:exe。交互菜单在 exe 内依赖真 TTY,自动化环境未验证画面。

## 2026-07-26 v0.3.0:界面与工作原理对齐 ccs(本条最新)

- 用户目标:界面做得和 ccs 差不多、工作原理与 ccs 一致;强调 git 按 angular 规则 commit。
- 对齐来源:抓取 shuiyihan12/ccs README 实测规格(命令表、`✓/•/(激活)/➤` 版式、删除/修改保护、`✅ 已切换` 反馈、星号掩码)。
- 落地:add 位置参数、switch/sw/delete/del/mv/status 别名、rename/modify 命令、激活保护(删/改/重命名先切换)、ccs 版式 ls、`sk-1****def` 掩码。
- 与 ccs 的有意差异(pi 特性):无需重启(/model 热加载,提示语已说明);bare `pis` 进交互菜单(ccs 是帮助,用户已确认要菜单);备份/restore 为 pis 独有增强。
- 验证:npm test 37/37(含真实 pi E2E);提交 5 笔 angular 格式全部过 commitlint 钩子。

## 2026-07-26 v0.2.0:常用包 + Angular commit + TUI(本条最新)

- 用户要求:git 管理用 angular commit;CLI 尽量用常用包;问"类似 gui 吗"→ 答:是交互式 TUI 菜单,非桌面 GUI。
- 变更:CLI 层迁移 commander+chalk;新增 src/interactive.js(@inquirer/prompts,TTY 下 `pis` 无参进入);核心模块不动。
- 提交规范:commitlint(@commitlint/config-angular)+ husky commit-msg;**红-绿已验证**(bad message 被拒 code 1;两笔 angular 提交通过)。历史旧提交不重写(需用户批准且无必要)。
- 验证:npm test 30/30(含真实 pi E2E);全局命令为 npm 目录链接,仓库即全局(up to date 属正常)。
- 注意:交互分支无法在无 TTY 的自动化里测,非 TTY 回退路径已有回归测试;交互体验需用户终端手动确认。

## 2026-07-26 v0.1.0 落地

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
## 2026-08-05 Stage 9 Wave 2A sync

- Consumer implementation is `stage9-w1@6d748bd`: project Agent route overrides, strict IPC, bounded session/verdict reads, and redacted approval history are now documented and tested.
- Shared workflow route consumption is recorded in `.agent` without changing bundled Agent frontmatter or the user's existing skill/routing files.
- Evidence: pis 148 tests (142 pass, 6 Windows skip), pi-workflow 95 (93 pass, 2 Windows skip), typecheck, audit, diff check, and desktop static smoke pass.
- Historical checkpoint: at this point Wave 2B Electron desktop packaging and startup smoke remained; generated Electron runtime files stayed ignored under `dist/`.

## 2026-08-05 Stage 9 Wave 2B closure

- Electron desktop consumer committed at `stage9/w1@cac635f`: sandboxed main/preload boundary (contextIsolation/sandbox/CSP `default-src 'none'`), strict IPC via `handleFrame`, renderer views for providers/routes/runs/evidence/settings/diagnostics including approval approve-once/reject actions; preload is CJS as sandbox requires.
- Packaging via `scripts/build-desktop.mjs` produces `dist/pis-desktop.exe` (Electron 43.3.0, offline zip cache as build acceleration only); `scripts/desktop-smoke.mjs` enforces the security settings statically; `.pi/workflow.json` gained a `desktop-bundle-built` requirement (regular file ≥ 50 MiB) and `desktop/` in allowedPaths.
- Remaining accepted risk: a clean machine needs network access to the pinned Electron artifact (cache path is not a substitute for TLS download); detached orphan grandchild processes and Windows ACL inheritance remain the pre-existing accepted risks.
- Evidence: stage9 pis 148 / 142 pass / 0 fail / 6 Windows skip; `npm audit --audit-level=high` 0; pi-workflow 95 / 93 pass / 0 fail / 2 skip; typecheck/UTF-8/RPC, package dry-run, static smoke, build, and 5-second packaged startup smoke pass.
## 2026-08-06 Stage 9/10 synchronization (current)

- Stage 9 is closed at `stage9/w1@a28bc83`; Stage 10 is closed at `pis-harness@75f96bc`. Both feature/public trees are clean and all phase-boundary artifacts were reviewed and synchronized.
