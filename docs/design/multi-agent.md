# 多 Agent 机制与 XDTerminal 双模式对接

更新：2026-10-14。依据 Zelos 当前工作区和 `C:/Users/zhouh/Desktop/XDTerminal` 的源码核对。本文独立说明机制、当前实现和下一步接入方案；本次只新增文档，不修改现有文档或业务代码。

**当前条件：XDTerminal 处于测试阶段，任务为空。首期直接设计新任务结构，不安排旧任务迁移或历史模式兼容。** 后续新任务仍须持久保存执行模式，保证切换设置、断线恢复、答复和重试使用正确流程。

## 1. 已确定的方式

运行一个 Zelos 后端。每个 Agent 对应独立任务、模型会话和执行上下文；多个 Agent 不需要启动多个桌面应用。Electron 是操作界面，XDTerminal 可通过 A2A 直接调用无头服务。

XDTerminal 的云端入口提供两种模式：

| 模式 | 调度者和任务粒度 | 适用情况 | 当前状态 |
| --- | --- | --- | --- |
| 独立任务 `single` | XDTerminal 按 Job 提交独立 A2A Task，并发跟踪；每次 attempt 对应一个远端 Task | 图纸可独立处理，沿用已有业务流程 | 已有客户端与服务端实现；图纸库入口目前按页建 Job |
| 项目协作 `project` | XDTerminal 提交一组原件；Zelos 创建主 Agent，由主 Agent 按原图派发子 Agent、处理问答和汇总交付 | 多原件并行、同源多页整体处理、需要项目汇总或跨图证据 | Zelos 基础机制和 A2A 入口已实现；XDTerminal 模式选择及项目接收尚待开发 |

这里的 `single` 指一个独立 A2A 任务，不限制主输入一定只有一页，也不保证其内部不会使用任务工具。两种模式的关键差别是外部任务归属、项目协调和交付合同。

现有“模型接口 / 云端 Agent”继续表示执行器选择；“独立任务 / 项目协作”放在云端 Agent 下，避免把执行器和调度模式混成一个概念。新界面不必暴露 `single`、`project` 等协议字段名。

```mermaid
flowchart TB
    X[XDTerminal 云端 Agent] --> S[独立任务模式]
    X --> P[项目协作模式]
    S --> J1[A2A Task：Job A]
    S --> J2[A2A Task：Job B]
    P --> M[A2A Project Task：主 Agent]
    M --> C1[子 Agent：原图 A 全部页和视图]
    M --> C2[子 Agent：原图 B 全部页和视图]
    C1 --> F[逐图成果与证据]
    C2 --> F
    F --> M
    M --> R[项目清单与汇总]
    J1 --> V[XDTerminal 校验和复核]
    J2 --> V
    R --> V
```

图中是目标双模式结构。当前 XDTerminal 仅提交 `single` 请求；`project` 不会因为 Zelos 已支持就自动在客户端启用。

## 2. 职责分配

| 角色 | 负责 | 保持的边界 |
| --- | --- | --- |
| XDTerminal | 项目、原件与转换资产、用户选择、提交记录、成果校验、人工复核和标准入库 | 不复制 Pi Agent，不直接驱动每个子 Agent 的模型循环 |
| Zelos 主 Agent | 全量预检、来源/覆盖索引、工作拆分、参考材料、处理子任务问题、核对与项目汇总 | 不靠一句完成声明代替实际交付校验 |
| Zelos 子 Agent | 按明确原图范围运行内置场景 Skill，自主查看、识别、导出与校验 | 不默认继承所有父附件，不自行递归委派 |
| Zelos 宿主服务 | 持久任务、调度、授权、消息投递、租约、取消、文件归属和 A2A 投影 | 业务证据和模型文本不能提升为用户授权 |
| 沙箱/MCP | 执行代码、转换、渲染、文件检索和专业工具 | 实际并发受运行环境容量约束 |

项目模式中，一份原始 PDF/DWG 及全部同源页/视图作为一个识别任务；项目中的参考图可供其他任务读取，但不能因此重复算作交付任务。跨原图关系要保留来源和证据，不能根据文件同处一个项目推测电气连接。

上述粒度已写入场景与工具说明，**当前服务端尚未用固定原图清单强制防止漏图、重复派发和错误拆页**。下一步需要把原图身份落成可校验的数据合同。

## 3. Zelos 如何并行执行

### 3.1 从创建到执行

1. 项目 A2A 请求设置 `executionMode=project`，服务创建主任务，并设置 `coordination_id`；同一运行中的子任务共用该身份。
2. 主 Agent 调用 `spawn_agents`，服务在事务中保存子任务、输入选择、派发来源与事件，立即返回 taskId。
3. 后台调度器选择可运行任务，分别构造 Pi 会话和执行目录。派发返回仅说明任务已登记，不表示识别完成。
4. 主 Agent 可继续预检/协调，或调用 `wait_for_agents` 短等；结束当前回复后仍有子任务时进入协调等待。
5. 子任务的问题、信息和终态通知经持久消息进入主会话，触发下一轮协调。

`spawn_agents` 一次接受 1～100 项，支持 `mode=parallel|sequential`；异步子任务必须 `workspace=isolated`。`delegate_tasks` 保留同步兼容，已进入异步项目范围后不混用同步委派。

```json
{
  "mode": "parallel",
  "tasks": [
    {
      "title": "识别原图 A",
      "prompt": "处理原图 A 的全部页面，读取预检说明，按 terminal-strip 校验交付并报告不确定项。",
      "workspace": "isolated",
      "inputFiles": ["drawings/A.pdf", "preflight/project-preflight.json"]
    },
    {
      "title": "识别原图 B",
      "prompt": "处理明确附加的原图 B 及全部同源视图，交付文件保留来源身份。",
      "workspace": "isolated",
      "inputFileIds": ["父任务显式附件的完整 UUID"]
    }
  ]
}
```

示例用于模型工具调用，路径和附件 ID 需来自实际父任务，不能原样提交占位值。

### 3.2 三层并发

| 层 | 当前含义 |
| --- | --- |
| XDTerminal `ZELOS_AGENT_CONCURRENCY` | 当前独立任务跟踪器的并行 Job 数，默认 2，范围 1～32；不是 Zelos 子 Agent 数 |
| Zelos `AGENT_CONCURRENCY` | 全局普通工作任务的执行槽，默认 4；同一父任务同时运行的子任务最多 4 个 |
| 执行环境容量 | Docker/broker/MCP 等实际资源约束，可能让已有 Agent 等待执行资源 |

Zelos 额外保留一个协调执行槽，由项目主任务和常驻助手共享，防止所有工作槽被子任务占满后主任务无法回答问题。它不是每个项目各自额外获得一个槽。顺序派发还会等待同批更早的活动项完成。

`AGENT_CONCURRENCY` 默认 4，支持 1～8：直接启动后端时配置后端环境（参见 `apps/server/.env.example`），Docker Compose 部署由 Compose 的 `environment.AGENT_CONCURRENCY` 传入。更新已存在容器的环境后重新创建容器，使配置生效。默认配置支持同一父任务并行运行 4 个子任务，后续图纸自动接续；配置较小的全局并发数时按该值调度，超过 4 的全局槽可供其他任务使用。请在活动任务结束后切换，服务重启时会保留执行中断状态。

双模式接入后，XDTerminal 的项目模式需明确“同时处理几个项目请求”，不在客户端再把每张图重新提交一次，也不把客户端并发数乘作服务端子任务配额。

## 4. 通信和等待

直属父子任务通过数据库消息通信，不调用 A2A 互相发消息；A2A 用于 XDTerminal 与 Zelos 两个服务之间。

| 消息或工具 | 当前行为 |
| --- | --- |
| `information` | 补充业务事实，可唤醒处于协调等待的接收方 |
| `question` | 子任务向 `parent` 提问，持久化后挂起该子任务 |
| `answer` | 主任务向指定子 taskId 回答，`requestId` 必须是该子任务发来的 question messageId |
| `progress` | 被动保存进度，不单独唤醒模型 |
| `delivery` / `failure` | 宿主根据子任务终态产生，带摘要、检查和文件引用，恢复时补缺失通知 |
| `ack_agent_message` | 确认已处理进入本会话的消息，不表示图纸业务验收通过 |
| `wait_for_agents` | 查询直属子任务，最多短等 30 秒；超时不取消任务、不重新派发 |

消息带 `coordination_id`、发送/接收 taskId、关联问题、发送 epoch。`agent_messages` 与接收方 `agent_input` 事件同事务写入；同 sender/operation key 的相同内容幂等，不同内容拒绝。

```mermaid
sequenceDiagram
    participant C as 子 Agent
    participant H as Zelos 宿主与数据库
    participant M as 主 Agent
    C->>H: send_agent_message(question, to=parent)
    H->>H: 保存消息与投递事件，挂起子任务
    H->>M: 在会话安全边界注入问题
    M->>H: answer(to=子taskId, requestId=问题messageId)
    H->>C: 持久投递并恢复协调等待中的子任务
    C->>H: ack_agent_message
    C->>H: 完成任务并登记文件
    H->>M: delivery 摘要、检查和文件引用
```

“已保存”“已注入会话”“已处理”“执行完成”是不同状态。投递复用持久 outbox 和 Pi 原生接口，通过 JSONL/`input_delivered` 对账；更多崩溃窗口验证、完整问题线程和长历史分页仍需补齐，不能承诺所有副作用恰好执行一次。

当前不允许兄弟 Agent 自由互发，不允许递归派发。子任务需用户授权或用户提供资料时走宿主问题机制；主 Agent 的业务回答不能替代用户授权。

## 5. 上下文、Skill 和文件如何隔离

每个子任务有独立 Pi SessionManager、会话文件、消息历史、工具回执和 MCP 会话。继承模型、思考等级、场景及所选资源；只读任务降为 plan。**不复制父聊天历史，不默认注入全部父附件或项目近期文件。**

背景通过委派 prompt 和明确材料传入：

- `inputFiles`：父目录内选定普通文件，复制到子目录 `input/`，保留相对路径并记录大小/SHA256。
- `inputFileIds`：父任务显式附件的子集，服务校验来源。
- 独立目录：`.zelos-tasks/<taskId>/`；无工作区 A2A 在主任务工作根下建立子目录。
- Skill/MCP：在子会话按场景和资源选择加载；原生资源目录继续是 `.zelos`，不引入 `.zelos-input` 或 `.zelos-preview`。

每个 Agent 分别压缩上下文。宿主检查点补充目标、计划、工具回执、成果版本、子任务和近期消息；原图、布局、区域、原始响应与识别进度仍应落盘。父会话主要接收摘要、问题和引用，需要时再读取文件，不接收全部子任务图片和日志。

目录分离保证组织和文件归属；本机完全权限 Shell 的操作系统边界另见 [沙箱说明](sandbox.md)。

## 6. 完成、取消、恢复和补跑

| 情况 | 当前处理 |
| --- | --- |
| 主任务结束回复但仍有活动子任务 | 进入 `waiting + phase=coordinating`；A2A 对外显示 WORKING |
| 有未被后继尝试替代的失败子任务 | 阻止把项目判为全部完成 |
| 取消项目 | 先关闭主任务派发，再停止未完成子任务；迟到消息不复活终态 |
| 主/子任务遇到暂时性模型连接失败 | 单次请求重试耗尽后，满足会话及工具回执检查时，按设置退避后续跑原任务；保留排队项、会话、目录和已有成果 |
| 主任务失败且无法安全续跑或次数耗尽 | 停止未完成子任务并保留已有文件 |
| 服务重启 | 保留消息和排队记录，运行中断保守标记 `interrupted`；不盲目重放工具 |
| 活动项目补跑 | 用 `retryOf` 新建子任务与目录，保留旧尝试，校验相同输入清单和快照；未确认副作用时拒绝直接补跑 |
| 本地界面继续失败项目 | 主任务恢复同轮排队项，并续跑没有后继尝试、因暂时性模型错误失败且会话/回执完整的子任务；已完成成果保持不变。显式继续重新计算续跑次数 |
| A2A 项目已终态 | 快照保持不变；新建关联 Task。选图补跑、沿用其余成果并生成新项目版本尚待完整实现 |

task_attempts 租约和 execution_epoch 阻止旧执行者继续提交结果；当前仍采用一个应用写入进程，不据此声称支持多个 Zelos 服务副本竞争同一会话。

设置 → 对话的“项目断点续跑”默认 2 次，可设 0～5 次；“请求重试”关闭时也不会自动续跑。每轮先使用请求重试次数，再按 30 秒、120 秒、最多 300 秒退避续跑。默认设置下，一段持续失败最多 3 轮、每轮 3 次请求；中途正常完成的工具不会因续跑而重放。用户停止、鉴权错误、原会话损坏、未确认工具结果不自动续跑；外部服务持续不可用时明确保留未完成状态。

内置“完整识别”场景与 `terminal-strip` 技能自动负责预检、按原件派发、协调和项目核验，用户无需分别编写子任务提示词。项目覆盖要求详见 [project-coordination.md](../../skills/terminal-strip/references/project-coordination.md)：全部原图必须有验收结果或可核验排除原因。此处是技能约束；固定业务 Schema 的服务端项目覆盖验收仍属后续工作，不能把模型遵循提示词等同于确定性质量保证。

## 7. XDTerminal 当前是怎么做的

以下路径相对 `C:/Users/zhouh/Desktop/XDTerminal`。源码核对日期为 2026-10-14；本次没有修改该仓库。

| 模块 | 当前实现 |
| --- | --- |
| `App/server/api/src/application/drawings/library-submissions.mjs` | 用户选页后按页准备 PDF，每 20 页形成一批；建立 `page_jobs` 到 batch/job 的映射 |
| `App/server/api/src/application/drawings/imports.mjs` | 目录预检保留原件、转换证据和页结果；提交选定页时建立逐页输入 |
| `App/server/api/src/application/drawings/configured-worker.mjs` | 按保存的执行器路由 local/zelos，恢复活动记录，管理连接配置变化 |
| `App/server/api/src/application/drawings/managed-worker.mjs` | 保存业务快照/描述符、准备 attempt 目录与资产引用；远端成功校验后登记 Excel 和复核证据 |
| `App/server/api/src/infrastructure/recognition/zelos-drawing-worker.mjs` | 上传、准备消息、持久日志、提交/轮询、答复、取消、重试 |
| `App/server/api/src/infrastructure/recognition/zelos-client.mjs` | 官方 A2A SDK、AgentCard、认证、上传、受限下载和文件校验 |
| `App/server/api/src/infrastructure/recognition/zelos-delivery.mjs` | 单图 prompt、Schema、按文件名接收核心文件及页图，调用 Python 校验 |
| `App/server/recognition/src/xdterminal/drawing/remote_result.py` | 源 PDF 哈希、页覆盖、坐标/证据和 Excel 与 JSON 一致性校验 |
| `App/server/api/src/application/drawings/project-review.mjs` | 通过页到 Job 的映射汇集识别结果和证据，进入业务复核 |
| `App/server/api/src/application/recognition/drawing-agent-settings.mjs` | 服务地址、加密凭证、模型、并发数、配置 revision 与连接测试 |

### 7.1 现有独立任务链路

现有 worker 没有传 `executionMode`，Zelos 默认按 `single` 处理。一份 Job 的一次 attempt 对应一个 A2A Task。主输入上传为 `primary.pdf`；原始 PDF/CAD 和转换证据可作为 related，但 prompt 明确限定输出仅覆盖 primary。

例如图纸库中一份三页原件，当前选中三页会形成三个 Job。提供原件作为参考不会改变每个 Job 的输出范围。直接上传多页 PDF 的其他入口可以有多页 primary，不能把 single 一概理解成只支持单页。

每次尝试的 `zelos-execution.json` 在首次发送前保存完整 message/messageId，随后保存远端 taskId/contextId。响应丢失时重投相同消息；明确业务重试创建新 attempt、新目录和新 messageId。

上传按服务 Origin、凭证摘要和文件 SHA256 缓存远端 ID，并合并相同内容的并发上传。正常轮询约 2 秒，网络失败退避至 30 秒，无任务总时限；关闭客户端只停止跟踪，不取消远端任务。取消先落盘意图，再等远端真实终态。

### 7.2 当前成果接收的关键限制

接收器使用 `Map(artifact.name)`，同名时按 version 选取。它适用于当前单任务合同，**不能直接用于多个子任务各自生成 `terminal-result.json`、`terminal-result.xlsx`、`page-001.png` 的项目合同**；不同子任务的版本号也不能相互比较后挑一个。

当前自动下载核心 JSON、Excel、manifest、layout 和原始页图；额外裁剪图、原始响应和完整审计文件没有全部同步。下载只允许配置服务的 `/api/a2a/files/:id`，拒绝重定向，校验长度和 SHA256，临时文件完成后才发布。

Python 校验针对当前 primary PDF：result/manifest/layout 必须完整覆盖其页数，来源哈希一致，PNG 尺寸匹配坐标空间，证据有效，JSON 与 Excel 一致。因此项目模式需要重新定义“逐原图校验后映射到页”的接收层，不能仅修改 prompt 绕过校验。

## 8. 如何接入 Zelos

### 8.1 共用连接与认证

两种模式使用同一个服务地址、凭证和 A2A 客户端。Zelos 账号保存模型密钥；XDTerminal 保存服务凭证，不把本地模型供应商密钥转交远端。

Zelos 通过账号登录接口 `POST /api/a2a/credentials` 创建凭证，权限为 `default` 或 `full`，由创建时固定；只有已授权无人值守的场景才配置相应完全权限。发现入口为 `GET /.well-known/agent-card.json`；JSON-RPC 入口为 `POST /api/a2a`，使用 `Authorization: Bearer …` 和 `A2A-Version: 1.0`。

XDTerminal 现有设置入口为 `GET/PATCH /api/settings/drawing-agent` 与 `POST /api/settings/drawing-agent/test`。管理修改带 `expectedRevision`；令牌加密保存，浏览器只收到配置状态。当前设置 Schema 尚无项目模式字段，不能直接向现有接口附加字段当作已支持。

已有环境配置示例：

```dotenv
XDTERMINAL_DRAWING_EXECUTOR=zelos
ZELOS_AGENT_URL=https://zelos.example.com
ZELOS_AGENT_TOKEN=替换为服务凭证
ZELOS_AGENT_MODEL=
ZELOS_AGENT_CONCURRENCY=2
```

URL 填 Origin，不附 `/api/a2a`；model 留空采用 Zelos 账号默认值。连接测试只核对发现、协议和凭证，不执行识别，也不证明沙箱就绪。后续模式字段由新的设置/提交合同确定，本文不虚构现成环境变量。

### 8.2 项目请求示例

先通过 `POST /api/a2a/files` multipart 上传原件和明确的参考材料，取得文件 ID。以下是**Zelos 当前已接受的项目入口**，不是已经接入 XDTerminal 的新界面：

```json
{
  "jsonrpc": "2.0",
  "id": "project-submit-1",
  "method": "SendMessage",
  "params": {
    "message": {
      "messageId": "xd-project-demo-attempt-1",
      "role": "ROLE_USER",
      "parts": [
        {"text": "预检全部原件，按原图和同源全部页/视图派发，逐图核验后交付项目汇总。"},
        {"data": {
          "type": "zelos.task.v1",
          "executionMode": "project",
          "scene": {"id": "drawings", "templateId": "recognize"},
          "fileIds": ["11111111-1111-4111-8111-111111111111", "22222222-2222-4222-8222-222222222222"],
          "batchId": "xd-project-demo",
          "externalTaskId": "project-demo/attempt-1",
          "thinkingLevel": "high"
        }}
      ]
    },
    "configuration": {"returnImmediately": true, "historyLength": 0}
  }
}
```

替换 UUID 为实际上传 ID，messageId 和业务 ID 必须按本次提交持久生成。一个任务最多 100 个输入文件。相同账号相同 messageId 同内容幂等，改变内容不能沿用该 ID。

示例刻意未指定项目 `resultSchema`：项目统一 Schema 仍待定义。现在可以传自定义 Schema 和主任务 `resultFile`，但生产化对接必须先固定版本与有效/无效样例。不能把现有单图 `terminal-result.schema.json` 原样套在项目汇总上。

`input` 可携带业务数据，但目前没有固定、强制校验的原图清单 Schema。计划加入的 sourceId、原件哈希、pages/layouts 和转换来源属于待实现的项目合同，不能宣称现有 API 已据此检查完整覆盖。

### 8.3 状态和用户答复

用 `GetTask` 查询主 taskId，`historyLength=0` 可省去对话。Zelos 也支持流式提交与订阅；XDTerminal 可先复用现有轮询，断线后查原任务。

| 返回位置 | 用法与限制 |
| --- | --- |
| `metadata.executionMode` / `projectRunId` | 标识项目运行 |
| `metadata.children` | 子任务 taskId、title、status、phase、checks、retryOf、supersededBy；还不是固定原图业务映射 |
| `status.state` | 内部协调等待为 WORKING，有用户问题为 INPUT_REQUIRED |
| `status.message.metadata.question` | 当前对外投影的问题，含 id、taskId、kind、title、options |
| `artifacts[].parts[].metadata` | 文件 ID、sourceTaskId、SHA256、size、version |

**当前快照每次投影一个用户问题，不是完整多问题列表。** 其他子任务可以继续执行；完整未答问题列表及界面需要后续补齐。内部子任务给主 Agent 的业务 question 与这里的用户 `questionId` 是两类协议，不能互换 ID。

用户答复仍发往项目 taskId，由 Zelos 路由到对应子任务：

```json
{
  "messageId": "xd-project-demo-answer-1",
  "role": "ROLE_USER",
  "taskId": "项目 taskId",
  "contextId": "返回的 contextId",
  "parts": [
    {"text": "用户对当前问题的答复"},
    {"data": {"type": "zelos.task.v1", "questionId": "返回的问题 id"}}
  ]
}
```

以上是放入 `SendMessage.params.message` 的对象。答复先在 XDTerminal 保存再发送，重发使用同一 messageId；Data Part 只含 type/questionId，不重复混入 executionMode、文件或模型配置。项目取消使用主 taskId 的 `CancelTask`，等远端确认后再结束本地状态。

### 8.4 文件交付

Zelos 项目 artifacts 包含主任务及当前有效、已完成直属子任务的云端登记成果，排除被补跑替代的旧尝试；本机设备文件不能自动视为可通过云端 A2A 下载。

项目接收层需按**来源任务 + 文件 ID + 版本**定位文件，结合新项目清单映射到原图；落盘使用独立原图/尝试目录，禁止只用 basename。当前 A2A 文件元数据没有完整项目相对目录合同，目录结构需由交付 manifest 明确定义。

建议交付过程：逐图下载并核对哈希/长度 → 单图 Schema、页/视图和 Excel 校验 → 项目原图覆盖校验 → 保存有效交付版本 → 进入业务复核。传输成功、Schema 通过、识别准确、业务采纳分别记录。

单图继续采用 `terminal-strip` 的 JSON/Excel、manifest/layout、页图及证据，核对 `verify_delivery` 报告；项目另有汇总清单和跨图证据附表。完整证据下载与归档、服务端强制项目覆盖验收尚待实现。

## 9. 空测试环境下的双模式开发方案

不用迁移旧任务，也不做历史模式猜测、旧记录回填或双写迁移。直接在新数据结构中保存执行器、执行模式、项目运行、原图与子任务映射、尝试和交付版本。

| 改动 | 首期设计 |
| --- | --- |
| 模式选择 | 云端入口提供“独立任务 / 项目协作”；提交页显示本次选择。设置保存默认值，任务创建时保存快照 |
| 模式切换 | 影响新提交；不会把已启动的 single 改造成 project，也不会把 project 的子任务再次提交为独立 Task |
| 提交身份 | single 按 Job attempt；project 按项目运行/尝试。完整消息落盘后发送，原样恢复未知响应 |
| 输入组织 | single 继续使用明确 primary；project 按原件聚合并保留 pages/layouts/转换映射，参考资料单独标记 |
| 本地映射 | 区分业务项目 ID、原图 ID、本地任务 ID、远端主/子 taskId；页仍用于展示与复核，但不强制一页对应一个远端项目子任务 |
| 结果接收 | single 使用单图合同；project 使用项目 manifest 和 sourceTaskId 分组，逐图调用确定性校验 |
| 恢复与重试 | 新任务始终按记录的模式恢复。single 新 attempt；project 活动子任务 retryOf，项目终态后新运行/新汇总 |
| 模式变更重跑 | 用户明确要换模式时创建新任务并记录来源关联，不把旧 taskId 当作新执行 |

优先共用连接、认证、上传缓存、A2A 客户端、下载校验及通用状态保存，分开 single/project 的提交编排、映射和接收逻辑。无需再维护两套服务或两套模型运行器。

## 10. 推荐实施顺序与完成标准

本节是针对空测试环境的方案说明，完整开发清单仍见 [TODO.md](../exec-plans/README.md)。本次按要求不改现有 TODO。

1. **固定合同（PAR-01、DEL-01）**：定义原图清单、同源页/视图、项目结果 Schema 和文件映射，准备双模式样例。区分未来设计字段和当前 API。
2. **接通新任务模式（INT-01）**：新增模式选择与持久字段；single 继续独立 Job，project 聚合原件提交一次主任务。无需历史数据迁移。
3. **并行补齐调度、通信、交付（PAR/COM/DEL）**：原图去重与覆盖、未答问题与投递恢复、宿主校验和文件版本可分别推进，共享合同统一。
4. **接收和复核（INT-02、UI-01）**：按来源分组同名文件，原图结果映射回 pages/libraryPageId，显示主子状态与问题。不能只改 prompt 或 executionMode。
5. **实际验收（ACC-01、ACC-02）**：同一批样本分别走两种模式；至少两个子任务执行区间重叠，覆盖多页 PDF/DWG、非端子图、提问、失败和补跑；核对文件与原图后再验证无头调用。

最小验收还包括：切换模式不改变已创建任务；网络丢响应不重复识别；两个子任务的同名 JSON/Excel 不串图；用户答复路由正确；取消确认和终态一致；下载断线只重取文件；关闭 Electron 后云端任务继续。

目前已记录的 Zelos 定向测试使用真实 Pi 会话与受控模型响应，不能替代真实图纸质量与生产环境验收。本次文档工作未运行模型、业务回归、部署或修改 XDTerminal。

## 11. Zelos 代码索引

| 入口 | 职责 |
| --- | --- |
| [tasks.ts](../../apps/server/src/tasks.ts) | 派发、队列、并发、父子状态与取消 |
| [agent-subtasks.ts](../../apps/server/src/agent-subtasks.ts) | spawn/wait/send/ack 工具参数和说明 |
| [agent-coordination.ts](../../apps/server/src/agent-coordination.ts) | 持久消息、唤醒、终态通知与补偿 |
| [agent-inputs.ts](../../apps/server/src/agent-inputs.ts) / [agent-checkpoint.ts](../../apps/server/src/agent-checkpoint.ts) | 投递与上下文事实恢复 |
| [subtask-workspace.ts](../../apps/server/src/subtask-workspace.ts) / [task-attempts.ts](../../apps/server/src/task-attempts.ts) | 输入快照、租约与恢复 |
| [a2a-contract.ts](../../apps/server/src/a2a-contract.ts) / [a2a-service.ts](../../apps/server/src/a2a-service.ts) / [a2a-api.ts](../../apps/server/src/a2a-api.ts) | 外部合同、主子任务投影、Schema 和文件访问 |
| [协作测试](../../apps/server/test/agent-coordination.test.mjs) / [合同测试](../../apps/server/test/agent-coordination-contract.test.mjs) | 已有定向行为证据；本轮未重跑 |

Codex/Claude 的参考结论与版本边界保留在 [architecture.md](../architecture.md)；展示行为见 [interface.md](interface.md)。本方案采用独立子上下文、持久消息和宿主回执，不复制其他工具的完整父历史或仅靠内存邮箱保证交付。
