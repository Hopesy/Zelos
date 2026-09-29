# Pi SDK / TUI 能力对照审查

实施更新：此页保留审查时的状态；当前已落地范围见 [执行恢复](AGENT-RELIABILITY-2026-09-29.md)、[回执核对](AGENT-RECEIPTS-2026-09-29.md)、[资源/队列/消息](AGENT-EXPERIENCE-2026-09-29.md)。

补充入口：[第二轮机制审查](PI-SDK-MECHANISMS-2026-09-29.md)、[结合旧版解析的第三轮核查](PI-ARTICLE-CROSSCHECK-2026-09-29.md)。实施时应一并参考，不能仅按本页的初始能力列表推进。

审查日期：2026-09-29。对照用户提供的 `C:/Users/zhouh/Downloads/pi-main/pi-main` 与当前 Zelos 工作区，两者 coding-agent 版本标签均为 **0.87.1**；同时核对已安装包的公开 `agent-session.d.ts`。**第二轮发现同版本标签的下载源码与发布包存在行为差异，不能视为相同实现。**

第二轮已完成 [机制审查与故障复现](PI-SDK-MECHANISMS-2026-09-29.md)：31 个关键文件中 11 个不同，新增 8 个隔离诊断，既有 81 项定向回归通过。新增的重要问题包括云端提问/核验与写入并发、成功后的回执保存失败导致重复执行、追加输入事务窗口和状态保存链失效。**实施顺序以第二轮为准：先修正确性与恢复，再完善展示。** 下文保留第一轮功能清单。

第一轮是源码静态审查，没有改动业务实现，没有调用真实模型或新跑验收测试。下文“已接入”表示代码路径存在；第二轮验证的具体范围见上述补充报告，不等于所有功能和第三方兼容性均已重新验证。

## 结论

Agent 主循环、本机基础工具、恢复、自动压缩、重试和 MCP 工具接入已经存在。主要缺口是项目规范加载、完整的消息/工具呈现、会话控制、模型能力配置，以及扩展的宿主适配。其中输出截断处理存在应优先修复的正确性问题。

Pi 的 `interactive-mode.ts` 是完整终端宿主：它主动调用 SDK、管理输入队列和会话切换、呈现消息及工具。`pi-tui` 的组件返回终端字符行，不能直接当作 Vue 组件使用。Zelos 应复用 SDK 的行为与事件，用现有 Vue 组件实现等价交互。

## 已经接入的基础

| 能力 | 当前依据与边界 |
| --- | --- |
| Agent 循环和生命周期 | `server/src/agent.ts` 使用 `createAgentSession`、订阅事件、等待 `session.prompt()`、取消并 dispose；没有把中间 `agent_end` 直接当作业务完成 |
| 基础工具 | `local-agent-tools.ts` 与 `executor/local.ts` 使用 Pi 的 read/write/edit/bash/grep/find/ls/PowerShell 定义与本机执行实现，保留 schema、参数准备及工具提示元数据；不需要再重写一套基础工具 |
| 云端循环、本机执行 | 通过认证设备 WebSocket 路由；已有目录授权、原生确认、持久化回执和不确定结果处理 |
| 自动压缩、自动重试 | `agent.ts:570` 配置 SDK，`agent.ts:643` 起处理相关事件；页面有上下文百分比、次数与执行阶段 |
| 追加要求 | `steer`、`followUp` 已接入；`tasks.ts` 保存追加指令及交付标识，最多等待五条 |
| 恢复与分支 | `SessionManager.open/create/createBranchedSession`；编辑消息、重新生成和从历史回复分支均有实现 |
| 原生技能 | 使用 Pi 技能解析及 prompt 格式；本机采用不可变包快照和受控展开；并非任意本机资源自动发现 |
| 图片与工具进度 | 已有图片输入/结果、流式工具输出、文件差异和成果展示；呈现能力仍有下述缺口 |
| MCP | `pi-mcp-adapter` 已提供发现、schema 查看和调用；不能据此视为支持所有 Pi 扩展及所有 MCP 协议能力 |

## 缺口矩阵

P0：正确性问题；P1：建议下一轮补齐；P2：完整使用体验；P3：后续扩展或架构研究。

| 优先级 | 能力 | Pi 实现依据 | Zelos 现状及具体缺口 |
| --- | --- | --- | --- |
| P0 | 输出截断状态 | `components/assistant-message.ts` 明确呈现 `stopReason === "length"`；`agent-loop.ts` 拒绝执行被截断的工具参数 | `agent.ts:813` 仅将 `error` 设为模型错误；`:820` 排除 error/aborted 后即设置 hasAnswer。纯文字截断且无工具/计划时，可经 `AgentExecution.finish()` 标为 completed；缺少“不完整答复”和继续入口 |
| P1 | 项目规范加载 | SDK `07-context-files.ts`，`resource-loader.ts:177` 的 `loadProjectContextFiles`；支持 AGENTS.override.md、AGENTS.md、CLAUDE.md 等及祖先目录规则 | `agent.ts:232` 明确返回空 agentsFiles。已有项目指令和记忆，但没有自动加载工作空间规范、来源说明、刷新和诊断。模型偶然 read 文件不等于原生加载。云端不能代读用户本机路径，应由获授权执行器返回限定范围的文本快照 |
| P1 | 消息块完整呈现 | `interactive-mode.ts:3371` 起按 message_start/update/end 渲染；`assistant-message.ts` 按 content 顺序处理 text/thinking；最终消息为权威结果 | Zelos 在 message_update 只处理 text_delta，把完成文字串入 messages；没有供应商实际公开返回的 reasoning/thinking 内容块与状态、混合内容顺序、消息级结束原因。应按 messageId/contentIndex 建模，不制造或推测模型未提供的推理文本 |
| P1 | 工具准备与专用展示 | `interactive-mode.ts:3395` 在参数流入时创建 pending 工具，再更新参数、标记参数完成/执行开始；`tool-execution.ts` 分离 renderCall/renderResult 与图片结果 | Zelos 从 tool_execution_start 才显示工具；输入参数尚在生成时缺少状态。结果大多格式化成文本/JSON，只有部分 edit/diff 等专门呈现；缺少按工具类型的摘要、截断范围、完整日志入口、通用图片结果呈现。新增“准备调用”只能展示，不能提前执行未完成参数 |
| P1 | 手动上下文管理 | `compact(customInstructions)`、`abortCompaction()`、compaction/entry_appended 事件，TUI `/compact` 和摘要组件 | 只有自动压缩与次数/状态，缺少手动压缩、保留要求、摘要查看、单独取消压缩。未呈现 summarization_retry_* 的详细阶段。压缩后 token 数未知时应保留未知值而非当作零 |
| P1 | 待处理消息队列 | TUI `getAllQueuedMessages/restoreQueuedMessagesToEditor`，SDK clearQueue/getSteeringMessages/getFollowUpMessages 与队列模式 | 后端已有 agent_queue，但 ConversationPage 没有对应的队列视图和编辑/撤回交互；追加栏只发文字，SDK steer/followUp 支持的图片也未透传。TUI 另有压缩期间输入队列；Zelos 需核对 `isStreaming` 门槛下的压缩/重试期间输入，不应未经验证宣称全阶段可用 |
| P2 | 多模型和会话级切换 | TUI `/model`、`/thinking`、scoped-models；SDK setModel/setThinkingLevel/getAvailableThinkingLevels | 每账号读取一条 model 配置，启动时选定；没有会话级模型候选、运行间切换及能力驱动的强度选项。Zelos 枚举仅 off/minimal/low/medium/high，而 Pi 类型还有 xhigh/max；实际能选什么仍须按模型能力，不能给所有模型硬塞两个选项 |
| P2 | 原生会话树导航 | TUI `/tree`、navigateTree({ summarize, customInstructions })、分支摘要、标签；SDK SessionManager 管理 entry 树 | 当前是筛选用户/助手文字后新建分支任务；尚无任意会话节点导航、分支摘要/自定义摘要、书签及完整上下文视图。数据库对话视图与 Pi 原生 entry 树不能混为一份状态 |
| P2 | 原生会话导入导出 | TUI `/export`、`/import`；exportToHtml/exportToJsonl 与 AgentSessionRuntime.importFromJsonl | `/account/export` 是业务 JSON，管理员备份是应用备份；均不是 Pi 原生会话互导或带工具详情的 HTML 导出。导入不能恢复旧机器目录授权、自动执行工具或保证外部副作用回滚 |
| P2 | 提示词模板和命令面板 | SDK `08-prompt-templates.ts`，getPrompts、扩展命令、TUI 自动补全和命令分派 | `getPrompts()` 返回空；虽然支持手输 `/skill:name`，没有真正的 `/` 命令发现/参数提示、原生模板管理。输入框的提示文字不代表已实现命令面板；TUI 内建 `/compact` 等需宿主映射到 SDK，不是普通 prompt 自动执行 |
| P2 | 通用扩展与 UI 桥接 | SDK `06-extensions.ts`、bindExtensions、ExtensionUIContext；RPC 的 select/confirm/input/editor/notify/status/widget 协议可作参考 | 主 Agent 仅有自建本机技能 hook；MCP 使用专用适配器进程。尚无通用 Pi 扩展加载/启停、生命周期诊断和 UI 请求响应层。自有 ask_user 不能覆盖任意 ctx.ui。终端 custom()、ANSI renderer 无法直接变成网页 UI，需要声明支持范围 |
| P2 | 动态工具与只读计划模式 | setActiveToolsByName；`examples/extensions/tools.ts`、`dynamic-tools.ts`、`plan-mode/` | 每轮启动时固定 tools；MCP 目录虽按需查询，但会话最初无服务时没有注入 MCP 工具。没有会话工具开关、工具配置预设或真正的只读计划模式。update_plan 是进度记录，default/full 是权限策略，两者都不等于禁写计划模式；MCP、自定义工具和 shell 也必须受禁写约束 |
| P2 | 资源重载及诊断 | TUI `/reload`、session.reload、资源诊断；`13-session-runtime.ts` 演示重建后重新绑定订阅 | Zelos loader.reload 是空函数，资源按运行快照固定；这保证当前轮一致性，但未提供下一安全边界刷新配置及解释当前使用版本的能力。可用运行边界重建，不必强求执行中热替换 |
| P2 | 用量与模型诊断 | TUI footer/session stats 区分 input/output/cacheRead/cacheWrite、命中率、费用；getSessionStats 与 provider hook | 已计 token 和压缩用量，但 usage 表合并 cacheRead/cacheWrite；自定义模型 cost 固定为 0，没有真实费用元数据或完整请求诊断。当前订阅没有覆盖所有 entry usage/嵌套工具 usage。应区分已知 token、未知价格、估算费用和供应商账单 |
| P3 | 用户直接执行命令 | TUI `!`/`!!`、executeBash/recordBashResult、bash_execution_update；interactive-shell 扩展示例 | Agent 的 bash 已可用，但没有用户手动命令、取消/退出码界面和是否送入模型上下文的选择。若补齐，应继续通过本机执行器，不能让 SDK 默认在云端业务宿主运行本机命令；交互式 PTY 还需独立设计 |
| P3 | 文件历史检查点 | `examples/extensions/git-checkpoint.ts` 用 Git stash 演示 fork 前恢复代码 | 当前云端分支复制当前文件；本机分支继续用同一目录，都没有回到历史文件状态。该能力是扩展示例，不是 SDK 分支自带；示例也不是完整、可跨重启的任意文件事务回滚方案 |
| P3 | 子 Agent | `examples/extensions/subagent/` 提供独立进程、隔离上下文、串行/并行委派、流式进度与用量 | Zelos 没有父子任务、子任务预算、取消传播和共享本机工具协调。Pi 示例直接起子进程，不能原样放进当前云端/本机架构并假定继续遵守已有授权 |
| P3 | 更多模型认证/协议 | ModelRuntime 与 provider 示例、TUI login/logout | 当前明确支持三种 API 协议和 API Key/请求头；没有 Pi 全部供应商、账户管理和 OAuth。按之前暂缓第三方互联的范围，不应排在 Agent 核心体验之前 |
| P3 | 工具并行优化 | Pi 允许同条助手消息中的工具并行，支持 sequential 与文件写队列 | Zelos 本机工具统一 sequential，设备也有队列。保守串行有助于保持回执/写入顺序，不是基础功能缺失；以后可先评估独立只读操作并行，写入与有状态 MCP 继续维持正确性 |

## 应先处理的正确性问题

### 被截断的纯文字答复可能显示完成

静态可达路径：模型返回非空 text，`stopReason = "length"`，没有工具调用，也没有计划 → `agent.ts:820` 设置 `hasAnswer = true` → `agent-execution.ts:382` 的 finish 进入“已完成文字答复”。TUI 会明确提示回答被截断。

应新增消息结束状态并保存；保留已经收到的文字，标记未完成，允许用户继续。需用确定性模型 fixture 验证纯文字、含未完成工具参数、用户取消和重试四种情况，不能通过自动重放可能产生副作用的工具补齐。

### 执行画面的缺口来自数据层

当前已存工具开始/更新/结束和部分文件差异，但没有完整的消息块身份、工具参数生成阶段及所有 session entry。仅增加动画无法恢复这些缺失的信息。

建议增加一个统一的会话事件适配层，输出稳定的 messageId、toolCallId、runId、内容块序号和状态。Vue 按此增量更新，并验证刷新/SSE 重连后能重建一致画面。原始工具 `details` 用于结构化展示，公开数据仍须脱敏和限制体积。

## 架构判断

- 继续保持 NestJS 内的云端 Agent 循环与本机工具执行器。读取 AGENTS、用户命令、Git 检查点和子 Agent 都必须沿用该边界。
- `AgentSessionRuntime` 是可选的会话替换封装。当前按任务创建/恢复会话并不因没有用它而错误；只有需要导入、切换 cwd 或资源重建时再评估引入，替换后必须重绑订阅及扩展上下文。
- `src/experimental/client-tui.ts`、`mini`、`micro` 是另外的实验路径。mini 的快照加事件订阅、纯呈现端值得参考；它的 README 明确列出功能缺失和已知捷径。micro 又使用不同的 Pico3 harness。当前 npm 清单排除了 dist/experimental，不能按稳定公开 SDK 对待或直接整体迁移。
- SDK 工厂已经创建 CacheWarmer，默认模式为 streaming；不能说“未手动调用就完全未接入”。但 Zelos 自定义模型未提供 promptCache 且价格为零，不能据此宣称预热实际有效或已经计费。将来开放时先接元数据、显式开关和用量事件。
- Pi 的计划模式、Git 检查点和子 Agent 是参考扩展，不应笼统列为 SDK 缺失。OAuth、具体业务连接器和 MCP Apps 继续单独规划。

## 建议实施顺序与验收条件

1. **结束状态 + 事件协议**：截断不再标为正常完成；工具参数准备、执行、结果分开；消息块顺序稳定；刷新和重连不重复、不丢失。
2. **工具/消息呈现**：为文件、搜索、命令、MCP 提供专门摘要；呈现公开返回的推理内容/状态、输出截断范围和日志入口；状态明确后再调整动画。
3. **项目规范 + 上下文管理**：本机受控读取、来源和版本可见；手动压缩、摘要和取消；明确下一轮生效规则。
4. **追加队列**：展示等待/已交付，安全撤回和编辑，保证已交付不撤回；补齐压缩期间输入及图片追加。
5. **模型与会话控制**：多配置、会话级选择、能力驱动的推理强度、原生导出/导入和树导航。
6. **命令与扩展适配**：原生模板、资源诊断/刷新、工具预设、受控扩展 UI、只读计划模式。
7. **后续增强**：成本与请求诊断、用户终端、可靠文件检查点、子 Agent，再评估实验 harness 的价值。

## 本轮核对的源码入口

Pi 根目录：`C:/Users/zhouh/Downloads/pi-main/pi-main`。

- `packages/coding-agent/docs/sdk.md`、`docs/extensions.md`、`docs/tui.md`、`docs/rpc-extension-ui.md`。
- `packages/coding-agent/examples/sdk/README.md`，重点 07、08、13 示例。
- `packages/coding-agent/src/modes/interactive/interactive-mode.ts`：事件渲染、输入队列、模型、树导航、导入导出、命令执行、手动压缩。
- `packages/coding-agent/src/modes/interactive/components/assistant-message.ts`、`tool-execution.ts`、`footer.ts`。
- `packages/coding-agent/src/core/agent-session.ts`、`sdk.ts`、`resource-loader.ts`、`slash-commands.ts`、`cache-warmer.ts`、`settings-manager.ts`。
- `packages/agent/src/types.ts`、`agent-loop.ts`。
- `examples/extensions` 中 dynamic-tools、git-checkpoint、plan-mode、subagent 的实现/说明；`src/experimental/mini/README.md`、`micro/README.md`。
- Zelos 的 `agent.ts`、`agent-execution.ts`、`agent-policy.ts`、`local-agent-tools.ts`、`executor/local.ts`、`local-skills.ts`、`models.ts`、`model-runtime.ts`、`conversation-branches.ts`、`tasks.ts`、`usage.ts`、`api.ts`、`mcp.ts`，以及 ConversationPage、ToolExecutionRow、AgentProgress、Composer。

既有 `IMPLEMENTATION-STATUS.md` 的主体仍标注 2026-09-27，部分条目后来已扩展。本审查以当前代码为准，不把旧文档的缺口直接重复算作未完成。
