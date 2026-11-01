# PI-Desktop 与 Zelos 的 Agent 运行机制对照

日期：2026-10-31。参考项目为用户指定的 [vastsa/PI-Desktop](https://github.com/vastsa/PI-Desktop)，固定版本 `v0.21.0`、提交 `d2c9fc44087f24260521c66530c4f92c04790105`。Zelos 按当前源码及已安装构建 `0.1.0-67890d707295` 对照。

本次核对了参考项目实际源码、架构决定及 Zelos 当前实现。结论属于源码分析；本轮未运行参考项目、做吞吐对测或发起真实模型识别。文档中的历史设计以当前代码及后续修订为准。

## 核心判断

PI-Desktop 的主要特点是自己掌握桌面 Agent 的 harness：会话投影、工具激活、压缩策略、运行恢复和进程监督都有产品自己的实现。Rust 负责系统宿主的一部分，模型循环和压缩仍主要在 TypeScript 中。

Zelos 直接采用 Pi `AgentSession` 与 `SessionManager`，在其上管理任务、权限、消息、执行回执、资源快照和业务交付。我们的项目协调及交付模型更贴合完整图纸任务；参考项目的容量分类、模型请求预算、工具声明缓存和宿主接口划分值得吸收。

两者都固定 Pi 1.3.0，但常规会话使用的抽象层不同。技术改进优先保持 Zelos 当前任务及交付合同，在现有 SDK 路径上收敛接口和优化请求；语言迁移单独按实际系统需求评估。

## 1. Agent 主循环与进程组织

| 层次 | PI-Desktop | Zelos |
| --- | --- | --- |
| 模型循环 | `pi-agent-core` 的 `new Agent(...)`，产品自己的 `PiRuntime` 包装 | `createAgentSession`，复用 `pi-coding-agent` 的完整会话生命周期 |
| 会话历史 | Rust 宿主持久会话，Node 按宿主记录重建有效模型上下文；另有原生 Pi 会话兼容路径 | 每任务 Pi JSONL、分支、压缩及 context_edit；业务任务、消息和回执保存在服务数据库 |
| 进程 | Electron Main 监督 Rust host-core 与 Node Agent sidecar | Electron 外壳启动独立 Node 后端；AgentSession 嵌入服务，工具可走独立 worker、桌面执行器或容器 |
| 数据所有者 | Rust host-core 独占 SQLite；Electron 有消息持久 outbox | 本地共享存储服务管理 SQLite，服务部署使用 PostgreSQL；原生会话与业务账本通过宿主逻辑核对 |
| 扩展兼容 | 常规会话的 trusted extension 通过兼容 shim，源码说明模型化的是 0.87.1 扩展面 | Pi 原生扩展工厂加 Zelos 权限、设备路由和插件桥接；使用若干固定版本 SDK 内部模块 |

参考项目的常规会话直接由 `Agent` 驱动；其 `native-pi-session.ts` 才使用 `AgentSession` 来续接原生 Pi 会话。评估时应分别看这两条路径。

```mermaid
flowchart TB
  subgraph PI[PI-Desktop]
    UI[React / Electron] --> N[Node PiRuntime / Agent]
    N --> B[Electron 宿主桥]
    B --> R[Rust：内置工具、权限、SQLite]
    B --> M[Electron：MCP 连接、Skill、插件]
  end
  subgraph Z[Zelos]
    U[Vue / Electron / A2A / CLI] --> A[TasksService / AgentService]
    A --> P[Pi AgentSession / JSONL]
    P --> G[权限、hooks、回执、工具调度]
    G --> L[桌面 LocalExecutor / MCP worker]
    G --> C[云端执行环境 / MCP worker]
    A --> D[任务、消息、原图清单、交付数据库]
  end
```

参考项目的 Agent sidecar 和 Rust 宿主分别受监督，Agent 进程故障时宿主仍可记录中断。Zelos 的多个 AgentSession 与业务服务共享后端进程，MCP/插件/执行工具已有进程隔离；Agent 循环本身的进程级故障影响面更大。后续可先定义运行时接口，再按负载证据选择进程池。

参考项目也已提取 `packages/host-runtime`，供 `pi-host` 无界面运行及远程控制复用；桌面的插件、MCP relay 等路径仍有 Electron 专用装配。Zelos 以服务 API/A2A 为统一业务入口，桌面和 CLI 共用 TasksService、AgentService 与执行合同。服务化方向需要保留现有调用方和成果交付方式。

维护成本也需一起考虑：该版本 `runtime.ts` 为 9,283 行，承担大量产品语义；Zelos `agent.ts` 为 1,660 行，同时存在较多宿主适配模块。参考项目有清楚的外层职责分工，内部运行时仍较集中。

来源：[依赖职责](https://github.com/vastsa/PI-Desktop/blob/v0.21.0/docs/spec/02-architecture/06-pi-runtime-dependency-boundary.md)、[主循环](https://github.com/vastsa/PI-Desktop/blob/v0.21.0/packages/agent-runtime/src/runtime.ts#L2153)、[进程模型](https://github.com/vastsa/PI-Desktop/blob/v0.21.0/docs/spec/03-runtime/07-process-model.md)；Zelos：[Agent 会话管理](../apps/server/src/agent-sessions.ts)、[AgentService](../apps/server/src/agent.ts)、[存储布局](storage-layout.md)。

## 2. MCP：协议、发现、连接与执行

**PI-Desktop：** Rust 保存用户 MCP 配置；Electron 的 `UserMcpRuntime`、`McpServerClient` 管理进程、连接与协议。支持 stdio / Streamable HTTP、OAuth、分页工具发现、协议大小限制、调用取消及重新握手。stdio 连接按工作区缓存，同项目会话可以共享进程。源码上限为 16 个活动 server，连接条目最多 64；工具发现默认 30 秒、调用 100 秒。工具经 `ToolSearch` 激活后交给宿主路径执行。

**Zelos：** 采用 `pi-mcp` 的 `McpClient`、`StdioTransport`、`StreamableHttpTransport`。模型侧使用 Pi 官方 `createMcpExtension`、`createToolSearchExtension`、`createCodemodeExtension`；执行侧由 Zelos 处理权限、配置版本、设备位置和持久回执。提供工具、资源列表、资源模板及资源读取；处理 `notifications/tools/list_changed`，在工具批次结束后刷新注册表并恢复仍有效的工具集合。

`McpRuntime` 按会话/server 的 key 保存独立 worker 和私有目录，默认池上限 16，空闲 10 分钟回收；同一会话 key 同时执行一个请求。配置签名变化要求重新开始执行。云端 stdio 运行在所属工作空间容器，本机调用经设备执行器完成。

两种连接粒度各有价值：工作区共享节省进程和握手；任务独立更适合持有文档句柄、会话状态和任务数据的 CAD 服务。Zelos 可将无状态连接的共享作为可选能力，并继续给有状态图纸工具保留任务级会话。

Zelos 还有可直接使用的编排能力：`codemode` 中搜索、描述、调用 MCP，筛选结果后再返回模型。大结果落盘并提供文件 ID，模型可分段读取；完整返回与模型可见摘要分别保存。大批图纸中，这有助于控制重复传输和上下文增长。

来源：[参考 MCP client](https://github.com/vastsa/PI-Desktop/blob/v0.21.0/apps/desktop/electron/main/plugin-mcp.ts)、[连接缓存](https://github.com/vastsa/PI-Desktop/blob/v0.21.0/apps/desktop/electron/main/user-mcp.ts)；Zelos：[MCP runtime](../apps/server/src/mcp-runtime.ts)、[协议 worker](../apps/server/src/mcp-runner.mjs)、[原生扩展适配](../apps/server/src/agent-native-extensions.ts)、[MCP 资源](../apps/server/src/agent-mcp-resources.ts)。

## 3. Skill：目录发现、正文加载与版本

**PI-Desktop：** 系统提示词先公布 id、名称和描述，正文通过 `Skill(id)` 加载；Agent 模式中 Skill 有可用目录时从首轮即提供。正文在 Electron Main 读取，顺序为内置、用户、插件。插件技能以 `<pluginId>/<skillId>` 标识，正文按调用时内容读取，目录变更以稳定 section identity 更新。用户 `/skill:` 调用转换为加载该技能的明确要求。

**Zelos：** 原生 Skill 通过 Pi 目录机制公布元数据和读取路径，模型按需读取 `SKILL.md`；显式 `/skill:` 展开本轮快照的正文。项目 `.zelos/.claude/.agents/.pi`、个人、账号包、插件和内置来源经过优先级及同物理来源去重。每轮固定快照、checksum、文件和资源版本，桌面同步后核验。场景 requiredSkills 和 Agent 角色指定的技能会提前加入场景提示；旧式数据库纯文本技能也会全文追加。

参考项目的统一 `Skill` 入口更方便记录“何时加载了哪项能力”。Zelos 的快照更适合复现业务识别过程和跨设备执行。可保持“场景必需技能提前加载 + 通用技能按需加载”，统一记录版本、加载原因、正文 token 开销，逐步将旧式纯文本技能迁入统一包结构。

来源：[参考目录提示](https://github.com/vastsa/PI-Desktop/blob/v0.21.0/packages/agent-runtime/src/plugin-skills-prompt.ts)、[Skill 执行入口](https://github.com/vastsa/PI-Desktop/blob/v0.21.0/apps/desktop/electron/main/runtime/sidecar.ts#L615)；Zelos：[资源准备](../apps/server/src/agent-resources.ts)、[本机 Skill](../apps/server/src/local-skills.ts)、[资源约定](resources.md)。

## 4. 工具执行：声明、权限与容量

参考项目的普通模型工具调用默认顺序执行，`Task` 允许并行派发。Rust 宿主另外控制跨会话执行资源：

| 容量 | PI-Desktop | Zelos 本机当前值 |
| --- | ---: | ---: |
| 总普通工具 | 16 | 8 |
| Shell 分类 | 4 | 与普通工具共享 |
| 文件读取分类 | 8 | 与普通工具共享；同任务读写调度 |
| 文件变更分类 | 2；同会话最多 1 | 共享目录写独占，隔离子任务各自读写顺序 |
| 插件分类 | 4 | plugin RPC 8 / 32 等待；控制 8 / 24 等待 |
| 每会话总容量 | 4 | 尚无统一的每任务分类份额 |
| 普通排队上限 | 64，等待预算 30 秒 | 128，遵循调用取消与显式截止时间 |

这些数值服务于各自的调度规则。参考项目的 Shell 分类、每会话份额和可观测容量值得借鉴；其普通工具批次顺序执行也说明总额度需要结合多会话负载解释。

Zelos `AgentExecution.wrap` 统一处理 hooks、参数校验、Agent 角色、计划模式、授权、执行身份和回执；允许受信任只读工具并发。`LocalExecutor` 当前提供 FIFO、独立子任务顺序、排队取消、超时、关闭清理及同调用 ID 去重。`DeviceExecution` 对设备断线、迟到回执和等待实例做核对。

下一步可在现有调度器上加入 Shell/CAD/OCR 分类和每任务公平份额，记录排队等待、执行、清理各阶段耗时。应以“长 Shell + 多个读请求 + 四路图纸任务”的负载验证选择限额。

来源：[参考容量控制](https://github.com/vastsa/PI-Desktop/blob/v0.21.0/crates/host-core/src/tool_budget.rs)、[参考工具批次策略](https://github.com/vastsa/PI-Desktop/blob/v0.21.0/packages/agent-runtime/src/runtime.ts#L4060)；Zelos：[调度器](../apps/server/src/tool-scheduler.ts)、[执行入口](../apps/server/src/agent-execution.ts)、[本机执行器](../apps/server/src/executor/local.ts)、[本轮执行优化](execution-optimization-2026-10-31.md)。

## 5. 上下文压缩：触发、摘要、失败与事实保留

### 触发与保留窗口

参考项目共享 `context-budget.ts` 给主 Agent 和子 Agent。大致为：

```text
预留空间 = max(16,384、受限输出预算、模型窗口的 5%)，再按小窗口限制
安全上限 = 模型窗口 - 预留空间
自动触发 = 安全上限的 90%
近期保留 = 安全上限的 20%，通常限制在 8,000～64,000
```

每次模型请求前在回合交界点检查，并提供模型可调用的 `new_context`。当前源码在边界内联完成压缩；历史 ADR 中的后台压缩方案已有后续调整。

Zelos 使用 Pi 的请求前压缩及溢出恢复。当前默认预留为 `min(max(16384, min(maxOutput,65536)), window/4)`；近期保留为 `min(20000, window/3)`。默认启用自动压缩，允许模型/会话设置覆盖。SDK 阈值为 `tokens > window - reserveTokens`。最终 provider 包装额外记录请求估算，并根据供应商实际返回修正容量。

下面仅比较默认参数公式，假设输出上限 16,384 token，未配置覆盖：

| 模型窗口 | PI-Desktop 自动触发约值 | Zelos 自动触发阈值 | 参考近期保留目标 | Zelos 近期保留目标 |
| --- | ---: | ---: | ---: | ---: |
| 128,000 | 100,454 | 111,616 | 22,323 | 20,000 |
| 1,000,000 | 855,000 | 983,616 | 64,000 | 20,000 |

参考项目更早压缩，大窗口保留更多近期内容；Zelos 更充分使用压缩前窗口。实际成本和遗忘程度需按图纸工具输出及供应商 token 计量验证。可考虑加入可配置的提前触发策略和按窗口比例保留，结合当前容量校正机制。

### 摘要与失败恢复

参考项目对长摘要输入做分块链式摘要，持久 checkpoint 记录覆盖到哪条消息、代次及保留尾部。区分执行中的回合和已经结束的回合，避免历史用户请求被当作新任务。自动摘要失败可保留旧摘要与近期完整片段，并记录降级原因；子 Agent 也有压缩和降级标记。

Zelos 已有 `streamSummary`：按顺序覆盖全部摘要来源，过长时递归分段归纳，检查每段实际完成及有效输出；摘要输出耗尽时调整预算重试，供应商窗口反馈触发容量修正。失败保留原始会话，任务展示整理失败并支持恢复。手动压缩和分支维护使用暂存副本、版本哈希和操作状态，最终提交由 Pi 管理。

图纸流程优先保证覆盖清单和执行事实可回读。对摘要失败采用降级继续时，应把信息缺失状态同步到任务与交付核验，并要求读取检查点；阈值、继续策略和业务交付条件应一起设计。

### 压缩之后的持久事实

Zelos 的 `AgentCheckpoint` 在每次构造上下文时补入宿主记录：目标、计划、成果 ID/哈希/版本、回执、未处理问题、子任务及原图统计；完整信息通过 `get_task_state`、消息分页及交付接口回读。摘要之上的业务事实有独立持久依据。

Zelos 每个子任务都有原生 SessionManager 和压缩记录。参考项目的子 Agent 压缩主要修改当次内存上下文，完整工具历史仍持久保存，续跑从委派链重建。Zelos 的独立子任务账本和原生会话适合长图纸任务恢复，建议继续保留。

来源：[参考预算公式](https://github.com/vastsa/PI-Desktop/blob/v0.21.0/packages/agent-runtime/src/context-budget.ts)、[子 Agent 上下文](https://github.com/vastsa/PI-Desktop/blob/v0.21.0/packages/agent-runtime/src/subagent-context.ts)、[降级 checkpoint](https://github.com/vastsa/PI-Desktop/blob/v0.21.0/packages/agent-runtime/src/runtime.ts#L7260)；Zelos：[压缩策略](../apps/server/src/agent-policy.ts)、[摘要处理](../apps/server/src/model-summary.ts)、[检查点](../apps/server/src/agent-checkpoint.ts)、[上下文维护](../apps/server/src/agent-context.ts)。

## 6. 工具发现与提示缓存

参考项目维护完整 registry 和 active 集合，通常只将 active 工具 schema 发给模型，其他能力公布短描述，`ToolSearch` 搜索后激活。成功发现的标记进入有效历史，恢复时只恢复当前仍有效的能力。Agent 首轮包含 Read/Bash/Edit/Write/Glob/Grep；Skill 和委派生命周期工具按注册情况加入基础集合。

当前版本另有明确限定的 DeepSeek Flash 策略：官方 `https://api.deepseek.com`、`openai-completions`、支持中途 system 消息的路由，在工具数最多 128 且预算足够时固定排序后的完整 schema，用追加的 `tool_activation` section 表达激活状态；超限回退按需声明。这样可以降低每次发现新工具造成的 schema 前缀变化。

Zelos 已有 MCP deferred/direct/hidden、官方 tool_search、有效上下文工具恢复、codemode 和缓存诊断/预热。宿主 `customTools` 仍较广泛地按场景注册，缺少统一覆盖文件、文档、浏览器、业务工具与插件的产品能力目录。官方 DeepSeek Flash 专用声明策略也值得做针对性验证。

建议先记录每轮 system、schema、Skill、历史、图片和回执所占 token、缓存读取、首 token 延迟，再设计稳定 schema 策略与可选工具集合。已有宿主检查点追加在上下文尾部，应保持历史前缀稳定和来源可追踪。

来源：[参考固定声明策略](https://github.com/vastsa/PI-Desktop/blob/v0.21.0/packages/agent-runtime/src/fixed-tool-declarations.ts)、[system section 更新](https://github.com/vastsa/PI-Desktop/blob/v0.21.0/packages/agent-runtime/src/system-transcript.ts)；Zelos：[缓存诊断](../apps/server/src/harness-diagnostics.ts)、[原生扩展](../apps/server/src/agent-native-extensions.ts)、[上下文分项](../apps/server/src/context-breakdown.ts)。

## 7. 多 Agent：桌面委派与项目运行

| 项目 | PI-Desktop | Zelos |
| --- | --- | --- |
| 派发与收敛 | `Task`、`TaskWait`、`TaskList`、`TaskStop`，异步后台委派 | `spawn_agents`、`wait_for_agents`，持久排队与项目协调 |
| 并发策略 | 委派上限 10，配合宿主工具容量 | 默认 4 个工作槽，协调器预留能力，项目四路图纸处理 |
| 历史 | 委派行在会话中带 parentToolCallId，resume 重建委派链 | 子任务独立 taskId、目录、Pi 会话、回执及成果 |
| 模型 | 角色模型、可选替代模型链，并按替代模型窗口检查上下文 | 子任务参数、角色、账号子任务默认、父任务逐层选择 |
| 输入 | 明确任务描述和允许的工具，可用隔离 worktree | 按完整原件派发，显式输入复制、来源 SHA256 与范围冻结 |
| 协调与结果 | 委派状态、报告、可续跑链；桌面工作流集成 | 持久问题/答复/处理状态、epoch、恢复、交付核验、项目清单与 A2A |

参考项目的可替代模型链及桌面委派体验可继续研究；Zelos 当前原件级派发、独立任务和交付证据更贴合 XDTerminal 的消费链路。吞吐应同时观察模型限流、图像处理内存、MCP 连接和队列公平性。

来源：[参考子 Agent](https://github.com/vastsa/PI-Desktop/blob/v0.21.0/packages/agent-runtime/src/subagent.ts)、[委派链恢复](https://github.com/vastsa/PI-Desktop/blob/v0.21.0/packages/agent-runtime/src/delegation-history.ts)、[并发常量](https://github.com/vastsa/PI-Desktop/blob/v0.21.0/packages/shared/src/subagent-definition.ts#L211)；Zelos：[协作](../apps/server/src/agent-coordination.ts)、[输入 outbox](../apps/server/src/agent-inputs.ts)、[原图合同](architecture.md)、[标准交付](project-output.md)。

## 8. Rust 的作用与适用调整

参考项目将文件/命令工具、权限入口、SQLite、系统服务放入 Rust，以 Tokio、RAII 许可和类型化 RPC 管理生命周期与容量。模型供应商、Agent 循环、上下文压缩仍由 Node/TypeScript 承担；MCP 连接与 Skill/插件读取有 Electron Main 路径。Rust 的价值集中在宿主系统能力和进程分工。

Zelos 已有独立执行器、worker、容器和持久回执，可以用现有技术落实相同工程原则。若后续出现进程树治理、沙箱资源控制或高吞吐文件处理的实测需求，再考虑将这一小部分宿主服务原生化，并维护版本化协议。

## 建议的改进顺序

| 顺序 | 工作 | 验收证据 |
| --- | --- | --- |
| 1 | 统一模型请求的上下文预算及分项观测，评估提前压缩与动态保留窗口 | 32k/128k/1M、长 MCP 输出、图像及连续三次压缩后任务状态回读；记录费用、延迟和遗漏 |
| 2 | 统一宿主能力目录，逐项评估 deferred 工具和固定声明策略 | 首轮 schema token、同模型缓存命中、发现后实际执行、刷新/停用/恢复一致 |
| 3 | 工具分类和每任务公平容量，补排队/清理观测 | 长 Shell 与四路图纸并存，短读请求等待时间、峰值进程及取消完成时间 |
| 4 | 收敛 Pi 适配模块和运行时接口 | 固定 SDK 的导出/事件/会话投影合同；继续使用已有 SDK 检查及宿主回归 |
| 5 | 依据故障和负载证据拆 Agent worker；评估无状态 MCP 连接复用 | API 可用性、worker 中断、恢复身份、未决工具回执、数据一致性 |

本次新增分析文档，源码和已安装程序保持当前版本。上述改进为后续实施建议，现有自动化与真实图纸验收状态继续以 [TODO](TODO.md) 为准。
