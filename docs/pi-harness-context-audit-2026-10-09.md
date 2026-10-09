**Zelos 与 PI 官方 harness 的模块审查：上下文、会话和恢复链路**

审查及整改日期：2026-10-09。审查对象是当前工作区，包括尚未提交的修改。用户随后授权修复全部问题，F01–F36 的代码整改、B01–B04 的恢复补强及 R01–R03 的专项处理已落实。末尾“整改记录与验证”是当前状态；此前各轮审查保留为问题定位记录。测试采用隔离数据库、真实 PI SDK、真实插件 worker 和可控供应商，未改写用户的运行数据库。

整改前，原生 AgentSession、SessionManager、压缩、重试、分支、MCP 和 Codemode 已经接入，但宿主的配置、队列、数据库、展示和云端状态在若干交界处改变了原生语义。初次审查列出 F01–F19；追加第 1–2 轮新增 F20–F25；追加第 3–5 轮新增 F26–F32；追加第 6–8 轮新增 F33–F36，收窄 F12 的图片类型范围，并补充 F21 的无模型命令入口。共 36 组差异、4 类原生 SDK 边界和 3 项专项风险。部分是同一根因的不同表现，不应把数量当成独立故障数，也不能把这些编号等同于全部第三方插件和供应商组合的通过率。

之前“聊天全链路已对照”的表述范围过大。已有回归和真实长会话副本验证仍有效，但不能覆盖全部配置组合、扩展消息种类、分支和崩溃窗口。尤其是“真实副本手动压缩后能够回复”，不能替代“原云端助手自动恢复并完成原任务”的验收。

**基线和证据口径**

用户提供的参考源码为 C:/Users/zhouh/Desktop/参考源码/pi-main，包版本 1.0.0；本项目实际安装 @earendil-works/pi-coding-agent 1.0.2。以安装包为运行基线，以安装包 source map 中的 sourcesContent 校验本地参考源码。

本次比较到 244 个对应源码文件，忽略换行差异后 229 个一致、15 个不同、没有缺失。SessionManager、compaction、branch-summarization、SettingsManager 和 SDK 创建入口一致。AgentSession 和 TUI interactive-mode 的差异集中在工具渲染器接入，未改变本文引用的上下文主流程。其他差异涉及模型配置、供应商组合、MCP 和扩展渲染接口。因此不能仅凭参考目录标记 1.0.0，就再次要求升级当前已安装的 1.0.2。

下文“官方”函数名对应参考源码 packages/coding-agent/src 下的模块，并已按上述方法核对安装包。工具渲染器的判断直接使用安装的 1.0.2 实现。项目文件链接指向当前源码；行号随后续修改可能变化。

原有 [接口清单脚本](../scripts/audit-pi-harness-inventory.mjs)覆盖 18 组声明、41 个扩展事件、24 条内置命令和 4 个内置扩展；示例目录有 80 个条目。这些是检查入口，不是通过率。[coverage 脚本](../scripts/audit-pi-harness-coverage.mjs)已重新关联当前实现、测试路径及源码 SHA-256，清除已实现接口上的陈旧 missing/partial 标记，并保留桌面产品边界。行为验收单独记录。历史实现见 [harness 落实记录](../web/docs/PI-HARNESS-IMPLEMENTATION.md)。

**先区分五种状态**

| 状态 | 正确职责 | 当前需要防止的混用 |
| --- | --- | --- |
| 原生 JSONL 历史 | 保存原始条目、分支、压缩、context_edit、用量和关联元数据 | 保留历史不代表每条历史仍发送给模型 |
| SDK 有效上下文投影 | 根据选中叶子、摘要和 context_edit 生成模型可见内容 | 不能用原始 getBranch 代替有效投影来解释“模型当前记住什么” |
| 最终模型请求 | 投影加本轮扩展修改、实时宿主补充、模型协议转换 | 不能只统计投影，忽略后来追加的状态 |
| 桌面消息流 | 保留可查看历史、流式状态、工具及恢复信息 | 已被替换的失败片段不能继续混入“最终回复” |
| 宿主业务状态 | 输入 outbox、权限、操作回执、任务目标、云端工作记录 | 分支切换不能无条件携带旧分支意图；压缩不能抹掉已发生的副作用 |

当前关键流程是：配置与资源准备 → 输入钩子/命令展开 → SDK 原生消息与会话投影 → SDK 容量判断/压缩 → 扩展上下文修改与宿主请求补充 → provider 请求 → SDK 条目持久化和宿主展示/用量投影。这里列的是关键阶段，SDK 在不同入口还会做额外的前置检查和事件回调。

最需要统一的是“实际生效配置”和“本次有效上下文”，而不是再增加一套 agent loop。运行时、手动维护、界面用量和诊断应从同一个会话状态派生。

**逐模块核对**

以下是整改前的逐模块定位矩阵，当前落实结果见文末。“主路径接入”仅表示源码未发现该模块整体缺失，不表示所有供应商、插件或极端输入已经通过实测。

| 模块 | 官方机制与项目对应 | 本次结论 |
| --- | --- | --- |
| 01 SDK 版本与内部接口 | 安装包、锁文件、verify-pi、构建门禁 | 基线可确认；旧覆盖索引需标明历史属性，见 R03 |
| 02 主循环、工具顺序、settle | AgentSession 与 agent.ts/agent-execution.ts | 主路径接入；压缩归类、回调等待及调用身份有缺口，见 F09/F20/F26/F32 |
| 03 普通输入、命令、技能展开 | prompt、input、_expandSkillCommand；本地技能适配 | 云端排队 /skill 失效，见 F05；不调用模型的插件命令仍依赖模型配置，见 F21 |
| 04 steer/followUp/nextTurn | SDK 内存队列与 SQL outbox、消费回执 | 普通消息具备持久投递；扩展编辑/撤回有断点，见 F06 |
| 05 系统提示、AGENTS、资源上下文 | buildSystemPromptSections、ResourceLoader | 云端技能重复；工具提示规则未进入默认提示，见 F04/F17 |
| 06 模型容量和选择 | ModelRuntime、物理路由模型、发现结果和官方目录 | 主路径接入；选择重入、范围解析及空闲同步有差异，见 F26/F33/F35；图片能力更新见 F16。未知上下文 1M 保留，容量边界见 B04 |
| 07 配置合并与即时生效 | SettingsManager、模型/个人/项目设置、reload | 手动入口、运行开关、资源重载和空闲选择不一致，见 F01–F03/F35 |
| 08 会话树与有效投影 | buildSessionProjection、context_edit、摘要保留区 | 模型主路径使用原生投影；桌面语义见 F11 |
| 09 上下文统计与发送前检查 | getContextUsage、estimateProjectedContextTokens | 追加内容、unknown 语义和分类口径未统一，见 F07/F08 |
| 10 自动阈值/超限恢复 | _compactBeforeNextAssistantResponse、_checkCompaction、_runAutoCompaction | 原生能力接入；失败/截断状态未完整投影，见 F09/F10、B02 |
| 11 手动压缩与维护事务 | compact、暂存文件、原子替换和启动协调 | 事务保护应保留；入口配置、插件环境及同名模型并发切换有差异，见 F01/F13/F36 |
| 12 摘要请求容量 | 官方摘要流与 streamSummary | 输出容量已有补救；摘要输入过大缺少继续缩减方案，见 B01 |
| 13 摘要内容与文件操作 | 历史摘要、turn-prefix、文件清单 | 标准 read/write/edit 可识别；业务工具文件来源不完整，见 F18 |
| 14 分支摘要、fork、tree、resume | navigateTree、branch summaries、桌面分支视图 | 导航依赖、分支投影、附件与实时界面切换有缺口，见 F21/F22/F23/F31；另见 B03/F10/R01 |
| 15 JSONL、SQL 恢复和崩溃窗口 | 原生持久化、NativeTranscript、用量账本 | 帧/工具恢复存在，正式回复行未补齐，见 F25；图片及损坏尾行处理见 F12/R02 |
| 16 历史展示、导入导出、会话标题 | 原生导出、navigationPresentation、tasks | 有效贡献、标题同步和分支后的长正文不一致，见 F11/F15/F22 |
| 17 图片和附件 | SDK 模型归一化、宿主附件搬运和图像解码 | 提前固定转换、图片展示恢复和导入后重放有缺口，见 F12/F16/F23 |
| 18 供应商、认证、虚拟模型 | ModelRegistry、宿主账号代理、路由及分类/生图 | 主路径接入；插件生图结果保存的失败语义有缺口，见 F34；账号隔离是必要适配，不能退回共享宿主密钥 |
| 19 标准/业务/扩展工具 | prepareArguments、prepareLoadout、调度、结果持久化 | 提示、文件来源、准备钩子、回执身份及结果保存需衔接，见 F17/F18/F28/F32/F34 |
| 20 扩展 API、事件和会话操作 | worker/bridge、原生事件、只读 SessionManager 镜像 | 队列、维护、异步契约、脱敏回写及选择事件存在差异，见 F06/F13/F20/F26/F29/F35 |
| 21 扩展渲染和桌面交互 | 1.0.2 registerToolRenderer、portable UI | 渲染优先级、重载补全与会话级 UI 状态有差异，见 F14/F27/F30；终端组件属平台边界 |
| 22 MCP | 官方扩展、动态注册、暴露策略、资源、OAuth、进度与取消 | 动态注册的服务名与资源适配不一致，见 F24；宿主负责执行端和授权是合理差异 |
| 23 Codemode 和工具搜索 | 官方沙箱、脚本、嵌套调用、tool-search | 主路径接入；输出落盘和权限是宿主必要补充 |
| 24 包、技能、提示模板与重载 | 包过滤/继承、快照、resources_discover | 发现能力存在；发现成功不代表运行参数已重载，见 F03/F04/F05 |
| 25 热会话、生命周期、缓存预热 | AgentSessions、原生 cache warmer | 预热用量会触发文件哈希失效，见 F19；UI 改模型后空闲会话仍持旧选择，见 F35 |
| 26 计价与诊断 | 原生 usage 条目、逐次摘要用量、幂等账本 | 主路径接入；分类用量不能当作 provider 实测明细，见 F08 |
| 27 云端助手、记忆和任务回执 | coordinator、工作记录、checkpoint、持久事件 | 是 TUI 之外的产品能力；上下文注入和分支意图需处理，见 F07/R01 |
| 28 长会话成本和验收体系 | JSONL 解析、全树、SQL 事件、worker 镜像、差分测试 | 多个全量处理点需专项验证，见 R02/R03；不能以接口计数代替行为验收 |

**追加两轮复核记录**

两轮使用不同的检查方向；均为静态源码与测试内容审查，没有运行测试、调用模型、修改运行代码或重启服务。原有 F01–F19 保留未关闭状态；对具体影响依赖插件或时序的条目，仍需按下文矩阵验证，不能因再读两遍就改成“实测复现”。

第一轮从官方入口、返回语义和状态转换反查宿主消费者：

| 检查链 | 核对重点 | 复核结果 |
| --- | --- | --- |
| prompt → input → 技能/模板展开 → 队列 | 初始、steer、followUp、nextTurn 的消费与修改 | F04–F06 保留；普通重生成先用条目 ID，文字匹配仅为旧会话回退 |
| SettingsManager → reload → 模型选择 → prepareRequest | 实际配置、物理模型、提示及后置上下文 | F01–F03/F07/F08/F17 保留；不把资源刷新等同于配置刷新 |
| 自动检查 → 压缩/摘要 → 重试 → settle | stop/error/length/取消；事件是否一定成对 | F09/F10/B01–B04 保留；补入 F10 的仅有结束事件情形 |
| 扩展边界 → worker → ctx.compact → idle | void 发起、完成回调、事件等待是否互相依赖 | 新增 F20，存在静态可定位的循环等待路径 |
| tree/fork → 维护或新任务 → 投影 | 无摘要是否依赖模型；两个 fork 入口是否等价 | 新增 F21/F22；插件入口已有投影重建，普通 UI 入口仍用简化复制 |
| 工具/prepareArguments/Codemode/user_bash | 原生调度、嵌套结果、直接命令及排除上下文 | 未新增可定位缺口；F17/F18 仍需修复；未发现直接 bash 的双重钩子调用 |
| MCP 注册 → 目录 → 资源访问与执行端 | 动态服务名、刷新后的共享对象、权限路由 | 新增 F24；排除“刷新只改目录、不更新资源列表”的疑点 |
| 扩展渲染 → 热租约 → 释放 | 优先级、流包装、缓存预热的受信任写入 | F14/F19 保留；普通执行释放时恢复流包装，不存在每轮必然叠加 |

第二轮从最终请求和持久化产物反查写入、恢复及用户操作：

| 检查链 | 核对重点 | 复核结果 |
| --- | --- | --- |
| SQL 用户消息 → 原生条目 → fork → 再次生成 | 长正文、重复输入、关联 ID、历史工具/思考 | F22 不只是外观差异，分支内截短的 SQL 正文可能成为后续请求 |
| JSONL 导入 → 图片落盘 → 附件事件 → 编辑/重生成 | 可显示的 files 是否也能作为 fileIds 再次投递 | 新增 F23；继续原分支保留图片的已有测试不覆盖此路径 |
| 原生 assistant 提交 → 帧 → SQL 消息 → 崩溃恢复 | 显示、搜索、重生成是否同时恢复 | 新增 F25；现有恢复只补用户行、帧、工具和关联，未补缺失正式回复行 |
| final frame → 图片成果 → presentation → 刷新 | 图片内容存在是否等于展示资产完整 | F12 保留，与 F25 的文字消息行恢复分别验收 |
| usage 原生条目 → live/recover 账本 → 导入/分支 | 所属任务、稳定计费 ID、原日期/费率 | 未发现所查路径重复计费；已有 owner/task 与条目 ID 幂等保护 |
| outbox → 原生消费凭据 → 停止/继续 → 新执行状态 | 撤回、延迟输入、压缩后凭据、旧失败标志 | F06 保留；新 AgentExecution 不会原样继承 contextRecoveryFailed |
| 导出/备份 → 文件校验 → 恢复 → 维护协调 | 原文保留、恢复任务状态、待处理事务与副作用 | 原生导出没有 F22 的 32000 字符截短；不把备份恢复当作自动重放工具的授权；尾行问题仍属 R02 |
| 恢复/分支视图 → 前端动作 → 搜索与复制 | frames、messages、有效上下文是否同一语义 | F10/F11/F22/F25 保留；“页面能看到”不能单独证明恢复完成 |

复核中排除或收窄的结论，避免后续按错误判断整改：

- 不能把所有重新生成都说成按文字寻找历史；当前优先 message_link/input_delivered 原生 ID，旧数据才回退到顺序文字匹配。F22 指的是分支投影与后续请求内容损失。
- 不能把 F21 泛化为“没有 API key 就完全不能切树”；已确认的是当前默认供应商与旧会话模型 ID 混配，并在纯导航前强制验证模型的路径。
- 不能将 F25 的修复做成“把每条 assistant 都插入正式消息表”；工具调用中间轮、失败尝试和纯思考有不同展示语义。这里要求恢复正常生成路径本应落库的回复。
- 官方 reload 对移除的默认工具保留已激活集合有明确设计；不能把该行为本身算成宿主缺陷。
- 普通流包装释放、MCP 共享数组刷新、恢复计费去重、新运行失败标志重置均有对应实现；没有为这些疑点新增编号。

**追加第 3–5 轮：重入、状态归属与官方示例交叉审查**

这三轮继续使用实际安装的 1.0.2 和本地官方源码，不使用旧覆盖表中的 missing/partial 作为现状结论。本次只追加审查文档；没有变更业务代码、启动夹具、访问运行数据库或调用真实模型。以下均是源码推导与测试内容检查。

| 轮次 | 检查方向 | 实际追踪范围 | 结果 |
| --- | --- | --- | --- |
| 第 3 轮 | 回调重入及异常传播 | setModel → model_select → setThinkingLevel；worker effects；prepareRequest；prepareLoadout/prepareArguments；停止、恢复和待处理输入 | 新增 F26/F28；F20 有直接对应的官方示例；正常停止后清除 stop_requested_at 的实现已确认 |
| 第 4 轮 | 同一状态的读写者及身份 | 图片能力与模型选择；脱敏副本与执行原文；工具回执 ID；热会话与 UI 的生命周期；reload 前后 editor identity | 新增 F27/F29/F30/F32；模型切换图片问题归入 F16，没有重复计数 |
| 第 5 轮 | 官方应用及示例反向核对 | TUI reload/树导航/状态清理；trigger-compact、rpc-demo、status-line、github-issue-autocomplete；本项目事件契约、准备钩子与恢复测试 | 新增 F31；确认现有测试多覆盖单次调用或透明复制，遗漏重入、真实脱敏、下一执行与运行中切树组合 |

更具体的对照证据：

| 官方参照 | 约定或行为 | 项目中需要检查的最终消费者 |
| --- | --- | --- |
| examples/extensions/trigger-compact.ts | turn_end 内直接 ctx.compact，通过完成回调通知；不等待当前边界里的压缩 | worker.effects 和 SDK waitForIdle，见 F20 |
| core/agent-session.ts 的 setModel/setThinkingLevel | 模型选择会等待 model_select；思考程度设置是同步状态修改并发出通知 | 共用 selectionTransaction 的嵌套 setter，见 F26 |
| interactive-mode.handleReloadCommand 与 github-issue-autocomplete.ts | 重载前清旧 UI；新 session_start 注册补全包装；随后保留并重建补全链 | ExtensionHost.bind 是否在新包装注册后丢弃它，见 F27 |
| core/agent-session._applyToolLoadout | 只运行最终工具定义的钩子；钩子异常单独上报；合并准备结果 | 远程钩子缓存、覆盖优先级、请求边界异常传播，见 F28 |
| core/extensions/runner.emitContext/emitToolCall | 不修改内容的钩子不应隐式重写传入内容 | 脱敏副本是否直接覆盖原文和工具参数，见 F29 |
| rpc-demo.ts、status-line.ts、widget-placement.ts | 状态/文字组件属于会话；明确更新或清空，结束单轮不等于清空 | extension-events/extension-presentation 的 runId 过滤，见 F30 |
| interactive-mode 的 commandContextActions.navigateTree | 成功后立即清理并重建当前分支展示 | extension_session_action 在 SSE 中是否切换完整视图，见 F31 |
| PI agent-loop 与 OpenAI/Google 协议适配 | 调用 ID 关联某次工具请求与结果；适配器不承诺全会话永不复用 | task 范围的回执键和工具卡片身份，见 F32 |

本轮排除与修复约束：

- SDK isCompacting 已包含 branch summary；不能误报成运行中分支摘要必然绕过摘要流包装。
- Tasks.continue 和 resume 均有清理 stop_requested_at 的实现；没有新增“停止一次后永远无法启动”的结论。
- 队列编辑接口当前只允许修改正文/模式，不支持替换附件；不能用不存在的“队列中把图片 A 改成 B”路径证明草稿取到旧附件。
- 云端 input 目录有只读挂载及宿主写入拦截；本地 import_file 使用 wx 并校验已有文件哈希。不能把“准备附件”直接等同于覆盖可编辑成果。共享目录的并发读写仍可纳入 R02 压力验证，但本轮不新增已确认的数据覆盖故障。
- 官方各 loadout 钩子本来就接收同一份基础 loadout，不是逐个把前一个钩子的描述变化传给下一个；F28 不要求改成不同于官方的逐钩子变异语义。
- 保留模型选择事务的并发保护、工具副作用回执、账号凭据隔离、附件解码保护；问题在重入、身份和投影，不能以删除保护来“对齐”。

**追加第 6–8 轮：选择一致性、结果落盘与反证检查**

这三轮仍是静态审查：阅读当前项目、安装版 SDK、官方 TUI 和现有测试；没有运行测试、打开运行数据库、调用模型或修改业务代码。新编号只给能够定位具体执行路径的差异，不把疑点数量当成审查成果。

| 轮次 | 检查方向 | 实际追踪范围 | 结果 |
| --- | --- | --- | --- |
| 第 6 轮 | 配置到实际会话状态 | enabledModels → scopedModels → 模型目录；界面选择 → SQL → 空闲 SDK → 下一租约；原生选择事件 | 新增 F33/F35；下一轮重建会采用新配置，缺口是空闲状态及选择通知，不能误报成所有后续请求仍用旧模型 |
| 第 7 轮 | 已完成请求到持久结果 | 插件模型请求 → 用量 → 多张图片 → 操作回执；维护解析模型 → 事务锁 → 摘要请求；纯命令的前置检查 | 新增 F34/F36；补充 F21。相同模型 ID、不同供应商的并发窗口不能由 JSONL 哈希独自检测 |
| 第 8 轮 | 官方契约及反例 | 安装版 AssistantMessage/StopReason、官方模型范围解析与 prompt 顺序、Codemode 实际超时、工具默认设置、凭据和恢复测试 | 收窄 F12；排除普通助手纯图片误判、Codemode 五分钟任务上限等过宽判断；明确新验收遗漏 |

此次交叉核对的官方入口包括 core/model-resolver.resolveModelScopeFromModels、AgentSession.prompt/setModel/setThinkingLevel，以及 interactive-mode 的模型/思考选择处理。前两类已直接复核安装的 1.0.2 编译产物；图片类型以安装的 pi-ai 声明为准。

反证和边界记录：

- 安装版普通 AssistantMessage.content 只有 text/thinking/toolCall；图片可以来自 toolResult、custom 消息和独立 image 模型结果。不能以“普通助手纯图片无文字”构造当前标准 SDK 的完成判断缺陷。F12 改为有实际类型依据的可见 custom 图片资产恢复；宽松导入的非标准 assistant 图片应另作兼容性样本。
- Codemode 底层 runtime 的默认超时为 300000 ms，但官方 coding-agent 扩展实际调用传入 timeoutMs ?? Infinity；宿主也移除了请求自行带入的时限。不能据底层常量断言当前脚本执行有五分钟任务预算。
- defaultTools 的增减形式由 SettingsManager 解析，宿主也有 noTools=builtin 后的默认激活适配；官方 reload 保留已激活工具是明确行为。此次没有把它新增为配置缺陷。
- 运行时凭据集合有随模型选择更新的路径；Vertex worker 不走该持久复用分支，不能仅凭 credential 文件的 wx 标记推断第二次必然失败。
- 普通原生输入有消费凭据，用量有稳定 ID 去重；正常回调期间 isStreaming 也覆盖 agent run。不能把所有恢复、插件 sendUserMessage 或任何重复输入都归为重放/死锁，须保留 F20/F26 的具体触发链。
- 归档 stopReason 白名单与 SDK 的 deferred 类型有差异，但主 TUI 是否支持完整延迟响应流程、宿主是否存在可达请求入口尚不足以证明产品故障；本轮不新增“必须自动轮询 deferred”的整改项。pending 也不能仅因存在于流式类型中就无条件接受为已完成历史。

**源码可定位的差异及整改标准**

F01 · 手动压缩的可用性判断没有使用真正生效的压缩设置。优先级 P1。

- 官方 compact 调用 settingsManager.getCompactionSettings(model)，包含按模型覆盖的 keepRecentTokens/reserveTokens。
- [agent-context-native.ts](../server/src/agent-context-native.ts) 的 readNativeContext 只接收窗口，再用 contextSettings(window) 调用 prepareCompaction；[agent-context.ts](../server/src/agent-context.ts) 的查询及 start 据此允许或拒绝维护。真正执行维护时才合并 harness 与会话设置。
- 触发条件：配置自定义保留长度或 modelOverrides。入口可能显示“无需整理”，而按真实设置其实可以整理；也可能入口允许，实际 SDK 无可压缩区。
- 整改：构造一次按实际模型解析的有效配置供查询、提交校验和执行共用。验收须覆盖较小/较大 keepRecent、逐模型覆盖、切换物理模型，不能只测默认值。

F02 · 自动压缩开关只更新账号设置，没有更新正在运行的会话。优先级 P1。

- 官方 setAutoCompactionEnabled 直接改变当前 SettingsManager。
- [AgentContextPanel.vue](../web/src/components/AgentContextPanel.vue) 运行时允许操作开关；[api.ts](../server/src/api.ts) 的 PATCH settings 只更新 users.settings；[agent.ts](../server/src/agent.ts) 在运行开始读取 policy 并创建内存设置，当前没有调用 setAutoCompactionEnabled 的同步路径。
- 结果：界面显示关闭/开启，长任务仍按此前设置执行。重试次数等运行偏好也应一起核对生效时点。
- 整改：在会话安全边界更新有效设置并确认生效；已开始的摘要应有明确收尾语义。验收包括生成中、工具中、压缩中切换，不把“数据库已保存”当作“当前会话已应用”。

F03 · /reload 更新资源，却没有把新运行参数交给当前 SDK。优先级 P1。

- [agent.ts](../server/src/agent.ts) 的 loader.prepareReload/reload 重新读取 resources，并替换 skills/prompts/扩展；没有重新计算 harnessSettings，也没有重建对应的 SettingsManager 配置。
- 官方 AgentSession.reload 会调用 SettingsManager.reload；本项目传入的是 SettingsManager.inMemory，它重读的不是工作空间配置文件。
- 影响：文件中已更改的压缩保留、图像策略或连接参数可能仍用旧值。部分工具刷新已有独立实现，不能据此假设所有参数均刷新。
- 整改：资源快照与有效配置在同一次重载中提交，需要重建的 provider/连接同步更新，失败回滚。验收既检查诊断值，也检查实际请求与压缩切点。新执行租约的配置签名已包含合并配置；问题重点是当前租约里的重载。

F04 · 云端技能目录进入系统提示两次，而且路径口径不同。优先级 P1。

- [agent.ts](../server/src/agent.ts) 同时通过 getSkills 返回 nativeSkills，又在云端 getAppendSystemPrompt 手工 formatSkillsForPrompt；后者将路径改成相对 root。
- 官方 buildSystemPromptSections 在 read/bash 激活且 skills 非空时还会自动生成 skills 段。因此云端默认工具配置下既有相对目录，又有宿主绝对路径目录。
- 影响：重复占用上下文，模型同时看到两种路径；宿主路径不一定能在云端容器中读取。SDK 的技能命令展开又确实需要宿主可读快照，不能直接全局替换路径。
- 整改：模型可见位置与宿主快照读取分别映射，只生成一份目录。验收抓取实际系统段，检查每个技能仅出现一次，read 与 /skill 均能访问正确内容。

F05 · 云端排队输入的内部标记阻断 /skill 展开。优先级 P1。

- [agent-inputs.ts](../server/src/agent-inputs.ts) 把文本变成“[补充指令 UUID] + 正文”，再调用 SDK steer/followUp/prompt。
- 官方 _expandSkillCommand 只识别以 /skill: 开头的文本。[workspace-resources.ts](../server/src/workspace-resources.ts) 对内部前缀的处理仅用于提示模板；[local-skills.ts](../server/src/local-skills.ts) 专门支持拆开这个前缀，但只在本地技能扩展路径使用。
- 影响：同一技能命令首次发送和作为云端补充输入的行为不同；插件 input 钩子也会收到用户没有输入的前缀，破坏按开头匹配的处理。
- 整改：将投递身份保留在已有元数据里，命令解析使用用户原文；统一初始、steer、followUp、恢复重投的顺序。已知扩展命令的忙时保护存在，不应把此问题误报成所有命令都绕过保护。

F06 · 扩展排队消息的编辑/撤回没有覆盖真正发送的内容和 nextTurn 内存队列。优先级 P1。

- [tasks.ts](../server/src/tasks.ts) 的 changeInput 修改 prompt/mode，但只为 assistant-instruction 同步 native.content；普通扩展 custom/user 消息仍可能发送旧 native.content。[AgentInputQueue.vue](../web/src/components/AgentInputQueue.vue) 对可见 pending 消息提供编辑/撤回。
- [agent-inputs.ts](../server/src/agent-inputs.ts) 使用 WeakMap<AgentSession, Set<key>> 记录已送入 nextTurn 的消息，没有记录版本。官方 clearQueue 仅清 steer/followUp，不清 _pendingNextTurnMessages；热租约保留这个内部队列。
- 可达路径：可见 nextTurn 被暂存 → 当前执行结束但尚无新输入 → 用户编辑或撤回数据库 outbox → 下一热租约 prompt 仍可能消费旧内存消息。运行中部分路径会拒绝编辑，但不能保护空闲时的这一窗口。
- 整改：在最终投递前只维护一个权威 outbox，或编辑后安全重建无法删除的原生暂存队列。支持的内容类型必须真正更新；不能编辑的类型不显示可编辑。验收覆盖热租约/重启、user/custom/hidden、版本冲突、撤回后发送新消息，断言 provider 实际收到的内容。

F07 · SDK 容量预判之后还有宿主追加内容，云端遗忘键列表可持续增长。优先级 P1。

- [agent-checkpoint.ts](../server/src/agent-checkpoint.ts) 经 context hook 添加隐藏状态；[agent.ts](../server/src/agent.ts) 的 streamFunction 在普通助手请求中又追加 assistants.work.context，摘要请求已排除后者。
- [assistant-work.ts](../server/src/assistant-work.ts) 的 context 查询全部 forgotten note_key 并序列化，没有分页或注入体积约束。checkpoint 有字符长度保护，但采用初始化窗口，且字符数不是 token 数。
- SDK 容量判断和界面投影主要基于持久会话；原生 provider 仍会尝试依据最终请求收紧输出，不能因此断言“完全没有容量保护”。问题是后加内容不在同一套预判/显示中，输入自身过大时单缩输出无效。
- 整改：给请求补充建立可计算、可诊断的输入占用；根据本次物理模型做发送前核对。遗忘约束应由权威存储和检索过滤保证，不能简单截掉旧遗忘键导致遗忘失效。验收包括大量记忆遗忘、长 checkpoint、工具 schema 增长、动态小窗口模型。

F08 · 上下文面板抹平了 SDK 的 unknown 状态，分类数值也不是服务实测。优先级 P2。

- 官方 getContextUsage 在压缩后且没有新有效 assistant usage 时返回 tokens:null、percent:null，避免拿压缩前回执冒充新结果。
- [agent-context-native.ts](../server/src/agent-context-native.ts) 自行构造 estimatedTokens/percent；[agent-context.ts](../server/src/agent-context.ts)、[context-usage.ts](../web/src/lib/context-usage.ts) 和面板会用估算回填空值并计算剩余容量。
- [context-breakdown.ts](../server/src/context-breakdown.ts) 按字符权重分配总量，合计对齐并不代表系统/工具/MCP/技能分别经过 provider 计量；F07 的后加状态也不完整在内。
- 整改：统一“有新回执、推算中、压缩后待更新”的状态，界面简洁呈现待更新，不新增用户此前要求删除的大段估算说明或卡片。分类只能表达近似构成，不宣称精确计费明细。验收包括压缩刚结束、首条消息、扩展 context_edit、切换模型。

F09 · 任何压缩未产出结果，都可能把已经完成的回答标为阻塞。优先级 P1。

- [agent.ts](../server/src/agent.ts) 在 compaction_end 无条件设置 contextRecoveryFailed = !event.result；只在后续正常 assistant message_end 时清除。[agent-execution.ts](../server/src/agent-execution.ts) 收尾时据此将任务标为 blocked。
- SDK/TUI 区分阈值维护、超限恢复、取消和扩展拦截。正常回复之后的阈值摘要失败，不等于刚才回答没有完成。
- 触发条件：成功回复后执行阈值压缩失败且没有新 assistant；或取消/扩展取消压缩。现有状态不足以区分这些情况。
- 整改：分开记录回复结果、上下文维护结果、是否阻止下一输入；真正无法继续的 overflow 才进入恢复阻塞。验收断言任务最终状态、已验证成果、待处理输入和用户提示，不只断言 compaction_end。

F10 · 恢复状态没有完整覆盖 length 截断和运行中插件分支摘要。优先级 P1。

- [agent-transcript.ts](../server/src/agent-transcript.ts) 的 failedMessageId 仅记录 stopReason:error；[agent-recovery.ts](../server/src/agent-recovery.ts) 依赖它关联被恢复的消息。[message-frames.ts](../web/src/lib/message-frames.ts) 和 [conversation-presentation.ts](../server/src/conversation-presentation.ts) 也仅为 error 设置 retryStatus。
- SDK _checkCompaction 可以将 length 消息通过 context_edit 移出有效上下文并压缩重试。因此模型已经恢复，桌面旧截断片段仍可能作为主回答的一部分保留，复制最终回复也可能混入它。
- 同一恢复契约还有另一处断点：运行中插件 navigateTree 使用默认 compaction 类型的 AgentRecovery，不采用摘要重试事件的 source；[extension-session-actions.ts](../server/src/extension-session-actions.ts) 完成导航时也没有对应 recovery.complete。分支摘要没有 compaction_end，可能留下错误类型或未完成状态。独立手动维护入口已专门创建 branch recovery 并完成它，不能混为一谈。
- 追加复核：官方 _checkCompaction 在“已经压缩重试一次、仍超限/截断”时会直接发 compaction_end，不再发新的 compaction_start。宿主只在 start 建立关联，end 又仅更新已有 compaction 状态，因此可能沿用上一轮恢复 ID/旧失败消息集合。验收不能假定每个 end 必有对应的新 start。
- 整改：根据原生条目/context_edit 和请求用途关联恢复过程；length、error 和取消分别处理，导航结束显式结算分支恢复。验收应检查实时流、刷新后视图、分支视图和复制文本四种结果。

F11 · 桌面历史保留完整，但缺少“哪些仍对模型有效”的明确映射。优先级 P2。

- 官方 TUI renderInitialMessages/rebuildChatFromMessages 使用 buildContextEntries。模型请求使用 buildSessionProjection。
- [conversation-presentation.ts](../server/src/conversation-presentation.ts) 的 navigationPresentation 遍历原始 getBranch；context_edit 本身被跳过，而其替换/省略效果没有成为展示元数据。
- 保留旧历史是合理桌面设计，不应照抄 TUI 而删除它。问题是被替换内容与当前有效内容缺少关联，恢复片段、复制及上下文解释可能不一致。
- 整改：保留原文审计视图，记录 entry 对当前模型上下文的贡献状态及替代关系。主回复聚合使用最终有效结果；明确区分“复制历史”与“复制本次回答”。验收包括扩展替换、省略、多次压缩和切换叶子。

F12 · 可见 custom 消息图片的导入、分支重建和崩溃恢复不完整。优先级 P1。

- [agent.ts](../server/src/agent.ts) 正常生成时先发最终 message_frame，再异步把图片保存成成果及 message_presentation。
- [agent-native-transcript.ts](../server/src/agent-native-transcript.ts) 仅以是否已有 final frame 判断消息是否需要修复，没有检查图片成果/展示是否齐全；最终帧已存而图片展示未存的窗口未被覆盖。
- [conversation-presentation.ts](../server/src/conversation-presentation.ts) 只给 user 图片产生占位，跳过 custom image block。[conversation-archive.ts](../server/src/conversation-archive.ts) 导入附件仅处理 user 图片。[harness-presentation.test.mjs](../server/test/harness-presentation.test.mjs) 已有可见 custom 图片的正常展示样本，但这不覆盖恢复窗口。
- 类型边界：安装版普通 AssistantMessage 不含 image block，不能把普通助手纯图片作为标准触发条件。宽松导入的非标准 assistant 媒体可单列兼容性要求；工具图片、独立 image 模型输出也须按各自资产路径检查，不能混称一个入口。
- 影响：原生 JSONL 仍保存图片，桌面却不显示，或长期保持待加载；不能把它表述为模型没返回图片，也不能宣称原始图片已丢失。
- 整改：按原生 entry/block 建立幂等图片资产及展示恢复，完整性检查覆盖成果和 presentation。验收强杀发生在 final frame 后、资产写入后、presentation 前三个位置，并检查可见 custom 图片导入和分支返回，尊重 display=false 的隐藏语义。

F13 · 手动维护创建的新插件环境与原会话不同。优先级 P2，环境差异已确认，具体插件影响待差分验证。

- 官方 TUI 手动 compact 使用当前 AgentSession 及其 ResourceLoader/扩展状态。
- [agent-context.ts](../server/src/agent-context.ts) 释放原热会话，创建 noTools:all、空资源的临时会话；[agent.ts](../server/src/agent.ts) 的 maintenanceExtensions 重新准备插件，读取 runtimeSettings，但没有把原资源元数据完整装入维护 ResourceLoader。
- 依赖闭包状态、ctx.getSystemPrompt、getAllTools、技能信息的 session_before_compact/session_before_tree 钩子，在自动与手动入口看到的环境不同。
- 限制维护期间执行副作用合理；原生 compaction 条目仍会捕获会话持久的系统/工具状态，不能误称“空工具把所有历史工具定义删了”。
- 整改：明确维护上下文契约，保留只读资源、工具元数据与应当延续的插件状态；操作能力仍受维护锁限制。使用有状态压缩钩子对比原生 TUI、自动压缩、手动压缩和分支维护。

F14 · 1.0.2 工具渲染器的组合顺序与官方相反。优先级 P2。

- 安装包 core/extensions/runner.js 的 resolveToolRenderers 从第一个 resolver 开始，next 指向下一个，最后使用 base。
- [plugin-presentation-worker.mjs](../server/src/plugin-presentation-worker.mjs) 从最后一个 resolver 开始向前调用；基础工具定义也在循环中被后加载者覆盖。
- 只有一个 renderer 时通常看不出问题；多个插件接管同一个工具时会选择不同展示或嵌套顺序。
- 整改：按安装版的组合及工具冲突规则解析；保留桌面的文字/声明式输出边界。验收用两个相互调用 next 的 resolver，加基础工具和 MCP 恢复工具。

F15 · 会话标题在数据库与原生 session_info 之间双向脱节。优先级 P2。

- [tasks.ts](../server/src/tasks.ts) 的重命名只更新 tasks.title；[plugin-bridge.ts](../server/src/plugin-bridge.ts) 的 pi.setSessionName 只调用原生 session.setSessionName。
- 当前 entry_appended 投影没有将 session_info 同步到侧边栏标题。原生导出再导入、插件读取名称、侧边栏可能显示不同名称。
- 整改：定义一个命名操作，持久化原生条目并投影数据库，支持崩溃后幂等恢复。归档状态仍是产品组织信息，无需强行加入原生标题。
- 验收：UI 改名、插件改名、刷新、导出再导入互相一致。

F16 · 图片在 SDK 选择模型并归一化之前，已被宿主过滤和固定转换。优先级 P1（图片被过滤）；仅格式质量差异为 P2。

- [agent-attachments.ts](../server/src/agent-attachments.ts) 预先调用 [vision.ts](../server/src/vision.ts)：通常缩至最大边 1568，白底扁平化并转 JPEG 88；关闭 autoResize 仅停止缩放，仍转 JPEG。
- 官方 prompt 在 before_agent_start 的模型选择之后，依据实际模型 inputLimits 处理图片。宿主提前损失的分辨率、透明度和无损细节不能由 SDK 恢复。
- 第 4 轮补充：attachmentPreparer 在创建时接收 vision 布尔值，[agent.ts](../server/src/agent.ts) 的 selectionChanged 虽然更新 modelConfig，后续 AgentInputs 仍使用捕获旧值的同一个 prepareAttachments。由 [session-model.ts](../server/src/session-model.ts) 按文本模型能力得到 vision=false 后，即使插件在同次执行切到视觉模型，随后排队的图片仍可能只作为文件路径提供；初始图片也在 before_agent_start 之前就已准备。SDK 后续无法恢复根本没有传入的 image block。
- 整改：宿主保留格式验证、文件大小和解码内存保护，让模型相关缩放/编码基于最终选择的模型，避免重复有损转换。特殊格式转换需明确处理。
- 验收：高分辨率截图、透明 PNG、GIF 首帧、禁用自动缩放、初始钩子切模型、同次执行从文本模型切到视觉模型再接收排队图片。显式禁用视觉与模型本身不支持视觉须分开；不能为修复动态能力而忽略用户设置。安全解码上限不是累计任务预算，不应一起删除。

F17 · 扩展工具 promptSnippet/promptGuidelines 已传递，却没有进入默认系统规则。优先级 P2。

- [plugin-worker.mjs](../server/src/plugin-worker.mjs) 和 [plugin-bridge.ts](../server/src/plugin-bridge.ts) 携带这些字段。
- [agent.ts](../server/src/agent.ts) 的 getSystemPrompt 始终返回用户 SYSTEM 或非空的 Zelos 默认提示。官方 buildSystemPromptSections 在 customPrompt 分支仅建立 preamble，自动 tools/rules 生成处于另一分支。
- 因此“字段桥接成功”不代表工具作者的使用指南生效。用户显式 SYSTEM 替换默认提示本来就是受支持行为；需要处理的是 Zelos 默认路径也无条件走 customPrompt 的后果。
- 整改：用结构化提示段维护 Zelos 默认身份与工具使用指南，避免重复 schema，也不重新加入 PI 产品说明。验收在模型实际请求中检查一个插件特有 guideline，不能只检查 catalog 包含字段。

F18 · 业务文件工具没有完整进入原生摘要的文件操作清单。优先级 P2。

- 官方 compaction/utils.ts 的 addFileOp 识别 read/write/edit 的 path，也处理 nestedCalls。
- Zelos 还提供 read_file、write_file、create_document、create_spreadsheet、create_presentation、publish_file 等以文件 ID/业务参数为主的工具。它们不会自动进入官方 read-files/modified-files 清单。
- 宿主 checkpoint、成果和回执提供了部分补偿，但不能把“列表可分页查询”当成“摘要已经带全文件状态”。这是桌面/云端业务工具适配需要补足的语义，不是 SDK 缺少原生文件记录。
- 整改：统一记录文件来源、稳定 ID、模型可访问路径与读写操作，在摘要钩子/后续查询中引用权威清单，避免拼回完整文件正文。
- 验收：压缩跨过文档创建与修改、多工具读写、嵌套 Codemode、文件改名后，模型仍能定位实际成果并识别未确认副作用。

F19 · 空闲缓存预热的正常写入会使热会话误判为外部变更。优先级 P2。

- [agent-sessions.ts](../server/src/agent-sessions.ts) release 时保存原生文件哈希；下次 acquire 发现不同则 drop 重建。usage listener 负责记账，但不更新被信任的文件版本。
- 官方 cache-warmer 在空闲预热完成后 appendUsage("cache_warm")。这属于同一个 SDK 会话的正常写入，也会改变文件哈希。
- 触发条件：启用 idle cache warming 且在两次租约间实际追加 usage。可能无谓销毁插件闭包、连接和热缓存；默认关闭预热的用户不会仅因该路径受影响。
- 整改：区分受信任的原生写入版本与外部修改，不取消外部变更检测。验收覆盖预热成功/失败记账、空闲插件消息及真正外部文件更改，检查会话身份是否应当复用。

F20 · 扩展 ctx.compact 的异步发起被 worker 改成等待完成，边界钩子存在循环等待。优先级 P1。

- 官方 ExtensionContext.compact 返回 void；AgentSession 的绑定在后台发起 compact，并通过 onComplete/onError 回调通知结果。compact 首先 abort，再 waitForIdle；turn_end 和 agent_before_settle 则要等扩展回调返回后才能完成本轮。
- [plugin-bridge.ts](../server/src/plugin-bridge.ts) 将 ctx.compact 包成直到完成回调才兑现的 Promise；[plugin-worker.mjs](../server/src/plugin-worker.mjs) 的 host 与 ctx.compact 都把相关 Promise 放入当前 effects，发送事件结果前会等待全部 effects。
- 因而合法的 turn_end/agent_before_settle 回调只要调用 ctx.compact，即使插件自身没有 await，也可能形成“SDK 等事件返回 → worker 等压缩完成 → compact 等 SDK 空闲 → SDK 等事件返回”的循环。这两个边界事件没有携带会自动解除该等待的 event.signal；不能依赖普通请求完成来自行解锁。工具执行内调用另有工具取消/worker 清理路径，不据此声称所有调用场景都会永久挂起。
- [plugin-worker.test.mjs](../server/test/plugin-worker.test.mjs) 的压缩夹具让宿主立即返回 COMPACTION_DONE，能验证回调转发，不能验证活动 SDK 的等待语义。
- 第 5 轮已核对官方 examples/extensions/trigger-compact.ts：它恰好在 turn_end 跨过上下文阈值时调用 ctx.compact，并用 onComplete/onError 通知。这不是人为假设的插件用法；仍需用真实 SDK + worker 的隔离夹具验证宿主故障表现，本轮未执行该夹具。
- 整改：分开“已接受发起”和“压缩完成回调”，保持官方非阻塞契约，同时管理回调的会话归属、失败与取消。不要用超时强行杀 worker 充当正常完成。
- 验收：真实 SDK + worker，分别从 turn_end、agent_before_settle 和空闲命令调用；检查事件能返回、压缩只发生一次、回调只结算一次，以及停止/会话替换后不回调到新会话。

F21 · 不需要模型请求的导航和插件命令，仍被模型配置检查阻挡。优先级 P2。

- 官方 navigateTree 仅在 summarize 为真时要求存在模型；无摘要导航本身是会话结构操作。
- [agent-context.ts](../server/src/agent-context.ts) 在无摘要入口调用 models.resolve(owner)，然后把其中的 model 替换成 task.model，却保留当前默认 accountProvider 等连接信息。执行前仍无条件 createModelRuntime 并校验模型是否存在。
- [models.ts](../server/src/models.ts) 的 resolve 读取账号当前默认配置；[model-runtime.ts](../server/src/model-runtime.ts) 在指定 accountProvider 找不到该 model 时直接抛错。例如旧会话使用供应商 A 的 X，当前默认改为供应商 B 的 Y，此入口会尝试 B/X，即使用户没有要求生成摘要，也可能导航失败。
- 这是特定配置混配和无关依赖，不等于所有缺少密钥的会话都不能导航；普通自定义模型配置仍可能通过现有路径。
- 第 6–8 轮补充：官方 AgentSession.prompt 先尝试扩展命令，再处理 input hook，只有仍需模型回答时才验证模型/认证。[tasks.ts](../server/src/tasks.ts) 的 followup 却在识别 extensionCommand 前 models.require；[agent.ts](../server/src/agent.ts) 的正常 run 也先 require。所选模型停用或不可用时，只输出通知/列表的已注册插件命令也可能无法运行。
- 插件准备的 bootstrap 已有使用 models.resolve 的独立入口，因此不能说“未配置模型就完全不能加载插件”。这里只要求已注册、确实无需模型请求的命令不被无关模型状态阻断。
- 整改：结构导航和纯命令不依赖无关模型的可用性；需要摘要或命令实际发起模型请求时，再解析准确的供应商/模型并验证认证。保留会话版本校验、命令归属校验、权限、插件树钩子和原子安装。
- 验收：默认供应商变化、旧模型下架、无可用认证三类配置下，分别检查无摘要导航、带摘要导航、纯通知命令和会发模型请求的命令；无摘要导航与纯通知命令不发模型请求，实际生成仍严格验证账号和模型。

F22 · 普通 UI 分支使用有损的消息复制，长正文还会影响后续重新生成。优先级 P1。

- [conversation-branches.ts](../server/src/conversation-branches.ts) 的 message(entry) 只抽取 user/assistant 文本，跳过带 toolCall 或 error/aborted 的 assistant、custom 内容，再取 diagnostic(content, [], 32000).text，没有保留截短元数据。
- fork 虽然通过原生 SessionManager 保留了分支历史，却用该简化函数逐条写新任务 messages/message_link，没有生成完整历史 frames/tools/custom 展示。相比之下，[extension-session-actions.ts](../server/src/extension-session-actions.ts) 的插件分支已使用 navigationPresentation 写 conversation_views。两个入口不是同一份投影。
- 这不仅导致分支页面少思考/工具/扩展消息。在该分支再次重新生成时，即使条目 ID 找对，replay 仍优先取 SQL 中对应用户的 content；超过 32000 字符的历史要求已在复制时被截短，后续请求就可能使用短版。原生文件仍有全文，不能说 JSONL 已损坏。
- 整改：普通分支与插件分支复用完整展示投影；重新生成使用权威输入和稳定条目关联。预览摘要可以有长度限制，但不能变成请求正文或完整历史的唯一来源。
- 验收：至少 64000 字符的用户/助手正文、相同文字的多次输入、含思考/工具/custom 的历史；完成 fork → 刷新 → 再生成 → 再分支 → 导出，逐步核对原文、实际请求、历史块和条目 ID。

F23 · 导入的用户图片可以显示，但编辑或重生成该条输入时缺少可投递附件 ID。优先级 P1。

- [conversation-archive.ts](../server/src/conversation-archive.ts) 为导入 user image 保存真实文件，再写 message_attachments，事件只含 messageId/files，没有 fileIds。
- [conversation-branches.ts](../server/src/conversation-branches.ts) 重放该用户节点时读取 selectedAttachments.fileIds，缺失则退回 source.file_ids；导入任务通常没有这组任务附件 ID。历史附件复制又把缺失的 fileIds 固化为空数组。
- 原生分支重放用户节点会从其父节点继续，再发送用户要求；原用户条目中的图片不会自动进入这次新输入。因此界面仍可能列出 files，模型却没有收到所选图片。直接在导入会话继续聊天仍可看到原生图片，与此问题不矛盾。
- 此项与 F12 分开：F12 处理可见 custom 图片展示和资产恢复；此项是用户输入的视觉内容在重放时缺失。两者可共用附件权威映射，但验收对象不同。
- 整改：统一附件事件结构，旧事件从已保存 files 的稳定 ID 兼容恢复；必要时以原生 image block 建立资产关联。不要把最近一条任务附件当作所选历史输入的附件。
- 验收：导入带图用户消息后，分别编辑、重生成回答、连续两次分支；验证文件归属、展示与实际模型请求图片一致，并确认导入/复制本身不会执行原工具。

F24 · 动态 MCP 服务的原生名称与资源工具适配名称不一致。优先级 P2。

- [mcp.ts](../server/src/mcp.ts) 将扩展注册的 row.name 暴露为 registered_name；[agent-native-extensions.ts](../server/src/agent-native-extensions.ts) 按 registered_name 或 z_UUID 建立原生服务目录。
- [agent-mcp-resources.ts](../server/src/agent-mcp-resources.ts) 的 serverKey 却始终生成 z_UUID，资源列表和按 server 查找均使用该键；[agent.ts](../server/src/agent.ts) 资源调用的执行端/授权元数据查询也只认 z_UUID。
- 例如扩展 registerMcpServer("docs", …) 后，原生目录认识 docs，模型沿该名称调用 read_mcp_resource(server:"docs", …)，宿主资源适配会报服务不存在。先从宿主资源列表发现 z_UUID 再调用可能成功，不能泛化为所有 MCP 资源都不可用。
- 动态刷新本身通过 mcpServers.splice 原位更新共享数组，此处不是列表未刷新；现有资源测试也主要使用静态 z_UUID，动态 MCP 测试主要覆盖工具调用。
- 整改：目录、工具命名、资源、执行端与授权采用统一的公开服务名解析，数据库 ID 留作稳定内部身份，兼容已有资源事件。
- 验收：带自定义名称的动态服务执行 list/read/template 分页，刷新和取消注册后再次访问；覆盖本地/云端执行端与授权记录，不能只断言普通 MCP tools/call 成功。

F25 · 原生回复持久化后的崩溃恢复只补显示帧，没有补齐缺失的正式消息行。优先级 P1。

- 正常路径由 [agent.ts](../server/src/agent.ts) 在原生 message_end 后排队写 assistant 事件，再由 [tasks.ts](../server/src/tasks.ts) 插入 messages。原生回复已保存但该 SQL 写入尚未完成，是需要恢复的窗口。
- [agent-native-transcript.ts](../server/src/agent-native-transcript.ts) 只补 missingUsers、message_frame、tool_end 和 message_link，没有缺失 assistant 行的修复；[conversation-presentation.ts](../server/src/conversation-presentation.ts) 也仅当 previous SQL 行存在时，才把 assistant 正文放入 projection.messages。
- 因此正常文本回复可能已从原生文件恢复成 final frame，但 messages 仍缺失。已有 final frame 的情况下也不会补正式消息。[activity.ts](../server/src/activity.ts) 的会话搜索查 messages.content；[ConversationPage.vue](../web/src/pages/ConversationPage.vue) 对 !persisted 的回复禁用重生成并提示“执行过程中的消息不支持重新生成”。回复自身的关键词可能搜不到，已结束回复仍无法直接重生成。
- [agent-native-transcript.test.mjs](../server/test/agent-native-transcript.test.mjs) 已检查帧、工具、关联和幂等性，但其中助手夹具是工具调用轮；没有断言正常最终回复行及搜索/重生成。不能把该测试通过外推到这些消费者。
- 整改：按正常落库语义，从原生条目幂等恢复应存在的 assistant 行，保留稳定消息 ID 和原时间；区分中间工具轮、隐藏内容、失败及已替代尝试。不重新消费输入、重放工具或重复计费。
- 验收：正常最终回复原生写入后、SQL 写入前中断；另测 final frame 已存在但消息行缺失；连续恢复两次后，显示、搜索、重生成及刷新都一致，消息和账单各只有一份。

F26 · 模型选择回调中设置思考程度，会与宿主模型事务互相等待。优先级 P1。

- 官方 AgentSession.setModel 修改模型后 await _emitModelSelect；pi.setThinkingLevel 则同步修改思考程度并发出 thinking_level_select。因此在 model_select 回调内按所选模型调整思考程度，是可以独立完成的调用链，不会再次触发 model_select。
- [plugin-bridge.ts](../server/src/plugin-bridge.ts) 却让 pi.setModel 和 pi.setThinkingLevel 共用同一个 [selectionTransaction](../server/src/plugin-selection.ts) 串行 tail。外层 setModel 未完成时，内层 setter 只能排在它后面。
- [plugin-worker.mjs](../server/src/plugin-worker.mjs) 将 void 的 setThinkingLevel 通过 defer 放进当前 effects，并在回复 model_select 事件前等待。因此出现“外层事务等 model_select → 事件等思考 setter → setter 等外层事务”的循环。插件自身不写 await 也不能避免。
- 该根因与 F20 同属跨进程等待语义，但需要另外处理模型事务重入；不能仅修改 ctx.compact 就认为已覆盖。
- 整改：明确同一次模型选择内部的关联操作与来自其他回调的并发操作；保持事务提交/补偿，允许合法内部状态修改完成，避免旧事务回滚更新的选择。不可直接移除串行保护。
- 验收：真实 SDK + worker；model_select 中同步设置思考程度、外部同时请求另一模型、数据库提交失败、用户停止；检查无循环等待，SDK/JSONL/SQL 最终选择一致，且未引入递归事件风暴。

F27 · /reload 后，新注册的补全提供器会被宿主重新绑定时清空。优先级 P2。

- [agent.ts](../server/src/agent.ts) 初次用 session 作为 ExtensionHost.bind 的 identity。reload 调用 await session.reload，官方会重建 runner 并发 session_start，插件在此注册新的 addAutocompleteProvider。
- 随后宿主又调用 extensionHost.bind(task.id, session.extensionRunner, …)。[extension-host.ts](../server/src/extension-host.ts) 发现 identity 从 session 变为 runner，直接创建不带 provider 的新 Runtime；刚才成功注册的补全链丢失。
- 官方 TUI 在重载前 resetExtensionUI，session_start 注册新的包装后，setupAutocompleteProvider 会继续组合这些包装；examples/extensions/github-issue-autocomplete.ts 就采用 session_start 注册方式。问题不是终端 UI 无法在桌面运行，而是已支持的文字补全生命周期顺序有误。
- 整改：绑定身份与 session_start 顺序一致，先清旧提供器、再承接新注册，不能在注册成功后再次无条件替换容器。验证下一次热租约也不会因 session/runner 身份交替而清空。
- 验收：首次加载 → 输入建议 → /reload → 再次输入建议 → 下一轮消息；同时检查旧提供器不残留、新提供器不重复包装、失败重载保留原行为。

F28 · 远程工具准备钩子的异常、覆盖优先级和缓存寿命与 SDK 不一致。优先级 P1（请求中断/未执行调用失去准备结果），覆盖显示差异为 P2。

- 官方 _applyToolLoadout 只遍历最终获胜的工具定义，单个 prepareLoadout 抛错时 emitError("prepare_loadout") 后继续其余工具准备。[plugin-bridge.ts](../server/src/plugin-bridge.ts) 的 prepareLoadout 遍历 catalog 中所有扩展的同名工具，await invoke 没有隔离异常；[plugin-sdk-preparation.ts](../server/src/plugin-sdk-preparation.ts) 又在 agent.prepareRequest 前等待它，异常可直接中止模型请求。
- 同名工具还有优先级不一致：正式执行遵循第一个扩展定义，loadouts 却按工具名称反复覆盖，最后一个扩展的 prepareLoadout 结果会被第一个工具定义读取。现有标准工具覆盖测试证明允许多个扩展覆盖 read 等名称，但没有同时覆盖它们的准备钩子。
- prepareArguments 结果同样只按工具名和 JSON 参数缓存；message_end 会先准备本次 assistant 中所有工具调用，缓存超过 128 项就删除最早项。若同一工具在一条消息中有 129 组不同参数，尚未执行的第一组可能已经被删除，随后同步 prepareArguments 抛“插件参数准备尚未完成”。这不是模型物理容量，也不应成为隐式工具调用数量上限。
- 整改：准备钩子绑定最终工具注册身份；保持原生错误隔离与错误事件；缓存按实际待执行调用管理，仍在使用的条目不能按简单容量淘汰，执行完成后及时释放。不要把所有缓存改成永久保留。
- 验收：两个扩展覆盖同名工具、钩子抛错、刷新后替换定义、单条消息中 129 个不同参数、嵌套调用和取消；比较实际请求声明、工具执行结果、错误事件及缓存清理。

F29 · 脱敏副本被当成扩展主动修改，无操作钩子也可能改变模型上下文和工具参数。优先级 P1。

- [agent.ts](../server/src/agent.ts) 通过 redactModelValue 为 worker 创建安全视图；[model-headers.ts](../server/src/model-headers.ts) 的匹配集合包括模型密钥和配置请求头的值。即使某个请求头值只是普通租户名称，该字符串在副本中也会被替换。
- [plugin-worker.mjs](../server/src/plugin-worker.mjs) 对 context/context_with_system/tool_call 等事件返回 mutation，不区分插件是否真的改过；[plugin-bridge.ts](../server/src/plugin-bridge.ts) 随后用副本整体 splice/assign 到原生 event.messages/event.input。仅观察事件的插件，也会把脱敏标记回写到原本未改动的请求内容或工具参数。
- 官方 runner 对无操作钩子保留原内容。项目 [plugin-provider-hooks.ts](../server/src/plugin-provider-hooks.ts) 对 before_provider_request 已有恢复未修改脱敏字段的处理，其他可变事件没有同等区分。媒体 data/blob 已有保留规则，不能误称此问题必然破坏图片字节。
- 触发条件：原文/参数中恰好出现脱敏匹配值，且装有相关事件钩子。现有 [harness-event-contract.test.mjs](../server/test/harness-event-contract.test.mjs) 用 structuredClone 作为 sanitize，不能检测真实脱敏器带来的变化。
- 整改：将安全视图与权威执行数据分开，只应用插件实际作出的修改，保持原消息身份和未改动字段。要覆盖重排/删除/替换，不能简单按数组下标把原始值拼回；也不能通过把真实账号凭据发送给 worker 来规避问题。
- 验收：真实脱敏器 + 无操作钩子、原位修改、返回新数组、重排、删除及参数变更；无操作前后请求应一致，插件有意修改应生效，worker 始终拿不到被隐藏的账号值。

F30 · 插件的会话级 UI 状态被按执行轮过滤，下一轮及空闲阶段会丢显示。优先级 P2。

- 官方 TUI 的文字 widgets/statuses 持续到插件主动清空或会话/重载重置。examples/extensions/rpc-demo.ts、widget-placement.ts 在 session_start 设置组件，status-line.ts 也明确演示持久状态文本。
- [agent-extension-ui.ts](../server/src/agent-extension-ui.ts) 每次执行重新创建本地状态；宿主发出的 UI 事件携带当次 runId。[extension-events.ts](../web/src/lib/extension-events.ts) 与 [extension-presentation.ts](../web/src/lib/extension-presentation.ts) 只读取当前 runId；statuses 还只在 running 时返回。热会话复用不会再次发 session_start，于是下一轮看不到只注册一次的组件/标题/标签。
- [agent-sessions.ts](../server/src/agent-sessions.ts) 已允许空闲会话使用一部分 UI 接口，但 [ConversationPage.vue](../web/src/pages/ConversationPage.vue) 在执行结束时关闭事件连接，且只在 running 时连接；单独的空闲状态/组件更新未被实时读取。重新打开页面可以看到部分已保存事件，不等于空闲实时能力已经工作。
- 整改：区分会话级状态与本轮临时状态，以会话/扩展生命周期建立最终状态投影，并在可见会话空闲时接收需要展示的更新。清空、重载、会话替换、账号切换都有明确边界，不能全量显示历次旧状态。
- 验收：session_start 设置一次组件，连续两轮、正常结束、空闲定时更新、重新打开、reload、会话替换；不应丢状态、复活旧组件或跨会话显示。

F31 · 插件运行中切换会话树后，页面没有及时采用后端的新分支投影。优先级 P1。

- 官方 TUI 的 commandContextActions.navigateTree 成功后立即清空并 renderInitialMessages，随后才展示新分支或继续输入。
- [extension-session-actions.ts](../server/src/extension-session-actions.ts) 已保存新的 conversation_views/conversation_view_id，并发 extension_session_action；它没有更换任务 ID。这与已经有前端处理的 extension_session_switch 不同。
- [ConversationPage.vue](../web/src/pages/ConversationPage.vue) 的 SSE 对 extension_session_action 只追加事件，没有刷新整份分支投影；列表 watcher 即使发现 conversation_view_id 变化，也要求 !running 才 load。插件在导航后继续启动模型时，当前页面仍可能保留旧分支 frames 并追加新分支回复。
- 最终 state 回调只更新 detail.messages，不替换 events/视图 ID；后续完整 load 或列表刷新可纠正，因此不描述成永久损坏。这里是即时展示切换缺失，不是 F22 的普通 fork 有损复制，也不是 R01 的业务目标是否跟着分支走。
- 整改：消费已提交的导航事件，按新视图版本和截止游标原子替换 messages/events，再接入其后的增量，保留尚未提交的编辑框草稿。处理导航失败、取消、重连和期间到来的新帧，避免漏事件或再次执行请求。
- 验收：插件命令导航后立刻继续回答、连续两次导航、导航时断开 SSE 并重连；无需手动刷新，旧分支不混入新回复，事件不重复，草稿不覆盖。

F32 · 工具回执把供应商调用 ID 当成全任务唯一 ID，合法的新调用可能命中旧结果。优先级 P1。

- PI agent-loop 按当前工具请求执行；OpenAI completions 适配保留供应商的 toolCall.id，Google 适配也只检查当前输出内重复，未赋予原始 ID 全会话永久唯一的保证。长会话切换供应商或兼容端点重新使用简单调用 ID 时，宿主必须区分所在 assistant 条目。
- [agent-execution.ts](../server/src/agent-execution.ts) 的回执 key 只有 tool.name + id，并在整个 task 的事件中查找。对有副作用工具，若后来的新调用复用了 ID，相同参数会直接返回旧 completed 结果；参数不同则被判断为旧调用冲突而停止。回执里的 runId 只是数据字段，没有进入身份判定。
- 同次执行内工具展示也以 runId + callId 或 callId 作为索引，无法区分不同 assistant 条目中的重复 ID。现有 [conversation-archive.test.mjs](../server/test/conversation-archive.test.mjs) 已有不同历史回复重复 same-call 的样本，但它不验证实时副作用回执。不能因归档展示覆盖就认定执行身份也覆盖。
- 整改：以原生 assistant 条目及其中的调用位置建立稳定宿主调用身份，并将重试/恢复映射回同一次实际操作。不能只加新 runId：重启后 runId 变化，反而可能绕过旧 started 回执而重复副作用。嵌套调用也需要稳定父调用归属。
- 验收：不同 assistant 条目复用同一供应商 ID，分别用相同/不同参数；同轮、跨轮、模型切换、崩溃重启和嵌套调用。新意图正常执行，原操作恢复不重放，工具卡片与回执分别对应真实调用。

F33 · enabledModels 被简化为大小写敏感过滤，丢失官方范围表达式的语义。优先级 P2。

- 官方 resolveModelScopeFromModels 按配置顺序解析模式，支持思考程度后缀、大小写无关 glob、精确/模糊匹配和诊断；重复命中以首次出现为准。带特殊字符的真实模型引用还会先尝试精确匹配。
- [harness-settings.ts](../server/src/harness-settings.ts) 的 scopedHarnessModels 直接在模型目录上 filter，再用默认 minimatch 匹配 provider/id 或 id，只从另一张 modelThinkingLevels 表取思考程度。结果顺序是目录顺序；model:high、大小写变化及非 glob 简写可能静默落空。
- [agent.ts](../server/src/agent.ts) 将此结果传给 SDK scopedModels；[session-model.ts](../server/src/session-model.ts) 也据此标记 preferred。配置没有命中时，空数组在宿主表示空 preferred 集合，在 SDK 中又可能退回无范围限制；不能把“配置保存成功”理解为指定范围已生效，也不应说这些模型必然无法选择。
- 整改：复用安装版本的官方范围解析器，或以它为基准建立适配；统一范围、顺序、思考覆盖和诊断的来源。模型 ID 自带冒号不能被误拆；保留用户已选定的 UI 思考档位，不因解析器支持更多值就恢复不需要的界面选项。
- 验收：目录顺序 A/B、配置 B/A；provider/*:high；大小写变化；字面包含特殊字符/冒号的 ID；重叠模式；无匹配和失效模型。SDK 循环顺序、实际思考程度及目录 preferred 与解析结果一致。

F34 · 插件生图已成功但图片保存失败时，操作被归为普通失败，缺少已调用结果的恢复保护。优先级 P1。

- [plugin-models.ts](../server/src/plugin-models.ts) 的 pluginModelCall 在供应商结果和用量处理完成后，逐张调用 host.image 保存图片，再生成带 modelResult 的最终回执。此段没有独立处理“模型已完成、资产未完整保存”的异常。
- [agent-execution.ts](../server/src/agent-execution.ts) 对 EXECUTION_UNCERTAIN 保留 started 回执并停止自动推进；普通异常则写 failed，且此时没有 result。后续重试不会把这种 failed 当作已完成结果或待核对操作。插件每次模型调用还生成新 UUID，因此不能依赖一次请求的原始 ID 自动找回已生成图片。
- 对照 [agent-codemode-models.ts](../server/src/agent-codemode-models.ts)：其图片保存失败明确抛 ToolExecutionUncertainError，提示核对已有成果、不能自动重复生成。同类模型能力在两个宿主入口中的结果保障不同。这是宿主为可计费操作承担的持久化责任，不是声称官方 TUI 自带 SQL 事务回执。
- 触发条件是供应商成功后资产写入失败，例如多张图片保存到第二张时失败。已保存的图片可能仍在，但没有完整结果关联；再次执行缺少防重和恢复依据。这里不宣称每次失败必然自动发起第二次请求。
- 整改：区分请求尚未执行、结果未确认、模型已完成但本地保存未完成。按稳定操作和输出序号保存可恢复结果/部分资产，优先补齐原结果，不能把重新生成当成保存重试。无法恢复原结果时保留明确的待核对状态，不伪装成可安全重试的普通失败。
- 验收：隔离假供应商成功返回一张/多张图片，分别在首张、后续图片和用量保存处注入失败，再重启/继续。用户没有明确发起新生成时供应商调用只有一次；已保存资产、用量和操作回执可对应，恢复不重复计费。

F35 · 界面切换模型和思考程度只改 SQL，空闲 SDK 会话没有同步选择和原生通知。优先级 P2。

- 官方 TUI 调用 AgentSession.setModel/setThinkingLevel：更新实际会话、追加原生选择条目，并触发 model_select/thinking_level_select。[extension-host-api.ts](../server/src/extension-host-api.ts) 的 selectModel 只验证和更新 tasks，再写 SQL model_selection；[tasks.ts](../server/src/tasks.ts) 的 setThinking 同样只更新数据库。
- [agent-sessions.ts](../server/src/agent-sessions.ts) 保留空闲 SDK 会话；插件会话可以常驻，普通会话默认保留十分钟。模型配置变化要到下一次 acquire 的签名比较才重建。此期间界面/SQL 已选新模型，实际 SDK、插件读取的模型和诊断仍可能是旧选择；已启用的缓存预热也没有从该入口收到选择变化。
- 下一租约重建会采用新配置，[model-runtime.ts](../server/src/model-runtime.ts) 的 recordSessionModelSelection 还会补原生历史条目，因此不能误称“下次正常回答必然仍用旧模型”。但直接补条目并不等于发出原生选择事件，插件无法按同样的事件语义响应这次 UI 切换。
- 整改：以统一选择操作协调数据库、空闲 SDK、原生历史和通知；失败有补偿，不能 UI 报成功而实际会话停在旧模型。无热会话时保留可应用的选择状态；有热会话时同步或明确退休旧实例。结合 F26 处理回调重入，保持账号隔离及空闲阶段的工具执行限制。
- 验收：普通热会话、常驻插件会话、无热会话三种状态下，分别调整模型和思考程度，立即检查诊断、插件钩子、原生历史、导出及预热目标，再发送下一轮；还要检查持久化失败的补偿。不能仅断言下一轮能用新模型。

F36 · 手动维护在锁外解析模型，却只按模型 ID 检查变化，可能使用已被切换的供应商。优先级 P1。

- [agent-context.ts](../server/src/agent-context.ts) 的 start 在事务前按传入 task.model/model_provider 解析配置；获得用户/任务锁后只比较 row.model !== task.model。它取新行的 thinking_level，却继续使用锁外解析的供应商、端点和上下文窗口。
- 可定位的时序是：维护读到 A/X 并解析；另一个界面请求把任务改为 B/X 并提交；维护随后获得锁。因为 X 没变，检查通过；UI 选择不立即修改 JSONL（F35），文件版本也可以仍然相同。摘要/压缩因此可能用 A/X 的窗口和连接，而任务记录已是 B/X。
- 此处必须具备并发切换且两个供应商使用同一个模型 ID；没有把普通串行切换或不同 ID 的已有冲突检查误判为故障。官方 TUI 使用当前会话的完整模型对象；数据库与维护事务是宿主新增责任，应保持完整选择的一致性。
- 整改：给有效模型选择建立包含供应商、ID 及必要配置版本的标识，在接受维护操作时重验；冲突时重新解析或明确拒绝，不能静默沿用旧连接。模型解析不能直接搬进会导致 PGlite 嵌套连接等待的事务，保留现有暂存、版本核验和原子安装。
- 验收：两个隔离供应商提供同名 X，设置不同上下文窗口/计价。在解析完成到加锁之间设置确定性屏障，先提交 B/X，再放行压缩；应使用 B/X 或在请求前报冲突，不能调用 A/X。补充不同 ID、思考程度变化、重复 idempotencyKey；纯导航仍遵循 F21，不为了校验而强行要求模型认证。

**原生 SDK 的边界：已接入也不等于自动解决所有长上下文**

B01 · 摘要请求自身可能装不进窗口。

官方 compaction.ts 使用选中的历史和 turn-prefix 生成摘要。utils.ts 会截短单个工具结果的文本（当前 2000 字符），但不会同样分块处理所有用户正文、思考和工具参数。很多大段 write 参数或超大单条消息仍能使摘要输入超限。

[model-summary.ts](../server/src/model-summary.ts) 已能在 length 且有用量时增大输出，并识别一种带精确输入/输出计数的 OpenAI 兼容报错来缩小输出。它没有分块摘要输入、递进处理超大单条消息的策略，也不能识别所有服务商超限格式。输入已经超过窗口时，即使把输出压到很小也无效。

需要的产品补强是可证明在减少输入的分层摘要、超大内容按文件/片段引用和摘要失败后的明确降级。必须保留原始历史、事实来源、最近对话与副作用回执；不能偷偷删历史或无限重复相同请求。验收分别覆盖普通历史摘要与 turn-prefix，而不是只给简单文本调大 maxTokens。

B02 · 自动恢复有防止无效重复的边界。

官方 _checkCompaction 为一次溢出保留压缩后重试的保护，健康回复后才重置；length 是否适合压缩恢复还取决于实际输出与模型目标输出容量。真正达到单次输出上限和“上下文挤占导致提前截断”不是同一情况。

这不是用户要求删除的累计 token/模型轮次/工具次数预算，不应直接删掉保护然后无限循环。若要增加更强恢复，必须改变输入体积或有效容量并检查进展；仍不可恢复时保留现场、明确原因和可继续状态，不宣称任务完成。

B03 · 分支摘要不保证覆盖整个离开分支。

官方 prepareBranchEntries 从较新的条目往前挑选，达到 tokenBudget 后停止；单条过大可能挡住更早内容。generateBranchSummary 预算为窗口减 reserve，原生输出初始值为不超过 4096。没有可选内容时还可能返回“No content to summarize”。当前宿主输出自适应能改善输出长度，不能补回未被选中的输入。

需要记录摘要覆盖范围及省略范围；重要长分支若承诺完整承接，应增加分层摘要，而不是把一次 SDK summarize=true 解释成完整分支记忆。保持工具回执的全局真实性，摘要不应触发重做工具。

B04 · token 数与容量来源有误差边界。

SDK 的预判使用字符/图片启发式和可用的 provider usage；工具定义也通过原生系统/工具状态进入计算，不能误报成 SDK 完全不统计工具。压缩、上下文编辑和模型切换后，旧 usage 不一定还能代表新请求。

未知模型上下文默认 1M 是用户明确选择，继续保留；它不是服务商已经确认支持 1M。实际容量仍按显式配置、当前连接发现数据、官方模型目录和合理回退解析。遇到服务方明确报告更小窗口，需要据此恢复并更新诊断，不能让 UI 的默认值压过事实。供应商没有提供精确类别计数时，不能制造精确分类用量。

**另外三项风险需要专项验证，不先写成已经复现的故障**

R01 · 分支意图与任务全局状态的边界。

[agent-checkpoint.ts](../server/src/agent-checkpoint.ts) 从 SQL 执行状态读取目标、步骤、问题、输入和回执；[extension-session-actions.ts](../server/src/extension-session-actions.ts) 的运行中 navigateTree 改变原生叶子和展示，但不会重建当前 AgentExecution。独立维护分支路径则有清理执行状态的处理。

需要用运行中插件导航夹具检查：新分支是否重新收到旧分支才有的目标/未完成步骤。外部已发生的操作回执应全局保留，不能“回滚历史”而忘记真实副作用；用户意图和分支内计划则应由选中分支解释。这里不能靠简单清空全部 checkpoint 解决。

R02 · 长期增长与崩溃尾行恢复。

发现多处按全历史处理的路径：tasks.detail 返回全部消息和事件；上下文面板轮询会读取、校验/哈希 JSONL 并准备压缩；会话树分页前仍构造全树；待处理输入对账可能重扫原生文件；插件 SessionManager 镜像还有全历史构造成本。已有大文件测试证明特定样本可处理，不能证明数月云端会话的响应成本稳定。

此外，[session-jsonl.ts](../server/src/session-jsonl.ts) 严格拒绝损坏行，较官方宽容读取更能防止静默丢记录，这一点应保留。但进程在写最后一行时异常退出，目前缺少“保留原件、辨认尾部未完成写入、恢复完整前缀”的受控路径，不能直接复用官方跳行策略处理任意中间损坏。

验收应测历史增长对首屏、轮询、对账和 worker 内存的影响，随后做基于会话版本的缓存/索引/分页；不能以截断历史或任务总轮数限制作为性能修复。故障注入必须区分损坏尾行与中间坏行，保留可恢复证据。

R03 · 接口覆盖索引与行为验收已脱节。

旧 coverage.json 和生成脚本是历史审查状态，当前实现记录已经更新，二者不能混用。此次发现的缺口多是“接口存在，但最终消费者使用了另一份状态”，单纯断言桥接方法存在无法发现。

应将版本、源码签名、发现项、对应差分用例和最近一次实际结果关联起来。测试报告必须注明是真实 SDK + worker、协议夹具、真实模型副本，还是原云端任务端到端；不能把任一层成功外推到全部功能。

第 3–5 轮进一步发现三种覆盖错位：41 个事件的逐项派发没有覆盖事件内再次调用 SDK 的重入；使用 structuredClone 的桥接测试没有覆盖生产脱敏器；单次注册/调用成功没有覆盖下一执行、reload 或运行中换分支后的消费者。新增验收必须穿过这些边界，不要只给接口名增加一个成功断言。

第 6–8 轮继续核对测试内容：包资源的 glob 过滤测试不能证明 enabledModels 的官方表达式兼容；模型选择的下一轮成功不能覆盖空闲 SDK 状态和原生事件；[pi-sdk-advanced.test.mjs](../server/test/pi-sdk-advanced.test.mjs) 的 Codemode 图片成果/用量成功路径不能代替 pluginModelCall 的落盘失败注入；维护文件版本冲突也不能代替同模型 ID、不同供应商在锁外解析阶段的竞态。应把这些组合加入差分验收，不据测试文件数量宣称已覆盖。

**应保留的产品差异**

- 消息流授权、总是允许、账号隔离、云端容器和本地执行代理是宿主责任。PI 的信任或终端交互不能覆盖这些责任。
- 桌面完整历史、成果引用和独立任务记录有价值；与 TUI 显示内容不同不自动构成错误。
- 维护操作的文件暂存、版本核对、原子安装和数据库恢复应保留。对齐事件/资源语义不等于删除事务保护。
- 原生 terminal UI、PTY 按键、终端自定义编辑器不能宣称在浏览器完全兼容；桌面支持的对话框、状态、快捷键、文字组件应按明确能力适配。
- /share、PI 专属 bug/changelog/trust 页面和独立 CLI 模式不因“对齐 TUI”而重新加入产品。内置命令可由菜单/控件提供等价操作。
- 服务关闭后恢复持久会话与待办，不承诺任意插件 JS 定时器和内存闭包能原样跨进程继续。
- 默认视觉、High、已约定的思考档位、黑白主题和未知上下文 1M 不在此次审查中推翻。
- 不恢复累计 token、模型轮次、工具次数和任务总时限；网络空闲超时、故障重试边界、图像解码保护和模型物理窗口是不同概念。

**落实顺序与验收要求**

以下保留原定实施顺序及验收要求，实际改动与运行结果见文末。

| 顺序 | 改动组合 | 必须观察的结果 |
| --- | --- | --- |
| 1 | F20/F26：恢复异步契约与模型选择重入 | 边界事件与压缩不相互等待；模型回调可修改思考程度；并发选择仍受保护 |
| 2 | F01/F02/F03/F33/F35/F36：统一有效配置、选择版本与生效时点 | UI、空闲/运行 SDK、原生事件、模型范围、手动准备一致；配置或供应商并发变化不沿用旧状态 |
| 3 | F04/F05/F06/F29：统一输入内容、资源路径、权威队列及安全视图 | 四种输入入口一致；编辑撤回不消费旧内容；无操作钩子不因脱敏改写请求 |
| 4 | F07/F08/B04：统一上下文状态与补充内容核算 | 最终请求附加内容可解释；压缩后未知值不冒充新回执；物理模型切换正确 |
| 5 | F09/F10/B01/B02：补齐恢复状态及摘要输入过大处理 | 成功回答不误判失败；截断恢复不混入旧片段；每次补救有进展，不重放工具 |
| 6 | F11/F13/F18/F21/F22/F23/F31/R01/B03：分支、纯命令与摘要语义 | 无摘要导航和纯命令不受无关模型影响；正文/附件不丢；运行中即时采用新视图；分支意图、摘要范围及维护契约明确 |
| 7 | F12/F15/F16/F25：媒体、标题及持久化投影 | 图片/标题恢复一致；正式回复行、搜索和重生成一并恢复；模型图像处理策略生效 |
| 8 | F28/F32/F34：工具准备、稳定操作身份和模型结果保存 | 获胜定义、异常隔离、待执行缓存正确；新调用与恢复旧操作严格区分；模型结果保存失败不重放计费请求 |
| 9 | F14/F19/F24/F27/F30：扩展组合、MCP、UI 与热会话 | renderer/服务名一致；reload 保留新补全；UI 状态按会话延续；预热不误销毁会话 |
| 10 | R02/R03：增长、故障注入和审查索引 | 长会话延迟/内存可测；坏尾行可控恢复；覆盖结论都有具体证据 |

重点测试组合至少包含：

| 场景组 | 覆盖条件 | 不能只断言的内容 |
| --- | --- | --- |
| 有效配置 | 默认、项目覆盖、逐模型覆盖、热切换、reload 回滚 | 不能仅检查设置保存成功 |
| 自动恢复 | 阈值、400 超限、length、摘要失败、取消、恢复后仍超限、只有 end 没有新 start | 不能仅检查发出压缩事件 |
| 扩展压缩 | 真实 SDK + worker；turn_end/agent_before_settle/空闲命令；取消及会话替换 | 不能用立即返回结果的 host mock 证明不存在循环等待 |
| 模型重入 | model_select 中调整思考程度、并发选择、持久化失败与补偿 | 不能只测顶层 setModel/setThinkingLevel 各自成功 |
| 模型范围 | 配置顺序、大小写、思考后缀、字面特殊字符、重叠模式、无匹配诊断 | 不能用包资源 glob 测试代替模型范围测试 |
| 空闲选择 | 普通热会话/常驻插件/无热会话；模型与思考分别切换；即时事件、诊断、历史和预热 | 不能只检查 SQL 已更新或下一轮使用新模型 |
| 维护选择并发 | 锁外解析 A/X 后提交 B/X；不同窗口/计价；思考变化和幂等重发 | 不能只覆盖不同模型 ID 或 JSONL 变化引起的冲突 |
| 无模型命令 | 模型停用/认证不可用；纯通知命令与实际生成命令；无摘要导航 | 不能以插件能完成 bootstrap 代替命令可执行 |
| 摘要输入 | 大单条、多段长思考、大工具参数、长结果、turn-prefix | 不能仅检查简单摘要成功 |
| 排队输入 | 初始/steer/followUp/nextTurn；普通/扩展/隐藏/图片；编辑/撤回 | 不能仅检查 outbox 状态 |
| 分支 | 无摘要/有摘要、不同供应商默认模型、超长正文、普通/插件 fork、context_edit、运行中切树后继续及 SSE 重连 | 不能仅检查叶子 ID 改变或 JSONL 原文仍在 |
| 附件重放 | 导入用户图片、编辑、重生成、再次分支、刷新后继续 | 不能仅检查附件缩略图或原分支能继续 |
| 媒体恢复 | 可见 custom 图片、导入、分支、部分成果落盘、最终帧与展示之间强杀；隐藏消息不泄露 | 不能仅检查原生文件存在，也不能把非标准 assistant 图片样本冒充 SDK 普通消息 |
| 插件生图结果 | 假供应商成功后，首张/后续资产写入失败；重启、继续、部分结果和用量对账 | 不能以 Codemode 正常保存成功代替插件路径的失败保护 |
| 正式回复恢复 | 正常最终文本、SQL 行缺失、final frame 已存在、重复重启、搜索和重生成 | 不能仅检查最终帧显示成功 |
| 动态 MCP 资源 | registered_name、工具/资源目录、分页、刷新、取消注册、本地/云端 | 不能仅检查静态 z_UUID 资源或动态工具可调用 |
| 真实脱敏桥接 | 无操作/修改/重排/删除上下文和工具参数，含匹配的普通正文与模拟凭据 | 不能以 structuredClone 代替生产 sanitize |
| 工具准备 | 同名定义覆盖、prepareLoadout 抛错、129 组同工具参数、嵌套调用、取消 | 不能仅验证单个钩子的返回值能传输 |
| 工具身份 | 不同原生条目复用供应商 ID；相同/不同参数；重启和旧 started 回执 | 不能只用总是生成 UUID 的模拟服务，也不能改 runId 就允许重放 |
| 插件 UI | 会话初始化后连续两轮、空闲更新、reload 补全、切换会话、账号切换 | 不能只断言 UI 事件已写入或第一次能显示 |
| 生命周期 | 热复用、缓存预热、资源变更、外部文件变更、重启、账号撤销 | 不能仅检查下次能启动 |
| 真实模型闭环 | 当前配置，云端助手多轮工具执行，自动恢复后继续原要求 | 不能拿无工具副本手动压缩代替 |

每组应核对四份证据：实际模型请求、原生 JSONL 有效投影、SQL 状态/用量/操作回执、桌面刷新前后展示。涉及外部操作的测试使用隔离工作空间和可核验成果，不能因恢复测试重放原任务副作用。

**整改记录与验证**

| 编号 | 已落实行为 | 主要实现与验证入口 |
| --- | --- | --- |
| F01、F02、F03 | 手动可用性采用生效设置及模型覆盖；账号策略更新运行中与空闲 SDK；reload 先准备新资源，再替换设置（包含删除），失败恢复旧设置；供应商包装不叠加旧代理 | [agent-context](../server/src/agent-context.ts)、[agent-sessions](../server/src/agent-sessions.ts)、[live settings](../server/src/harness-live-settings.ts)、[回归](../server/test/harness-audit-regressions.test.mjs) |
| F04、F05 | 云端技能仅由原生目录生成一次；排队身份保存在元数据，不污染正文、技能及模板命令 | [agent](../server/src/agent.ts)、[agent-inputs](../server/src/agent-inputs.ts)、[输入差分](../server/test/pi-sdk-bridge-parity.test.mjs) |
| F06 | 普通与扩展输入编辑保持图片；撤回/释放清理 nextTurn 内存副本，持久 outbox 负责恢复 | [extension-inputs](../server/src/extension-inputs.ts)、[输入测试](../server/test/agent-input-edit.test.mjs)、[持久性测试](../server/test/agent-durability.test.mjs) |
| F07、F08、B04 | 后置检查点有界，云端上下文不注入无限增长的遗忘键；统计最终请求；压缩后未知用量保持空值；明确超限回执校正并按连接、模型和任务恢复容量 | [检查点](../server/src/agent-checkpoint.ts)、[容量](../server/src/provider-capacity.ts)、[原生上下文](../server/src/agent-context-native.ts)、[面板](../web/src/components/AgentContextPanel.vue) |
| F09、F10、B02 | 区分阈值维护失败与实际超限恢复失败；length 进入恢复状态；失败片段不并入最终复制；只收到结束事件也能结束恢复提示 | [agent](../server/src/agent.ts)、[recovery](../server/src/agent-recovery.ts)、[transcript](../server/src/agent-transcript.ts)、[SDK 生命周期测试](../server/test/agent.test.mjs) |
| B01、B03 | 摘要过大按完整有序来源分段归纳，再生成最终摘要；不足容量继续缩小请求；每次请求记账；失败不提交半成品；分支全部来源进入准备，并记录覆盖元数据 | [摘要请求](../server/src/model-summary.ts)、[摘要准备](../server/src/summary-preparation.ts)、[摘要测试](../server/test/model-summary.test.mjs) |
| F11、F31 | 原始历史与有效投影分开，标记省略/替换/已摘要；迟到的最终帧不覆盖投影和图片；空闲 SSE 与运行中分支切换刷新视图 | [历史投影](../server/src/conversation-presentation.ts)、[消息帧](../web/src/lib/message-frames.ts)、[帧测试](../web/tests/message-frames.test.mjs) |
| F12、F23、F25 | 可见 custom 图片按原生记录恢复、校验和去重；导入图片附带可再次投递的 fileIds；恢复缺失正式回复行；隐藏消息不转为可见附件 | [原生恢复](../server/src/agent-native-transcript.ts)、[导入导出](../server/src/conversation-archive.ts)、[恢复测试](../server/test/agent-native-transcript.test.mjs) |
| F13 | 热维护借用同一个 SDK/worker 闭包，暂时换绑暂存 SessionManager；冷维护加载原资源及工具声明；结束恢复绑定，模型副调用走维护授权和独立用量归属 | [会话池](../server/src/agent-sessions.ts)、[上下文维护](../server/src/agent-context.ts)、[维护测试](../server/test/harness-maintenance-models.test.mjs) |
| F14、F27、F30 | 工具 renderer 按官方注册顺序组合；reload 在 session_start 前绑定 UI；状态栏、控件和工作提示按会话延续 | [renderer](../server/src/plugin-presentation-worker.mjs)、[UI 事件](../web/src/lib/extension-events.ts)、[扩展展示测试](../web/tests/extension-presentation.test.mjs) |
| F15、F22 | 标题在 SQL 与 session_info 间同步；普通 fork 保留完整长正文、工具、思考和附件映射，使用分支视图 | [tasks](../server/src/tasks.ts)、[分支](../server/src/conversation-branches.ts)、[会话树测试](../server/test/conversation-tree.test.mjs) |
| F16 | 宿主只做图片格式/内存校验并保留原字节；视觉许可动态读取，最终模型限制由 SDK 处理；文本模型临时选择不等同于用户关闭视觉 | [附件](../server/src/agent-attachments.ts)、[vision](../server/src/vision.ts)、[图片输入测试](../server/test/agent-input-attachments.test.mjs) |
| F17、F18 | 工具提示片段和指导规则进入默认系统提示；业务文件 ID/路径和工具回执进入摘要文件来源 | [agent](../server/src/agent.ts)、[摘要准备](../server/src/summary-preparation.ts)、[专项回归](../server/test/harness-audit-regressions.test.mjs) |
| F19、F24 | 自己的预热用量写入不误销毁热会话；真实外部改动仍使租约失效；动态 MCP 资源使用原生注册名 | [会话池](../server/src/agent-sessions.ts)、[MCP 资源](../server/src/agent-mcp-resources.ts)、[动态 MCP 测试](../server/test/harness-dynamic-mcp.test.mjs) |
| F20、F26 | ctx.compact 保持 void 发起/异步回调；选择事务允许同会话回调重入，最外层一次提交；插件继续收到原生调用 ID | [worker](../server/src/plugin-worker.mjs)、[选择事务](../server/src/plugin-selection.ts)、[真实 worker 回归](../server/test/harness-audit-regressions.test.mjs) |
| F21、F33 | 无摘要导航和纯插件命令不强制模型认证，同时保留已选供应商；enabledModels 使用 SDK 原生解析、排序和诊断 | [agent](../server/src/agent.ts)、[harness settings](../server/src/harness-settings.ts)、[模型选择测试](../server/test/harness-session-models.test.mjs) |
| F28、F29 | 准备钩子遵循首个获胜定义，loadout 异常逐工具隔离；同轮参数不再按 128 项淘汰；脱敏回写保留对象来源和主动改动，无修改参数不再被清空 | [bridge](../server/src/plugin-bridge.ts)、[mutation](../server/src/plugin-mutations.mjs)、[生产桥接差分](../server/test/pi-sdk-bridge-parity.test.mjs) |
| F32、F34 | 回执以原生 assistant 条目限定调用 ID；新操作不误用旧结果，重试同条目不重复执行；展示、文件变化与日志正确映射；模型返回先归档再保存图片，保存失败进入待核对保护 | [execution](../server/src/agent-execution.ts)、[插件模型](../server/src/plugin-models.ts)、[故障注入](../server/test/agent-durability.test.mjs)、[本地日志测试](../server/test/local-command-logs.test.mjs) |
| F35、F36 | 界面选择协调空闲 SDK、原生历史、SQL 及事件；失败留可恢复操作记录；维护锁内校验供应商与 ID；非推理模型原生 off 不破坏用户档位存储 | [tasks](../server/src/tasks.ts)、[维护](../server/src/agent-context.ts)、[选择测试](../server/test/harness-session-models.test.mjs)、[虚拟模型维护](../server/test/harness-virtual-maintenance.test.mjs) |
| R01 | 分支切换重建当前目标和最新要求，遵循显式 context_edit，移除旧分支计划/核验状态；已发生的文件操作和不确定回执仍全局保留 | [检查点](../server/src/agent-checkpoint.ts)、[分支持久性测试](../server/test/agent-durability.test.mjs) |
| R02 | 恢复消息使用索引避免嵌套扫描；详情缓存按文件身份/纳秒时间/大小/模型配置失效；仅恢复损坏的未完成尾行，先备份，拒绝中间损坏 | [JSONL](../server/src/session-jsonl.ts)、[原生恢复](../server/src/agent-native-transcript.ts)、[长会话测试](../server/test/harness-large-session.test.mjs) |
| R03 | 379 个声明全部有明确归类，当前实现关联源码哈希；接口归类与实际行为测试分开，历史审查状态不再充当当前结论 | [coverage 脚本](../scripts/audit-pi-harness-coverage.mjs)、[生成索引](../web/qa/pi-harness-full-2026-10-06/coverage.json) |

全量验收中的性能样本：68,953,533 字节、1,050 条记录，首次详情读取约 213 ms，缓存读取约 1 ms；追加原生记录后缓存失效。该次进程 RSS 增量约 172 MiB，包含原生解析、复制校验和回收时机；这是本机测试观测，不是生产性能保证。完整原生历史的首次读取仍随历史大小增长，未以删除旧记录换取常量内存。

最终验收结果（2026-10-09，Windows、Node 24.19.0、PI SDK 1.0.2）：

| 验证范围 | 实际结果 |
| --- | --- |
| 后端全部 `test/*.test.mjs`，并发 2，常规退出 | 723 项：717 通过、0 失败、6 跳过；约 20 分 39 秒 |
| 真实 Docker：云端原生工具、命令日志、取消与恢复 | 独立补跑 29/29 通过，覆盖上面默认跳过的 3 个 Docker 用例 |
| 前端全部测试与生产构建 | 86/86 通过；生产构建通过 |
| 最终容量、维护与回执修改的受影响路径补跑 | 容量/持久性 68/68、竞态/真实 worker 26/26、回执/视觉/工具结果 20/20；与全量及彼此存在重叠，不累加为独立覆盖数量 |
| 后端构建、SDK 及执行镜像依赖门禁 | 全部通过；服务与镜像统一锁定 1.0.2，新插件依赖已包含在执行镜像中 |
| 审查索引与链接 | 21 个接口面、379 个声明、0 未归类；43 个整改编号均有落实记录，82 个代码/测试链接均可解析 |

全量测试启动后又完成了容量恢复和人工核对回执的收尾修正，因此最终结论由全量结果和上述受影响路径补跑共同构成，不把它描述为所有测试在同一冻结快照上重新运行。实际命令、结果、日志摘要和当前源码哈希保存在 [验收记录](../web/qa/pi-harness-context-2026-10-09/validation.json)。

Docker 验证使用独立构建的 `zelos-runtime:context-audit-20261009`，镜像 ID 为 `sha256:868ed815e356aa8705fc6e560bb51f866dc9445e26bb75463201649d70c402ae`，未替换现有运行服务。仍未执行的 3 项为本机 LibreOffice 文档转换/预览测试，原因是该测试环境未安装 Office 引擎。外部模型请求采用可控供应商夹具；本轮没有使用用户的真实模型账号重跑生产云端任务。

Windows Node 24 的 `--test-force-exit` 会在连接测试结束时触发 libuv 原生断言；该用例正常运行通过，最终验收使用常规退出方式。

产品边界保持不变：没有恢复累计 token、模型轮次或工具次数上限；未知模型默认 1M。模型真实窗口和单次输出容量依然存在，明确的供应商超限回执会校正当前连接容量。无有效进展、认证错误、用户取消、磁盘故障或不确定副作用仍需安全结束并保留现场，不能宣称任何失败都应无限重试。此次自动化测试不等同于所有真实供应商、第三方扩展及生产网络条件都已验证。
