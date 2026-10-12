# Zelos / XDTerminal 协议与服务化接入

更新：2026-10-12。目标：XDTerminal 调用独立部署的 Zelos 后端执行图纸任务，维护一套 Agent。Electron 继续使用现有 API。本文同时记录实施状态，不能将设计目标当作已经通过的生产验证。

## 协议选择

| 协议 / 接口 | 用途与实现方式 | 在本项目中的位置 |
| --- | --- | --- |
| A2A（Agent2Agent） | 远程能力发现、任务生命周期、消息、产物；支持 HTTP JSON-RPC、HTTP+JSON、gRPC，以及流式更新 | XDTerminal → Zelos 的任务接口。采用官方 `@a2a-js/sdk` 1.3.0，协议 1.0 |
| ACP（Agent Client Protocol） | 编辑器与编码 Agent 的交互，主流传输为 stdio JSON-RPC；远程传输仍须核对具体实现 | 更适合 IDE 集成，本次不接入 |
| ACP（Agent Communication Protocol） | 原 BeeAI / IBM 生态的同名协议，官方文档说明已并入 A2A | 不新增第三套协议 |
| PI 稳定 RPC | `pi --mode rpc` / RPC 入口；stdin/stdout JSONL，自有 `type` 命令和事件 | 可供进程宿主调用，但不是 ACP 或 A2A |
| PI 实验性 Server / Client | 自有 `@earendil-works/pi-protocol`；协议版本 8，长度前缀 + CBOR，hello/request/cancel/response/service_update/attachment；会话 worker 与服务接口 | 参考架构，当前不能当作 Zelos 已安装版本中的稳定 A2A 服务 |
| PI Agent SDK | 进程内 `createAgentSession`，模型、工具、会话、压缩、扩展能力 | Zelos 已使用的 Agent 执行基础，继续复用 |
| MCP | 向 Agent 提供工具、资源等能力 | Agent 内部工具接入，与 A2A 任务接口并存 |

PI 源码核对位置：`C:/Users/zhouh/Desktop/参考源码/pi-main`。

- `packages/coding-agent/docs/rpc.md`、`src/rpc-entry.ts`：稳定 RPC。
- `packages/protocol/src/protocol.ts`、`framing.ts`、`README.md`：实验性自有协议与边界。
- `packages/coding-agent/src/experimental/server.ts`、`services/agent-controller.ts`、`services/agent-controller-provider.ts`：后台服务、prompt/steer/followUp/abort/compact 等能力。
- `src/experimental/commands.ts` 明确为开发入口；`src/core/experimental.ts` 以 `PI_EXPERIMENTAL=1` 控制。包发布清单排除实验入口。
- Zelos 的 PI SDK 锁定为 1.0.2；源码目录的实验实现、上游最新发布、实际安装依赖是三个不同事实。不要将社区 `pi-a2a` / `pi-acp` 适配器描述为 PI 原生协议。

官方资料（核对日期同上）：

- [A2A 规范](https://a2a-protocol.org/latest/specification/)
- [A2A 任务生命周期](https://a2a-protocol.org/latest/topics/life-of-a-task/)
- [A2A 扩展](https://a2a-protocol.org/latest/topics/extensions/)
- [A2A JS SDK](https://github.com/a2aproject/a2a-js)
- [Agent Client Protocol](https://agentclientprotocol.com/protocol/v1/transports)
- [Agent Communication Protocol](https://agentcommunicationprotocol.dev/introduction/welcome)
- [PI RPC](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/docs/rpc.md)
- [PI 自有协议](https://github.com/earendil-works/pi/blob/main/packages/protocol/README.md)

## 分工与任务颗粒度

```mermaid
flowchart LR
  X[XDTerminal：项目、图纸、批次与复核] --> A[A2A 适配层]
  A --> T[Zelos 原有任务服务与数据库]
  E[Electron] --> T
  T --> P[PI Agent SDK + 场景 + Skill + 工具]
  P --> W[独立执行目录与云端运行环境]
```

XDTerminal 决定任务依赖、提交哪些图纸及最终采纳哪个版本；Zelos 负责执行资源、会话、自动压缩、工具、权限与执行记录。A2A 本身不提供并发隔离、业务 DAG、自动重试或恰好执行一次的保证。

图纸识别以一个原始端子排 PDF/DWG 为一个任务，同一文件的页和 CAD 视图保留在同一任务。独立文件并行；关联图纸附带只读项目索引及明确的参考文件，由父级汇总跨文件关系。不得把所有任务塞进同一个可写目录；也不能机械地拆成单页，丢失跨页关系。

### 桌面端预检后的并行派发

图纸场景先清点、哈希并检查全部原始文件的页/视图，保存 `project-preflight.json`，记录候选、排除依据、未渲染布局和待确认项。完成预检后通过 `delegate_tasks` 派发，每项设置 `workspace: "isolated"`，`inputFiles` 列出原始图纸、预检索引、转换信息及必要关联文件的父目录相对路径。不能只凭文件名排除图纸。

每个子任务的工作目录为 `.zelos-tasks/<taskId>/`，显式文件复制到其 `input/`；`subtask-inputs.json` 记录原始相对路径、字节数与 SHA256。子任务继承模型、思考强度、权限、场景和资源选择，拥有独立 PI 会话、MCP 会话、执行目录与命令日志。并行工作数为 3；这是并发数，不是模型轮次或 Token 预算。共享目录仍只允许只读并行，写入须顺序执行。

本地执行器按独立目录调度写操作，命令临时目录通过子进程环境传递，避免并发修改宿主 `process.env`。云端子任务使用分别命名的运行容器。普通文件工具限制在子任务目录内；完全权限 Shell 仍具备当前用户的主机权限，目录分离不能宣称为操作系统安全沙箱。停止父任务会停止未完成子任务，重复委派调用返回已有结果，服务重启不自动重放未知副作用。

每个子任务独立完成下文的交付契约及 `verify_delivery`；父任务收到实际结果、成果 ID 和子目录后，再核验并汇总项目覆盖与跨文件关系。不能仅因委派成功或模型声称完成就认定识别通过。

执行链路回归：`test/subtasks.test.mjs` 使用真实 PI 会话与确定性模型接口，检查云端/本地并行写入、文件隔离、权限、取消、持久化及重启；`test/subtask-workspace.test.mjs` 用互相等待开始标记的两条真实命令证明本机工具重叠执行，并检查临时目录、路径越界和输入保护。上述回归不能替代真实图纸模型验收。

2026-10-12 桌面验收进行中：`C:/Users/zhouh/Desktop/多任务识别` 有 2 份 PDF、5 份 DWG。任务 `57973057-152d-47b8-96a8-c1b1d3dbd1f3` 通过桌面图纸场景提交，采用现有 `deepseek-flash / Max`，按用户要求开启完全权限。已逐文件渲染预检并保存 `preflight/project-preflight.json`，判定 4 份端子排图、3 份非端子排图；原始文件与清单引用的证据图片哈希全部吻合。布局渲染空白和待复核项保留在清单中，不能据此宣称所有 CAD 视图内容均已验证。

首次派发启动了 3 个独立子任务，随后整组被停止，没有完成交付。测试发现并修正：图片型 MCP 回执的 `structuredContent` 中 CAD 渲染范围未进入模型文本上下文；父任务误把自己的技能绝对路径交给子任务；脚本准备前往输出目录写日志使空目录检查失败；已排除的非端子排文件不应继续派发空识别任务。当前按 4 份端子排原图重新验收，旧目录保留为中断记录，尚不能记为识别交付通过。

同日按用户要求先修复桌面交互，不再追加新的识别测试：取消不再重复生成插件错误，旧错误按执行轮次退出当前提示区；简洁模式默认收起过程，失败尝试保留在详情，待授权操作仍直接可见。输入框统一点击/回车发送，提交中禁止重复操作，中文输入确认不发送，迟到回调不能改写另一会话。子任务移至右侧任务与成果面板，按真实任务状态展示计数、执行阶段及问题，历史批次折叠，手动收起后不因轮询重新展开。桌面现有会话已核对到 4 项当前子任务和 7 项历史任务；这不是识别成果验收通过。

交互修复验证：前端 117 项测试通过（含组件输入、异步回调、简洁显示及侧栏刷新回归）；服务端子任务集成 9 项通过，覆盖本地/云端、并行、权限、取消、重启及持久化；前后端构建通过。组件测试使用隔离 DOM 和模拟 API，不调用实际模型。识别质量和最终交付仍需在后续真实图纸测试中单独核验。

### Codex 过程展示复核（2026-10-12）

用户指出上文的“简洁模式默认收起整个过程”过度隐藏信息。本次先研究展示规则；以下是修订依据，尚不是 Zelos 已完成的界面改造。

证据来自本机安装的 `OpenAI.Codex 26.930.7945.0`，只读检查 `C:/Program Files/WindowsApps/OpenAI.Codex_26.930.7945.0_x64__2p2nqsd0c76g0/app/resources/app.asar` 中的发布版渲染代码，没有操作账号、创建测试对话或执行模型请求。编译包包含 Codex 与 ChatGPT Work 的不同展示分支，不能将某一分支概括为所有界面的默认行为，也不能把提示词规范当作实际界面验收。

| 观察对象 | 发布代码中确认的行为 | 对 Zelos 的意义 |
| --- | --- | --- |
| 展示层次 | `conversationDetailMode` 区分 `STEPS_PROSE` 与 `STEPS_COMMANDS`，旧 `STEPS_EXECUTION` 归一到后者。前者运行命令使用自然语言标签，后者可带具体命令。模型输出详细程度、推理摘要程度是另外的配置 | 简洁展示属于界面投影，不能等同于关闭进展沟通、降低思考强度或裁剪会话历史 |
| 进展说明 | 普通本地对话渲染入口传入 `commentaryDisplay: all`；渲染器另支持 `latest`，只保留当前 commentary。Work 紧凑投影另有过滤技术事件、保留用户可见消息的规则 | 不可把 Work 的过滤条件机械套到 PI 消息；需要保留模型面向用户的阶段说明，思考正文与工具日志分层展示 |
| 工具活动 | 最新活动组根据实际未结束工具显示当前动作；组内没有活跃工具但回答仍在进行时显示思考；旧组或结束的组显示语义摘要。摘要按读取文件、检索、命令、修改文件、MCP 来源等聚合 | 显示“正在读取图纸”“已读取文件”等具体动作，不能只有永久“处理中”或一串成功/失败标记 |
| 重复调用 | 连续、成功且符合条件的同一 MCP 工具调用合并为计数入口；失败、未完成、带审批信息或应用展示的调用不会一概当成可合并成功记录 | 保留真实状态与证据；失败尝试可收起，但尚需用户处理的阻塞必须可见 |
| 整段收起 | `EO` 结合最终回答是否开始、取消状态、强制展开、防止自动收起、用户手动选择决定折叠。通常在最终回答开始后才允许整段收起；还存在显式允许提前收起的分支 | 不能执行一开始就只剩一行。手动展开应跨流式更新保持；停止/失败不能伪装成正常结束 |
| 展开交互 | 活动摘要本身是展开入口，详情按需挂载；活动标题切换存在约 1 秒的最短展示间隔，完成摘要可立即切换。已展开内容不是随每次状态更新重新开合 | 删除额外的“详细 / 简洁”文字按钮；用摘要行和悬停箭头，保持键盘可操作及展开状态，避免状态闪烁 |
| 子 Agent | 侧栏分活动与完成列表。每行是名称、默认一行任务摘要和少量状态/时间；任务摘要取目标并缩短，点击整行进入子任务记录，模型信息放在详情头。活动列表初始显示 4 项，完成列表 10 项 | 当前列表不应同时堆叠名称、工具次数、步骤、权限说明、错误正文和输出正文。普通列表只需名称、短摘要/状态，详细内容进入子任务查看 |

可复查的归档模块（均在 `webview/assets/` 下）：

- `app-shared-e32c0e36d554.js`：展示模式与 Work 紧凑投影 `GAn`。
- `local-conversation-thread-abf25c8581ac.js`、`split-items-into-render-groups-a88047ff8091.js`：`all` / `latest` 进展说明分支及权限、问题分离。
- `inline-followup-markdown-3a1110854694.js`：`Ye` 活动状态、`Ue` 摘要统计、`qe` 连续调用分组。
- `sites-end-resource-a842acdd1833.js`：`GD` / `JD` 活动组、`EO` 整段折叠判断、`$g` 展开交互、`r_` 摘要更新节奏。
- `subagent-panel-5589ec8f67ea.js`、`local-conversation-subagents-panel-tab-62d3ca6e611c.js`：紧凑列表、摘要行数和点击进入详情。

从发布包抽取纯展示判断函数，验证了运行中、最终回答开始、手动展开、取消、阻止自动收起、显式提前收起、工具运行/完成和组间切换等 10 个用例，全部通过。研究脚本与结果在本地忽略的 `logs/codex-display-audit.py`、`logs/codex-display-probe.cjs`、`logs/codex-display-audit/probe-results.json`；这不是实机 UI 回放，也不代表 Zelos 的新设计已经通过测试。

官方补充依据：[Codex Prompting Guide](https://developers.openai.com/cookbook/examples/gpt-5/codex_prompting_guide) 将进展说明与最终回答区分，并建议简短的进展沟通；[Developer settings](https://learn.chatgpt.com/docs/developer-settings) 确认命令输出的展示量可配置。两者均未给出完整的界面折叠与按钮规范，具体交互结论以上述安装版本代码为准。

代码构建及核心集成回归 25 项通过；补充核对了并行子任务同名成果的独立版本、下载/打开路径，以及两个真实 MCP 进程分别使用子任务目录。MCP 修复另通过真实 DWG/PDF 渲染及官方传输回归 8 项，确认模型收到图片坐标信息，保留截断提示、取消与会话隔离。原始图纸哈希基线保存在本次本地测试日志中。

一次 A2A Task 对应一次 Zelos 执行会话。`contextId` 关联同一目标的多次执行，不代表共享一个并发可写的 LLM 会话。已完成、失败、取消的 Task 不重新启动；复核或重试创建新 Task，并用 `referenceTaskIds` 关联原结果。等待问题答复属于未结束任务，可以继续。

## Zelos 改造范围

1. 使用官方 SDK 的 JSON-RPC 编解码和请求分发，接入现有 Nest/Fastify。
2. 增加可撤销的服务凭证，只存密钥摘要；凭证只访问 A2A 及其文件接口，不能拿它调用账号设置等普通 API。
3. A2A 创建任务复用 `TasksService.create`，原子记录协议映射及去重键。相同 messageId、不同内容必须报错。
4. 服务任务使用独立云端任务目录，不落入用户默认工作空间；继续加载账号扩展、场景和必需 Skill。
5. 把原任务状态映射为 A2A 状态，提供异步提交、查询、列表、取消、SSE。客户端断开只停止订阅，不取消任务；重连先读当前快照。服务重启中断必须显式报告，不能伪报成功或自动重放未知副作用。
6. 提供上传和授权下载；首版只接受本服务上传文件引用，不下载任意外部 URL。大文件走 multipart，不放入 JSON/base64 请求。
7. 允许传入场景、模型选择、提示词、业务输入、结果 Schema 与结果文件名；执行前校验配置，交付前校验 JSON。Schema 校验只能证明结构，不证明电气识别正确。
8. 固化终态快照及结果版本，避免 GUI 后续操作改变既有 A2A 结果。

首版仅公布 JSON-RPC 1.0 和 SSE；不宣称支持旧 0.3、gRPC、Webhook、跨主机 worker 调度或崩溃后任意工具的无损续跑。可使用查询/SSE 完成 XDTerminal 集成；后续有明确需求再增加可选传输。

## XDTerminal 改造范围

源码：`C:/Users/zhouh/Desktop/XDTerminal`。

- `server/api/src/infrastructure/recognition/drawing-worker.mjs` 当前管理本地 Python 进程。
- `server/api/src/application/drawings/managed-worker.mjs` 当前管理批次、尝试、资产和识别证据；这是远程执行适配的主要边界。
- `server/recognition/src/xdterminal/drawing/api/model_client.py` 的 `generate_json` 是单次模型调用；仅替换这里会继续受原有程序步骤控制，不能完整发挥 Agent 主动查看能力。
- `DefaultRecognitionProcessor` 当前在流水线外加锁，不能把增加线程数等同于批量 Agent 并行。

实施步骤：

1. 保留图纸导入、资产哈希、CAD 转换来源、批次、人工复核、结果版本和业务入库。
2. 添加远程识别执行器，在任务层提交完整图纸识别请求；通过服务端保存 Zelos 地址和凭证，不将密钥交给浏览器。
3. 上传原图及必要的关联资料，保留源资产 → 上传文件 ID 的映射；按文件哈希复用上传记录。
4. 保存 `batchId/jobId/attempt → messageId/contextId/taskId`。网络失败先查询或用同一 messageId 重投；业务重试则新建 messageId / Task。
5. 接收状态、问题和产物；后台轮询作为断线兜底。取消批次时逐个请求取消，并等待各任务的实际结果。
6. 下载 JSON、Excel、证据图片；校验哈希、Schema、文件覆盖与来源坐标，再进入已有复核和入库逻辑。未通过校验不得显示识别成功。
7. 在同一批真实样本上对照现有实现，检查识别率、遗漏、耗时、并行干扰、长上下文压缩及失败恢复。达到标准后再切换默认执行器。

## 实施记录

- [x] 协议与源码调研，明确两端边界。
- [x] 引入官方 A2A JS SDK 1.3.0。
- [x] Zelos 协议、认证、文件、结构化结果和任务适配。
- [x] 协议客户端集成测试、并行与故障测试（范围见下文）。
- [x] XDTerminal 远程执行器接入、实际 HTTP 跨系统联调、结果校验及原有流程回归。
- [ ] 真实模型 / 工程图纸对照、跨原件项目关联及长程吞吐验收；通过后再切换默认执行器。

2026-10-11 第二步已在 XDTerminal 仓库实施：官方 A2A 客户端、文件哈希缓存、提交前持久化、并发任务、重启恢复、取消和问题答复、JSON/Excel/页图下载及本地校验。设置入口已补齐：在“设置 → 云端 Agent”配置连接，在“图纸识别”选择执行方式；保留既有 Codex / 模型接口流程，默认仍为 `local`。连接配置加密持久化，兼容 `XDTERMINAL_DRAWING_EXECUTOR` / `ZELOS_AGENT_*` 环境初始值，页面保存后优先。切换只影响新批次，已有批次和重试保留原执行器，本地/云端可同时处理；同服务凭证更新验证已有任务访问权限并重新连接跟踪器。部署与验收说明见 XDTerminal 的 `docs/zelos-agent-integration.md`。

当前客户端采用状态轮询与失败退避，不依赖 SSE 保持连接。项目图页会附带同一原件及转换证据，但不自动上传整个项目或实现跨文件依赖图。识别过程由 Zelos Agent 自主执行，本地 Python 仅负责业务结果校验等确定性处理。

## 已实现的接口

| 入口 | 认证与行为 |
| --- | --- |
| `GET /.well-known/agent-card.json` | 公开能力描述，无账号内容；声明 JSON-RPC 1.0、SSE |
| `POST /api/a2a` | 服务 Bearer 凭证；必须带 `A2A-Version: 1.0` |
| `POST /api/a2a/files` | 服务 Bearer 凭证；multipart 单文件上传，返回 `id/url/content_hash` |
| `GET /api/a2a/files/:id` | 服务 Bearer 凭证；只下载本账号服务上传文件或服务任务成果 |
| `GET /api/a2a/credentials` | 原有账号 Cookie；只列出名称、权限、时间及撤销状态 |
| `POST /api/a2a/credentials` | 原有账号 Cookie；创建凭证，明文仅返回一次 |
| `DELETE /api/a2a/credentials/:id` | 原有账号 Cookie；撤销凭证 |

支持的 RPC 方法：`SendMessage`、`SendStreamingMessage`、`GetTask`、`ListTasks`、`CancelTask`、`SubscribeToTask`。不支持的方法通过协议错误返回。未声明的 Webhook、Extended Agent Card 不会假装可用。

凭证属于账号，多个凭证可访问该账号的服务任务，方便密钥轮换；无法访问其他账号任务或普通聊天文件，也不能调用账号管理接口。运行权限固定在凭证创建时，任务请求不能自行改为完全权限。

用登录后的 Cookie 创建凭证，请求体为：

```json
{"name":"XDTerminal","permissionMode":"full"}
```

`full` 使用已有完全权限执行方式，适合获授权的后台脚本；`default` 保留工具审批，XDTerminal 必须处理等待输入。模型仍来自该账号的 Zelos 配置，调用方只可选择模型 ID 和思考程度，不传供应商密钥。

服务端部署配置：

```dotenv
A2A_PUBLIC_URL=https://zelos.example.com
A2A_MAX_FILE_MB=128
AGENT_CONCURRENCY=2
```

`A2A_PUBLIC_URL` 是客户端可以访问的稳定服务 Origin，不包含 `/api/a2a`，不要填容器内部地址。云端 Compose 自动使用 `ZELOS_DOMAIN`。远程部署使用 HTTPS。`A2A_MAX_FILE_MB` 为上传限制（1–512 MiB），不是执行时长、模型轮次或 token 预算；原有云端工具单份成果登记仍为 20 MiB。单任务最多 100 个输入文件，应按关联组拆分。运行图纸转换仍需原有云端运行镜像和相关转换依赖。

SSE 先返回当前 Task，随后发送状态 / 产物更新；每 15 秒发送心跳。中断订阅不会中断任务。重连先 `GetTask`，非终态再 `SubscribeToTask`；终态订阅按规范返回不支持，请直接取结果。快照用于断线对账，不承诺重放每条 token 或每次工具事件。

进度元数据包含 `phase`、最近一次工具开始 / 结束的 `progress`，不输出工具密钥或原始参数，不虚构完成百分比。服务任务的完成、问题及重启事件交由调用方展示，不重复生成桌面通知。

## 任务数据约定 v1

这是 A2A 标准 Data Part 中的 Zelos 业务约定，不向 A2A 顶层增加私有字段，也不冒充通用 A2A 标准参数。未知选项拒绝，避免调用方以为配置已生效。

```json
{
  "jsonrpc":"2.0",
  "id":"submit-001",
  "method":"SendMessage",
  "params":{
    "message":{
      "messageId":"xdterminal-job-001-attempt-1",
      "role":"ROLE_USER",
      "parts":[
        {"text":"检查这些图纸，识别端子排，主动查看局部和原生文字，保留证据与待复核项。"},
        {"data":{
          "type":"zelos.task.v1",
          "scene":{"id":"drawings","templateId":"recognize"},
          "fileIds":["替换为上传接口返回的UUID"],
          "batchId":"batch-001",
          "externalTaskId":"job-001",
          "thinkingLevel":"high",
          "input":{"sourceProject":"龙湖项目","reviewRequired":true},
          "resultFile":"structured-result.json",
          "resultSchema":{"type":"object","required":["terminalStrips","reviewItems"],"properties":{"terminalStrips":{"type":"array"},"reviewItems":{"type":"array"}}}
        }}
      ]
    },
    "configuration":{"returnImmediately":true,"historyLength":0}
  }
}
```

上面的 Schema 仅演示交互结构；XDTerminal 应传真实的端子识别 Schema，不能把示例当作完整领域校验。`scene` 指定实际场景并自动加载必需 Skill；AgentCard 中的 `skills` 是能力描述，两者不是同一个加载机制。

可选字段：`scene`、`fileIds`、`model`、`thinkingLevel`（low / medium / high / xhigh）、`batchId`、`externalTaskId`、`input`、`resultSchema`、`resultFile`。结果文件名为单个 `.json` 文件名，默认 `structured-result.json`。支持 draft-07 / 2020-12 的本地 Schema 引用；不加载外部 `$ref`，不执行异步 Schema，不验证 `format` 注解的业务含义。

服务端要求 Agent 登记指定 JSON 成果，交付时再次解析与校验；缺文件、非法 JSON 或 Schema 不符，A2A 状态为 `TASK_STATE_FAILED`，`metadata.validation` 解释失败。通过时返回 JSON 文件及 `structured-result` 数据产物。原有执行记录保留，Schema 失败不等于原始模型调用未执行。

输入也可用标准 `url` Part，地址必须是本服务上传接口返回的文件 URL；暂不接受外部 URL、Windows 路径和内嵌 base64。普通 JSON Data Part 可作为业务资料；含 `type: zelos.task.v1` 的配置 Part 每条消息只能一个。

返回的 `result.task.id` / `contextId` 必须立即保存。`messageId` 在同一账号内去重，字段顺序不影响判定；同 ID 的不同内容会被拒绝。任务、首次消息去重记录、A2A 映射在同一事务中写入，网络丢失响应后可以原样重投。

### 查询、取消、答复和复核

```json
{"jsonrpc":"2.0","id":"poll-001","method":"GetTask","params":{"id":"返回的taskId","historyLength":0}}
```

`GetTask` 的 `result` 直接是 Task。`ListTasks` 可按 contextId、status、更新时间过滤，支持 pageSize / pageToken；默认 50，最大 100。historyLength 默认为最多 100 条，设为 0 不返回聊天正文。列表默认不携带产物，需要时设 `includeArtifacts: true`。

取消使用 `CancelTask` 与 `params.id`；只有执行器实际停止后才返回取消终态，已完成任务不能取消。网络断开不等同于取消。

等待用户或工具授权统一投影为 `TASK_STATE_INPUT_REQUIRED`，问题位于 `status.message.metadata.question`。答复时发送文本，并附 `message.taskId/contextId` 与以下 Data Part：

```json
{"type":"zelos.task.v1","questionId":"服务端返回的问题ID"}
```

答复请求不要混入文件或新的模型 / 场景配置。工具审批选项使用返回的问题选项原文。首版不把对运行中任务的任意消息隐式当作 steering；新工作创建新 Task，等待答复则使用 questionId。

复核或重试：使用新 messageId，不带 message.taskId，填写原 contextId 和 `referenceTaskIds: ["原taskId"]`。服务端带入被引用任务的输入文件、登记产物和结果摘要，创建独立会话。不会复制整个历史上下文，也不会重开旧 Task；更复杂的跨任务资料选择由 XDTerminal 显式提供。

## 验证与当前边界

实现文件：`server/src/a2a-api.ts`、`a2a-service.ts`、`a2a-contract.ts`、`a2a-auth.ts`、`a2a-schema.ts`。数据库迁移随现有启动流程运行；离线备份包含新表，恢复后服务凭证全部撤销，须在新实例重新签发。

验证命令（server 目录）：

```text
npm run build
node --test --test-concurrency=1 test/a2a.test.mjs test/a2a-harness.test.mjs
node --test --test-concurrency=1 test/task-scenes.test.mjs test/agent-permissions.test.mjs test/workspace-lifecycle.test.mjs test/workflow.test.mjs
```

- 官方 JS 客户端实际 HTTP / SSE：发现、认证、上传下载、账号隔离、并发提交去重、不同内容冲突、独立并行、取消、断线任务继续、Schema 失败、终态不可重开、关联复核、问题答复、分页过滤、服务重启、凭证撤销与备份恢复。
- 实际 PI Harness + 确定性模型接口：A2A 创建独立任务，自动加载 `terminal-strip` 正文，读取其参考文件，通过真实 read / write / read_file / finish_task 生成并核验 JSON，保留原生会话并经 A2A 下载。
- 原有场景、工具审批、工作空间生命周期、备份恢复回归。

2026-10-11 验证结果：构建通过；A2A / 实际 PI Harness 测试 12 项通过；原有相关回归 25 项通过。另补测了已结束任务的订阅错误、流中撤销凭证、阻塞式 SendMessage 和分页；协议错误能被官方客户端识别，不退化为普通 HTTP 500。

上述测试证明协议和执行链路，不代表真实模型的图纸识别率。XDTerminal 已接入并通过隔离的实际 HTTP 联调：两个并行任务、客户端重启不重复执行、完整成果进入复核、缺少页图拒绝成功。模型执行在该联调中使用确定性结果；批量真实 PDF/CAD、吞吐与长程任务压测仍待执行。Zelos 仍为单应用写入者，不因 A2A 接入就获得多副本 worker 集群。执行因服务重启中断时显式报告失败及 interrupted 元数据；已持久化的等待问题仍可答复。不盲目自动重放可能有副作用的工具。

### 图纸测试成果与迁移契约

GUI 场景和自动识别测试统一交付 XDTerminal 的文件形式：每份图纸一个结果目录，包含 `terminal-result.json`、`terminal-result.xlsx`、页图、裁剪/证据图、`manifest.json`、`layout.json`、`crop-manifest.json`、`review-queue.json`、`validation-report.json` 和 `recognition-report.md`。沿用相同业务 Schema、字段和 Excel 导出结构，不另建测试专用结果格式。

Skill 的 `verify_delivery` 命令检查上述文件、页码/尺寸/相对路径、源文件哈希、JSON 与 Excel 全工作表一致性、复核与报告绑定，输出附加的 `delivery-manifest.json` 文件索引。可用 `--archive` 生成保留目录结构的 ZIP。`scripts/verify-terminal-recognition.mjs` 会在模型结束后再次运行该检查，缺文件或不一致返回失败，不能只以 Agent 完成状态判定测试成功。

接线网络属于识别范围而非文件扩展名：需要电缆和拓扑时，测试使用 `--require-connectivity`；缺少网络或其审计输入即不通过。`delivery_valid` 不代表视觉识别准确率，不会清除待复核项或补造关系。正式迁移还需验收业务内容。

当前 XDTerminal 的 A2A 接收器仅下载核心 JSON、Excel、manifest、layout 和完整页图。完整裁剪、标注图和原始响应可随 ZIP 保存，但接收器尚未自动同步全部附件。本次统一测试交付契约没有改变该传输边界，也没有改动 XDTerminal 的识别历史。
