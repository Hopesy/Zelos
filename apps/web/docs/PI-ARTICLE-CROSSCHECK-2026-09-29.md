# 旧版 Pi 解析与当前实现的交叉核查

实施更新：此页保留核查时的状态；当前已落地范围见 [执行恢复](AGENT-RELIABILITY-2026-09-29.md)、[回执核对](AGENT-RECEIPTS-2026-09-29.md)、[资源/队列/消息](AGENT-EXPERIENCE-2026-09-29.md)。下文“待修复”是当时结论，并非当前进度。

日期：2026-09-29。参考用户提供的 [pi-agent 源码解读](https://liripo.github.io/posts/pi-agent/index.html)（页面标注 2026-05-29 发布、2026-06-01 修改），逐节核查下载源码、Zelos 实际安装的 Pi 0.87.1，以及 Zelos 的调用方式。文章用于核查目录；下面的技术结论以实际源码和运行包验证为依据，不把文章的示意代码作为现行 API。

这是 [第二轮机制审查](PI-SDK-MECHANISMS-2026-09-29.md) 的第三轮补充。未修改业务实现、依赖和桌面包。第二轮的 P0/P1 缺陷仍待修复。

本轮新增 **10 个安装包合同诊断，全部断言通过**，无模型网络请求、无业务数据库操作。这些断言验证原生语义及限制，不能解读为 Zelos 已完成相应功能。脚本：`apps/server/test/pi-article-contracts.probe.mjs`；[结果 JSON](../qa/pi-sdk-audit-2026-09-29/article-contracts.json)。没有重复运行上轮 81 项回归。

## 新增的重要发现：压缩后的任务记忆仍需宿主保障

### 结构化文件追踪没有覆盖所有 Zelos 工具

Pi 的 `core/compaction/utils.ts:29` 从 assistant 的工具调用参数中提取文件操作，只对 `read`、`write`、`edit` 三个名称分类。`compaction.ts` 再把列表加入摘要和 details，并在后续压缩时继承这些列表。

安装包诊断同时输入原生工具与 `read_file/write_file/create_document`：只得到原生工具的文件路径。对 Zelos 的影响包括云端文本工具和本机 Office 工具，不只是未来扩展。

这不意味着文件一定从自然语言摘要中消失：摘要模型仍可能从工具调用或返回文本中提取它们。但 **没有确定性的结构化追踪保证**。现有业务库、成果栏和本机回执仍保留自己的记录，缺的是压缩后的模型上下文桥接。

更重要的是，这份文件列表来自“模型提出过的工具调用”，不是执行成功回执。另一个诊断中，write 对应的工具结果明确 isError，路径仍出现在 modifiedFiles。不能用它证明文件已经写成、版本正确或任务核验通过。

建议新增 P1：压缩和分支恢复后，从业务库与本机回执重建有来源的任务检查点，包含目标、未完成步骤、等待问题、成果 ID/路径/版本、真实核验结论和不确定调用。原生文件列表作为检索线索保留，业务执行证据以实际回执为准；不要通过把工具改名为 write 来伪造兼容。

### 摘要输入还有独立的 2000 字符截断

`core/compaction/utils.ts:90` 的 `TOOL_RESULT_MAX_CHARS=2000`，`serializeConversation()` 会对每条工具结果文本截取前 2000 个字符并附提示。这里是 JS 字符串长度，不是文件行数、token 数或 2000 字节。

诊断在 2500 个字符之后放入尾部证据标记；序列化给摘要模型的内容中已没有该标记。**这与 read 的行数/字节截断、bash 的尾部日志截断、前端诊断限长是不同层次的限制。** 工具完整返回过某条核验结论，不保证摘要模型还会看到它。

验收应包含：关键路径/失败原因在工具返回末尾；自定义文档与 MCP 工具；连续两次压缩；同名成果新版本；未完成步骤与待确认操作。检查点必须精简、可核对，并能重新读取完整证据，而不是把所有原文重新塞回上下文。

## 当前机制需要精确理解的地方

### 1. 会话存在多种内容视图

```mermaid
flowchart LR
  A[原生 JSONL 全部条目] --> B[当前分支路径]
  B --> C[压缩边界与 context_edit 投影]
  C --> D[本次请求的 context 转换]
  D --> E[convertToLlm 消息转换]
  E --> F[Provider 协议适配]
  F --> G[模型实际输入]
  H[业务消息与事件] --> I[Vue 聊天界面]
```

`SessionManager.buildSessionProjection()` 选择当前分支、应用最新压缩、上下文编辑和系统提示检查点。`AgentSession._installAgentRequestProjection()` 在发请求前重新取正式投影；`context` 扩展转换发生在请求阶段；随后转换消息类型，再由 Provider 处理模型能力、图片、工具 ID 和推理签名等协议细节。

因此原始 JSONL、模型当前上下文、业务数据库消息和 UI 展示不能互相直接替代。宿主应保存稳定 entryId/源条目关联，避免仅靠文字相等匹配历史。不要直接修改 `session.agent.state.messages` 就宣称永久改变了会话：下一次正式投影可能重建它。

### 2. 压缩保留历史，但不能保证模型保留全部细节

诊断追加摘要后，旧细节仍在原生条目中，却不再出现在当前模型上下文；最近消息和系统提示检查点保留。这证明的是历史可追溯，不是摘要语义无损。

当前实现还处理有效切点、同一轮的前缀摘要、已有摘要合并、上下文编辑后的可见消息、文件列表及摘要调用用量。自动压缩既有运行后的检查，也有下一次模型请求前的检查；不能只在 UI 结束时处理一次。

压缩/分支保留的 systemMessage 还携带提示与工具声明状态。模型看到的工具声明与宿主实际可执行的工具集合必须一致；恢复旧声明也不能绕过当前权限。相关入口：`agent-session.ts:609`、`session-manager.ts:1260`、`compaction/compaction.ts:893`。

### 3. custom 状态与 custom_message 的含义不同

安装包诊断验证：

- `appendCustomEntry()` 存扩展状态，不进入 LLM 上下文。
- `appendCustomMessageEntry()` 的 content 会进入模型；`display:false` 只控制显示，仍会发送。
- custom message 的 details 是元数据，不随 content 转成模型输入。
- `context_edit` 可以在当前分支替换或排除旧内容，保留原始条目；切回编辑前的分支会重新看到原内容。

接入任务检查点、隐藏状态或扩展 UI 时必须明确目的。不能把 display=false 当成隐私过滤；也不能只把必须让模型知道的信息放进 details 或普通 custom entry。

### 4. context 转换有两种权限和持久性边界

`extensions/runner.ts:1190` 对原消息做 clone。普通 `context` 钩子看到会话内容，系统提示被分离，并在转换后恢复；`context_with_system` 看到全量内容，返回结果可改变系统消息。

安装包验证普通转换不会改写原始消息；全量转换移除首条 system 时会发出错误通知，但仍采用返回值。这类钩子不是持久化编辑 API，也不是可靠的权限或脱敏阻断层。权限必须在实际副作用执行处检查，必须发送/不能发送的内容还需要宿主最终校验。

### 5. 扩展钩子的异常策略不同

`tool_call` 钩子抛错会向执行链传播，阻止该工具；`tool_result` 钩子抛错会记录扩展错误，继续保留已有结果。context 转换也有自己的错误报告行为。安装包诊断已验证前两种差异。

未来扩展开放时需要错误事件入库与 UI 展示。不能把唯一的强制审核放在一个“报错后仍继续”的结果装饰钩子里；不能期待工具已经完成后，由结果渲染异常自动回滚副作用。

`tool_call` 的参数处理也有明确顺序：兼容准备、schema 校验、工具调用钩子、执行、结果钩子。当前类型允许在 `event.input` 上修改参数；返回 `{block,reason,terminate}` 控制阻止等行为。包装器的权限判定、参数摘要和回执必须针对实际执行参数。

### 6. steering 是调度补充，不是取消正在执行的工具

安装包诊断在第一项工具运行时追加 steer：第二项工具仍执行，随后下一次模型请求才收到 steer。followUp 到自然停止点才送入后续请求。观测顺序：

```text
模型请求 1 → 工具 first → 工具 second → 模型请求 2（steer）→ 模型请求 3（followUp）
```

因此 UI 的“补充要求”和“停止执行”必须分开。要立即停止后续副作用，应使用明确的取消/调度屏障，并处理已发生的结果不确定性；不能把用户补充“先别写”当作即时取消保证。

这补充第二轮的输入持久化问题，但不是 Pi 调度本身的新缺陷。

### 7. 生命周期与文章的示意调用不能直接照搬

- 命令可能被扩展直接处理并返回，不必调用模型；input 钩子也可以处理或转换输入。技能/模板展开、运行中排队、模型鉴权与 before_agent_start 各有边界。
- 当前循环除重试/压缩，还处理队列、turn_end/agent_before_settle 的继续请求以及最后的 agent_settled。`agent_end` 不是业务完成或关闭资源的唯一信号。
- 标准模型流内容与最后的 message_end 都需要处理；扩展可变换最终消息。界面不能只相信累计的 text_delta，必须按最终消息校正。
- 当前 ToolDefinition 的 execute 接收 toolCallId、params、signal、onUpdate、ctx；渲染分 renderCall/renderResult，还有 prepareArguments、executionMode 和提示元数据。它不是只有一个 execute(params) 和 render 的接口。
- 当前 UI 使用 `ctx.ui.select/confirm/input/...`，标志注册使用 `registerFlag`；扩展 UI 要由宿主绑定，不能指望没有界面的云端自动弹出交互。
- 原生工具集合还包括 PowerShell，实际激活集合由平台、设置和宿主选择。Zelos 用 `noTools: "builtin"` 禁止默认宿主文件工具，然后显式注册路由工具，这个云端/本机边界应保留。

这些以安装包公开类型和执行路径为准。第二轮已经确认下载源码在输入接受结果、原始供应商流回调等方面与发布包有差异；不能按文章或仅按版本号判断。

### 8. 配置、技能和目录规范必须适应云端宿主

AGENTS 加载同一目录只选首个有效候选，优先顺序含 AGENTS.override.md、AGENTS.md 与 CLAUDE.md 等；全局与祖先规则还有去重及 linked worktree 遮蔽处理。安装包诊断得到 GLOBAL → PARENT → OVERRIDE，没有把同目录三份规范全部拼接。

Pi 默认祖先扫描会一直向上。Zelos 的本机目录授权是额外约束，不能把默认扫描函数搬到云端去找用户 C 盘，也不能为匹配原生行为擅自读取授权根以外目录。应由本机执行器提供受控文本快照及来源；这些范围差异需要在 UI 中解释。

技能是按需加载指引；系统提示中的目录通常是名称、说明和路径，正文通过显式技能命令或模型读取加载。`disable-model-invocation` 控制是否进入自动选择目录，不是脚本权限沙箱。Zelos 已有不可变技能快照和本机展开，继续沿用。

宿主设置当前来自业务库、任务运行目录和 `SettingsManager.inMemory()`；ModelRuntime 禁止默认网络发现并使用每个任务的运行凭据。未自动读取服务器用户的 `~/.pi/agent` 是合理隔离，不应列为遗漏。待补的是工作空间规范、模板、资源诊断/刷新及明确的用户配置优先级。

## 按文章目录逐节覆盖

| 文章位置 | 当前源码/运行包核查重点 | Zelos 判断 |
| --- | --- | --- |
| 1、2.1 | pi-ai / agent-core / coding-agent 的职责分层 | 已正确依赖 SDK；保留三层边界 |
| 2.2 | 请求协议与实际副作用分别控制 | 云端请求、本机执行成立；云端副作用并发/回执仍有第二轮 P0 |
| 3.1、3.2 | AgentSession 投影、状态、模型；Agent 循环与队列 | 已接基础；宿主任务状态仍需闭合 |
| 3.3 | 工具参数准备、校验、钩子、结果与渲染 | 原生合同已有；云端串行屏障和结构化展示待补 |
| 4.1 | 命令/input/模板/排队/鉴权/启动顺序 | 技能部分已接；模板及扩展命令宿主待补 |
| 4.2、4.3 | 每轮和运行后处理、重试/压缩/继续/settled | SDK 负责；宿主不可提前完成 |
| 5.1 | 实际 ExtensionAPI、ctx.ui、执行环境 | 通用扩展/UI 生命周期未完成；MCP 单独已接 |
| 5.2 | 钩子执行时机、变换范围、异常策略 | 新增明确的错误策略与持久性约束 |
| 6.1 | 原始条目类型、custom 与消息差别、原生持久化 | 业务库与 JSONL 同步仍待补 |
| 6.2 | 分支路径 + 压缩 + context_edit + 请求转换 | 需 entryId 关联、模型上下文可追溯 |
| 6.3 | 切点、前缀摘要、系统状态、文件追踪、工具结果限长 | 新增压缩后的权威任务检查点 P1 |
| 7.1 | 多层配置、凭据/模型注册与隔离 | 当前业务配置替代本机 CLI 配置合理 |
| 7.2 | 元数据目录、按需正文、显式命令、手动技能 | 已有基础与本机快照；资源刷新待补 |
| 7.3 | 同目录优先级、祖先规则、工作树、授权范围 | AGENTS 接入仍缺，需要受控实现 |

## 对实施计划的补充

第二轮的 P0 修复顺序保持不变。在持久化与恢复阶段增加“**压缩/分支后的权威任务检查点**”，与稳定 entryId、成果版本、调用回执一起设计。事件/UI 阶段增加最终消息校正、custom_message 显示语义、steer 与取消的区别；扩展阶段增加钩子异常策略及上下文转换边界。

目前这篇文章涉及的主要机制均已在上表找到对应源码、运行包验证或明确待办；这不等于未知故障已经穷尽，也不表示列出的缺口已实现。

## 源码与复现入口

- `core/messages.ts`：自定义消息转换与 details/display 语义。
- `core/session-manager.ts`：buildSessionProjection、appendContextEdit、appendCompaction、原始状态条目。
- `core/compaction/utils.ts`：文件名提取、2000 字符摘要输入限制；`compaction.ts`：正式投影、切点、合并摘要与系统检查点。
- `core/extensions/runner.ts`：emitContext、emitToolCall、emitToolResult；`types.ts`：真实接口和返回值契约。
- `core/agent-session.ts`、`core/sdk.ts`、`packages/agent/src/agent-loop.ts`：正式请求投影、生命周期、调度队列。
- `core/resource-loader.ts`、`skills.ts`：规范优先级与技能加载。
- Zelos：`agent.ts`、`agent-observation.ts`、`local-skills.ts`、`model-runtime.ts`、`local-document-tools.ts`，以及第二轮已列出的持久化与执行文件。

```powershell
node apps/server/test/pi-article-contracts.probe.mjs
```
