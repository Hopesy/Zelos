# Sandbox：执行环境、隔离与部署

服务和工具容器统一使用 `zelos-app`，通过入口与运行权限区分角色。默认采用 `core`：提供 Node.js、Bash、Git 和文件搜索。Python、CAD、PDF、Office 和浏览器由调用方配置的执行环境、独立插件或外部服务提供。构建和验证见 [镜像配置](container-profiles.md)。

现行专题维护沙箱的分配、权限、资源生命周期和部署合同。2026-11-08 新增 Codex/Grok 设计吸收决定；现有部署操作见 [operations.md](operations.md) 与 [deploy/README.md](../../deploy/README.md)。实现进度统一在[平台计划](../exec-plans/active/platform-roadmap.md#磁盘治理与沙箱演进实施顺序)维护。

## 2026-11-19 能力核对与接续

本次按用户要求核对现有实现、关闭磁盘相关设备回归，再逐项核实 SBX。当前 Windows 源码基线为 `dad5e5f` 加保留工作区；[验收证据](../histories/evidence/2026-11-19-disk-sandbox-audit.json)记录源码指纹、初次失败、复验和平台条件。

| 计划 | 已有实现及本轮验证 | 剩余工作 |
| --- | --- | --- |
| SBX-01 执行权限合同 | 已由下方[统一执行合同与能力报告](#统一执行合同与能力报告)承接：桌面/CLI合同v1、认证派发、策略快照与回执核对已验；服务端复用Broker v2角色/挂载适配及健康报告 | 新增系统文件/网络策略沿SBX-03使用本合同，跨平台后端按目标环境补验 |
| SBX-02 服务端执行路径 | Broker 认证、健康检查、清理确认和容器角色/挂载校验已实现；本机协议、账号隔离、只读输入和安装器范围测试通过 | 现有角色逐项在目标 Linux rootless/gVisor 主机验收；宿主文档解析器进一步隔离 |
| SBX-03 桌面原生沙箱 | Windows Job 管理进程树；MXC/PSEC 已接入 PowerShell、搜索、Skill 和本地 stdio MCP，固定配置、资源租约及实际验证见下方合同 | Bash/MSYS 兼容、插件其余入口、ConPTY、能力包发布及 Linux/macOS 后端继续逐项接入 |
| SBX-04 分级授权与网络恢复 | 工作区 deny/ask/allow、策略摘要、会话授权、真实 Pi 原调用继续、拒绝/取消及迟到答复已验；浏览器隧道撤权与安装代理目标校验通过 | 增补统一授权作用域、有效期、到期/撤销记录，并贯通系统网络限制和原连接恢复 |
| SBX-05 集成验收 | 本机设备完整链路17项、协议/权限29项、释放与并发资源35项通过，真实桌面容量界面通过 | 在上述新增合同与系统后端落地后补齐跨端策略、离线/重连、撤权和部分成果组合；生产平台验收单独留证 |

### 执行位置与回收责任

| 工具路径 | 桌面执行 | 服务端执行 | 权限与回收入口 |
| --- | --- | --- | --- |
| Shell / 代码作业 | Pi operations → `executor/command-logs.ts` → Windows Job | `workspaces.ts` / `sandbox.ts` → `managed-execution.mjs` → 执行运行时 | `run-authority`、`execution-release`、`shell-storage`；当前工作台 JavaScript 固定 `.cjs`，沿 CommonJS 约定执行，父项目模块模式保持独立 |
| 文件与 Pi 搜索 | `executor/local.ts` 的目录授权、版本校验与原生工具适配 | `cloud-file-tools.ts` / `isolated-file-tools.mjs` / `guarded-fs.mjs`；搜索使用 files 角色只读挂载 | 宿主校验账号/工作区，写入沿存储预留；输出由文件服务登记 |
| stdio MCP / Skill / 插件 | `mcp-runtime.ts`、`plugin-process.ts`、SkillRuntime 的私有进程和目录 | managed MCP / plugin / skill 角色与固定输入、版本目录 | `ProcessStorage`、能力依赖租约及确认退出后的释放 |
| 文档转换 / 解析 | `executor/documents.ts` / `office.ts` 的文档 Worker 和外部进程 | 文档 Worker、可选独立服务和转换执行环境 | 私有输入快照、TEMP 预算、转换回执及原件摘要；解析器系统隔离另列 SBX-02 |
| 浏览器 / 网络 | Electron BrowserHost 与已授权的网络通道 | browser 角色、`browser-network.ts` 和持久 profile | profile/下载预算、连接撤权及页面/Worker 关闭 |
| HTTP MCP | 已配置服务入口与账号授权 | 已配置远端服务入口与账号授权 | Zelos 管理凭据作用域、请求取消和回执；服务内部文件与进程按相应服务合同管理 |

本轮使用实际本机进程、HTTP/WebSocket、SQLite 和源码 Electron；Broker 测试使用本地协议夹具。目标部署的 rootless/gVisor、硬配额、第二主机及安装器按原平台专项接续。

## 统一执行合同与能力报告

2026-11-19：`execution-contract.ts`集中维护桌面/CLI执行合同v1，服务端继续复用既有Broker v2角色/挂载合同作为服务执行适配。Pi工具定义、operations、主循环与重试保持原实现。宿主拥有账号/设备归属、任务/run和配置快照，实际路径与环境变量值留在执行端。

| 字段 | 权威来源与生效方式 |
| --- | --- |
| `authority` / `invocation` | 认证账号、已登记设备与工作区、task/run/call及原执行identity；调用方传入的合同被宿主重建。原task-attempt数据库fence继续控制宿主事务，run标识传输执行代次 |
| `policy` | 账号连接器/工作区/独立子任务范围、文件工具路径守卫、独立输入只读、授权状态和`settingsVersion`；环境引用相同固定快照，网络沿具体工具策略 |
| `resources` | 通过authority与invocation关联现有账号/工作区/任务预算和消费者租约，实际预留/释放继续由原存储入口完成 |
| `lifecycle` | 原截止时间、调用/整run取消、持久幂等回执；合同摘要保留作用身份与策略，取回已完成回执时允许更新传输截止时间 |

WebSocket通过`X-Zelos-Execution-Contract: 1`协商，ready返回已认证的账号和设备身份；CLI的`attachEmbedded`注入同一身份。执行端在恢复、回执读取和工作区写入前核对合同全部字段，账号/设备重绑定要求新建执行器；已协商连接中的缺失合同与重连降级会拒绝执行。原v1/v2连接保留显式兼容，旧完成回执继续只读重放并标注`legacy-receipt`。

本机持久回执及服务`execution_calls.result`保存固定`execution`元数据：合同版本、摘要、执行后端和状态。服务端先核实元数据再确认完成；缺失或不匹配时保留待核对状态，后续沿同一调用读取已有回执，副作用保持一次。配置摘要复用`hasExecutionSettings`权威判断，只有hookPolicy的快照也随合同固定；未知配置版本在写入前失败。

认证`GET /api/devices/:id/workspaces/:workspace/execution`返回只读能力报告，复用设备/工作区归属核对及旧执行器`unsupported`状态；查询前后执行回执数量保持。Windows实际创建匿名Job、设置KILL_ON_JOB_CLOSE、查询零成员并关闭句柄，返回探测来源与时间；文件工具守卫、原生Shell的host-user/host-network模式、预算采样与租约各自列明。设备报告经过固定字段投影，主机路径与凭据留在对应宿主。

工作区capabilities接口追加`execution`。服务端报告复用`SandboxService.status`的认证Broker健康/镜像检查，返回实际选择的Docker/临时Broker/完整Broker入口及配置策略版本；`runtimeIsolationVerified:false`记录本次查询的验证层，实际rootless/gVisor隔离由部署验收提供。Windows文件/网络系统策略沿下方合同与SBX-03，授权有效期与撤销记录沿SBX-04。[合同阶段验收](../histories/evidence/2026-11-19-execution-contract.json)。

## Windows 原生 Shell 文件与网络策略

状态：2026-11-19 本机 PowerShell 切片已实现并实测，沿 SBX-03 接续。Windows 11 家庭版 `26200.9974` 的实际 MXC 探针返回 `base-container`、原生拒绝路径/目录枚举支持和 `needsDaclAugmentation:false`。选择微软 MXC/PSEC 执行器，复用 Zelos 的外层 Job 和 Pi operations；受限令牌的 ACL 与网络配套留作其他系统条件下的独立评估。[微软系统要求](https://github.com/microsoft/mxc/blob/main/docs/backends/process-container/os-version-support.md)、[原生执行器与 SDK](https://github.com/microsoft/mxc#how-do-i-use-mxc)。

### 配置与来源

源码宿主通过 `ZELOS_MXC_EXECUTABLE` 指定固定 helper 的导入源绝对路径。当前固定官方 npm 包 `@microsoft/mxc-sdk@1.1.0` 中的 `package/bin/x64/wxc-exec.exe`：12700520 字节（12.11 MiB），SHA256 `6d466c6b0109bab4bcace6738e11f886d801ea977346db49707488fcbd3afc8a`，MIT 许可证随 helper 保留。官方包下载地址为 `https://registry.npmjs.org/@microsoft/mxc-sdk/-/mxc-sdk-1.1.0.tgz`，40567504 字节，npm 完整性为 `sha512-tSOPZ14ddCiXHc4hVNQp5Yi22HSQEfXh58Z4O/tLzERi+23rfRmMrJoxVK5jZYhlll68u4eF/UlQSaXWyUMj4w==`。本机实测独立 helper 即可运行；Node SDK 多平台展开约112.70 MiB，SDK 的 Windows stdio 还要求较新的 Node 版本，因此使用独立执行器接口。首次执行导入受管缓存，后续按实际进程代次持有租约；网络分发描述符与发布继续沿对应交付任务。

用户或项目现有 `settings.json` 增加 `"shellSandbox":"windows-mxc"`，随后刷新工作区资源。此字段与 env/hooks 一同进入 `settingsVersion`，按配置层合并时保留已启用策略；无效配置也随快照固定并拒绝执行。宿主仅从固定配置生成 `DeviceCall.shellSandbox`，Shell合同使用 `policy.nativeShell`，新增原生入口使用 `policy.nativeProcess`，调用身份包含该策略。执行端核对本地快照与请求；旧执行器、缺失合同、策略篡改或缺少 helper 在命令派发前返回明确错误。helper导入源由宿主启动环境决定，实际执行的受管缓存要求位于任务可写目录之外；工作区env覆盖仅作用于沙箱内的命令。

能力报告在原 Job/普通 Shell 能力旁增加 `shellSandbox`：实际探测状态、helper 版本、文件/网络策略及 `supportedShells:["powershell"]`。字段经过现有固定投影；每次启用新运行组前校验 helper 的大小和摘要，并运行带完整请求的 `--probe`。原生启动失败也保留明确代码；已进入用户命令后的失败继续遵循原副作用/不确定回执合同。

### 文件、环境与网络

- 写入范围为已授权工作目录和原 `ShellStorage` 管理的任务 TEMP；执行器控制目录与工作目录分别存放。源码/编译模块、依赖、Node、PowerShell 与已发现 Git 运行时按实际路径只读。项目 sidecar 运行副本只读。
- 已存在的 `.git/.zelos/.zelos-input/.claude/.pi/.codex/.agents/AGENTS.md` 设为只读；已存在的项目 settings 文件及 `.env` 拒绝读取。缺失对象沿 MXC 的现有对象要求处理；新增保护对象、其他原生入口和动态撤权继续归 SBX-04 的完整保护策略。
- 路径以本机真实目录生成；仅给获准路径的必要祖先添加枚举权限，排除已有读写/只读授权覆盖的祖先，避免较弱的枚举规则覆盖同一路径。junction 的外部目标由 PSEC 校验。每次命令前检查工作树中的已有硬链接；发现多链接普通文件即拒绝准入，系统同时拒绝沙箱内新建指向未授权来源的硬链接。250000 条目上限与取消信号限制扫描成本；同一用户在宿主并发改动获准文件仍沿受信宿主条件管理。
- 继承环境使用系统运行必需项白名单，再合并固定配置显式 env；HOME/USERPROFILE/APPDATA/TEMP 指向任务临时目录，保留所需 SystemDrive/LOCALAPPDATA。真实测试核对宿主测试密钥缺席、显式变量存在。
- 网络固定为 egress/ingress/hostLoopback 全部拒绝。实测本机回环 TCP、非回环本机地址、宿主命名管道均被拒绝；命令子进程继承文件和网络策略。联网审批/代理恢复继续沿 SBX-04 接入。

### 生命周期与适配条件

`windows-sandbox.mjs` 管理真实探测和请求转换，`windows-sandbox-runtime.mjs` 管理固定 helper 导入与登记；`native-sandbox-policy.ts` 统一文件/环境规则，承接原 Shell 专用模块。外层原 Job 在恢复账本登记后启动 MXC，MXC 持有 PSEC 和内部 Job，内部执行长驻 Pi worker。worker 发送就绪帧后宿主才提交用户命令；工作组按任务、run、配置版本和策略区分。单条命令完成后，后台后代随 worker 保持；取消、run 释放、桌面退出或宿主强杀后，仍以原 Job 零成员证明和存储结算完成回收。源码 TS loader 和编译入口分别验收。

### 搜索、Skill、stdio MCP 与 helper 租约

2026-11-19 用户确认继续接入搜索、Skill、本地 stdio MCP 并补齐 helper 资源登记/租约。沿用 `shellSandbox` 配置字段，由 `nativeSandboxTool` 集中选择适用入口：PowerShell/Bash、grep/find、run_skill、内部数字化核验及 stdio MCP。新入口的合同带 `policy.nativeProcess`，与旧版仅支持 Shell 的执行合同区别；旧执行器在合同核对处拒绝接收相应请求。HTTP MCP 沿原服务/鉴权规则；文件工具的宿主路径守卫继续生效。

| 入口 | 执行与目录策略 | 生命周期 |
| --- | --- | --- |
| grep / find | 在一次性 PSEC worker 内调用原 Pi 工具和既有 Windows glob 适配；rg/fd 使用已准备的 `executor-tools`。整个工作树只读，私有 TEMP 可写，参数/输出/截断沿 Pi | `ProcessStorage` 拥有真实 worker、rg/fd 和 helper；完成/取消后确认 Job 退出再结算 |
| run_skill / 内部核验 | 固定 Skill manifest、索引与依赖校验保持；准备好的运行包/依赖只读，工作目录与本代次 `work`/TEMP 可写，声明的环境准备目录按原预算管理 | 原 Skill 回执、取消、恢复与预算保持；`resource-uses` 日志位于 payload 可写目录之外 |
| 本地 stdio MCP | 整个 Pi MCP runner 和后代进入同一 PSEC；连接显式 env、模板凭据及程序路径沿原配置解析，工作区外参数文件由策略限制。专业文档资源在原生启动前准备并设为只读 | 相同策略复用连接；策略版本变化先关闭旧会话，再创建新代次。Pi 正常关闭 stdio 后，以 Job 作为最终退出证明；文档数据命名空间与执行策略版本分别维护 |

helper 发布到 `capabilityCache(stateDir)/windows-sandbox/<sha256>/`，包含固定 exe 和 MIT 许可证。复用 `lockManagedResource`、预算化原子文件发布与 `StorageResourceUse`，按 `capability/windows-sandbox` 登记；`storagePathHints` 将该区域纳入发现、统计、维护和迁移。复制前及发布前校验内容，已验证缓存可脱离导入源复用。活动消费者保护共享版本，停止失败保持租约，最后一个代次确认退出后按现有 GC 回收。

Skill/搜索/MCP 复用 `ProcessStorage` 原代次恢复日志。Shell 的资源协调记录位于原受管命令日志目录，使用同一随机 Job 身份和 `processResourceUse/releaseProcessResources`；重启先证明旧 Job 已停止，再跨协调目录释放该代次租约。协调记录随任务日志保持，受原日志预算/保留策略管理。

真实 RePDF 验证发现立即结束 Job 会留下服务目录锁，关闭路径现先走 Pi stdio 关闭并有界等待，随后确认 Job 退出；原文档 ID 在策略重建后继续渲染。具体版本、失败过程及验收见[本轮证据](../histories/evidence/2026-11-19-native-tools-leases.json)。

本机 Git Bash 实测在 `NtCreateDirectoryObject(\\BaseNamedObjects\\msys-...)` 返回 `0xC0000022`，对应微软 [MXC #1061](https://github.com/microsoft/mxc/issues/1061)。当前版本将原生 Bash 请求在用户代码运行前标记 `EXECUTION_SANDBOX_SHELL_UNAVAILABLE`，提示使用 PowerShell；其余普通 Bash 路径保持原显式配置。PowerShell 内启动 MSYS 程序仍由 PSEC 执行相同限制。ConPTY、插件其余入口、完整专业工具链及其他平台继续逐项验收。

[源码指纹、分阶段失败与验收证据](../histories/evidence/2026-11-19-windows-native-shell.json)，进度统一沿[平台 SBX-03](../exec-plans/active/platform-roadmap.md#sbx-03-桌面原生沙箱)。

## 磁盘优先与参考设计吸收

状态：accepted（2026-11-08 用户确认“可以吸收 grok 和 codex 的优点”，随后补充“先处理磁盘预算与自动回收放在 todo 前面”）。本次确认设计方向与实施顺序；下述新增机制按计划逐项实施和验收。

### 分配与模块职责

- 账号管理身份、数据归属、模型与资源授权；普通任务按工作区复用执行环境，隔离子任务按任务分配执行实例和写入目录。当前容器标识入口为 `apps/server/src/workspaces.ts` 的 `identity()`。
- 共享原件按只读输入提供，任务的中间文件和候选成果分别管理，宿主沿 `deliverables/<主任务ID>/manifest.json` 合同核验并发布。工作区共享写入需要资源租约或明确的写入协调。
- 桌面采用平台原生受限进程方向，服务端保留 Broker 与容器运行时。共享执行权限合同描述归属、目录、网络、预算、取消、回执与回收；平台后端报告实际能力与生效结果。
- Agent 主循环、历史、工具管线、压缩、重试继续优先复用固定版本 Pi 公开 API、配置与扩展。新增适配集中在宿主权限、存储和执行层。
- 实施顺序固定为磁盘预算与自动回收 → 统一执行权限合同 → 服务端执行入口与隔离核验 → 桌面原生沙箱 → 细粒度授权与网络恢复。磁盘治理先沿现有任务/工作区身份和存储合同实现，权限合同随后复用其预算与租约数据。

桌面浏览器的原始下载现已接入逐项预算预留与采样停止，关闭等待Chromium终态后清理结算；持久登录资料与可再生成缓存按各自生命周期处理。停止确认、目录身份和清理重试合同见[浏览器下载与缓存预算](storage-layout.md#浏览器下载与缓存预算)，强杀恢复及完整profile治理继续沿平台待办。

### 参考来源与取舍

| 来源 | 已核对事实 | Zelos 吸收方向与条件 |
| --- | --- | --- |
| 本地 Codex `748ab55ca7de0b647d9a7a9d9a8e70e00f28666d`，`codex-rs/sandboxing/src/manager.rs`、`exec-server/` | 会话/执行环境持有权限，命令进程通过平台后端隔离；Windows 有受限令牌与 MXC，Linux 为 bubblewrap/seccomp，macOS 为 Seatbelt | 统一执行合同、平台后端、能力探测、进程树取消与执行回执；Windows MXC 需实机能力探测，常驻进程按其生命周期专门验证 |
| 本地 Grok `559751fdcec02d413e4c57c8832ab275e4f44980`，`xai-grok-sandbox/src/command/`、`xai-grok-workspace/src/sandbox/` | 同时包含 CLI 整进程隔离与工作区按命令隔离；后者当前平台后端为 macOS Seatbelt；调用/会话/工作区/全局授权带有效期 | 吸收授权作用域、到期/撤销、受保护配置与凭据路径、命令归属和策略快照；Zelos 服务继续独立管理执行后端 |
| Grok `xai-grok-egress-proxy/` 与工作区 `sandbox/network.rs` | 受控代理可以暂存请求、向所属会话请求授权并恢复连接；文件受阻可能触发整命令重跑 | 网络放行与系统直连限制配套，代理凭据按调用归属回收；命令重放结合幂等性及副作用回执，复用 Pi 现有管线 |

本地参考目录分别为 `C:/Users/zhouh/Desktop/参考源码/codex`、`C:/Users/zhouh/Desktop/参考源码/grok-build-main`。版本与源码路径构成研究依据；所述原生隔离尚未在 Zelos 实机验收。Grok 按命令组件默认由宿主选择性注入，当前导出源码中的生产组合入口和 Observe 网络接入另有待核对项，实施以实际能力探测和调用回执为准。

### 磁盘治理合同

1. 按实际执行设备与文件系统计量，同时登记账号、工作区、任务/attempt、资源版本和类别。分别报告逻辑大小、可获得的物理占用、已预留空间、可回收空间与所在卷剩余空间；共享内容按物理存储计量一次，使用归属另行记录。
2. 数据分为原件/项目文件、活动恢复状态、已发布成果、终态中间产物、可再生缓存、日志/观察文件、下载/解包暂存和开发测试产物。每类明确所有者、持久引用、活动租约、保留期限与删除条件；外部项目目录及归属未确认的旧目录先列为库存。
3. 新任务、下载、解包、转换和成果导出在目标卷预留预计增量；未知大小流式任务按块追加预算。并发预留原子结算，失败/取消/重启重新对账。保留数据库、原生会话检查点和执行回执所需的应急空间。
4. 运行中在阈值触发时先回收已确认闲置的可再生内容，再限制新增高占用工作；在途任务按可恢复方式停止写入、记录原因并释放进程。准入/巡检预算与操作系统硬配额分别报告其保障能力。
5. 自动回收以登记根目录、资源身份、引用和租约为依据。删除前重新核对真实路径、链接/重解析点、根目录身份、活动引用和文件变化；Windows 占用、断线与权限失败写入可重试队列。回收动作幂等，执行记录有容量上限。
6. 常驻服务支持在线维护；现有本地数据库独占锁下的退出清理保留为安全维护路径。在线清理按资源租约和存储事务协调，避免长期任务持续连接导致缓存无限累积。
7. 自动策略逐类启用，沿现有 CLI 的 inspect/gc/dry-run 和持久插件清理队列扩展。正式成果、原件、活动 Pi 会话、检查点及未确认发布的候选成果按持久引用保护；终态历史与中间文件按显式保留策略处理。
8. 文件删除成功、文件系统可用空间变化、Docker/WSL 虚拟磁盘宿主回收分别记录。虚拟磁盘压缩随专门维护任务执行；全局镜像/卷清理按明确资源归属安排。

现有本机退出清理的已实现范围和默认参数见[存储自动清理](storage-layout.md#自动清理)。2026-11-08已落地有界只读库存及预算配置/评估，字段与当前保障层见[存储盘点合同](storage-layout.md#有界库存与预算评估)。原子预留、在线回收、硬配额与缓存租约的详细 TODO、阶段门槛和验证要求见[DISK-01–08](../exec-plans/active/platform-roadmap.md#磁盘治理与沙箱演进实施顺序)。

桌面输入快照已接共用分层预算，可信账号在读取回执前绑定执行器目录；同账号多设备持续合并计量，CLI同一home共用稳定本机存储身份。历史外部工程只登记精确运行命名空间。实现及迁移条件见[桌面快照与多目录归属](storage-layout.md#桌面快照与多目录归属)，桌面进程系统隔离继续沿SBX-03验收。

### Windows Shell 进程归属

2026-11-09 桌面 Bash/PowerShell 已沿 Pi 1.4.0 的 `BashOperations.exec` 公开接口接入 Windows Job Object 生命周期。Pi 继续负责工具定义、参数、命令传输、超时、退出码和输出截断；宿主补充整棵进程树的所有权和退出证明。Pi 的公开 operations 提供输出、取消信号和超时，当前接口缺少分离后代进程身份及整个执行树停止的回执；这部分由 `native-process-owner.mjs` 与 Windows 后端集中实现。

启动器先创建带 `KILL_ON_JOB_CLOSE` 的唯一 Job，将挂起的 Pi worker 加入后才允许执行。宿主登记 owner 后发送实际命令；后代继承 Job，后台进程在主命令完成后继续保持归属。取消调用、撤销目录、断线清理和执行器关闭会请求整棵进程树停止；宿主退出关闭控制通道，owner 意外退出由内核关闭 Job。成功停止回执要求系统查询得到成员数为零、输出流结束、owner 正常退出。控制管道堵塞时采用5秒超时收尾，丢失证明返回 `EXECUTION_OWNER_UNCONFIRMED`，后续预算对账据此保留待核对记录。

Windows 后端以随源码打包的 C# 字符串和系统 PowerShell 启动，使用隐藏窗口；无需新增预编译 helper 资产。请求和输出使用 UTF-8/base64，保持中文参数、引号、尾部反斜杠和原始输出字节。Pi worker 的同步管道写入提供背压，取消由独立宿主/owner处理。`LocalPreviews` 当前使用宿主静态 HTTP 服务；由 Shell 启动的开发服务器适用上述进程归属。

2026-11-09 补齐可持久恢复的系统接口：宿主先生成唯一 `Local\Zelos-<UUID>` 名称及 Windows SessionId，随共享执行预留保存后，再以同名启动 Job。恢复先由账本证明旧宿主退出或已交接，并轮换所有权 token，再由 `recoverOwnedProcess` 在原 Windows 会话中打开 Job、停止并查询零成员；同会话中名称不存在也返回已停止证明。会话不同、权限错误和确认超时保留待核对结果。同名启动已有 Job 会拒绝执行用户代码，存活原宿主的预留继续保持。

真实独立宿主强杀与账本组合验收已通过：外部工程目录的原预留可发现、停止证明失败时保留、确认退出后按4096字节实际成果结算，原文件保持。`LocalCommandLogs` 现按 task/run/workspace/实际目录复用一个 Job 与 Pi worker，每条命令继续携带独立 cwd、环境、超时和输出通道。空闲30秒且只剩worker时回收；存在后台后代时持续持有，进入新run先关闭旧run。取消、撤权和关闭等待整个进程树及日志落盘；停止失败保留所属group供后续核对。

任务终态、等待/排队任务取消、协调器失败取消子任务、任务删除和服务重启恢复，在原状态事务中写入 `execution_releases`，包含 owner/device/workspace/task/run。队列通过宿主控制帧 `release-run` 发给执行器，模型工具目录保持原样；执行器按下述轮次核验协议拒绝迟到命令，确认停止后回复 `release-result`。离线、旧协议和停止失败保留队列，在线事件与30秒维护重试，退避上限30分钟；每设备一批128项，离线积压独立保留。删除任务后队列继续存在；备份导出清空本机释放意图。普通waiting保留当前进程，归档沿列表整理语义，恢复继续使用原Pi历史并生成新run。

2026-11-10补齐派发归属与清理容量：`execution_calls.run_id`在派发前保存原设备与运行轮次；释放按原回执和预留路由，工作区移交/解除绑定后仍指向原设备。旧回执的run缺失时，保守覆盖同账号、同任务、同工作区已有记录的设备；新旧回执混合时保留全部可能所有者。移交和目录撤权在绑定变更事务内激活原设备预留，并补登记活动任务的旧版回执；已确认释放的历史任务保持历史状态。

任务运行及Shell派发在账号锁/任务锁下，先复核当前设备和有效轮次，再登记`requested=false`的清理位置，与工具回执一起提交后才发送。当前设备和旧版可能所有者一并预留，每设备1024项、每账号4096项，覆盖活动运行和待确认释放；达到容量返回`EXECUTION_RELEASE_CAPACITY`，同轮继续复用已有位置，终态将已有位置改为`requested=true`。旧版本遗留释放意图完整保留，新增派发按当前占用准入。预览、检查点与标准交付等宿主操作继续使用各自操作身份；未实际派发的任务结束后无需生成释放记录。取消抢先提交时，新派发事务回滚；已完成回执继续可读。

SQLite显式迁移为旧回执填充`run_id=null`、旧释放行填充`requested=true`；迁移回滚、账号备份恢复和源码桌面移交已验证。旧版标记流程遇到ENOSPC时仍等待真实Job退出，并返回持久化错误供服务端重试。当前生产桌面与CLI采用下述服务端核验及旧标记回收协议；控制数据应急空间及其他进程类别接入继续在DISK/SBX清单推进。

源码桌面worker、真实WebSocket/SQLite/TasksService终态、后台进程停止、等待取消、删除后重连、失败子任务与重启释放已经验证。源码启动复用 `nodeWorkerArgs`，与编译版分别加载。2026-11-10工程/日志/temp持续预算、Job身份的生产登记和执行器初始化对账已接入，恢复成功后再建立设备通道；真实超额停止与强杀宿主恢复已验，目录重复计量由schema 11共享库存投影修复，详见[存储合同](storage-layout.md#常驻执行环境的预算生命周期)。Office/Skill/MCP的Windows本机进程进一步复用同一Job后端与`ProcessStorage`，覆盖私有TEMP、后台写入和确认退出后结算；[外部进程合同](storage-layout.md#外部进程持续预算)记录会话复用、停止失败恢复及目录保护。文件/网络系统策略、受限令牌、MXC与其他平台进程归属继续按SBX-03验收，完整进度和版本指纹由[平台计划](../exec-plans/active/platform-roadmap.md#接续摘要)引用。

### 桌面运行轮次核验与旧标记回收

工作台使用持久作业派生的`workbench:<jobId>`运行标识。派发及Shell启动均在账号锁下核对`integration_jobs`的所有者、running状态、workspace绑定设备及`task_id || job.id`；关联已结束会话的独立作业按自身状态授权。登记成果失败后的重试沿原call ID读取回执，确保副作用只执行一次；取消或归属变更会阻止新命令。

2026-11-10接入`runAuthority:1`。服务端在任务状态事务中将当前被释放的run写入`tasks.execution_released_run_id`，每个任务保留一个值；新运行由现有AgentExecution生成新UUID，旧run的释放请求仅封存匹配的当前run。字段独立于Pi原生历史及agent_state保存，清理队列确认删除后仍保留封存结果，任务删除后新的命令核验会拒绝该任务。

生产桌面每次启动Bash/PowerShell前，通过已认证设备通道发送一次`run-authorize`，每次使用新随机请求ID。服务端从当前pending调用派生任务、run和工作区，在账号锁下核对设备、当前绑定、running/waiting状态、停止请求及封存字段；发送核验结果前再次确认pending身份。CLI沿`attachEmbedded`注入同一核验入口。核验增加一次控制通道往返，Pi工具schema、模型上下文和工具循环保持现有实现。

每连接最多32项控制请求，单次核验10秒超时；已启动命令继续使用原有无默认时限的执行合同。断线会结束旧连接全部待核验项，迟到响应通过随机请求ID失效；释放同时中断同run正在核验、排队和执行中的Shell调用，再等待Job退出。核验失败在副作用开始前返回结构化代码，沿现有Agent停止/恢复链处理。新worker要求服务端声明`runAuthority:1`，服务与桌面更新时核对该能力；旧独立执行器的文件标记兼容路径继续保留。

新协议释放流程由服务端持久封存并等待进程停止，本机新增释放标记文件数量为零。旧`.released-<hash>.json`由`LegacyReleaseMarkers`在连接建立及每30秒分批迁移，每批最多128个目录条目，调度预算1秒；远端确认另受10秒核验时限约束，最多持有两层目录句柄。回收前验证目录真实位置、普通文件、链接数、大小、作用域和文件名摘要；远端确认后复核文件身份及内容，再删除原标记。日志、成果和其他文件继续按各自保留合同管理。

旧标记通过`run-retire`提交作用域，由服务端验证本账号当前绑定或原设备回执、封存对应run，并激活已有清理位置。已删除任务须具有本数据库中的原设备回执；其他CLI schema或归属待核记录继续保留。确认失败、文件被替换、符号链接及目录变化均保留并记录紧凑错误。执行器关闭时中止迁移、关闭目录句柄；重连后从新扫描继续核对。该迁移只减少已确认的旧标记，新协议采用新随机核验请求阻止迟到命令，保护机制持续有效。

## 1. 沙箱负责什么

Zelos 服务负责账号、模型会话、任务调度、权限、文件登记与事件；沙箱负责需要执行环境的代码、浏览器、文档转换、工作空间和相关工具进程。服务 API 可以正常连接，而执行镜像、Docker 或特定工具依赖仍未就绪。

执行位置取决于任务：连接云端服务时，云端工具依赖远端环境；本机目录任务依赖已授权的桌面执行设备。修复环境前先确认实际执行端。关闭桌面不影响已经在独立云端服务运行的任务；内置服务随本机应用和电脑运行。

多 Agent 的模型并发和沙箱容量分别控制。增加 Agent 数量不能自动增加容器容量；排队等待资源不等于识别失败。主子 Agent 的目录与输入边界见 [多 Agent 机制](multi-agent.md)。

## 2. 执行模式

| 模式 | 配置与职责 | 应用的 Docker 权限 |
| --- | --- | --- |
| 原有 Docker 路径 | 不设置 broker socket，按现有执行实现运行 | 仍需要 |
| 临时执行 broker | 配置 `ZELOS_SANDBOX_BROKER_SOCKET` 和 `ZELOS_SANDBOX_BROKER_TOKEN`，临时 `SandboxService.run` 交给独立服务 | 持久工作空间等仍走原路径，不能直接移除 |
| 完整 broker | 再设置 `ZELOS_SANDBOX_BROKER_MODE=all`，工作空间、扩展安装/运行、stdio MCP、持久浏览器和 Pi 文件搜索进入独立服务 | 配合 isolated Compose 移除 |

显式启用 broker 后，连接失败或能力不足会报错，不自动切回另一条执行路径，不重放状态不明的命令。只写环境变量不会自动创建独立服务，也不会自动去掉应用的 Docker socket。

## 3. 容器与网络边界

动态任务容器使用固定 UID/GID 1000、只读根文件系统、移除 capabilities、禁止提权、独立 IPC、禁直接联网，以及 CPU、内存、swap、进程数量限制。输入挂载只读；用户选择完全权限不会取消这些容器参数。

扩展安装禁用 npm 生命周期脚本，只写当前包 revision。npm/Git 经临时私有代理管道访问通过校验的公开 HTTP(S) 目标，并固定实际 IP；回环、内网、链路本地和元数据地址不默认放行。安装器不继承账号模型密钥或设备令牌。

MCP、浏览器和扩展使用各自执行入口及运行时策略。资源容量和传输大小限制不等于模型累计 token 或轮数预算。完整权限 Shell 与本机进程的可见范围也不能仅凭应用中的目录分离推断，应用授权和操作系统隔离需要分别理解。

## 4. broker 认证与回收

服务入口为 `node apps/server/dist/sandbox-broker.mjs`；应用镜像内为 `node dist/sandbox-broker.mjs`。正式部署使用私有 Unix socket 和至少 32 字符的独立随机令牌，不提供公共 TCP 或通用 Docker API 转发。

建议 socket 目录权限 0700、socket 权限 0600，由服务 UID 拥有；应用与执行服务共用 UID，应用侧 IPC 挂载只读。Windows 命名管道用于测试，生产说明面向 Linux。`ZELOS_SANDBOX_BROKER_CAPACITY` 默认 2，表示执行资源容量。

临时任务使用独立容器与 tmpfs，不挂载账号数据库或密钥。取消、断线触发回收，返回结果必须包含回收确认；未确认回收时明确报错。启动清理只作用于本服务自己的命名空间。

## 5. 持久数据卷与文件隔离

完整模式要求 `ZELOS_EXECUTION_DATA_VOLUME` 指向已有的普通 local named volume，不接受宿主路径或 driver options。`ZELOS_EXECUTION_DATA_ROOT` 与应用 `DATA_DIR` 必须经探针确认属于同一业务卷，并取得独占租约。

任务只挂载所需子目录，客户端不能任意指定镜像、挂载、环境或 Docker 参数。只有可信卷探针短暂只读挂载根目录；任务容器不能看到数据库、模型密钥或 Docker socket。

不能单靠 `volume-subpath` 防止链接越界。服务逐层拒绝符号链接，在 Docker 固定挂载期间冻结可能修改挂载路径的已登记容器，使用 `volume-nocopy`，失败时停止接收新执行。宿主文件访问通过目录描述符和 `O_NOFOLLOW` 拒绝链接与特殊文件；Pi 的 rg/fd 在只读工作目录容器中执行。

上述措施不隔离应用自身解析器的漏洞，磁盘/inode 硬配额也仍有未完成部分，见本文第 8 节。

## 6. 生产部署顺序

生产主机使用专用 Linux 用户、rootless Docker、gVisor `runsc`、cgroup v2 和 systemd controller delegation。正式 Compose 默认 `runsc`，未安装或未注册时失败，不自动降级为普通容器。Compose 与执行服务必须使用同一个 Docker daemon。

完整隔离使用 Docker Compose 2.24.4 或更新版本，将 `deploy/compose.cloud.isolated.yml` 叠加到 `deploy/compose.cloud.yml`。叠加文件通过 `!override` 替换应用挂载、通过 `!reset` 移除 socket 补充组。

部署步骤：

1. 准备固定摘要的统一 Zelos 镜像、数据库、域名与受限环境文件；保留 `ENCRYPTION_KEY`。
2. 设置独立 `ZELOS_SANDBOX_BROKER_TOKEN`，核对 `ZELOS_EXECUTION_DATA_VOLUME` 的真实卷名。全新环境可创建新卷；已有部署不能用空卷替代业务卷。
3. 使用 `cloud-preflight --isolated --host` 检查实际合并配置和主机。检查应用无 Docker socket、IPC 只读、无额外补充组，以及 broker 的运行时、数据卷和能力。
4. 如果迁移已有部署，先停止派发，等待任务结束，停止 app 及旧任务、插件、MCP、浏览器容器，保留备份。
5. 执行 `execution-init`、只读 `execution-audit`，先启动 execution，再启动 app/edge。

以下 Linux 命令从仓库或部署包根目录执行，配置路径和 UID 需替换为实际值；沿用原 `COMPOSE_PROJECT_NAME`，`--project-directory .` 保持项目目录与相对挂载位置：

```sh
export DOCKER_HOST=unix:///run/user/1000/docker.sock
export COMPOSE_FILE=deploy/compose.cloud.yml:deploy/compose.cloud.isolated.yml
node scripts/cloud-preflight.mjs /secure/zelos/cloud.env --isolated --host
docker compose --project-directory . --env-file /secure/zelos/cloud.env --profile isolated-init run --rm --no-deps execution-init
docker compose --project-directory . --env-file /secure/zelos/cloud.env --profile isolated-init run --rm --no-deps execution-audit
docker compose --project-directory . --env-file /secure/zelos/cloud.env up -d execution
docker compose --project-directory . --env-file /secure/zelos/cloud.env ps
docker compose --project-directory . --env-file /secure/zelos/cloud.env up -d app edge
```

`execution-init` 只设置业务卷和 IPC 卷根目录的 UID/GID 与权限，不递归改写已有文件。`execution-audit` 拒绝符号链接、硬链接和特殊文件，不自动删除或修复数据，必须在写入者停止后执行。

完整模式升级继续保留两份 Compose 文件和 isolated 预检。回退前先停止派发、等待任务结束，停止 app/execution 后恢复原配置；保留业务卷，不自动重放失败或不确定操作。完整操作见 [独立执行服务](../../deploy/README.md#启用独立执行服务)。

## 7. “服务已连接，工具环境未就绪”排查

| 现象 | 核对与处理 |
| --- | --- |
| 聊天和文件读写正常，代码/预览/转换不可用 | API 与执行环境是不同能力；核对实际执行端 Docker、runtime 镜像与源码指纹 |
| 源码开发缺镜像或镜像过期 | 在执行主机运行 `pnpm run sandbox:build`，或启动时使用 `pnpm run launch --desktop --build-runtime`；复用已有后端不会自动构建镜像 |
| 安装版内置服务拉取失败 | 核对本机 Docker、网络和随包 release manifest；按固定摘要拉取，不回退源码编译 |
| 云端连接正常但工具失败 | 在远端服务器检查；本机准备 Docker 不会修复远端环境 |
| 本机目录任务不可执行 | 检查桌面设备在线与目录授权，不自动换到云端执行 |
| broker 无法连接 | 核对 socket 路径、令牌、权限、mode、容量与服务健康，不通过自动回退掩盖失败 |
| 完整模式卷校验失败 | 核对实际业务卷、根路径与 Docker daemon；停止旧写入者后审计，不创建空卷替换 |
| PDF/CAD/Office 单项失败 | 在对应执行环境验证 MCP 固定版本、CAD converter、Python/Poppler/字体和 Office 引擎，不能只看 API 健康 |

文件工具、模型、设备和执行容器各有自己的可用状态；“测试连接成功”不能替代一次实际工具执行。

## 8. 验证记录与剩余工作

已有历史验证包含普通 Docker 下的 PDF/CAD/Office/浏览器、移除应用 Docker socket 后的执行、PostgreSQL 持久化和备份恢复。部分 Windows Office 测试因缺引擎未执行。这些不等于真实 rootless/gVisor 生产主机或公开多租户环境已验收。

后续工作继续以 [TODO.md](../exec-plans/README.md) 的 OPS-01～OPS-03 为准：真实 Linux rootless/gVisor 与完整 broker 验收、恶意任务专项、宿主解析器隔离、磁盘/inode 硬配额、第二台主机恢复和回退、长期负载与断线场景。

定向验证入口有 `pnpm run test:sandbox-broker`、`pnpm run test:managed-execution`、`pnpm run test:release-images`、`pnpm run test:production`，使用前核对脚本参数及测试资源。本次仅新增文档，没有运行上述命令或部署服务。

## 9. 代码入口

| 入口 | 作用 |
| --- | --- |
| [sandbox.ts](../../apps/server/src/sandbox.ts) / [sandbox-policy.mjs](../../apps/server/src/sandbox-policy.mjs) | 沙箱入口与容器策略 |
| [sandbox-broker.mjs](../../apps/server/src/sandbox-broker.mjs) / [客户端](../../apps/server/src/sandbox-broker-client.mjs) | 私有执行服务与调用协议 |
| [managed-execution.mjs](../../apps/server/src/managed-execution.mjs) | 完整模式执行管理 |
| [deploy/compose.cloud.isolated.yml](../../deploy/compose.cloud.isolated.yml) | 应用与执行服务的隔离部署 |
| [cloud-preflight.mjs](../../scripts/cloud-preflight.mjs) | 配置与主机预检 |
| [deploy/Dockerfile](../../deploy/Dockerfile) | 统一服务/执行镜像构建；runtime 源码仍位于 packages/execution-runtime |
