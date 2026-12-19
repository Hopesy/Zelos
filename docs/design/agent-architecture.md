# Agent 架构与 A2A 合同

结构核对：2026-12-15；历史验证记录保留各自日期。当前源码基线：一个 Zelos 应用、Pi SDK 1.10.0、pi-code 1.10.3 宿主 hook 适配，包含持久原图清单、派发去重、问题查询和宿主交付门槛。最新上游对照与兼容修复见 [Pi 接入与升级](pi-integration.md#pi-110)；实际部署、真实图纸验收及 XDTerminal 项目级 A2A 接入进展见 [TODO](../exec-plans/README.md)。

## 1. 系统边界

本机 [CLI](cli.md) 的 `exec / resume / status` 在指定项目目录执行，复用应用的 TasksService、AgentService 和 LocalExecutor。v3 存储由本机管道服务管理共享 SQLite，各 CLI 会话使用独立表前缀；通过进程内 DeviceExecution 传输保留目录授权、任务作用域与回执，启动时延后队列直到模型和执行器就绪。调用方可直接传入现有业务 Skill、任务提示及环境。CLI 的 stdout JSONL 用于本机子进程接入，A2A 用于独立后端服务接入。完整目录合同见 [统一存储布局](storage-layout.md)。

Vue 工作空间与 Electron 共享 NestJS/Fastify API。Pi `AgentSession` 嵌入服务进程，不另建一套模型主循环。生产使用 PostgreSQL；本地开发和内置服务使用 SQLite，保留旧 PGlite 迁移读取器。普通任务、常驻云端助手和项目主 Agent 共用会话、权限、文件、模型、工具、输入 outbox 与执行回执能力。

一个 Agent 是独立任务和模型会话，不是另一套 Zelos 桌面。当前保持单应用实例写入数据库和原生会话；执行租约用于隔离失效回调，不表示已经支持多副本 worker 集群。执行器可位于云端容器或已授权的桌面目录；可选独立执行服务的职责见 [运行部署](operations.md)。

```mermaid
flowchart TB
    X[XDTerminal：项目与原件] --> A[A2A]
    D[桌面或网页：内置图纸场景] --> M
    A --> M[项目主 Agent：预检与协调]
    M --> T[任务调度、持久消息、执行回执]
    T --> C1[子 Agent：原图 A 全部页/视图]
    T --> C2[子 Agent：原图 B 全部页/视图]
    C1 --> F[独立目录、检查记录、成果引用]
    C2 --> F
    F --> M
    M --> O[项目汇总与 A2A 成果]
    O --> R[XDTerminal：校验、复核与业务采纳]
```

主 Agent 负责业务预检、分类、任务范围、必要参考材料和汇总；子 Agent 执行场景 Skill 并交付；宿主代码负责授权、调度、持久化、取消、消息和文件归属。XDTerminal 管理业务项目、原件与转换资产、人工复核及入库。

## Pi 接入与升级

Pi `AgentSession` 持续管理模型会话主循环、原生投影、工具管线、扩展生命周期及上下文压缩。Zelos 负责主子任务、权限、持久消息、执行传输和交付。接入优先使用公开 API；当前 19 项内部模块和四组会话成员适配集中在 `apps/server/src/pi/`，运行时和构建共用同一合同清单。

后端构建自动检查分散的 SDK 深层导入、内部成员访问、固定版本及接口形状，实际行为由真实 Pi 会话与 worker 回归覆盖。公开入口、保留适配的原因、升级步骤和本轮验证记录见 [Pi 接入与上游升级合同](pi-integration.md)。

## 2. 常驻助手与项目协调器

常驻助手使用 `assistant_main` 固定主对话，后台任务有自己的会话。事项（responsibility）、实际执行任务、周期/单次跟进、证据工作记录和长期偏好分别持久保存，不能把一段聊天或连接成功当成已经开始持续监控。

现有 `assistant-store.ts`、`assistant-work.ts`、`assistant-tools.ts`、`assistant-subscriptions.ts` 实现事项、跟进、幂等事件与工作记录；`assistant-browser.ts` 管理持久浏览器、观察与用户接管。暂停助手、停止一个任务、取消未来跟进和撤销授权是不同动作，按版本/墓碑阻止旧事件启动新工作。浏览器 profile 可保留，但网站登录/MFA 和有效期仍取决于网站。

每次异步协作以 `coordination_id` 标识。协调器与常驻助手共享一个预留协调槽。普通工作槽由实例统一分配，执行环境与供应商容量仍可能影响实际吞吐。

本机 `LocalExecutor` 另外管理工具调用容量：普通工具默认最多占用 8 个执行槽、128 个等待位。独立子任务之间允许并行，同一子任务内保留读写顺序，共享目录写入独占普通工具调度器。文件上下文查询使用 4 个槽和 24 个等待位；插件 RPC 使用 8 个槽和 32 个等待位；插件应答、轮询与关闭使用独立的 8 个槽和 24 个等待位，使等待宿主答复的插件仍可接收控制消息。日志及预览资源读取沿用单独的 24 请求上限。队列满时返回 `EXECUTOR_BUSY`，当前调用尚未进入工具实现。

显式执行截止时间从进入本机调度开始计算，排队取消会立即移出队列并保存终态回执；相同调用 ID 的后续查询沿用回执。运行中的调用在工具退出、清理及回执保存完成后释放执行槽。关闭执行器采用单次清理流程并停止接收新调用。服务侧回执保存按等待实例核对归属，同一等待实例只接收一次终态结果，迟到回调保留当前等待者。2026-10-31 的实现与验证见 [执行层优化记录](../histories/desktop-pi-evolution.md#executor)。

<a id="unified-agent-limits"></a>
### 统一子 Agent 配置与调用方调度

2026-12-16 用户确认所有调用系统共用一份配置。普通任务按需调用 `spawn_agents` 创建独立工作单元，或直接完成。调用方可并行提交多个普通任务。模型观察节点仅执行结构化推理。账号身份、模型与业务资源分别绑定。

在 Zelos 实例的数据目录保存 `agent-limits.json`，可使用以下示例。初始工作槽沿用 `AGENT_CONCURRENCY`，缺省 4。

```json
{
  "agent": {
    "maxConcurrency": 20,
    "maxChildren": 16,
    "maxDepth": 1
  }
}
```

| 配置 | 默认值 | 适用范围 |
|---|---|---|
| `maxConcurrency` | 环境初值 | 1–64，实例内独立工作和各级子任务共享。协调等待释放工作容量，协调器共用一个预留槽。 |
| `maxChildren` | 100 | 0–10000，每个父 taskId 累计创建的直属子任务总数。单次最多 100 项，跨批、同步与异步合计。重放与原任务恢复沿用已有名额，启动替换承接旧名额。 |
| `maxDepth` | 1 | 0–8，根为第 0 层，默认只允许直接子任务。更深层通过异步隔离委派，文件从直属父目录复制，主任务仍负责对外交付。 |

创建数或深度为 0 时关闭创建能力，独立请求仍可并行。工具目录在会话装载时生成，派发事务再次检查当前策略。缩容保留运行中及已登记的任务。调度器约每 3 秒检查文件，异常沿用最近有效配置，移除后回到初值。旧 `global` 读取为共享工作槽，旧 `accounts` 覆盖退出调度。配置按运行实例生效，各自独立启动的 CLI 进程由调用方安排跨进程并发。

按用户指定的 XDTrace `agy-cli` 路线评估。批次依赖、页级工作目录、区域拆分、复核、CAD 核验、重试接续和成果采纳由 XDTrace 组织。Zelos 按一次委派执行一个独立工作单元，支持带工具写入、只读复核、主会话结果、用量、取消与恢复。使用独立工作目录或按区域隔离写入，再由调用方校验合并。见[基准与待验收项](../histories/desktop-pi-evolution.md#xdtrace-agy-20261216)。

## 3. 派发、上下文与输入

`spawn_agents` 异步保存并立即返回子 taskId；主 Agent 可以继续工作、调用 `wait_for_agents`，或结束本轮正文，由消息唤醒下一轮。`delegate_tasks` 保留同步兼容，父任务让出工作槽，子任务经同一队列准入、顺序控制和执行，整组结束后父任务重新取得容量并返回数组；已建立的异步项目不混用共享目录同步委派。

图纸项目先调用 `register_project_sources({sources:[{path,disposition,reason?}, {fileId,disposition,reason?}]})`，每项只给 path/fileId 之一。宿主从实际字节计算 `sha256:<hash>` 身份；同内容多引用合并。分类为 `pending`、`process`、`excluded` 或 `reference`，后两者必须提供依据。全部显式附件必须入清单；目录中的原图仍由主 Agent 清点，登记 API 不自动证明整个目录没有遗漏。下面的 sourceId 使用登记工具返回值。

```json
{
  "mode": "parallel",
  "tasks": [
    {
      "title": "识别原图 A",
      "prompt": "读取预检索引，处理原图 A 全部页与视图，按场景 Skill 校验交付。",
      "workspace": "isolated",
      "sourceId": "sha256:<登记工具返回的 A 原件哈希>",
      "inputFiles": ["drawings/A.pdf", "preflight/project-preflight.json"]
    },
    {
      "title": "识别原图 B",
      "prompt": "处理明确附加的原图 B，保留来源身份并报告待复核项。",
      "workspace": "isolated",
      "sourceId": "sha256:<登记工具返回的 B 原件哈希>",
      "inputFileIds": ["父任务显式附件的完整 UUID"]
    }
  ]
}
```

每次派发 1–100 项，异步项必须 `workspace=isolated`。`wait_for_agents({"timeoutMs":30000})` 最多等待 30 秒状态变化；这是单次等待，不是图纸任务总时限。

| 内容 | 当前行为 |
| --- | --- |
| 会话与历史 | 子任务使用独立 Pi SessionManager / session_path，不复制父对话；背景通过 prompt 和明确材料传递 |
| 模型、权限与资源 | provider/model 按派发参数、Agent 角色、账号子任务默认配置、父任务的顺序选择，使用该供应商的账号凭证；默认继承思考等级、场景和资源选择；只读子任务降为 plan；在自身上下文加载 Skill/MCP |
| `inputFiles` | 父目录内明确的普通文件，复制到子目录 `input/`；保留相对路径，记录大小和 SHA256 |
| `inputFileIds` | 父任务显式附件的子集；不默认继承父附件全集或项目近期文件 |
| 目录 | 本机 v2 的 workspaceLayout=3 任务使用应用数据 `state/executors/<deviceId>/projects/<项目哈希>/tasks/<taskId>/`；`.zelos/runtime/tasks` 为协议逻辑引用。旧 layout=2 / 缺省 layout 保持历史目录兼容。云端仍在私有工作区内隔离。独立目录含显式输入和本任务成果；公共资源从父项目加载 |
| 工具、图片与产物 | 每个子任务独立回执、MCP 会话和结果；主 Agent 按摘要及引用读取，不全量接收图片和日志 |

`project_sources` 保存版本化 `zelos.project-sources.v1` 清单。已登记项目按 `coordination_id + sourceId` 唯一约束派发，每项必须携带完整原件，其他输入必须在清单中且为 reference，不能以拆分页替代或一次混入多份原图。派发后冻结来源和引用集合；快照哈希不符拒绝新建，恢复使用已验证快照。页数和 CAD 转换覆盖在交付时再次检查。目录分离与宿主附件筛选不是对完全权限 Shell 的操作系统隔离承诺。

## 4. 通信与生命周期

协作消息沿同一运行内的直属父子关系传递。嵌套任务由直属父任务协调，调用方通过根任务查看各层待答问题及任务归属。

| 接口/消息 | 语义 |
| --- | --- |
| `send_agent_message` / information | 传补充业务事实，可唤醒协调等待的接收方 |
| question | 子任务 `to=parent` 请求业务澄清，保存后挂起当前子任务 |
| answer | 主任务回复子任务，`requestId` 必须关联该子任务发来的 question messageId |
| progress | 被动保存，下一轮读取，不单独触发模型执行 |
| delivery / failure | 宿主根据子任务终态生成，携带检查、摘要、目录及成果引用，恢复时补齐缺失通知 |
| `ack_agent_message` | 接收方确认已处理；只能确认已经进入本会话的消息，不表示业务交付通过 |
| `list_agent_messages` / `GET /tasks/:id/agent-messages` | 按当前参与者查收发历史；`before` 游标、`limit` 1–100、`questionsOnly` / `unresolvedOnly`；不暴露兄弟私有消息 |

`agent_messages` 与接收方 `agent_input` 事件在同一事务写入；sender + operation_key 相同且内容一致时返回同一 messageId，内容冲突拒绝。消息带项目身份、源/目标 taskId、关联问题和发送 epoch；外部资料和子任务结果仍是有来源的数据，不提升为用户授权或系统规则。

投递复用 `agent-inputs.ts` 的持久 outbox，经 Pi 原生 API 在安全边界消费，通过 JSONL 与 `input_delivered` 对账。**已保存、已注入会话、已确认处理、执行已完成**是四个不同事实。问题查询返回 `awaiting_answer / answered / processed / invalidated`、关联回答与处理时间；同问题同回答幂等，不同回答拒绝。终止和恢复会使未答旧问题失效；检查点提供未答总数及有限 ID，可分页取完整内容。更完整的崩溃窗口、压缩恢复与调度矩阵仍见 COM-02/COM-03。

主任务有活动子任务时进入 `waiting + phase=coordinating`，保持可唤醒；未被新补跑替代的失败任务阻止项目完成。权限或用户信息问题继续走宿主 `questionId` 答复，主 Agent 的业务回复不替代授权。

取消项目先关闭主任务派发，再停止子任务，避免迟到结果重新唤醒。主任务失败、取消或因模型截断、上下文恢复异常而阻塞时，在同一事务关闭未完成的各层子任务，提交后停止在途执行并保留已有成果。消息不会复活终态任务。

## 5. 恢复、补跑与上下文压缩

协作任务使用 task_attempts 租约和 execution_epoch 隔离旧执行者。服务重启保留排队任务和消息，运行中断标为 `interrupted`，不自动重放结果不明的工具。排队子任务能否继续受主任务状态约束；主任务中断不等于整个项目可无条件自动恢复。

活动项目用 `retryOf` 恢复失败、阻塞、取消或中断的子任务，默认保留原 taskId、名称、目录、输入清单、会话及成果。恢复说明作为协作输入进入已有会话，不覆盖原始 prompt；目录输入沿用并校验已保存快照，附件维持原 ID。仍有活动执行、资源或上下文操作、未确认工具回执时拒绝恢复。

仅对没有会话、工具操作或成果等实际执行证据的启动失败，可额外传 `replaceFailedStartup=true`，纠正初始化输入，并在同一事务中移除旧任务记录、以原名创建替代任务。替代任务不依赖旧输入快照；旧工作目录不删除，派发回执更新到新 taskId。历史 `retryOf` / `superseded_by` 链仍可读取，但不会自动迁移。终态 A2A 通过新关联 Task 处理；自动选图复用旧成果及新汇总版本仍待实现。

Pi JSONL 保存原始条目、分支、压缩、context_edit 和用量；有效模型上下文由 SDK 当前叶子投影生成，桌面历史显示不等于全部发送给模型。宿主检查点在构造上下文前核对消费记录，补充目标、计划、成果版本、工具回执、当前子任务及近期消息状态。可用 `get_task_state` / `wait_for_agents` 查询更多事实；截短列表不能视作全部任务。

自动上下文压缩在聊天消息流中保留独立记录。持久化的 `agent_recovery` 事件提供开始、重试和结束状态，`agent_compaction` 以相同操作 ID 关联摘要、原生条目 ID、时间及压缩前后的 token 用量（压缩后为估算值）。运行时显示压缩动画，完成后可展开摘要；折叠执行过程、切换简洁/详细模式及刷新历史时均保留记录。失败、取消和中断分别展示，后续执行使用新的操作身份，SSE 重放按身份去重。Pi 在最终回复之后触发的压缩记录按顺序显示在该回复之后。

每个 Agent 单独压缩。原图、页/布局、区域、原始识别响应及合并进度仍应由 Skill 写入可回读文件。模型摘要不能覆盖已发生的副作用或代替完整覆盖清单。保留单次输出/上下文物理边界，不新增累计 token、模型轮次或工具次数配额；认证错误、磁盘故障、无进展和不确定操作不能无限自动重试。

## 6. 文件交付合同

图纸识别使用 XDTerminal 权威导出的 `extract-terminal-strip-drawings`、业务校验脚本及 v4 数据 Schema。单图以 `caller-result.json` 封装原件身份、完整页范围、业务数据和附件清单；页图、局部证据、原始响应、业务 JSON 与 Excel 按 Skill 合同生成并登记。

业务脚本由同源 Skill 执行，接收端继续核对 JSON、引用、Excel 与业务约束；真实准确率按原图和固定分母验收。业务资源通过 `scripts/sync-xdterminal-resources.mjs --check` 验证同源摘要。旧 terminal-strip 源码保留用于既有评分及算法回归，退出内置资源注册、发行打包和默认核验。

子任务成果保持自己的 taskId、相对路径、哈希与版本，同名文件不覆盖。登记原图的项目在主任务文件面板和 A2A 中只投影本轮、当前 execution_epoch 已通过宿主核验的文件版本；复检开始或恢复后撤下旧选择，文件本身保留在子任务。未登记原图的旧项目保持兼容行为。具体展示时机见 [界面规范](interface.md)。

父任务用 `verify_project_delivery({taskId,directory})` 调用固定合同核验器。桌面保存本地快照并回传元数据；服务端通过受控文件读取校验数据 Schema、声明页范围及来源/附件哈希。数字化继续通过独立 SkillRuntime 核对成果和宿主回执。登记时再次核对字节、epoch 和验收 attemptId，保存 `zelos.drawing-delivery.v1` 证明。缺少合同的请求记录明确失败，合同与路径规则见 [项目输出](project-output.md#核验入口与合同选择)。

父任务 `project_delivery` 是 `zelos.project-delivery.v1`：包含来源修订、运行状态、交付状态、人工复核状态和逐来源证据引用，内容变化生成新版本和事件。`finish_task` 与最终落库均核对全部登记原件；待分类、缺交、旧 epoch、缺少登记文件或未通过核验都不能 completed。`reviewStatus=pending` 和 `recognitionAccuracyVerified=false` 明确保留人工验收边界。终态后关联新运行、复用未补跑成果及项目总归档仍待实现。

人工核对 `finalize_review` 将原结果与人工 sidecar 留存，复制原始证据，重建标准 JSON/Excel、标注和核对 HTML，完整复检后生成新目录与 ZIP；不覆盖原结果。

## 7. A2A 外部接口

A2A 为外部协议边界，采用 `@a2a-js/sdk`、协议 1.0；Pi 稳定 RPC 是 stdio JSONL，不是 A2A；ACP 的编辑器协议及 Pi 实验 Server/Client 也不替代本合同。能力声明与实际加载场景不同：请求中的 `scene` 才选择 Skill。

| 入口 | 行为 |
| --- | --- |
| `GET /.well-known/agent-card.json` | 公开能力发现，无账号数据 |
| `POST /api/a2a` | Bearer 服务凭证与 `A2A-Version: 1.0`；JSON-RPC / SSE |
| `POST /api/a2a/files` | multipart 上传，取得本服务文件 ID 和 URL |
| `GET /api/a2a/files/:id` | 按账号和 A2A 主子任务关系授权下载 |
| `/api/a2a/credentials` | 原有账号 Cookie 创建/列出/撤销服务凭证；令牌明文只返回一次 |

支持 `SendMessage`、`SendStreamingMessage`、`GetTask`、`ListTasks`、`CancelTask`、`SubscribeToTask`；不支持的方法明确返回协议错误，不声明 push notification 能力。凭证属于账号，权限由创建时的 `default/full` 固定，请求不能提升权限。模型密钥保留在账号服务，不由 XDTerminal 提交。

以下示例文件 ID 需替换为上传结果：

```json
{
  "jsonrpc": "2.0",
  "id": "project-1",
  "method": "SendMessage",
  "params": {
    "message": {
      "messageId": "project-1-submit-v1",
      "role": "ROLE_USER",
      "parts": [
        {"text": "预检这批原始图纸，按原件并行识别，逐图核验后汇总。"},
        {"data": {
          "type": "zelos.task.v1",
          "executionMode": "project",
          "scene": {"id": "drawings", "templateId": "recognize"},
          "fileIds": ["上传返回的 UUID"],
          "batchId": "project-1"
        }}
      ]
    },
    "configuration": {"returnImmediately": true, "historyLength": 0}
  }
}
```

`zelos.task.v1` 是标准 Data Part 中的业务约定。普通请求省略 `executionMode` 或传 `agent`。旧 `single` 和 `project` 继续使用同一 Agent 执行入口，`project` 提前建立协调身份。`observation` 保留无工具推理。`projectDelivery`、`rerunProject` 按资料合同触发。另支持 `scene`、`fileIds`、`modelProfile`、`model`、`resources`、`projectDelivery`、`thinkingLevel`（low/medium/high/xhigh/max）、`batchId`、`externalTaskId`、`input`、`resultSchema`、`resultFile`、`questionId`。`modelProfile` 引用账号内命名模型配置，任务保存加密快照及版本，子任务/补跑继承；管理接口及选择规则见 [独立服务方案](xdterminal-service-deployment.md#3-单实例模型配置与切换)。`resources` 固定调用方 Skill/MCP/执行入口；`projectDelivery` 固定每份原件的范围、业务 Schema 和成果封装，具体见 [调用方项目交付](project-output.md#调用方项目交付)。未知字段拒绝，单任务最多 100 个文件。普通资料 Data Part 不具有配置权限。

输入 URL 必须来自本服务上传，不接受任意外链、Windows 路径或内嵌 base64。messageId 按账号去重，同内容重投返回原任务，同 ID 不同内容拒绝；任务、消息去重和 A2A 映射一起提交。及时保存返回的 taskId/contextId。

`inputBundles` 可显式声明已上传证据 ZIP 的 fileId、ZIP SHA256 和清单 SHA256。宿主验证账号与清单后展开到任务目录，向 Pi 提供稳定相对路径；图片通过原生 read 按需读取。原件与证据包使用独立 fileId，子任务仅准备其显式附件内的包；恢复重新验证，补跑继承声明。格式、容量及 XDTerminal 适配见 [完整原件证据输入包](xdterminal-service-deployment.md#完整原件证据输入包)。

resultFile 默认 `structured-result.json`，须为单个 JSON 文件名；resultSchema 支持 draft-07 / 2020-12 本地引用，不加载外部 `$ref`，不执行异步验证，不以 format 注解替代业务校验。只检查主任务的约定文件，不误取子任务同名 JSON。缺文件或 Schema 不符映射 FAILED，并保留实际执行记录。

| 状态与动作 | 当前合同 |
| --- | --- |
| 内部协调等待 | `waiting + coordinating` 投影 WORKING；GetTask/ListTasks 使用一致规则 |
| 用户问题 | 主/子任务问题投影 INPUT_REQUIRED；`metadata.questions` 包含全部有效问题的 id/taskId/taskTitle/title/options 和可用 sourceId/kind；`status.message.metadata.question` 兼容首项 |
| 答复 | 向项目 taskId 提交文本及 `{"type":"zelos.task.v1","questionId":"原问题ID"}`，可答复任一当前问题；沿 Tasks.answer 事务复查替代/停止状态并保存幂等回执，具体见 [多问题合同](xdterminal-service-deployment.md#多个子任务问题与持久答复) |
| 子任务与成果 | metadata 含 projectRunId、children 状态/phase/checks/retryOf/supersededBy；artifacts 含 sourceTaskId、哈希、大小、版本 |
| 查询 | GetTask result 是 Task；historyLength=0 不返回聊天；ListTasks 默认 50、最多 100，可过滤状态/contextId/时间，产物需 includeArtifacts |
| 取消与断线 | CancelTask 等实际停止后返回终态；网络断开不取消工作 |
| 终态与复核 | 终态快照不可变。新 messageId、不带旧 taskId，使用原 contextId 和 referenceTaskIds 创建新关联任务；不复制全部历史 |

备份包含协作与 A2A 数据；恢复后服务凭证撤销，重新签发。服务状态、子任务状态、业务结果状态的版本化细化仍见 TODO。

## 8. XDTerminal 当前差距

截至 2026-10-13 的本地源码核对，XDTerminal 的独立 A2A 调用已经接入；图纸库和目录预检主要按页建立 Job。`library-submissions.mjs` / `imports.mjs` 拆页，`zelos-delivery.mjs` 将 primary PDF 设为唯一输出范围，`remote_result.py` 校验恰好覆盖对应页数和来源哈希。三页 PDF 经该入口会成为三个 Job，不能只改远端提示词就强制输出整份原件。

需要同步改 source task 到 pages/layouts、libraryPageId/page_jobs 的映射、重试与业务复核。当前接收器主要下载核心 JSON/Excel/manifest/layout/页图，完整证据与原始响应自动同步仍待完成。跨原图关系应保存证据附表，不能臆造电气关系。

参考代码位于用户本地 `C:/Users/zhouh/Desktop/XDTerminal`；本轮 Zelos 改造没有更新该仓库。历史核对发现单图 Schema/核心合并脚本兼容，但并非承诺两仓库今后永远相同；版本升级需按内容重新核对。接入任务见 TODO INT-01/INT-02。

## 9. 源码参考及采用的决策

2026-10-13 读取的 Codex 源码目录为 `C:/Users/zhouh/Desktop/参考源码/codex-main`，无 Git 元数据，workspace version=0.0.0，不能映射正式发布版。V1/V2 并存，V2 默认开关不代表所有宿主启用。关键位置为 `codex-rs/core/src/agent`、`tools/handlers` 和 features：创建/等待分离、QueueOnly/TriggerTurn、独立会话、任务树与驻留管理可参考；不照搬完整父历史 fork、共享 cwd、内存邮箱或 best-effort 通知。

Claude 参考为同目录下 `cc-recovered-main`，自述 2.1.88 Recovered，含 shim/stub，不是官方完整源码。`src/tools/AgentTool`、SendMessage 和 team/任务模块区分普通子 Agent、Teams 和受控 fork：普通子 Agent 默认从委派说明开始；Teams 一轮结束可 idle，正文不自动等于向 leader 汇报。文件邮箱不是数据库业务回执。Zelos 采用独立上下文和生命周期区分，可靠交付继续由宿主保证。

资源加载的 Claude 对照归入 [资源与工具](resources.md)；Codex UI 的实际观察归入 [界面规范](interface.md)。以上研究是特定快照证据，不宣称当前发布产品行为全部相同。

<a id="agent-evolution-20261219"></a>
### 评测与策略演进

执行过程沿用任务、模型请求和工具回执记录，业务结果以调用方验收及采纳版本为准。跨系统关联、对照实验、长期记忆与候选策略的设计建议见 [Zelos Agent 进化路线](agent-evolution.md)。

## 10. 验证记录与代码入口

历史结论不能当作当前分支全量验收。此处保留主要证据，详细测试不按次数累加为功能覆盖率。

| 日期/范围 | 已有证据 | 限制 |
| --- | --- | --- |
| 2026-10-09 Pi harness | F01–F36、B01–B04、R01–R03 已记录整改；配置、输入队列、分支投影、原生恢复、模型选择、插件桥接、媒体和回执补强。报告：[validation.json](../../apps/web/qa/pi-harness-context-2026-10-09/validation.json)；覆盖索引：[coverage.json](../../apps/web/qa/pi-harness-full-2026-10-06/coverage.json) | 当时后端 723 项含 6 跳过，Docker 和受影响路径另补跑；不代表所有插件/供应商组合。旧“仍待修复”定位表已被整改结果取代 |
| 2026-10-09 常驻助手 | 事项/唤醒/授权/重启/浏览器和备份有本地验证；真实模型小任务及长历史副本压缩记录曾写入仓库 `logs`，本地旧日志已于 2026-10-14 清理 | 保留历史结论，不再提供这些本地日志；副本能压缩回复不证明原任务已完成，独立云主机、正式回调、登录/MFA 与本机 Office 等仍需实际验收 |
| 2026-10-11 A2A 与文档工具 | `a2a.test.mjs`、`a2a-harness.test.mjs` 使用官方客户端和真实 Pi；PDF/CAD MCP 有实际程序样本记录 | 协议和工具链通过不代表整工程准确性 |
| 2026-10-12 桌面图纸 | 曾对 2 PDF/5 DWG 预检，筛出 4 份端子图；首次委派被停止，旧目录保留 | 未完成交付，不能作为多图纸成功样本 |
| 2026-10-13 多 Agent | [真实 Pi 协作测试](../../apps/server/test/agent-coordination.test.mjs)、[合同/恢复测试](../../apps/server/test/agent-coordination-contract.test.mjs) 合计 6 项通过，前后端构建通过 | 受控模型响应；真实 PDF/DWG、生产镜像、当前桌面完整流程待验收 |

当前代码入口：`tasks.ts` 调度/生命周期；`agent-coordination.ts` 消息/通知；`agent-subtasks.ts` 工具合同；`agent.ts` / `agent-resources.ts` 会话与资源；`agent-inputs.ts` / `agent-checkpoint.ts` 投递和事实恢复；`subtask-workspace.ts` 输入快照；`a2a-contract.ts` / `a2a-service.ts` 外部合同；`files.ts` 成果。Pi 升级先核对安装版本和 source map，使用 `scripts/verify-pi-runtime.mjs` 并按改动选择现有 harness 合同测试；固定日期的旧报告生成器已清理，不能仅依据旧参考仓库版本判定缺功能。


## 11. 项目运行、归档与资源分层（2026-10-17）

固定程序读取的项目输出合同见 [project-output.md](project-output.md)：`project-output.ts` 从宿主核验版本生成 `deliverables/<主任务ID>/manifest.json`，提供独立版本目录、逐图 JSON/Excel、汇总、完整原图清单、关系表和 SHA256 校验表。项目终态自动落盘，失败保留可重试事件；JSON API、逐文件下载和标准 ZIP 共享同一合同。

`project-runs.ts` 为终态项目创建关联的新运行。selectedSourceIds 指定重识别原图，其他原图只能沿用有明确 fileId/版本/哈希的已核验成果；多代沿用追溯原始交付任务。请求幂等，旧终态和来源清单冻结，不能将旧运行重新打开后改写沿用依据。

`project-selection.ts` 统一当前有效成果选择，拒绝旧 execution_epoch、失效验证及错误文件归属。`project-archive.ts` 导出完整 ZIP/manifest 或明确标注 incomplete 的部分包；下载核对精确字节/哈希，本机活文件改变或删除仍用已固定快照。跨图关系由 `project-relations.ts` 保存引用证据，不把引用有效等同于电气关系正确。独立发布合同与正反样例在 docs/design/contracts/。

`source-inventory.ts` 枚举明确选定目录（包括 `.`），跳过配置、runtime 和默认交付目录，未分类原件为 pending；超过容量明确失败。文档预检使用 RePDF/ReCAD MCP，声明的 kind/pageCount 随完整原件冻结；业务解析告警按同源 Skill 及调用方接收合同处理。

资源快照 v5 把 instructions 与 agentDefinitions 分开。Agent 角色在派发时按名称选定并冻结，子会话加载该正文及声明技能，父模型只接收目录；工具目录和执行门均约束角色权限。路径规则按文件操作激活并写持久事件，恢复/压缩后仍可注入。完整加载顺序及保留差异以 resources.md 为准。

来源：[原始架构](../architecture.md)。
