# Stage 9 — Pi-native Agent Harness Desktop Control Plane: GUI 流程

> 状态: Wave 0 契约文档。定义首版七个页面的结构、状态、交互与空/错/恢复态。实现细节归 Wave 2(A11–A14);这里只锁行为契约。

## 1. 窗口与导航

- 单窗口,侧边导航七个入口:Overview / Providers / Agent Routes / Runs / Evidence / Settings / Diagnostics。
- 顶栏常驻:**Pi 状态徽章**(已检测 ✓ / 未检测 ⚠ / 运行中 ●)+ 默认 stack 摘要 + "当前 provider"。
- 底栏常驻:最近一次错误(若有)、版本号、`PIS_HOME` 路径(掩码 key)。
- 退出守卫:有 running run 时确认框"后台继续执行并保持可恢复,确定退出?"(NFR-2.3)。

## 2. 页面契约

### 2.1 Overview

| 区 | 内容 |
|---|---|
| Pi 状态 | 检测结果:版本、路径、`PI_CODING_AGENT_DIR` 是否生效;未装 → 安装/路径引导(FR-5.1) |
| Stack | 当前 stack 成员、默认标记;点击跳 Providers |
| 运行摘要 | 七态徽章计数(running / waiting approval / suspended / blocked / failed / crashed / DONE,映射见 §2.4) |
| 最近 verdict | 最近一次 completion verdict 摘要(每条 configured requirement 通过/失败) |
| 快捷动作 | 启动 workflow(选项目)、恢复全部可恢复 run |

- 空态:无 run → "还没有运行记录,点击启动第一个 workflow"。

### 2.2 Providers(FR-1)

- 列表行:`名称 · [默认] · [stack 成员] · 掩码 key(首4+`****`+末3,与 CLI `maskSecret` 同源) · ping 状态 · 来源标签 · key 形态(字面量 / `$ENV` 引用)`。
- 来源标签映射:`manual` → "手动"、`cc-switch-codex` → "cc-switch(codex)"、`cc-switch` → "cc-switch";来源与形态是两个独立维度,不合并显示。
- 操作:导入(表单 / 从 cc-switch db 导入,复刻 `import-ccs` 语义含中文名兜底)、激活、切默认、组装 stack、修改(暗文输入,不显示既有值)、重命名、删除。
- 保护交互:对已挂载/默认 profile 的 modify/rm/rename → 明确对话框"该 profile 在激活保护内:先切换/移除,再继续",与 CLI 行为一致(FR-1.4)。
- 激活后提示:"已热加载,当前 `pi /model` 已生效"。
- ping 结果内联显示延迟;连接错误给可操作文案(401=可达/凭证问题、ECONNREFUSED=未启动)。

### 2.3 Agent Routes(FR-2)

- 表格:Agent(planner/worker/scout/reviewer/verifier)→ 当前 frontmatter 模型 → provider/model → 能力(reasoning/text/image)→ 匹配性(✓ 可用 / ⚠ 能力不匹配)。
- 编辑:单行覆盖路由或"全部使用默认模型"开关;保存前**预览**差异(FR-2.4)。
- 写入目标:项目级 `.pi/agent-route.json` 覆盖层(仅含被覆盖项;不改写 `.agent` frontmatter),经 service 层原子写,见 architecture §3。
- 能力来源:`.pi/model-metadata/` 权威文件;路由目标不存在给警告并阻止保存。

### 2.4 Runs(FR-3)

- 列表:runId 短码、项目、状态徽章、开始时间、最后活跃信号、round/task 进度。
- **状态徽章三层映射(唯一权威,FR-3.2 验收锚):**

| GUI 徽章 | 派生来源 | 说明 |
|---|---|---|
| `running` ● 绿 | harness:子进程 alive 且 state.json 为 RUNNING/变化中 | 唯一"在跑"态 |
| `waiting approval` ● 琥珀 | harness run 记录:gate 拦截 attempt(§5.5) | 非 state.json 枚举 |
| `suspended` ◐ 灰 | harness run 记录:pause 请求已接受(见 FR-3.3) | 非 state.json 枚举;不代表可安全离机 |
| `blocked` ◐ 琥珀 | `state.json`=`BLOCKED`(pi-workflow 终态,round stall 等) | **不可恢复**,不提供 resume 按钮 |
| `crashed` ⚠ 橙红 | harness:子进程异常退出/存活探针超时 | 可恢复(resume 走 claim/runId) |
| `failed` ✖ 红 | harness 或 completion.failed.json | 仅可查看/重启新 run |
| `DONE` ✓ 绿 | `state.json`=`DONE` + verdict PASS(completion.json) | 仅可查看 |

- 任何 UI 文本不得称 suspended/blocked 为可互相转换;`blocked` 与 `suspended` 语义分离(终态 vs harness 暂停)。
- 详情抽屉:项目路径、manifest 摘要(contextFiles/agents/limits)、attempts 历史(每次 spawn 的 pid/时间/退出码)、journal 时间线(可点开任务级)、错误行(sanitized)。
- 操作:
  - start:项目选择器(默认当前目录),启动前显示 manifest 校验结果。
  - pause:向 Pi 子进程请求 attempt 检查点(harness run 记录→suspended;**不写 `state.json`**,`BLOCKED` 是终态不可作暂停);若超时未确认,回显"未能暂停,仍在运行"。
  - resume:crashed/suspended/failed→ 走 claim 存活检查 + runId 恢复再 spawn(FR-3.5);`blocked` 与 `DONE` 不提供。
  - cancel:确认框 → kill 子进程 → 落 cancelled/failed 账(FR-3.3)。
- 崩溃卡片(FR-5.2):"Pi 已退出(exit 1 / 存活探针超时)。已保留全部证据。恢复"按钮 + "查看退出日志"。

### 2.5 Evidence(FR-4)

- 三栏布局:左 requirements 列表(六类图标:command/file/review/secret-scan/git-scope/live-equality)→ 中 requirement 明细(状态、时间、证据指纹)→ 右证据对象(路径、sha256、size;命令输出仅指纹,正文不进界面)。
- verdict 头卡:PASS/FAIL、verdictSha256、manifestSha256、完成时间;来自 `completion.json`/`completion.failed.json`,标注"由独立 verifier 计算"。
- claims 区:模型 summary/evidence 一律带"模型自述,未验证"标签(FR-4.3)。
- 空态:无 completion 文件 → "尚无 verdict;workflow 完成后由 verifier 计算"。

### 2.6 Settings

- 数据目录:`PIS_HOME`、备份目录(按钮"打开备份文件夹")、runs 目录;可编辑仅经受控路径选择。
- 恢复:列出最近备份,一键 restore(先验备份完整性,复刻 CLI restore 语义)。
- 日志:保留天数/大小上限;无 telemetry 选项(无此功能)。
- 凭据显示策略:默认"全部掩码";开关仅影响**界面显示**,不产生含明文日志(FR-6.4)。

### 2.7 Diagnostics(FR-6.1/6.2,FR-5.3)

- 检查项复刻 `pis doctor`:Node 版本 / Pi 定位 / `PIS_HOME` 可写 / models.json 可读 / 各 provider ping / workflow manifest schema。
- 日志面板:滚动输出 sanitized 日志;导出按钮生成含时间戳的 txt,导出仍过 `maskSecret`(NFR-1.2)。
- provider 故障分类展示:402(Payment Required,提示检查账户余额,DeepSeek 402 已知场景)、429(Rate Limit,显示"等待后重试"按钮)、5xx(服务端错误)、断流(最后活跃信号时间标红,可重连)(FR-5.3/5.4)。

## 3. 关键流程(逐步)

### F1 首次启动
```
启动 → 检测 Pi(doctor 逻辑)
 ├─ 未装 → 引导页:说明 + 安装提示 + 手动路径(含 PI_CODING_AGENT_DIR)+ "重试检测"
 ├─ 已装但 provider 空 → 引导到 Providers 页"导入第一个 provider"
 └─ 正常 → Overview
```

### F2 provider 导入 → 激活 → 运行
```
Providers → 导入(表单或 cc-switch db)→ 列表可见
 → 选"设为 stack 成员 + 默认" → 确认 → 备份写 models.json → 顶栏徽章更新
 → Agent Routes 页确认路由 → Runs 页启动 workflow
```

### F3 workflow 崩溃恢复
```
running → Pi exit 非预期 / 存活探针超时 → crashed 徽章 + 崩溃卡片
 → 用户点"恢复" → harness 校验 claim/runId → 重新 spawn → running
 → 完成 → DONE → Evidence 页见 verdict
```

### F4 approval 放行
```
waiting approval → 审批卡片(requirement 类型、命令描述、来源,识别/授权/重放语义见 architecture §5.5)
 → "批准一次"(harness 写单次许可到 run 记录 → resume 重放该 attempt,仅该 attempt 内放行)→ verifier 继续
 → "拒绝" → harness 手动落 FAIL 原因 → run failed
```

## 4. 视觉与交互纪律

- 状态颜色语义全局一致(见 2.4);不使用闪烁动画(避免癫痫风险)。
- 所有富文本渲染走 `textContent`/转义(禁 innerHTML 注入),ANSI 转义在日志面板剥离(阶段 7/8 TUI 纪律延续)。
- 长路径/长 sha256 用 ellipsis + title 提示,不破坏布局。
- 中英混排沿用现有 CLI 中文风格;错误文案与 CLI 同源(单一错误消息模块)。