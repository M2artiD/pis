# Stage 9 — Pi-native Agent Harness Desktop Control Plane: 系统架构

> 状态: Wave 0 契约文档。定义分层、进程模型、数据流与所有权边界,是 Wave 1/2/3 的施工蓝图。需求 ID 见 `stage9-requirements.md`(FR-*/NFR-*)。

## 1. 总原则

- **Pi = 执行引擎,不动。** 所有模型/工具执行经由 Pi 现有 CLI/子进程;`pis` 只做编排、状态、证据与界面。
- **pi-workflow = 无 GUI 的共享库。** 完成门、claim/runId 恢复协议、evidence ledger、risk gate 全部复用;本阶段只在 `.agent/pi-workflow/extensions/` 增加一个**会话扩展**(A09,Pi 子进程内只读自省/心跳),不引入任何 Electron 依赖。
- **GUI 是 service 的薄客户端。** renderer 无 Node 权限、无直接文件/进程访问;所有操作经 preload 白名单 → main → service API。
- **单写路径。** 写 `~/.pis/pis.json`、`~/.pi/agent/models.json`、`settings.json` 仍且只走现有 `store.js`/`piconfig.js`/`jsonfile.js` 原子写 + 备份逻辑。

## 2. 分层与进程模型

```
┌──────────────────────────  pis-desktop.exe (Electron)  ─────────────────────────┐
│  ┌───────────────┐  contextBridge(白名单)  ┌─────────────────────────────────┐  │
│  │ renderer      │ ◄─────────────────────► │ main  (BrowserWindow)            │  │
│  │ (7 页面,ESM,  │      channel:          │  · 窗口/生命周期/退出守卫         │  │
│  │  无框架)      │   api.invoke(ch,req)   │  · CSP 注入                      │  │
│  └───────────────┘                        │  · preload 校验                  │  │
│        ▲                                  └───────────────┬─────────────────┘  │
│        │ no nodeIntegration, sandbox                       │ 进程内托管          │
│        │ CSP: default-src 'none'                           ▼                   │
│  ┌──────┴────────────────────────────────────────────────────────────────────┐ │
│  │ Headless service facade (src/service/index.ts)                            │ │
│  │  · 无 Electron 依赖,可被 `pis service` CLI 以独立进程启动(daemon 模式)      │ │
│  │  · 单一事实源接线:store / piconfig / pi-workflow 客户端                     │ │
│  └──────┬───────────────────────────┬───────────────────────────┬────────────┘ │
└─────────┼───────────────────────────┼───────────────────────────┼──────────────┘
          ▼                           ▼                           ▼
   ┌───────────────┐         ┌──────────────────┐        ┌──────────────────┐
   │ providers     │         │ harness/runs     │        │ src/ipc          │
   │ src/service/  │         │ src/harness/     │        │ 传输层(见 §4)    │
   │ providers/    │         │  · runs/         │        │  · channel 定义  │
   │  (A06)        │         │  · pi-client/    │        │  · JSON-RPC      │
   └───────┬───────┘         │    (A08)         │        └──────────────────┘
           │                 └────────┬─────────┘
           ▼                          ▼
   ~/.pis/pis.json        Pi 子进程(pi-coding-agent)
   ~/.pi/agent/models.json   ├─ 会话扩展 A09: 心跳/自省(只读)
   ~/.pis/backups/           ├─ journal/evidence/state.json (pi-workflow 协议)
                             └─ stdout/stderr 管道 → sanitize → 日志面板
```

### 进程决策(v1)

| 决策点 | v1 选择 | 理由 / 未来 |
|---|---|---|
| service 位置 | Electron main 进程内模块托管 | 便携单进程、免安装 daemon;API 设计保证可拆 |
| daemon 模式 | `pis service` CLI 以独立 Node 进程跑同一 facade | A10 交付"能拆";GUI 关闭后 workflow 恢复依赖磁盘而非常驻 |
| GUI 关闭语义 | 不杀 Pi 子进程,run 继续落盘;再开重 attach(子进程 `detached:true` + run 记录持久化 pid) | NFR-2.3 |
| renderer 框架 | 原生 ESM + 极少量 DOM 工具,无 React/Vite | 依赖最小化;若页面膨胀再引入(不改变安全边界) |
| preload 格式 | **CommonJS**(`sandbox:true` 下 preload 不能 ESM import);main 用 ESM | Electron 沙箱约束,硬性 |
| 子进程调用 | 一律 `spawn(argv[], {cwd, env, stdio})`,零 shell 字符串 | NFR-4.1,阶段 8 纪律延续 |

## 3. 模块所有权(A05–A14)

```
pis/src/service/           A05 facade + A06 providers/   (主 Agent 或 worktree)
pis/src/harness/runs/      A07 run/attempt/lease/resume
pis/src/harness/pi-client/ A08 Pi 子进程适配器
.agent/pi-workflow/extensions/  A09 session extension(仅此一处进 .agent)
pis/src/ipc/               A10 传输层 + channel 契约
pis/desktop/main/          A11 Electron main + preload
pis/desktop/renderer/      A12 providers / A13 runs / A14 settings+diagnostics
pis/scripts/build-desktop.mjs  A15
```

package.json、workflow manifest、memory、CHANGELOG、控制 skill:**只由主 Agent 在波次结束后统一修改**。

### 路由编辑的写入目标(FR-2 决策)

- **绝不改写 `.agent/pi-workflow` 下 bundled Agents 的 frontmatter**(边界原则 2)。
- 路由覆盖写**项目级** `.pi/agent-route.json`(形如 `{"planner":"provider/model", ...}`;仅有覆盖的 Agent 才出现)。
- harness 在 spawn Pi 时消费该覆盖层,解析"Agent → provider/model";无覆盖项回退 frontmatter 默认。
- 该文件所有权=项目配置(同 `.pi/workflow.json` 层级),GUI 经 service 层写,原子写 + 备份到 `~/.pis/backups/`。
- **精确消费路径(Wave 1 核验项):** 确认 pi-workflow agent 解析是否支持外部覆盖注入;若不支持,退化为"覆盖层仅存于 harness 层映射,spawn 时以 env/argv 注入"。以 focused test 为准,不在文档中预设。

## 4. IPC 契约(草案,Wave 1 定稿)

- 传输:renderer→main 用 `ipcRenderer.invoke`(request/response);service 内部分层调用同构函数。
- 消息:全部走 `{requestId, channel, payload}`;payload 永远不含明文 key(service 层脱敏后再上界)。

- Renderer-facing `runs.start` and `runs.resume` accept only project/run identity; executable and argv overrides are service-internal test hooks, never IPC payload fields. The preload bridge checks a fixed channel set, and the main process accepts only the expected local renderer URL.
- JSONL input is parsed with a byte-bounded framer (4 MiB) and bounded in-flight queue; per-run mutations use a lock-protected read-modify-write transaction so GUI and daemon stale snapshots cannot overwrite each other.
- 通道分三组(示例,最终以 `src/ipc/channels.ts` 为准):

```
providers.*   list / import / activate / deactivate / stack.set / stack.get / probe
routes.*      list / preview / apply
runs.*        start / pause / resume / cancel / list / detail / attach
evidence.*    verdict / requirements / artifacts / claims
approval.*    list / decide / history
settings.*    get / paths / backups.open
diagnostics.* doctor / logs / pi.detect
```

- A09 会话扩展以**只读自省 + 可选心跳文件**为面:不改 Pi 的 stdout 交互(其 stdout 是 TUI 渲染面,`manifest.ts` ExtensionAPI 也无 stdin/out 行协议原语);JSONL 行协议只作验证后可选辅助,不占契约(§5.2)。

## 5. 关键数据流

### 5.1 Provider 激活(stack 操作)

```
GUI → runs/provider 页 → service.providers.setStack(names, default)
  → store.js(所有权/保护校验)→ piconfig.js(托管合并,纯函数)
  → jsonfile.js(backupFile + writeJsonAtomic)
  → service 返回 {changed: bool, backup: path, masked: true}
→ 写入记录: backup 落 ~/.pis/backups/,models.json 只有托管条目
```

### 5.2 Workflow start / resume

```
service.runs.start(projectDir)
  → 读 .pi/workflow.json(manifest 校验:schemaVersion 若提供必须为 1,缺失允许)
  → runs 记录(磁盘:`~/.pis/runs/<runId>.json`),runId 由 pi-workflow 协议生成
  → harness/pi-client 组装 argv: pi run --project ... + 会话扩展 env
  → spawn Pi 子进程(detached:true,argv 数组,stdin 管道,stdout/stderr 收集)
  → 存活探针(primary,见下)+ 订阅 state.json 变化 → 派生状态机
resume: 复用 pi-workflow resume prompt + claim 存活检查(阶段 8 语义,不重复发明)
```

**存活/心跳信号(HIGH/harness 定稿):**
- **primary(必须):** 子进程 alive(pid 存在 + 退出码未触发)+ `state.json` 轮询(mtime/内容变化)。这是唯一可信信号。
- 心跳文件(可选增强): 若 A09 会话扩展可在项目 `.pi/` 内锚定写 `<runId>.heartbeat`,则用作辅助；**不得作为唯一信号**。
- Pi 子进程 stdout 是 TUI 渲染面,且 `manifest.ts` 的 ExtensionAPI 无 stdout 行协议原语 → **JSONL 行协议不承诺为 v1 信号**,只在验证可用时作为辅助。
- 恢复路径以"磁盘 facts(state.json/completion/run 记录)"为准,不受信号断缺影响。
- 每个观察文件的 `runId` 必须与 harness run 记录精确相等；缺失或不匹配的旧 `state/completion` 文件只作为 stale artifact 忽略，不得影响新 run 的徽章或 verdict。
- lease heartbeat 只有持有该 lease 的 owner 才能续期；只读 GUI/daemon poll 不得替其他 owner 延长 lease，保证 service 崩溃后可接管。

### 5.3 Verdict / evidence

```
completion.json / completion.failed.json(verifier 产出,唯一来源)
  → evidence.* 通道只读透传 + 校验(evidence schema)
  → 界面区分:verified verdict vs display-only claims(FR-4.3 措辞固定)
```

### 5.4 崩溃恢复(Pi 崩溃 / service 重启)

```
Pi 退出码非预期 / 存活探针超时(阈值如 30s)
  → run 标记 crashed,保留所有已落盘证据
  → GUI 恢复按钮 → harness.runs.resume:验证 claim 存活/runId → 再 spawn
service 重启:runs 目录扫描 → 每 run 按磁盘状态重 attach;无孤儿 claim
```

损坏或身份不匹配的 run JSON 在读取/列表时被忽略；任何写操作遇到已存在但无效的记录都会 fail closed 并保留原始文件，不能用调用方旧快照覆盖审计数据。

### 5.5 Approval 门机制(FR-3.4 定稿)

- 触发:Pi 子进程以 gate 拦截错误退出(`completion-gate.ts` headless 抛错,`PI_WORKFLOW_ALLOW_GATES` 未设),harness 捕获该 attempt 日志 → run 记录状态 `waiting_approval`,附拦截信息(可执行类 requirement 名称)。
- **识别(Wave 1 核验项):** 从 attempt 日志/退出码解析出具体 requirementId;验证稳定后再固化 parser。若解析不可靠,退化策略=把整次 attempt 标记等待,批准范围=该 attempt。
- 批准一次:harness 在 run 记录写 `{grants:[{requirementId|'attempt', ts, scope:'once'}]}`(可审计),resume 重放该 attempt——respawn Pi 并仅在该 attempt 内带 `PI_WORKFLOW_ALLOW_GATES=1`。批准**不落盘到项目 `state.json`**,只在 harness/run 记录域,避免污染共享完成协议。
- 拒绝:harness 手动写 FAIL 原因到 run 记录并标记 run failed;不触碰 completion 协议。
- 该机制不要求改动 `completion-gate.ts`(沿用现有 env 门),只要求 harness 层的识别/授权/重放。

## 6. 安全边界摘要(细节见 threat-model)

| 边界 | 措施 |
|---|---|
| renderer 不可信 | `contextIsolation:true, nodeIntegration:false, sandbox:true`;preload 只暴露 `api.*` 白名单 |
| CSP | `default-src 'none'; style-src 'unsafe-inline'`(首版无远程资源) |
| key 隔离 | 明文 key 只存在于 service 层调用链;renderer/main 只见 `{masked, source}`;日志统一 `maskSecret` |
| 写路径 | 单写路径 + 原子写 + 备份;GUI 零直写 |
| 子进程 | argv 数组;env 白名单;`spawn` 不 shell;工作目录显式 |
| 恢复 | 复用 claim/runId/verdict-sha256 协议;异 runId 终态不覆盖 |
| 网络 | 无 telemetry;HTTP 仅 provider 连通性/API 调用 |
| 依赖 | Electron 为新增唯一运行时依赖;`npm audit` 0;上游 undici/brace-expansion 边界纪律不变 |

## 7. 数据目录与文件

| 路径 | 内容 | 写入方 |
|---|---|---|
| `~/.pis/pis.json` | provider store(所有权/掩码/备份元数据) | service(现有逻辑) |
| `~/.pis/backups/` | 每次写前快照 | service |
| `~/.pis/runs/<runId>.json` | run 记录(项目、状态、pid、attempts、crashed 标记) | harness/runs |
| `~/.pi/agent/models.json` | 激活 stack(热加载) | service |
| `<project>/.pi/workflow/state.json` | pi-workflow 状态(不变;权威路径,wave 1 实测核验) | pi-workflow |
| `<project>/.pi/workflow/completion.json`(`.failed.json`) | verdict(不变) | pi-workflow verifier |
| `~/.pis/logs/` | sanitized GUI/service 日志 | service(logger) |

## 8. 测试策略

- **A05–A10:** 每 API focused test(node:test,复用现有 sandbox 环境变量 `PIS_HOME`/`PI_CODING_AGENT_DIR`)。
- **IPC:** channel 契约测试(请求/响应形状、错误码、无明文 key 断言)。
- **harness/pi-client:** 假 Pi 子进程(脚本)模拟正常/崩溃/超时/乱输出。
- **恢复:** kill -9 子进程后 resume 的集成测试(沙箱)。
- **approval:** gate 拦截→识别→批准一次→重放→拒绝落账 的假 Pi 集成测试(§5.5)。
- **路由覆盖:** `.pi/agent-route.json` 写/读/回退/无覆盖项测试(§3)。
- **心跳回退:** 假 Pi 只写 state.json(无 JSONL/无心跳文件)时状态机仍正确(§5.2)。
- **回归:** NFR-3.1 全量(现有 92 + pi-workflow 92 + typecheck + RPC smoke)。
- **GUI:** 手测 + smoke 脚本(启动→截图→退出),不引入重量级 e2e 框架(首版)。

## 9. 演进预留(不做,记录)

- daemon 化(service 独立进程 + named pipe)、Tauri 打包、React 化、多窗口、自动重试策略(现仅手动重试,避免"故障转移"单一职责外溢)。
