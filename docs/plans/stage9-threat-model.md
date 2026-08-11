# Stage 9 — Pi-native Agent Harness Desktop Control Plane: 安全威胁模型

> 状态: Wave 0 契约文档。以 STRIDE 视角逐条威胁→缓解→归属需求。已继承阶段 1–8 的安全收口(完成门 claim 协议、ReDoS 探针、git 身份校验、有界读、原子写、掩码、所有权保护)不重复发明,这里转挂依赖。

## 1. 资产与信任边界

| 资产 | 位置 | 机密性 | 完整性 | 可用性 |
|---|---|---|---|---|
| provider API keys / tokens | `~/.pis/pis.json`、`~/.pi/agent/models.json`、`~/.pis/backups/` | ★★★ | 高 | 中 |
| 项目 workflow 状态 | `<project>/.pi/workflow/state.json`、completion 文件 | 低 | ★★★(verdict 可信) | 中 |
| journal / evidence 链 | `<project>/.pi/`、`~/.pis/runs/` | 低(脱敏) | 中(来源校验) | 中 |
| 用户提示词/项目代码 | 项目目录 | 中(不跨进程外发) | 高 | 高 |
| GUI 会话 | 本机内存 | 中 | 高 | — |

信任边界:
```
renderer(不可信) ─ preload(最小面) ─ main ─ service ─ Pi 子进程 ─ 网络/磁盘
                    ↑ contextBridge               ↑ spawn argv，stderr 管道（stdout 为 TUI 渲染面）
         CSP + sandbox                       仅 service 层接触明文 key
```

单用户桌面威胁模型:**不抵御本机同权限进程**直接读 `~/.pis`(与 pi/cc-switch 自持密钥同级安全),等同级风险明确接受。恶意进程若在,任何钥匙都在本机,防御重点放在**界面/日志/网络/导出/Git 泄露**与**运行完整性**。

## 2. 威胁清单(STRIDE 展开,按严重度排序)

### T-1(key 泄露到 GUI/日志/ledger/Git/终端)严重 ★★★

- **威胁**:renderer XSS/插件读取、日志打印明文、journal/evidence 记录 key、Git 提交明文、导出文件含明文、DevTools 检查可翻到明文。
- **缓解**(对应需求):
  - NFR-1.1 明文 key 永不出现在 renderer 进程;service 层在写日志/上界前统一 sanitize。sanitize 是**双层**:长度掩码 `src/mask.js`(首4+`****`+末3,`$`/`!` 前缀透传)+ 模式识别复用 pi-workflow `redact()`(`workflow-utils.ts:45-58`:sk- / Bearer / `*KEY*=` / AKIA / JWT(eyJ) / ghp_ / github_pat_ / xoxb- / 40-hex)。**注意:pattern 集不在 `src/mask.js`**,实现时要么把 pattern 并入 mask.js,要么日志链直接 import pi-workflow 的 redact(二选一,以 focused test 锚定,不得虚构)。
  - NFR-1.2 日志、journal、evidence、导出物同一条 sanitize 通道;日志面板做 ANSI/控制字符剥离。
  - FR-1.5 界面 key 三态:{masked, source, exists};编辑暗文输入;`--reveal` 语义绝不进 GUI。
  - 沿用:阶段 4–8 `secret-scan` completion requirement(no-secrets 对 git HEAD)对新增文件持续生效。
- **归属**:NFR-1.x、FR-1.5、FR-6.2;验收=DevTools 断点/日志/导出/提交均无明文。

### T-2(IPC 面滥用:XSS→任意 service 调用→改配置/读 key)严重 ★★★

- **威胁**:renderer 被注入代码后借 preload 通道直调 provider/runs 写接口。
- **缓解**:
  - contextIsolation + sandbox + nodeIntegration:false;preload 只暴露白名单 `api.*`(通道名固定,payload 形状校验)。
  - 写型通道(mutate)在 main/service 双层校验所有权与保护(激活保护、managedProviders);IPC auth 为"来自本 app 主进程"的强制身份,不复用 OS socket 凭证。
  - CSP `default-src 'none'`,无远程 HTML/JS;`setWindowOpenHandler` deny。
- **归属**:NFR-4.2、A11 安全边界;验收=注入 payload 攻击面评估 + channel 契约测试。

### T-3(Pi 子进程与 service 之间被劫持/伪造 stdout 协议)严重 ★★

- **威胁**:Pi stdout/JSONL 行被伪造(异常打印)导致状态机误判;或敌人把 `pis` 骗去连接"假的 Pi"。
- **缓解**:
  - 会话行协议(若启用)含 runId + 单调 seq + 长度上限(如 4 MiB/行,有界读);解析失败即视为协议错误而非静默跳过。**v1 不承诺 JSONL 为信号**——存活以子进程 alive + `state.json` 轮询为唯一可信信号(architecture §5.2),JSONL/心跳文件仅辅助。
  - 只把 stderr/日志当"文本",状态推进只信 `state.json` 磁盘事实(与完成门同一权威源)。
  - spawn 只接受绝对路径解析出的 Pi 二进制 + 显式 cwd；默认发现跳过相对 PATH 条目，Windows npm `.cmd` shim 会被解析为 node + script argv，不启用 shell。
  - Pi 崩溃恢复沿用 claim 存活/runId 语义(阶段 8),不发明新信任。
- **归属**:FR-3.5、FR-5.2、A08/A09;验收=畸形 stdout 输入测试 + state 权威断言。

### T-4(GUI 直写配置、绕过原子写与备份)严重 ★★

- **威胁**:renderer/main 代码绕过 service 直接写 `~/.pis/pis.json` / `models.json`,破坏备份、覆盖用户手写条目、破坏所有权边界。
- **缓解**:
  - 单一写路径(gat法 NFR-4.2):所有写经 `src/service/providers` → 现有 store/piconfig 纯函数 → jsonfile 原子写+备份;代码所有权检查(评审保障)禁止 main/renderer 触碰 `models.json`。
  - GUI 无 fs 权限(无 nodeIntegration;文件对话框经 main 白名单 `dialog` 通道只返回路径)。
- **归属**:NFR-4.2、NFR-2.1、FR-1.3;验收=静态扫描确认写路径唯一。

### T-5(恢复/取消竞态:双 attach、孤儿 claim、torn state)严重 ★★

- **威胁**:service 重启或 GUI 双开后,同一 run 被两次 attach;cancel 与 verifier 写 completion 竞争;恢复时覆盖新 runId 终态。
- **缓解**:
  - runs 记录含 runId/lease(attach 者),daemon/GUI 共享同一 runs 目录,重 attach 先验 lease。
  - 复用 pi-workflow 完成门协议:异 runId 终态不覆盖、claim 存活判断、verdict 写前 `assertCompletionAllowed`(阶段 8 收口)。
  - cancel:先停子进程再落账,期间抢占 finishes 状态;GUI 退出守卫不阻断磁盘 recover。
- **归属**:NFR-2.2/2.3、FR-3.5;验收=双启动恢复集成测试。

### T-6(provider 恶意配置:钓 鱼 baseUrl、ReDoS pattern、畸形 metadata)严重 ★★

- **威胁**:导入的 provider 配置含恶意 baseUrl(引导 key 外发)或自定义 secret-scan pattern 造成 ReDoS;畸形 model metadata 破坏解析。
- **缓解**:
  - baseUrl 校验沿用现有 `normalizeBaseUrl`(尾斜杠/协议白名单);导入来源标记(source=cc-switch/manual)展示给用户。
  - ReDoS:completion secret-scan 自定义 pattern 走阶段 8 运行时探针(`REGEX_UNSAFE` 拒绝),GUI 侧一样前置校验。
  - `.pi/model-metadata/` 解析继续有界读 + 类型白名单(阶段 5 纪律)。
- **归属**:FR-1.2、FR-2.3、A06;验收=恶意样例集(恶意 baseUrl/杀手 pattern)在导入与路由预览两层拒绝。

### T-7(telemetry 隐式外发)严重 ★★

- **威胁**:GUI/服务意外向外部主机发送本机数据(崩溃上报、统计、更新检查)。
- **缓解**:零隐式网络——网络请求白名单=provider API 连通/调用(注册的 baseUrl)+ 日志无任何宿主/路径样本;不使用 crash reporter / auto updater(首版)。
- **归属**:NFR-1.3;验收=抓包/静态扫描确认无未知外发。

### T-8(供应链:Electron 新增依赖拉低 audit)严重 ★

- **威胁**:Electron 及打包链引入高/中危 CVE。
- **缓解**:
  - Electron 仅新增的运行时依赖,锁定具体版本、`npm audit` 0 门槛不放松;上游 undici/brace-expansion 边界(只报告不改)纪律不变。
  - 打包不注入 key/环境(清空 env,仅显式白名单进子进程)。
- **归属**:NFR-4.3;验收=构建前后 audit 对比。

### T-9(明文 key 入日志文件的持久残留)中 ★

- **威胁**:service/CLI 双入口共用日志,CLI 老路径或第三方库 print 敏感值进 `~/.pis/logs/`。
- **缓解**:logger 层强制 sanitize(不信任调用方);日志文件权限按用户私有(Windows 默认继承现有 `~/.pis` 防护);导出日志二次 sanitize。
- **归属**:NFR-1.2、FR-6.2。

### T-10(恢复流程钓鱼:诱导 resume 到用户改过的项目/脏 state)中 ★

- **威胁**:上一次 run 的项目被替换成另一个项目后点"恢复",误执行。
- **缓解**:resume 前对比项目路径 + manifest sha256(与完成门 manifestSha256 同源),不一致要确认;恢复卡片展示项目路径与最后修改时间。
- **归属**:FR-3.5;验收=脏 state 恢复测试。

## 3. 已继承的既有缓解(转挂,不重做)

| 资产/环节 | 既有防护 | 出处 |
|---|---|---|
| 配置写 | atomic write(随机临时名+wx+fsync)、写前备份、restore 预验备份 | 阶段 1/6,`jsonfile.js` |
| 完成门 | claim 事务(自 pid 投毒恢复)、`assertCompletionAllowed`、verdict sha256 绑定、FAIL 保留 | 阶段 8,`.agent/pi-workflow` |
| secret-scan | ReDoS 运行时探针、4 MiB 预算、有界读 | 阶段 5/7/8 |
| git 域 | `--show-toplevel` 身份校验防 `GIT_DIR` 环境欺骗 | 阶段 8 |
| 掩码 | `maskSecret`(含云厂商 key 模式) | 阶段 1+ |
| 所有权 | managedProviders 激活保护 | 阶段 1/3 |

## 4. 明确接受的风险(记录,不修)

- 本机同权限进程可直接读 `~/.pis`(与 pi/cc-switch 同级;加密存储列为后续候选)。
- 不做自动故障转移/自动重试策略(避免单职责外溢;429/5xx 只给手动重试)。
- PATH hijack is reduced by rejecting relative PATH entries and requiring a regular-file executable; full OS policy and Windows ACL hardening remain outside this stage.
- Renderer 内容 100% 本地受信文件,无远程内容面(如有远程 update 再重评 CORS/CSP)。

## 5. 测试映射

| 测试 | 覆盖威胁 |
|---|---|
| IPC channel 契约测试(形状/错误码/无明文 key 断言) | T-1, T-2 |
| preload 白名单注入测试 | T-2 |
| service 无 renderer 依赖测试(可被 CLI 独立 host) | T-4 |
| pi-client 假 Pi 脚本:正常/崩溃/超时/畸形 stdout | T-3, T-5 |
| 双启动/重启恢复集成测试(沙箱) | T-5, T-10 |
| 恶意 provider 样例集(钓鱼 baseUrl / ReDoS pattern) | T-6 |
| 日志导出二次 sanitize 断言 | T-1, T-9 |
| audit 前后对比 + 无未知外发静态扫描 | T-7, T-8 |
