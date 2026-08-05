# Stage 9 — Pi-native Agent Harness Desktop Control Plane: 产品需求

> 状态: Wave 0 契约文档。仅定义产品边界与验收,不含实现细节(架构见 `stage9-architecture.md`,界面见 `stage9-ui-flows.md`,安全见 `stage9-threat-model.md`)。
> 需求 ID 供后续波次与测试回溯;末尾完成门来自阶段 9 总控,逐条映射到这里的需求项。

## 1. 产品定位

把已经落地的一套 **Pi + @qiyan/pi-workflow + 多 provider 执行栈** 从 CLI 变成"可操作、可恢复、可审计的桌面控制产品"。Pi 仍是唯一执行引擎(模型与工具执行);`pis` 从供应商管理器扩展出**控制面职责**——管理 provider、Agent 模型路由、workflow 运行生命周期、恢复与证据查看。

不可动摇的三条:

1. **Pi 不重写。** 不 fork、不 patch pi-coding-agent;一切执行通过现有 CLI/子进程接口调用。
2. **pi-workflow 不塞 GUI 代码。** `.agent/pi-workflow`(共享扩展与完成门)继续是纯 Node 库/工具链,GUI 只做它的客户端.
3. **密钥不离开本机、不进界面。** GUI、日志、ledger、Git、终端都不出现明文 key。

## 2. 用户与场景

- **设备:** Windows 10+,本机已安装 Node 与 pi-coding-agent(或自带可执行环境的便携模式)。
- **用户:** 已经会用 `pis` CLI 与 `/model` 热加载的中转站重度用户;想把多 provider、多栈、长 workflow 的"开关和监视"从终端搬到窗口。
- **典型场景:**
  - S1 导入新中转站、激活 provider、切换默认栈,全部点选完成(不再记命令)。
  - S2 选定 Agent 路由(planner/worker/scout/reviewer/verifier → 模型),启动 workflow,窗口实时看进度。
  - S3 workflow 卡在 approval/blocked 时从界面放行或中止。
  - S4 半夜跑多轮长 workflow,Pi 崩溃或 provider 断流;早上打开 GUI,一键恢复 run 并查看 verdict。
  - S5 需要把某一轮的 evidence / completion verdict 展示给别人看,但任何地方都不露出 key。

## 3. 功能需求

### FR-1 Provider / Stack 管理(对应总控"能导入/激活 provider 和 stack")

| ID | 需求 | 验收线索 |
|---|---|---|
| FR-1.1 | GUI 列出全部 profile(store 为唯一事实源),标记:默认、已挂载(stack 成员)、有效/失效 | 与 `pis ls` 输出一致 |
| FR-1.2 | 导入 provider:手动表单 + 从 cc-switch db 导入(UTF-8 中文名兜底别名,复刻 `import-ccs`) | 导入后 `pis ls` 可见 |
| FR-1.3 | 激活 / 切换 / 组装 stack(含 `--default` 语义),激活写 `models.json` 前自动备份 | 备份出现在 `~/.pis/backups/` |
| FR-1.4 | 修改 / 重命名 / 删除受所有权与激活保护约束(复刻现有保护) | 保护拒绝发生在 GUI 与 CLI 一致 |
| FR-1.5 | key 显示:真实 key **永不显示**,只显示脱敏片段(首4+`****`+末3,与 CLI 同源)+ 来源标签(manual / cc-switch / cc-switch-codex,映射见 ui-flows §2.2)+ 形态(字面量 / `$ENV` 引用,是另一维,不混入来源);编辑采用暗文输入 | 界面、日志、HTML、Git 均无明文 |
| FR-1.6 | ping 连通性、坏 baseUrl / 空 key 校验给出可操作错误 | 错误文案与 `pis doctor` 同源 |

### FR-2 Agent 路由与模型选择(对应总控"看到五类 Agent 的模型路由")

| ID | 需求 | 验收线索 |
|---|---|---|
| FR-2.1 | 展示五类 Agent(planner/worker/scout/reviewer/verifier)当前 frontmatter 模型与路由到的 provider/model | 与 `pi-workflow` bundled agents 实际 frontmatter 一致 |
| FR-2.2 | 统一路由编辑入口:一把锁"全部用当前默认模型",或逐 Agent 覆盖 | 重路由后该 Agent 生效 |
| FR-2.3 | 每类 Agent 显示真实能力(reasoning/text/image)与路由目标是否存在 | 复用 `.pi/model-metadata/` 权威文件 |
| FR-2.4 | 预览"Agent → provider → model → 能力是否匹配",不匹配给警告而非静默失败 | 预览先于保存 |

### FR-3 Workflow 运行生命周期(对应总控"启动/监控/暂停/恢复/取消")

| ID | 需求 | 验收线索 |
|---|---|---|
| FR-3.1 | 从项目(含 `.pi/workflow.json`)启动 workflow:start | `pi-workflow` run 记录落盘 |
| FR-3.2 | 实时状态机:七种 GUI 徽章(running / waiting approval / suspended / blocked / failed / crashed / DONE)的**三层派生映射表**见 ui-flows §2.4(harness 决策 → `state.json` 权威状态 → 徽章);其中 crashed / suspended / waiting approval 由 harness run 记录派生,不是 `state.json` 的枚举值 | 映射表逐行可验 |
| FR-3.3 | 可暂停(pause = 请求 attempt 检查点,harness run 记录 → suspended,不写 `state.json`;`state.json` 的 `BLOCKED` 是 pi-workflow 终态,绝不用于表示"可恢复暂停")、可恢复(resume)、可取消(kill 子进程并落 cancelled/failed 账) | 三操作各自落账 |
| FR-3.4 | approval 门:headless 下可执行类 requirement 拦截时,GUI 显示待批卡片;harness 记录"批准一次"单次许可(写 run 记录,可审计),resume 重放该 attempt;拒绝则手动落 FAIL 原因。识别/授权/重放语义见 architecture §5.5 | 批准后 verifier 继续 |
| FR-3.5 | 崩溃恢复:Pi 退出/挂死后 run 进入恢复态,GUI 一键 resume,复用既有 runId/claim 恢复协议 | 复刻阶段 8 claim 事务语义 |
| FR-3.6 | 运行中所有 jitter/任务进度可点开看(对应 workflow 任务级) | journal 可读 |

### FR-4 Evidence / Review / Verdict(对应总控"查看真实 completion verdict 和 evidence")

| ID | 需求 | 验收线索 |
|---|---|---|
| FR-4.1 | 展示 `completion.json` 的真实 verdict:每条 configured requirement(六类:command / file / review / secret-scan / git-scope / live-equality)通过/失败明细 | 数据来自文件,非模型 summary |
| FR-4.2 | evidence 树:sha256、路径、大小、来源(命令输出仅指纹) | evidence schema 可校验 |
| FR-4.3 | 区分 display-only claims 与 verified verdict(明确标注"模型自述,未验证") | 界面措辞固定 |
| FR-4.4 | FAIL 与 PASS 一样可查:FAIL 保留逻辑(runId+sha256)在界面如实呈现 | 与 `completion.failed.json` 对齐 |

### FR-5 Pi / Provider 故障界面行为(对应总控"Pi 崩溃后能恢复"与"检测并调用 Pi")

| ID | 需求 | 验收线索 |
|---|---|---|
| FR-5.1 | 首次启动检测本机 Pi:未安装给安装/路径提示(引导页,含 `PI_CODING_AGENT_DIR` 定位) | 检测逻辑与 `pis doctor` 一致 |
| FR-5.2 | Pi 崩溃/超时:run 显示崩溃徽章 + 一键恢复,不丢已落盘证据 | 恢复后 state 无孤儿 |
| FR-5.3 | provider 402 / 429 / 5xx:按错误码分类显示(Payment Required / Rate Limit / 服务端错误),附"等待后重试"动作 | 文案去敏感,不含 key |
| FR-5.4 | 连接丢失(断流):显示最后成功活跃信号时间,标 RED,可重连 | 日志只记时间与状态码 |

### FR-6 诊断、日志与设置

| ID | 需求 | 验收线索 |
|---|---|---|
| FR-6.1 | 诊断页复刻 `pis doctor` 全部检查项,一行一个 | 与 CLI 输出一致 |
| FR-6.2 | 日志面板只显示 sanitized 日志(从不含 key);可导出日志,导出仍 sanitized | 导出文件过 secret-scan 模板 |
| FR-6.3 | 设置:数据目录显示、恢复点、打开备份目录;不提供 telemetry 开关(因为**无 telemetry**) | 设置页无遥测项 |
| FR-6.4 | "显示全部证据凭据"不勾选时,key 与 token 字段一律星号 + 来源 | 默认关闭 |

## 4. 非功能需求

### NFR-1 密钥与隐私(总控"key 不进入 GUI 日志、ledger、Git 或终端")

| ID | 需求 | 验收线索 |
|---|---|---|
| NFR-1.1 | 明文 key 在 renderer 进程内永不出现(service 另开子进程承载更佳,首版至少数据流隔离) | DevTools 翻不到明文 |
| NFR-1.2 | 一切日志、journal、evidence、导出物经同一 sanitize 通道:**双层**——长度掩码 `src/mask.js` + 模式识别 `pi-workflow redact()`(sk- / Bearer / `KEY=` / AKIA / JWT / ghp_ / github_pat_ / xoxb- / 40-hex,见 `.agent/pi-workflow/extensions/workflow-utils.ts:45-58`) | 双层函数单测锚定 |
| NFR-1.3 | 不上传 telemetry、不呼叫外部端点(provider 连通探测除外) | 无隐式网络请求 |

### NFR-2 数据与恢复

| ID | 需求 | 验收线索 |
|---|---|---|
| NFR-2.1 | 所有写 `~/.pis` / `~/.pi/agent` 继续走现有 atomic 写 + 备份逻辑,不引入第二套写路径 | 代码评审 + 备份验证 |
| NFR-2.2 | service 重启后能从中断处恢复 run(磁盘 run 记录 + claim/re-attach) | kill service 再起,run 可 recover |
| NFR-2.3 | GUI 关闭不丢任何 run:再开即恢复监视(不影响 Pi 侧继续执行或安全终止) | 双开场景状态一致 |

### NFR-3 回归(总控"原有测试全过 + CLI 无回归")

| ID | 需求 | 验收线索 |
|---|---|---|
| NFR-3.1 | `npm test`(现有 92)、`pi-workflow` tests、typecheck、RPC smoke 全部保持绿 | fresh run |
| NFR-3.2 | `pis` CLI 行为零回归(新代码全在新增目录或经门禁开关) | CLI 冒烟 |
| NFR-3.3 | 每个 service / IPC API 有 focused tests | 覆盖率映射 |

### NFR-4 工程约束

| ID | 需求 | 验收线索 |
|---|---|---|
| NFR-4.1 | 不引入 shell 拼接;子进程一律 argv 数组 | 评审禁用字符串 |
| NFR-4.2 | GUI 不直接写 `~/.pis/pis.json` / `models.json`:一律经由 service 层现有纯函数 | 代码所有权检查 |
| NFR-4.3 | 依赖与构建:复用现有 Node/ESM,Electron 仅新增依赖;打包不把 key 打进镜像 | clean-machine 构建 |

## 5. 不做(Out of Scope)

- 重做 Pi 聊天界面;首版只有控制面与运行监视。
- Tauri / 体积优化(后续阶段候选)。
- 云同步、多用户、权限细分、移动端。
- 修改 Pi 上游来掩盖 audit(沿用阶段 5 之后的上游边界纪律)。
- "故障转移"自动切 provider(单一职责,与既有决策一致)。

## 6. 完成门映射

| 总控完成门 | 需求项 |
|---|---|
| 双击 `pis-desktop.exe` 能启动 | FR-5.1, NFR-4.3(构建脚本 `scripts/build-desktop.mjs`,见 architecture) |
| 能检测并调用 Pi | FR-5.1/5.2 |
| 能导入/激活 provider 和 stack | FR-1.2/1.3 |
| 能看到五类 Agent 的模型路由 | FR-2.1–2.4 |
| 能启动/监控/暂停/恢复/取消 workflow | FR-3.1–3.6 |
| 能查看真实 completion verdict 与 evidence | FR-4.1–4.4 |
| Pi 崩溃后能恢复 | FR-5.2, NFR-2.2/2.3 |
| key 不进 GUI 日志/ledger/Git/终端 | NFR-1.x, FR-1.5 |
| 原有测试/typecheck/RPC smoke 全过、CLI 无回归 | NFR-3.1/3.2 |
| portable EXE 在干净 Windows 通过 smoke | NFR-4.3(构建细节在 architecture/stage9 波次台账,不在需求文档) |