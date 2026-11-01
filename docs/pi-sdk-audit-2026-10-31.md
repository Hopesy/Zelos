# Pi 1.4 升级与架构复审

日期：2026-10-31。目标：核对用户更新后的 Pi 源码，升级已发布 SDK，复查 Zelos 对模型循环、MCP、Skill、工具执行、压缩及恢复的复用方式。

## 1. 审核基线

| 对象 | 核实结果 |
| --- | --- |
| Zelos 升级前 | Pi 1.3.0；pi-code 1.5.2；19 项内部模块合同和四组成员合同 |
| npm 最新 Pi 正式版本 | 1.4.0；本轮服务、执行环境、根 overrides 和 lockfile 统一更新 |
| 用户提供源码 | `C:\Users\zhouh\Desktop\参考源码\pi`，Git HEAD `44d9fb5f6e553c425def5dcd7a61e904dd6d7794`，提交时间 `2026-10-31T09:18:58Z` |
| 源码与发布包关系 | 仓库包含 `v1.4.0` 标签及其后的未发布修改；评审同时核对标签、HEAD 和实际安装的 npm 文件 |
| pi-code | 独立包，npm 最新为 1.6.1；本轮继续使用已接入的 1.5.2，并验证其 hooks 与 Pi 1.4 的兼容性 |
| 实际安装桌面 | 仍为 `0.1.0-67890d707295`；本轮源码升级的安装验证另行推进 |

参考目录只作读取和差异比较，保持其工作区原状。Zelos 当前工作区已有的其他修改均保留。升级前的依赖和关键版本文件快照放在 `.qa/pi-1.4-before/`。

## 2. 总体判断

继续以 `pi-coding-agent.AgentSession` 为当前生产主链是合适的：模型主循环、工具事件、会话树、原生重试、压缩提交、Tool Search、MCP 扩展和 Codemode 已接入。Zelos 的主要增量集中在账号隔离、项目与主子任务、授权执行、回执、持久消息以及 A2A 交付。

本次复审的重点是宿主适配与上游语义之间的衔接。即使版本、类型和导出全部通过，实际行为仍可能因 `noTools`、请求代理或摘要包装而产生差异。新增测试已覆盖这类问题。

长期复用顺序继续执行：公开 API 与原生设置 → 官方扩展和 hooks → 薄宿主适配 → 已登记的内部兼容接口。已有内部依赖维持 19 项模块和四组成员合同；1.4 的 `coding-agent` 根导出未提供可直接替换这些内部项的新入口。

## 3. 本轮确认并修复的问题

### A. 冷恢复重新启用历史中停用的工具

- **影响**：会话恢复后发送更多工具 schema，改变用户/Agent 已选择的工具集合；MCP 晚注册及压缩后的恢复也受到影响。
- **原因**：Zelos 使用 `noTools: 'builtin'` 保持宿主执行路径。Pi SDK 在这种显式选择下跳过启动时的工具历史恢复；Zelos 随后应用默认工具，覆盖了历史停用状态。
- **复现**：同一真实 Pi 会话记录先启用 `read/write`、再停用 `read`。原生恢复为 `[write]`；修复前宿主恢复为 `[read, write]`。
- **修复**：新增 `src/pi/tool-loadout.ts`，用 Pi 公开 `getCurrentTools` 重放完整当前分支的工具增删记录，包括压缩前的 system entries。新注册工具沿用当前默认值，显式移除项保持停用，当前排除规则仍由原生 registry 执行。MCP 目录异步注册完成后使用同一入口。
- **验证**：修复后原生与宿主均恢复为 `[write]`；新增回归覆盖压缩后的冷启动、reload、新工具和 `excludeTools`。

### B. 超长 split-turn 摘要丢失专用指令

- **影响**：当输入需要分段缩短时，Pi 对当前轮次的摘要格式、重点和用户补充要求会被混入待摘要内容，最终请求失去这些指令。
- **原因**：原适配只识别 `<conversation>`。Pi 的 split-turn 请求使用 `# Conversation` 与 `# Instructions`。
- **修复**：识别两种原生格式，只缩短 conversation 区域，逐字保留原始指令后缀。
- **验证**：通过公开 `compact()` 生成实际 split-turn 请求；修复前测试失败，修复后最终请求保留 `## Original Request` 和用户补充要求，原始历史内容保持一致。

### C. 新版 telemetry 句柄进入企业模型 JSON 传输

- **影响**：未来启用遥测时，带循环引用的 span 可能导致请求序列化失败，普通 JSON 副本也会丢失运行时方法。
- **原因**：进程桥只剔除旧字段 `telemetryContext`；Pi 1.4 使用 `telemetry`。
- **修复**：进程桥同步处理新版字段，保留进程本地句柄的归属。
- **验证**：使用序列化即报错的句柄和实际模型 worker、本机 HTTP 服务。修复前请求失败；修复后模型完成一次请求。遥测事件的跨进程转发继续列入后续观测接入任务。

### D. SDK 摘要将 OAuth token 再次作为 API Key 解析

- **上游证据**：本地 HEAD 包含 `#11520` 修复和 `11520-sdk-summary-oauth-auth.test.ts`。已发布 1.4 仍会将预解析认证传给内部再次执行认证解析的 SDK stream。
- **影响**：具有 OAuth/API Key 两种路径的 provider，摘要请求可能选择错误的认证分支。
- **修复**：Zelos 的自动摘要与手动维护摘要，在调用原生 SDK stream 前去掉预解析的 `apiKey/headers/env`，由当前 `ModelRuntime` 按账号重新解析；请求中的取消、输出设置、路由和 callbacks 继续保留。处理集中在 `runtimeSummaryOptions()`，限定用于 SDK 管理的摘要 stream。
- **验证**：公开 `InMemoryCredentialStore`、`ModelRuntime`、`navigateTree({summarize:true})` 验证存储 OAuth 被使用，认证解析收到的显式 API Key 覆盖为空。
- **后续删除条件**：已发布 SDK 提供并验证可穿过宿主 stream 包装的原生认证标记或公开入口后，删除该兼容处理。HEAD 当前使用内部 WeakMap 标记，宿主包裹函数的身份传播仍须回归。

另修正虚拟模型维护测试中的两个过时夹具：会话目录改用 `storage.session()`；插件物理模型通过账号凭据库提供测试认证。保留实际虚拟模型路由、压缩、分支摘要和逐请求用量核验。

## 4. 按技术核心逐项对照

| 能力 | Pi 可复用入口 | Zelos 当前处理与审核结论 |
| --- | --- | --- |
| Agent 循环 | `createAgentSession`、`AgentSession.subscribe`、工具事件、原生 retry | 主链已复用。宿主 stream 包装用于授权、用量、容量恢复和任务输入关联；每项包装需持续记录必要性 |
| 会话与分支 | `SessionManager`、原生 projection、`navigateTree`、compaction entries | 已复用。Zelos 另有数据库任务投影和 JSONL 提交衔接；需要持续检验两种持久状态的故障窗口 |
| MCP | `createMcpExtension`、`pi-mcp`、原生曝光规则、动态 registry | 已复用目录和工具语义。连接凭据、桌面/云端传输、授权及回执由宿主补充；此次统一了异步目录恢复 |
| Skill/资源 | `DefaultResourceLoader`、原生 Skill 解析、prompt templates、reload | 语义复用已具备。宿主实现账号/项目分层、快照与资源访问。后续重点是资源版本、生效时机和在途调用一致性 |
| 工具执行 | 原生定义、参数准备、`tool_call/tool_result`、nested calls、输出截断 | 已复用。执行容量、环境、权限与回执在宿主。Pi 1.4 的 Codemode 排队改进可随升级获得 |
| 工具发现 | `createToolSearchExtension`、`getAllTools`、`setActiveToolsByName`、`prepareLoadout` | 已有官方检索与延迟工具暴露。统一能力目录宜作为这些原生状态的投影，补充来源、授权、执行目标及成本数据 |
| 压缩 | 原生准备、compact、branch summary、设置与扩展事件 | 1.4 摘要采用模型输出上限；宿主保留真实网关容量修正和超长输入分段。新增测试确认 `reserveTokens` 与摘要输出预算解耦 |
| 模型路由 | `ModelRuntime`、virtual model、provider/auth 注册 | 已接通物理模型用量、虚拟路由和账号认证。补充回归覆盖代理、WebSocket 复用、OAuth 摘要及虚拟维护 |
| 多 Agent | 每个任务独立 `AgentSession`；另有实验性 `pi-durable` 的 child tasks | 当前项目四路调度、问题账本、租约及交付由 Zelos 管理。后续评估 Durable 时以当前业务合同和故障夹具对照 |

## 5. 请求观测仍是首要缺口

Pi 1.4 提供 `AI_TELEMETRY_SCHEMA`、`pi.ai.request/pi.ai.poll`、首事件时间、内容块类型/字符数、usage、token/cost metrics。实际链路验证发现：

| 相同受控 provider 与 span | 模型结果 | 原生 request span | first_chunk 事件 |
| --- | --- | --- | --- |
| `pi-ai.createModels` | stop | 1 | 1 |
| `pi-coding-agent.ModelRuntime` | stop | 0 | 0 |

这项差异来自 1.4 的两条公开模型调用路径。`ModelRuntime` 直接包装 provider，尚未接通 `createModels` 的请求 observer。下一轮应先验证使用公开 `createModels` 的受控 provider 适配能否保留账号认证、路由和取消，再接入宿主存储；已有账务数据继续作为结算依据，遥测单独承担诊断，避免重复入账。

当前 `context-breakdown.ts` 提供的是当前上下文占比分配估算，按字符权重对齐总量。图片混在对话或工具内容中，工具 schema 和工具结果也处于聚合类别。下一轮要补足每个实际请求的独立明细：

1. 系统提示、工具 schema、Skill 清单/已读取正文、历史文本、图片数量与图片估算，保存来源、资源版本和模型。
2. 供应商返回的 input/output/cacheRead/cacheWrite；缓存命中率按 token 加权。
3. 首事件延迟、首内容延迟以及首可见文本延迟分别记录。Pi 的 first_chunk 定义是首个规范化流事件；它可能先于文本 token。
4. 压缩前后 token、轮次数、持续时间、摘要调用成本、失败/重试与前缀缓存变化。
5. 只存结构化计数与必要标识；上游 span 的 error message 最多 500 字符，持久化前沿用宿主脱敏。

有数据后通过 Pi 的 `compaction.reserveTokens`、`keepRecentTokens`、`session_before_compact` 等接口进行策略对照。保留任务事实、未决问题、工具回执与交付状态作为质量门槛。

## 6. 调度与能力目录

现有 `ToolScheduler` 是带读写语义的 FIFO 准入，执行器已具备普通工具槽、队列上限和控制通道。它提供背压和取消；分类公平分配仍待实施。

Pi 1.4 的 Codemode 在两名 worker 忙碌时等待空位，最长 60 秒，并支持 `PI_CODEMODE_MAX_WORKERS`。四路识别项目可能先在宿主队列等待，再在 Codemode worker 池等待。应先记录两个等待阶段、执行时间与清理时间，依据内存和任务推进数据配置容量。

建议的宿主增量为：交互/协调保留容量、普通文件工具、长脚本与文档工具的分类队列；同任务写入顺序继续保持，跨项目按公平规则分配。工具的可见性、schema、活动状态与检索继续从 Pi 生成，统一目录增加宿主的来源、目标环境、权限和用量信息。

## 7. 新源码中的 Durable、Env 与 Chord

这些方向值得纳入复用评估。`pi-durable` 和 `pi-env` 的 npm 最新版本也为 1.4.0；本地 HEAD 在其上继续演进，具体接入要选定标签。

| 模块 | 本地源码显示的核心能力 | 对 Zelos 的价值与评估条件 |
| --- | --- | --- |
| `pi-durable` | 持久 admission、任务阶段/checkpoint、commit 后发布、恢复策略、嵌套工具、子任务、压缩、usage 与 telemetry | 与任务恢复/消息/回执有重叠。文档明确标注 Experimental。先做独立能力对照，核验现有项目输入身份、账号隔离、幂等、A2A 状态及成果合同 |
| `pi-env` | TS `ExecutionEnv` 客户端与 Rust daemon；远程文件和进程操作、SSH 与 framed protocol | 可对照现有 LocalExecutor/远程执行协议。Rust 主要承载进程和操作系统 I/O。需验证 Windows 中文/长路径、进程树取消、权限、断线与回执衔接 |
| Chord | 类型化合同、跨进程引用、状态增量、principal、热更新与遥测存储 | 可用于评估插件 RPC、状态推送及可观测性公共基础。本地 HEAD 包含较大的 next runtime 演进，应按固定版本做单点实验 |

迁移的关闭条件包括：相同真实任务与故障输入下，行为与交付至少保持当前水平；现有用户数据有明确转换与回退路径；替换后能删除对应宿主重复代码；恢复语义和运行成本有记录。当前生产主链继续以 `AgentSession` 承接。

## 8. HEAD 后续跟踪清单

- 工具集合相同、传入顺序不同导致 schema 次序变化的缓存问题。
- 中文等无空格语言的 Tool Search 分词与排序。
- MCP OAuth client metadata document 模式及相关 URL 检查。
- Windows 资源/session/trust 路径的大小写一致性。
- `pi.exec` 输出上限、截断说明与取消升级到强制终止。
- 模型目录组织、provider 细节以及 Chord next 的接口演进。
- OAuth SDK 摘要修复的正式发布和宿主 wrapper 兼容；本轮已增加临时适配与回归。

本轮运行依赖固定使用 npm 1.4.0。上述 HEAD 项目按发布进展和实际问题逐项吸收。

## 9. 验证记录

后续实施已接通本报告第 5、6 节的请求观测、分类公平调度和统一能力目录，新增请求完成时序、附件恢复及企业 worker 回归。最新实现与验证见 [全量修复记录](pi-full-fixes-2026-10-31.md)。以下数字保留为升级完成时的历史基线。

最终源码的 `pnpm run test:pi` 完整执行通过：24 个文件、**119 项通过，0 失败、0 跳过、0 取消**，耗时约 208 秒。此次包含五项新增发布行为测试和虚拟模型维护测试。

| 检查 | 最终结果 |
| --- | --- |
| 根 `pnpm install --frozen-lockfile` | 通过，pnpm 11.25.0 |
| `pnpm run verify:pi` | 通过；316 个源码文件，固定版本、依赖树、19 项模块及会话合同一致 |
| 后端完整构建 | 通过，包含源码门槛、SDK 门槛、TypeScript、SQLite catalog 与内置 Skill 构建 |
| `pnpm run test:pi` | 24 文件、119 项通过 |
| 扩展验证 | 57 项最终通过；其中虚拟维护 1 项在修复夹具后复验通过，也计入核心清单，去重后额外 56 项 |
| workspace/桌面打包合同 | 8 项通过 |
| 去重后的自动化用例 | **183 项通过**；五项新增定向复跑已包含在核心 119 项中 |
| 工作区检查 | `git diff --check` 通过；参考源码工作区保持干净 |

扩展验证覆盖原生 read/write/edit/bash/PowerShell/grep/find、pi-code hooks、WebSocket 缓存传输、HTTP 代理、插件桥对照和原生历史恢复。中间轮次的过时目录/账号夹具，以及新增 OAuth 测试的导入入口问题均已修正；OAuth 夹具最终使用公开 `InMemoryCredentialStore`。中间日志保留，最终核心终态以 `pi-1.4-final-all-20261031.log` 为准。

证据文件：

- `.qa/pi-registry-metadata.json`、`.qa/pi-upstream-1.4-runtime.diff`：registry 与发布差异。
- `.qa/pi-1.4-observation-probe.mjs`、`.qa/pi-1.4-observations-before-fix.json`、`.qa/pi-1.4-observations.json`：遥测路径和原生/宿主工具恢复对照。
- `.qa/pi-1.4-telemetry-reproduction-20261031.log`：修复前句柄序列化失败。
- `.qa/pi-1.4-tests-initial-20261031.log`：升级后既有 113 项回归。
- `.qa/pi-1.4-frozen-install-20261031.log`、`.qa/pi-1.4-gate-final-20261031.log`：冻结安装与完整版本门槛。
- `.qa/pi-1.4-final-all-20261031.log`：最终源码构建与核心 119 项完整回归。
- `.qa/pi-1.4-supplementary-20261031.log`、`.qa/pi-1.4-virtual-maintenance-final-20261031.log`：扩展验证及失败夹具的修复复验。
- `.qa/pi-1.4-release-behavior-final-20261031.log`：新增五项定向测试。
- `.qa/pi-1.4-tooling-20261031.log`、`.qa/pi-1.4-validation-summary.json`：8 项 tooling 和去重汇总。

本节记录升级完成时的源码、依赖和自动化基线。后续请求观测、调度、能力目录及桌面/CLI 安装包验收见 [全量修复记录](pi-full-fixes-2026-10-31.md)；执行镜像和真实图纸项目验收按 `docs/TODO.md` 推进。正式发行沿用签名门槛，内部测试包沿用用户已确认的策略。
