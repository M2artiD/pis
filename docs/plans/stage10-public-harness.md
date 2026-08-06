# Stage 10: Public Harness Extraction

> 本文是交给执行 agent 的行动手册。目标是从私有 Stage 9 `pis + pi-workflow` 中抽取可公开的 Agent Harness，并以新的 Git 仓库承载 `pis` 桌面控制面和通用 Harness。本文只规划公共化，不改变 Stage 9 代码。

## 0. 目标与非目标

### 目标

产出一个可在干净机器上运行、可审计、可恢复、可扩展的公开仓库，暂定名为 `pis-harness`：

- `harness-core`：多 agent 编排、run 生命周期、approval、evidence 和独立 completion verifier。
- `pis-desktop`：Electron 控制面，消费稳定的 headless service API。
- adapters：provider/model、plugin、Skill、MCP 和 DeepSeek Harness (DSH) 适配契约。
- 可运行的无密钥 examples、测试 fixture、CI 和发布文档。

### 非目标

- 不公开个人科研方法、私有 prompt、私有 skills、CCS 数据库、真实 provider 配置或旧 Git 历史。
- 不在 DSH 协议未发布前猜测私有接口；先交付版本化 adapter contract。
- 不把 `pis` 变成只会管理 provider 的 UI；公开定位必须是 orchestrator + verifier，桌面 UI 是控制面。
- 不在此阶段修补 Stage 9 的候选漏洞；Stage 9 仍按其独立 backlog 收口。

## 1. 基线与冻结

执行 agent 开始前必须记录以下事实，不以聊天摘要代替仓库证据：

1. 从 Stage 9 分支读取 `CURRENT_CONTEXT.md`、`memory/working.md`、`docs/plans/stage9-*.md` 和 `.pi/workflow.json`。
2. 以 `stage9/w1@cac635f` 及其同步提交作为私有基线；若分支提交发生变化，记录实际 commit，不强行使用本文示例值。
3. 对 `pis`、`.agent`、`pi-workflow` 分别保存只读 inventory：路径、许可证、依赖、测试命令、公开/私有判定。
4. 在公共仓库建立 `PUBLIC_EXTRACTION_BASELINE.md`，写入来源 commit、导出日期和人工复核人；不写入用户绝对路径。

基线门：工作区无意外修改；来源 commit 可重现；inventory 中每个导出路径都有 allow/deny 结论。

## 2. 公开边界

### 2.1 可以导出的通用能力

- run/attempt/lease、start/pause/resume/cancel/poll 和 crash recovery。
- completion manifest、独立 verifier、claim/DONE/FAIL verdict 协议和 evidence hash。
- approval once/reject、授权范围、消费状态和审计事件。
- provider/model 的抽象接口和 masked profile 数据模型。
- plugin、Skill、MCP 的加载契约、生命周期、权限声明和 fixture。
- headless service、JSON-RPC/IPC channel schema、Electron 控制面。
- 通用安全规则：argv 数组、env allowlist、bounded read、atomic write、secret redaction、CSP/sandbox。

### 2.2 必须留在私有仓库或从历史中排除

- `.agent` 私有 skills、科研笔记、memory、prompt、case、运行日志和原始 evidence。
- `.pi/agent-route.json` 的真实 provider/model、CCS SQL、`xixiapi` 或 DeepSeek 实例名。
- `~/.pis`、`~/.cc-switch`、`models.json`、`settings.json`、数据库备份、`.env`、token、cookie、API key。
- 真实用户名、邮箱、Windows 绝对路径、机器指纹、内部 URL 和截图。
- 旧私有仓库的 Git objects、commit message、branch 名和未审计 tag。
- 会暴露个人使用习惯的 prompt 模板、科研 skill 内容和模型路由表。

### 2.3 采用“新仓库导出”，而不是删历史

公共仓库必须从空仓库开始，只复制 allowlist 文件并重新生成锁文件、示例和测试 fixture。不要把私有仓库 push 后再删除文件；删除工作树文件不能清除 Git 历史。

## 3. 目标仓库结构

```text
pis-harness/
  packages/
    harness-core/             # run lifecycle, approval, evidence, verifier
    harness-service/          # headless facade and JSON-RPC protocol
    pis-desktop/              # Electron main/preload/renderer
    adapters/                 # provider/model/plugin/skill/mcp contracts
    dsh-adapter/              # DeepSeek Harness adapter, initially contract-only
  examples/
    minimal-run/
    approval-and-resume/
    custom-provider/
    custom-skill/
    mcp-tool/
  schemas/                    # versioned JSON schemas and protocol fixtures
  skills/harness-control/      # public reusable control contract
  docs/
    architecture.md
    security.md
    plugin-authoring.md
    dsh-integration.md
    release-checklist.md
  scripts/
    public-release-check.mjs
    secret-scan.mjs
    verify-manifest.mjs
  test/
  .github/workflows/ci.yml
  LICENSE
  README.md
  CHANGELOG.md
  memory/working.md
```

包之间只能依赖向下的 contract；`pis-desktop` 不得直接读取 provider key 或 Pi 内部文件。`harness-core` 不得依赖 Electron；`dsh-adapter` 不得反向修改核心状态机。

## 4. 公共产品定位

对外一句话：

> `pis-harness` 是一个 Pi-native、可验证、可恢复的 Agent Harness：用 orchestrator 调度多 agent，用独立 verifier 判断完成，用 approval 和 evidence ledger 保证每次运行可审计，并提供可选桌面控制面。

组件站位：

| 组件 | 对外职责 | 必须证明的能力 |
|---|---|---|
| orchestrator | planner/scout/worker/reviewer/verifier 的角色编排与并发预算 | 任务路由、失败重试、取消、依赖顺序 |
| verifier | 读取 manifest 并独立计算 verdict | 模型声明只能展示，不能代替机器门禁 |
| aggregator | 汇总多 agent evidence、去重、hash 和最终摘要 | 不覆盖原始证据，不把未经验证的 claim 标为 PASS |
| plugin | 扩展 provider、执行器或 UI channel | manifest、版本、权限、错误隔离 |
| Skill | 可复用工作流知识和触发契约 | 无私有上下文、可测试、可禁用 |
| MCP | 工具/资源连接边界 | schema、超时、审计、secret 不回传 |
| UI | run、approval、evidence、route 的控制面 | sandbox、masked data、可恢复操作 |
| DSH adapter | 把 DSH 运行时映射到稳定 contract | DSH 协议变更只影响 adapter，不影响核心 |

## 5. 分阶段执行计划

每一阶段结束都必须执行第 6 节同步协议和第 7 节门禁；未通过不得进入下一阶段。

### Stage 10.0 - Inventory 与边界冻结

**任务**

- 建立来源路径 allowlist/denylist 和数据分类（public、sanitized、private、secret）。
- 运行依赖、许可证、测试、打包和运行时 inventory；标记 `pis` 与 `pi-workflow` 的真实所有权。
- 新建空的 `pis-harness` 仓库/分支，不导入来源 Git history。

**交付**

`PUBLIC_EXTRACTION_BASELINE.md`、`docs/public-boundary.md`、路径映射表和风险清单。

**验收**

来源仓库 clean；allowlist 可逐条复核；扫描源码、Git objects、npm 包清单均无私有路径和 secret。

**回滚**

删除公共空仓库即可；不触碰私有仓库和用户配置。

### Stage 10.1 - Harness contract 与仓库骨架

**任务**

- 先写 JSON Schema/TypeScript types：Run、Attempt、Lease、ApprovalGrant、Evidence、Requirement、Verdict、PluginManifest、SkillManifest、McpTool。
- 固定协议版本和兼容策略：新增字段向后兼容，破坏性变更升 major；未知字段拒绝写入核心状态。
- 建立 packages、examples、CI 和 `skills/harness-control/SKILL.md`。

**TDD 门**

先写 schema invalid/valid fixtures；再实现 parser/validator。必须覆盖缺字段、未知枚举、超长 payload、重复 grant 和非法路径。

**交付**

`schemas/`、contract tests、README 架构图和无密钥 hello-run。

**回滚**

废弃公共分支，保留 baseline 文档；禁止把未稳定 contract 回拷到 Stage 9。

### Stage 10.2 - 抽取 `harness-core`

**任务**

- 从 Stage 9 逐个移植 run lifecycle、lease、approval、evidence ledger、completion verifier。
- 保持 Pi 执行器可替换：核心只依赖 `Executor` 接口，默认 executor 使用 argv 数组和 env allowlist。
- 保留 bounded read、atomic write、manifest 独立验证、claim/DONE/FAIL 事务语义。
- 将来源特有路径改为显式 `ProjectLayout` 注入，禁止默认读取用户目录。

**TDD 门**

测试正常完成、FAIL、进程崩溃恢复、过期 lease、双 writer、重复 approve、manifest 缺失/降级和 verifier 篡改检测；每个 bug 必须有回归测试。

**交付**

`packages/harness-core` 可在无 Electron、无真实 provider、无网络环境运行，examples 使用 fake executor。

**回滚**

按 package commit 回退，不回滚 contract schema；保留失败 fixture 供下一轮定位。

### Stage 10.3 - Service、adapter 和扩展面

**任务**

- 抽取 headless service 和 JSON-RPC channel，所有 payload 经过 schema 校验并限制大小。
- 实现 `ProviderAdapter`、`ModelAdapter`、`PluginAdapter`、`SkillLoader`、`McpClient` 接口；默认实现只使用 mock/local fixture。
- Plugin manifest 声明版本、能力、权限和可执行入口；未声明权限的文件、网络和进程访问必须拒绝。
- Skill 只包含通用说明、输入输出契约和测试，不复制私有科研内容。
- MCP 工具调用必须有 timeout、最大响应大小、错误码和审计事件。

**交付**

每类扩展一个最小示例和 contract test；service 可通过 CLI 启停并恢复 run。

**回滚**

扩展包可独立移除；核心只保留稳定接口和 mock adapter。

### Stage 10.4 - `pis-desktop` 公共控制面

**任务**

- 将 Stage 9 Electron main/preload/renderer 迁移为独立 package；main 只调用 service，renderer 只使用 preload 白名单。
- 删除 provider 管理的私有导入源、真实路由和任何 key reveal 功能；UI 仅显示 masked profile。
- 提供 run 列表、详情、pause/resume/cancel、approval once/reject、evidence/verdict 和 diagnostics 页面。
- 增加 mock mode，让 CI 和用户无需 provider key 即可演示。

**验收**

`contextIsolation: true`、`sandbox: true`、`nodeIntegration: false`、CSP、IPC payload schema、桌面 static smoke、打包启动 smoke；renderer 不出现 key/token/绝对路径。

**回滚**

桌面包独立版本化；UI 回退不影响 headless service 和已存在的 run records。

### Stage 10.5 - 安全、脱敏和可复现发布

**任务**

- 编写 `scripts/public-release-check.mjs`：检查 denylist 文件、绝对路径、私有域名、真实 provider 名、`.env`/数据库/日志和二进制元数据。
- 编写 secret scan：扫描工作树、staged diff、Git objects（新仓库应为空历史）、npm pack 内容；检测 API key、JWT、AKIA、ghp、github_pat、xoxb、私有 URL 和长 hex。
- 对所有 examples 生成随机占位值，并在测试中断言真实 secret pattern 永不写入 stdout/stderr/ledger/verdict。
- 固定 Node/Electron 版本和 lockfile；干净机器需验证联网下载和离线 mock mode，缓存只能加速不能替代 TLS 校验。
- 运行依赖 license 检查、`npm audit --audit-level=high`、`git diff --check`、UTF-8/NUL 检查。

**安全门**

任一 secret 命中、私有路径命中、未授权 IPC、audit high、构建不可重现或缺少 source map/许可证说明，均阻断发布。

**回滚**

撤销 release candidate tag，关闭下载链接；不要重写已发布历史，下一版修复并追加 changelog。

### Stage 10.6 - 文档、演示和候选提交

**任务**

- README 用 2 分钟路径展示：安装、mock run、approval、resume、verifier FAIL/PASS、桌面启动。
- 提供 architecture、security、plugin/Skill/MCP authoring、troubleshooting、release checklist。
- 生成无私有数据的 GIF/截图；截图前检查窗口标题、路径、用户名和 provider 名。
- 采用 MIT 或 Apache-2.0，明确第三方依赖和 DSH adapter 的实验性状态。
- 准备 DeepSeek Harness 征集材料：GitHub ID、仓库地址、项目一句话、组件定位（orchestrator/verifier/aggregator/UI）、演示链接和联系邮箱。

**验收**

新用户在干净 Windows 环境按 README 完成 mock run；所有链接、命令和版本号有效；发布包不含私有数据。

**回滚**

不发布不合格候选；保留 `rc` tag 和审计报告，修复后重新编号。

## 6. 每阶段同步协议

这是强制闭环，不是可选文档工作。每个阶段的最后一个 agent 负责整合，主 agent 必须亲自复读 diff 和证据。

1. 更新公共仓库 `memory/working.md`：日期、阶段、交付 commit、验证命令、失败/残余风险、下一步；只写事实，不复制私有上下文。
2. 更新公共仓库 `CHANGELOG.md`：版本/阶段标题、用户可见变更、破坏性变更和安全说明。
3. 若 reusable contract 发生变化，更新 `skills/harness-control/SKILL.md`；若未变化，记录“无 contract 变化”，不要制造噪音。
4. 更新 `docs/CURRENT_CONTEXT.md` 或根目录 `CURRENT_CONTEXT.md`，只保留公开边界内的一页纸状态。
5. `git diff --check`、secret scan、测试和 manifest verifier 全过后，按阶段创建 scoped commit；commit message 说明 package/阶段，不混入个人文件。
6. 主 agent 读取 staged diff、Git status、测试输出和生成包，再写阶段 recap；任何 delegated review 只能提供意见，不能替代主 agent 复核。

私有仓库同步规则：只在确实影响 Stage 9 行为/契约时，向 `pis` 的 `memory/working.md`、`CHANGELOG.md` 和 `.agent` 控制 skill 写一条脱敏记录；不得把公共仓库文件反向复制进私有 runtime。

## 7. 并行执行编排

并行会更快，但仅适用于互不写同一文件、接口已冻结的任务。共享 schema、package.json、lockfile、CHANGELOG、memory 和 release tag 必须由 integration agent 单写。

| Agent | 工作包 | 不得修改 |
|---|---|---|
| A | inventory、public boundary、脱敏脚本 | runtime packages |
| B | schemas、contract tests、版本策略 | UI、lockfile |
| C | harness-core run/lease/approval | service、Electron |
| D | verifier/evidence/manifest fixtures | UI、adapter |
| E | service、IPC、provider/model adapter | core schema（只提交提案） |
| F | plugin/Skill/MCP 示例和权限测试 | 私有 skills、真实配置 |
| G | Electron UI、preload、安全 smoke | core state files |
| H | docs、examples、CI、打包和发布材料 | runtime logic |
| Integration | rebase/merge、统一 package/lock、阶段同步、主审 | 不代替各 agent 的测试 |

并行顺序：先完成 10.0/10.1 冻结 contract，再并行 10.2-10.4；10.5 依赖所有 package；10.6 只能在 10.5 通过后开始。每个 agent 必须提交自己的测试和 evidence，不得只交代码。

## 8. DSH 发布后的接入步骤

DSH 协议发布后，单独开 `dsh/<version>` 分支：

1. 阅读官方 schema、认证、plugin/skill/MCP/orchestrator 生命周期和兼容矩阵，保存官方链接和版本号。
2. 在 `packages/dsh-adapter` 实现映射：model/provider、tool/resource、run event、approval、verdict；核心 contract 不改则保持兼容。
3. 使用官方 sandbox/fixture 做 contract tests；真实额度测试只在用户授权环境执行，日志和 snapshot 必须脱敏。
4. 验证 DSH 失败、限流、超时、重试、取消、恢复和错误码映射；模型文本不能直接提升为 PASS。
5. 更新 adapter README、CHANGELOG、兼容矩阵和演示；运行完整 release gate 后再合并主分支。
6. 如 DSH 需要核心破坏性变更，先实现 adapter-side translation；只有经过 RFC 和 major version 评审后才改 core。

## 9. 最终发布门

发布 `v0.1.0` 前必须全部满足：

- 新仓库历史只包含公开内容，`git ls-files`、npm pack、Electron 包和 examples 都通过 denylist/secret scan。
- core/service/adapter/UI 测试全绿；Windows skip 有明确原因，不得隐藏失败。
- typecheck、UTF-8/NUL、`git diff --check`、`npm audit --audit-level=high`、license check 通过。
- manifest verifier 能独立判定 PASS/FAIL；模型 summary/evidence 无法绕过 gate。
- mock mode 在无网络、无 key、无 CCS/用户目录时可运行；干净机器安装和打包 smoke 通过。
- approval、resume、crash recovery、双 writer/lease、非法 IPC payload 均有回归测试。
- README、LICENSE、SECURITY.md、CHANGELOG、memory 和控制 skill 同步到同一 commit/tag。
- 主 agent 完成 staged diff、生成物、运行状态和公开边界的最后人工 review，并记录残余风险。

## 10. 回滚和停止条件

- 发现 secret、私有数据或错误历史：立即停止发布，撤销候选 tag，删除公共远端仓库（仅在尚未对外发布时），从空仓库按 allowlist 重建；不在原仓库做历史重写。
- 发现 core contract 不一致：冻结 adapter/UI 合并，回到 schema commit，新增 RFC 和 failing fixture 后再继续。
- 发现 Stage 9 私有行为回归：停止公共化回拷，保留公共分支，私有仓库按自身流程修复；两者通过版本化 contract 对齐。
- 发现不可接受安全风险：发布状态标为 `BLOCKED`，在 memory/CHANGELOG 记录事实和下一动作，不以“已知风险”掩盖未修复 HIGH。
- 任一阶段连续三次无法通过同一门禁，主 agent 需要产出阻塞报告（证据、最小复现、候选修复、需要的外部输入），而不是继续扩大并行范围。

## 11. 交给执行 agent 的阶段回报模板

```text
Stage 10.x <name> - <status>
Source/public commits: <ids>
Changed paths: <scoped list>
Tests/gates: <command -> result>
Secret/privacy scan: <command -> result>
Memory/CHANGELOG/control skill: <updated or no contract change>
Primary-agent review: <diff, generated artifacts, live state>
Residual risks: <facts only>
Next stage: <one concrete action>
Rollback point: <commit/tag>
```

完成 Stage 10 的判据是：新仓库可以独立安装和运行 mock Harness，公共边界经过机器扫描和人工复核，桌面控制面只是可替换的 UI consumer，DSH 只需新增 adapter 即可接入；不是把私有 `pis` 原样公开。
