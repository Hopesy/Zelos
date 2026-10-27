# Pi SDK 第二轮机制审查

实施更新：此页保留故障复现时的状态；当前已落地范围见 [执行恢复](AGENT-RELIABILITY-2026-09-29.md)、[回执核对](AGENT-RECEIPTS-2026-09-29.md)、[资源/队列/消息](AGENT-EXPERIENCE-2026-09-29.md)。

后续补充：[旧版解析与当前实现的逐节核查](PI-ARTICLE-CROSSCHECK-2026-09-29.md)。新增 10 个原生机制诊断，特别补充自定义工具的压缩文件追踪、摘要输入独立限长、隐藏消息与状态条目语义、上下文转换及扩展异常策略。下文 P0/P1 优先级保持不变；恢复阶段增加压缩后的权威任务检查点。

日期：2026-09-29。对照 Zelos 当前工作区、用户下载的 `C:/Users/zhouh/Downloads/pi-main/pi-main`，以及 **Zelos 实际安装的 npm 包及其 source map**。这是对 [第一轮能力清单](PI-SDK-AUDIT-2026-09-29.md) 的补充与修正，涉及正确性时以本报告为准。

此报告保留修复前的审查记录。后续已实施工具串行、回执/核验保护、持久输入与压缩检查点，当前状态见 [第一批实现](AGENT-RELIABILITY-2026-09-29.md)，不应将下文的旧诊断结果直接当作现状。

## 结论及证据边界

Agent 的基本循环和本机执行路径已具备，但不能据此认定异常恢复和任务完成协议已闭合。本轮发现的重点集中在 **云端工具并发、执行回执、输入持久化、完成判定、运行包与源码差异**。它们应先于新增功能和动画处理。

- 服务端 TypeScript 构建通过。
- 5 个既有测试文件共 **81 项通过，0 失败、0 跳过**；覆盖 Agent、工具合同/调度、本机执行及真实 WebSocket 执行器。
- 新增 **8 个隔离诊断场景**，使用临时 PGlite、回环地址的模拟模型和明确的故障注入。诊断输出记录现有缺陷，不代表这些场景已修复或验收通过。
- 对 **31 个关键文件**比较发布包 source map 中的原始源码与下载源码，只归一化 CRLF：20 个一致，11 个不同，0 个读取失败。
- 本轮没有调用真实付费模型，没有重跑全部产品/所有供应商协议测试，也没有穷举任意时刻断电。未验证的风险与已复现的问题分开记录。

证据与运行方法见 [QA 说明](../qa/pi-sdk-audit-2026-09-29/README.md)、[诊断结果](../qa/pi-sdk-audit-2026-09-29/observations.json)、[源码一致性结果](../qa/pi-sdk-audit-2026-09-29/source-parity.json)、[81 项回归输出](../qa/pi-sdk-audit-2026-09-29/regression.txt)。

## 1. 相同版本号不等于相同实现

安装的 `pi-coding-agent`、其实际解析的 `pi-agent-core`、`pi-ai` 均为 0.87.1；下载源码也标为 0.87.1。但差异涉及 SDK、AgentSession、SessionManager、ModelRuntime、资源加载、扩展类型、TUI、Agent 及两个 OpenAI 适配器。

已具体检查的差异：

| 机制 | 实际安装包 | 下载源码 | 对 Zelos 的意义 |
| --- | --- | --- | --- |
| 首次会话落盘 | `SessionManager._persist()` 等待首条 assistant 消息 | 首条 user 或 assistant 消息即可落盘 | 首轮模型返回前进程退出，不能假设原生 JSONL 已存在；业务库有用户输入，不代表原生会话已保存 |
| 输入接受结果 | `preflightResult` 使用布尔值；`steer/followUp` 不返回新的 disposition | 增加 `started/queued/handled` 的细分契约 | 设计可撤回队列时必须按实际运行 API 处理，不能直接照下载源码的新签名调用 |
| 原始供应商流事件 | 没有新增的 `provider_stream_event` 全链路 | SDK、Agent、OpenAI 适配器增加该回调 | 标准 text/thinking/toolcall 事件已有；供应商原始事件是另外一层，不能混为一谈 |
| ModelRuntime | 当前聊天模型接口 | 新增图片生成、分类等模型能力 | 这是源码与发布包差异，不能列为“安装的 SDK 已有但 Zelos 漏接” |
| OpenAI 参数 | 使用请求级 samplingParams | 合并模型默认 samplingParams 与请求参数 | 后续模型能力配置必须做运行包合同测试 |
| 扩展加载诊断 | 缺少新增的宿主依赖重复安装提示 | 对扩展错误声明宿主 dependencies 给出警告 | MCP/扩展不能只凭包名和版本认定加载的是同一套运行时 |

诊断 `first-user-native-persistence`：安装包已在内存增加 1 条用户消息，但 `sessionFileExistsAfterUserMessage=false`。这不是“Zelos 丢失了全部用户输入”的证明；Zelos 业务数据库另存了原始输入，恢复时也会重新构造提示。需要补的是首次响应前的崩溃恢复合同和一致性核对。

实施前应锁定明确的发布包/提交，记录 lockfile 与关键行为测试。不能直接把整个下载目录覆盖进 node_modules，也不能只凭 0.87.1 标签宣称已继承某个修复。

## 2. 已复现的问题

P0 表示下一轮首先处理的执行正确性；P1 表示紧接着补齐的持久化与恢复合同。这里不采用漏洞严重性评分。

### P0-A：云端一批工具可以越过提问与核验边界

Pi 的默认调度是并行；只要一批中任意工具声明 `executionMode: "sequential"`，整批才按调用顺序串行。这是 SDK 的明确行为。并行执行与按调用顺序提交工具结果是两回事：后者不会阻止前者的副作用。

Zelos 本机工具在 `local-agent-tools.ts:25` 全部声明串行，本机控制工具也在 `agent.ts:515` 串行化。云端的 `ask_user/update_plan/finish_task` 和普通文件工具没有同等约束，而它们共享 `AgentExecution.state`。

复现一：模型在同一个响应中返回 `ask_user`、`write_file`。没有注入故障。最终任务虽然是 waiting，但问题事件之后已经生成 `after-question.txt`。`wrap()` 的 waiting 检查发生在异步执行前，不能拦住已进入执行的兄弟工具；收到工具结束事件后再 abort 也太晚。

复现二：同批 `finish_task`、`write_file`，仅给成果登记增加 180ms 延迟。最终任务 completed、成果文件存在，但 `verifiedFiles=[]`。核验没有覆盖这次尚在执行的写入。

`withFrozenFiles()` 也不是通用串行锁：没有容器状态时直接执行；存在容器且 busy 时拒绝操作，不会把所有控制工具与写入排成一致顺序。

**修复合同**：先对共享状态的控制工具和有副作用工具建立顺序约束；提问必须成为调度屏障；完成核验必须等所有副作用、成果登记和回执持久化结束；随后修改成果必须使核验失效。纯读取并行应在这套合同成立后单独开放。

**验收**：ask→write 不写入；write→ask 可以先完成已在前面的写入再进入 waiting；finish 与任何未结束写入并列时不能完成；本机与云端都测试同批、多批及取消竞态。

### P0-B：成功后的回执保存失败，被降格为“工具执行失败”

`agent-execution.ts` 的同一个 try 覆盖实际执行及 completed 回执保存；catch 除了显式 `EXECUTION_UNCERTAIN` 外都保存 failed。failed 记录允许再次执行。

诊断使用真实 `AgentExecution.wrap()`，让工具副作用成功后，第一次 completed 回执保存抛错。结果：

```text
副作用成功 → completed 回执写入失败 → latest receipt=failed
相同 toolCallId 再调用 → 再次执行副作用
effectCount=2；回执依次为 started、failed、started、completed
```

这是包装层故障注入，未实际重复提交付费请求。本机 `local-agent-tools.ts` 已将部分成果登记失败升级为 EXECUTION_UNCERTAIN，本机持久回执也能防止相同设备调用重复执行；这些已有保护应保留。云端普通副作用不能依赖它们。

**修复合同**：区分“确认未执行”“执行失败但可能部分生效”“成功结果待持久化”“已持久化成功”。执行成功后的数据库或事件失败不能转为可自动重试的普通 failed；必须保留不确定/待核对状态，并支持补写回执。不能通过捕获并忽略数据库错误伪造成功。

**验收**：同 ID 重试、进程重启、回执写入超时、产物登记失败均不重复副作用；只读失败可以安全重试；已确认未开始的操作可重试。不同 ID 的同义请求另行建立业务幂等规则，不能宣称自动 exactly-once。

### P0-C：纯文字被截断，仍显示正常完成

模拟模型返回 `finish_reason: "length"` 和不完整句子。实际应用只请求 1 次，保存该句，并将 task/outcome 都标为 completed。

原因仍是 `agent.ts:813` 附近只把 error 作为模型失败、排除 error/aborted 后设置 hasAnswer，随后 `AgentExecution.finish()` 为纯文字答复默认完成。

Pi 已有两层保护：截断的工具调用不会执行；部分符合条件的 length/上下文溢出可通过压缩恢复。但它们不保证每个 length 都被恢复，不能替代宿主的完成判断。本轮 `truncated-tool-guard` 确认零文件、零写入回执、工具结果为错误；随后模型给出正常文字，因此该对照任务最终 completed 不等于工具被执行。

**修复合同**：保存 stopReason 与不完整状态；明确允许继续或重试；后续确实成功后才能完成。自动压缩恢复期间不能把将被排除的中间尝试作为最终答复。

### P1-A：追加指令入队与数据库事务不一致

`tasks.ts:335` 在事务中先 `await agent.steer(...)`，之后才 INSERT messages、agent_input 并提交。Pi 内存队列不属于数据库事务。

对真实 `TasksService.steer()` 注入入队后的 INSERT 失败：事务回滚，但仍有 1 条指令留在模拟队列。证明的是调用顺序与回滚边界，不是声称本轮已触发生产数据库故障。

**修复合同**：指令先持久化，再通过可重试的投递记录送给 Pi；accepted/queued/delivered 三种状态分开；稳定输入 ID 去重。消费确认与 native entry 建立关联，解决“进入 Pi、数据库尚未确认”的窗口；撤回只能作用于确定尚未消费的指令。

### P1-B：一次状态保存失败会阻断后续所有保存

`AgentExecution.save()` 使用 `this.saving = this.saving.then(...)`，没有恢复 rejected 链。注入首次状态写失败，再调用一次 save，实际数据库调用次数仍是 1；catch 中保存 halted 等后续状态也可能无法执行。

**修复合同**：后续持久化队列可以处理新的写入，同时保留首个错误并停止不安全执行。不能简单吞掉错误后继续工具操作。任务终态与可恢复现场应有独立的兜底保存路径。

## 3. 已有机制与仍需补齐的合同

下表是机制覆盖核对，不把“UI 没入口”误当成“SDK 没执行”，也不把“SDK 有功能”直接视为 Zelos 已接入。

| 机制 | 本轮判断 | 下一步合同/限制 |
| --- | --- | --- |
| Agent 主循环、工具后继续 | 已使用 AgentSession，等待 prompt 完成 | 继续保留 SDK 循环，勿根据单个 agent_end 提前结束业务 |
| agent_end 与 agent_settled | SDK 包含重试、压缩、队列、before_settle 后续阶段；Zelos 也观察 settled | 当前主要问题是宿主 outcome 判定，不是完全漏掉 settled |
| 工具参数准备与校验 | Pi 原生 prepareArguments/schema/strict null 处理被保留，测试通过 | 包装器不能丢元数据，不能把未校验流式参数当成可执行参数 |
| 串并行调度 | 原生调度合同通过；本机串行 | 云端共享状态竞态见 P0-A |
| 工具失败与终止 | Pi 通过抛错或工具后钩子形成 isError；整批所有结果要求 terminate 才终止 | 返回文本“失败”不等于框架错误；terminate 不是通用停止按钮 |
| 工具实时更新 | Pi 更新是结果快照；应用有限流/体积限制 | UI 应按 call ID 替换快照而非盲目拼接；结束后迟到更新不应覆盖最终结果 |
| 原生 read/write/edit/shell/search | 原生实现、截断、图片、diff、取消与版本保护均有测试 | read 取头部而非默认尾部；shell 大输出才有独立完整日志等语义，不能混用 |
| 本机权限、目录、版本 | 授权目录、拒绝路径逃逸、写前版本检查和撤销有测试 | 仍按设备与工作空间判断，禁止失败时转为云端同名路径 |
| 中断/取消 | SDK abort，加远端取消及 EXECUTION_UNCERTAIN；本机回执有效 | 取消不能被解释为副作用已回滚；迟到结果要有核对路径 |
| 断线重连 | 同一活跃调用重发相同 ID，由本机持久回执回复；已有测试 | 跨服务重启是不同范围，不能等同于当前连接重试 |
| 跨运行恢复 | 原生会话 open，重新注入步骤和回执 | 新 runId、模型新 toolCallId 不命中原设备调用去重；应按旧调用查询/核对，而非仅用提示要求模型别重复 |
| 执行回执 | 本机已有持久化与未知状态；云端包装有缺陷 | P0-B；回执需覆盖副作用后任何持久化失败 |
| 自动重试 | 使用 SDK 退避，provider retries=0 避免多层放大，重试测试通过 | 非幂等工具不因模型/网络重试自动重做；UI 要区分尝试与最终答复 |
| 自动压缩 | SDK 原生摘要及恢复，使用量计入宿主；测试通过 | 手动压缩、摘要可见、取消入口与失败原因展示仍待完善 |
| 正式历史与模型上下文 | SDK SessionManager projection、context_edit、compaction 管理模型可见内容 | 业务 DB 消息、events 和 JSONL 不是一个事务；需要稳定 entryId 映射及启动/重连核对 |
| 中间尝试保留与排除 | Pi 将失败尝试保留在原始历史，用 context_edit 从模型投影排除 | 前端不能靠文字拼接重建等价上下文；导出需说明是审计历史还是模型当前上下文 |
| 消息持久化 | 正常路径有 DB 与原生会话双份记录 | 首条助手前 JSONL 差异；assistant 记录与 event 分开提交；缺少崩溃点一致性测试 |
| 输入队列 | steer/followUp、数量限制、交付标识已有 | P1-A；增加撤回/编辑/图片输入时要保证提交和消费状态一致 |
| 消息与工具 UI | 存在文字流、工具进度、差异、成果栏 | 有序 text/thinking/toolcall 内容块、参数生成阶段、最终覆盖、原生 entry 关联仍缺失 |
| 模型切换与恢复 | 每次 run 使用当前用户模型配置，原生协议转换仍在 | 会覆盖历史会话模型选择；应记录每次运行的模型/能力快照并让用户知情 |
| thinking 能力 | SDK 可查询可用级别；宿主枚举只到 high | 不应静态宣称每个模型都支持 xhigh/max；按实际模型映射 |
| 非视觉模型接收工具图片 | 已安装 pi-ai 的 transformMessages 会降级为文字占位，与下载源码一致 | 不能把本机 read 返回图片误报成一定会导致纯文本模型报错；界面仍需明确未做视觉判断 |
| 使用量、预算、成本 | 实际 token、缓存 token、压缩消耗已统计；2026-09-30 取消累计 token、轮数与工具调用上限 | token 在调用结束后结算；价格全为零不是实际免费；后续细分原生工具 usage/预热费用 |
| CacheWarmer | SDK 已创建，模型元数据尚不足以保证生效 | 不把“没手写预热代码”算成未接入；有真实元数据后再开放开关与成本 |
| AGENTS/项目上下文 | `getAgentsFiles()` 仍为空 | 由本机执行器受控读取祖先/项目规范，限定授权范围，记录来源、版本与下一轮生效规则 |
| Skills/模板 | 本机技能快照、input 和 before_agent_start 钩子已有 | prompt 模板为空，资源 loader reload/extendResources 为空实现；不能当作完整动态资源体系 |
| 扩展启动/关闭 | 主 Agent 未 bindExtensions；dispose 不等于发送 session_shutdown | 现有手工技能钩子可用；开放通用扩展前，补 startup/resource discovery/error/shutdown/UI 适配。MCP runner 已显式处理启动和关闭，不应误判它也缺失 |
| 扩展权限边界 | Pi 扩展可运行宿主 Node 代码，工具替换/UI 也由宿主绑定 | 云端循环不能直接执行任意本机扩展；可信内置扩展与本机能力应分清。用户文件中的代码不应自动获得云端权限 |
| 动态工具/只读计划 | 原生 setActiveTools、工具变更提示等存在 | 当前每次 run 固定工具，缺乏运行中安全切换协议；用提示说“不要写”不等于只读权限 |
| 分支/编辑/重新生成 | 已使用原生分支，重复文字按次序匹配已有处理 | 仍主要按文本映射业务消息到原生条目；应使用稳定 entryId，覆盖压缩/技能展开/附件变换 |
| 会话替换/导入导出 | SDK Runtime/SessionManager 支持，当前产品部分接入 | 换会话必须重绑监听器、扩展上下文、cwd/工具权限；不要沿用已失效的 ctx |
| 用户终端、文件检查点 | SDK bash 记录和示例 git-checkpoint 可参考 | 必须通过本机执行器；对话分支不等于文件回滚；现有工作区不能直接套示例自动 stash |
| MCP | 现有发现/schema/调用、权限、本机 stdio、清理机制已接入 | 不是所有 Pi 扩展或所有 MCP 协议能力的总开关；本轮不重做第三方互联模块 |
| 实验 harness/子 Agent | 示例与 experimental 目录有参考实现 | 属于另行设计，不是主循环缺失；先补正确性再考虑引入 |

## 4. 推荐实施顺序

1. **工具执行和完成协议**：P0-A/P0-B/P0-C。把已复现问题改成正式回归测试，修复前应失败、修复后通过。
2. **持久化与恢复协议**：输入先持久化再投递；修复保存链；关联 native entry、业务消息、调用回执；补首次响应前和执行后落盘前的崩溃测试；旧调用恢复不自动生成新副作用。
3. **统一事件与展示**：稳定 ID、有序内容块、流式参数、执行结果、尝试/压缩/等待状态；刷新和 SSE 重连后重建一致画面，再调整动画。
4. **项目上下文与用户控制**：AGENTS 来源快照、手动压缩、队列撤回、会话模型选择和能力驱动的 thinking。
5. **扩展与高级会话**：启动/关闭/UI 绑定、资源刷新、动态工具、完整树与导出；最后评估检查点、用户终端、子 Agent。

每步均保留“云端负责 Agent 循环，本机负责获授权工具执行”的边界。无需重写 Pi 循环，也无需因为 TUI 有某个终端组件就把它移植进 Vue。

## 5. 核查入口

- Zelos：`apps/server/src/agent.ts`、`agent-execution.ts`、`tasks.ts`、`device-execution.ts`、`local-agent-tools.ts`、`executor/local.ts`、`executor/worker.ts`、`workspaces.ts`、`conversation-branches.ts`、`model-runtime.ts`、`local-skills.ts`、`usage.ts`、`mcp-runner.mjs`。
- Pi：`packages/agent/src/agent-loop.ts` 的工具准备/校验/调度/提交；coding-agent 的 `core/sdk.ts`、`agent-session.ts`、`session-manager.ts`、`extensions/runner.ts`、`resource-loader.ts`、`model-runtime.ts`；pi-ai 的 `api/transform-messages.ts` 与 OpenAI 适配器。
- TUI：`modes/interactive/interactive-mode.ts`、`components/assistant-message.ts`、`tool-execution.ts`、`footer.ts`，以及 SDK 文档和示例。第一轮入口清单继续有效，但 API/行为以实际安装包复核。
- 发布包源码：`apps/server/node_modules/@earendil-works/pi-coding-agent/dist/**/*.js.map`；其内部实际解析的 pi-agent-core 与 pi-ai source map。哈希清单已落盘，避免把文件行号或版本标签当成充分证据。
