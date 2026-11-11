# Zelos 统一存储与目录精简方案

日期：2026-10-29。状态：v2 目录与现有本机、容器历史迁移已完成，安装版和服务链路已验证；实际合同与验收记录见 [统一存储布局](storage-layout.md)。后续 v3 已接入共享 SQLite 与预览缓存、日志自动清理；实现合同见存储说明。下文完整工具安装注册表、Pi JSONL 图片对象化与跨表孤立对象回收保留为设计目标。

2026-11-08 优先级更新：用户要求先处理磁盘预算与自动回收。受管资源库存、预算预留、活动租约、在线缓存回收与状态展示统一沿[平台 DISK-01–08](../exec-plans/active/platform-roadmap.md#磁盘治理与沙箱演进实施顺序)；长期合同见[沙箱磁盘治理](sandbox.md#磁盘治理合同)。跨表业务对象 GC 与 Pi JSONL 图片对象化继续按引用完整性和 Pi 公开能力另行接续。

2026-11-11进展：不可变文件版本引用、历史补录/备份、缺失根移除及受管根校验复制已接入；账号API与桌面展示、整个AgentHome同卷迁移及重启已验。[引用与复制合同](storage-layout.md#持久对象任务引用与跨卷复制)、[整根迁移与桌面状态](storage-layout.md#整个-agenthome-迁移与桌面状态)记录现行规则。完整跨表GC、整根跨卷和外部协调迁移继续沿平台TODO。

建议采用以用户配置和项目会话文件为中心的存储：模型配置、Skill、插件、规则及会话目录在 CLI、桌面与云端保持相同合同；云端按账号隔离。大文件按内容哈希保存，运行状态通过专门的状态仓库管理。优先消除每个 CLI 会话独立初始化整套数据库的成本，以及工具结果、图片和快照的多份实体。

## Claude Code 对照

Claude Code 使用用户和项目两层设置文件；用户配置位于 `~/.claude/settings.json`，项目配置位于 `.claude/settings.json`，私有覆盖使用 `.claude/settings.local.json`。模型选择也属于设置和启动参数。[设置作用域](https://code.claude.com/docs/en/settings)、[模型配置](https://code.claude.com/docs/en/model-config)。

其会话按项目保存为 `projects/<project>/<session>.jsonl`，子 Agent 记录归属主会话；大工具结果有独立文件，编辑检查点放在 `file-history/`。官方提供按保留期限清理的机制，普通会话默认期限为 30 天，桌面会话和长期记忆有各自规则。[目录及生命周期](https://code.claude.com/docs/en/claude-directory)。

Skill 使用含 `SKILL.md` 的目录，支持用户和项目作用域。插件以包含技能、Agent、hooks、MCP 等组件的包安装，使用独立清单和命名空间。[Skill](https://code.claude.com/docs/en/skills)、[插件](https://code.claude.com/docs/en/plugins)。

| Claude Code 用户目录 | 用途 | Zelos 对应设计 |
| --- | --- | --- |
| `settings.json`，以及目录外的 `~/.claude.json` | 用户设置及其他全局配置 | `settings.json`、`models.json`、`mcp.json` 按用途划分 |
| `skills/<name>/SKILL.md` | 用户技能源文件 | 保持同样的技能目录约定 |
| `plugins/` | 安装清单、插件版本、市场缓存和插件数据 | 统一插件清单、版本包和长期数据 |
| `projects/<project>/<session>.jsonl` | 按项目归档模型会话 | 按项目和会话集中存放历史及成果索引 |
| `file-history/` | 文件编辑检查点 | 检查点清单引用统一对象文件 |
| `sessions/`、`cache/` 等 | 活动会话登记及可重建内容 | `state/` 管理状态，`cache/` 管理可重建内容 |

上述布局参考官方目录说明与本机目录清点。Zelos 的 SQLite、对象库和云端账号分层为本方案的设计选择。

| 对照项 | 当前 Zelos | 建议目标 |
| --- | --- | --- |
| 用户模型配置 | 本地加密 `models.json`；服务端 `models`、`model_credentials` 表 | 同一配置格式和读取接口；密钥使用凭据引用 |
| Skill | 本地文件、服务端 `skills.package_files`、执行器物化目录并存 | `skills/<name>/SKILL.md` 为可编辑资源源文件；任务记录版本摘要 |
| 插件 | 账号数据库定义与不同执行环境的安装副本 | 同一安装清单和版本锁；按环境准备依赖 |
| 会话 | `data/runtime`、`cli/sessions/*/data/runtime` 等 | 统一 `projects/<id>/sessions/<id>/` |
| 状态数据库 | 每个 CLI 会话一套 PGlite；内置后端另有一套 | 本地一套共享状态库；云端 PostgreSQL 管理服务状态 |
| 文件内容 | uploads、工作区、回执、快照、会话多处保存 | 按账号内容寻址，清单和回执引用同一对象 |
| 工具安装 | office-engine、runtime-tools、runtime/terminal-tools、cache 分散 | 单一工具安装清单、版本目录和缓存入口 |
| 生命周期 | 多处分散维护 | 所有文件类型声明保留规则、引用关系、可重建性 |

本机实测 `.claude` 约 499.10 MiB，主要为项目记录 405.00 MiB、插件 79.53 MiB。`.zelos` 约 6.96 GiB，包含文档引擎、数据库、执行器历史和离线部署包。两者任务历史、安装内容、临时目录与外部项目用量不同，容量数字用于定位当前占用；验收使用相同任务的新环境对比。

本机元数据清单：`logs/claude-home-layout-audit-20261029.json`、`logs/local-home-layout-audit-20261029.json`。当前容器清单：`logs/data-layout-audit-20261029.json`。

## 统一的用户目录

`AgentHome` 表示一个用户的 Agent 数据根目录。本地默认 `C:\Users\zhouh\.zelos`；云端为 `/var/lib/zelos/accounts/<accountId>`。单账号独立容器可以将该账号目录挂载到 `/app/data`。路径由集中解析器提供，业务代码通过账号和项目句柄访问。

```text
<AgentHome>/
├── settings.json                 # 通用偏好、默认模型、hooks、权限和保留策略
├── models.json                   # provider、协议、baseUrl、模型列表、credentialRef
├── mcp.json                      # 用户 MCP 定义和凭据引用
├── AGENTS.md                     # 用户规则
├── skills/<name>/SKILL.md         # 用户编写或导入的独立技能
├── plugins/
│   ├── installed.json            # 来源、启用状态、配置、版本摘要
│   ├── lock.json                 # 确定的包版本和完整性摘要
│   ├── packages/<source>/<id>/<revision>/
│   └── data/<pluginId>/          # 插件声明的长期数据
├── projects/<projectId>/
│   ├── project.json              # 工作目录映射、名称、来源、版本
│   ├── memory/                   # 需要跨会话保留的记忆
│   └── sessions/<sessionId>/
│       ├── session.json          # 会话元数据、父任务、资源快照引用
│       ├── transcript.jsonl      # 模型与工具交互历史
│       ├── events.jsonl          # 协调/权限等有恢复意义的事件
│       ├── receipts.jsonl        # 执行回执导出与重建记录
│       ├── files.json            # 输入、工具输出、交付版本及对象引用
│       └── checkpoints.json      # 文件检查点引用
├── objects/sha256/<prefix>/<hash> # 图片、文档、快照、大输出的不可变文件实体
├── state/                        # 状态库、设备授权、凭据材料、安装登记、迁移记录
├── cache/                        # 预览、下载、可重建依赖和工具安装缓存
└── logs/                         # 有容量和期限约束的诊断日志
```

`agents/`、`rules/` 可按使用情况出现，沿用现有资源发现合同。目录在首次写入时创建。用户实际工作目录由 `project.json` 引用：本地指向已授权工程目录；云端指向账号隔离的工作卷。业务成果继续从工程目录的 `deliverables/<主任务ID>/manifest.json` 发布，文件 ID、版本和 SHA256 同时进入会话清单。

项目级配置继续位于工程的 `.zelos/settings.json`、`.zelos/settings.local.json`、`.zelos/skills/` 等路径，工程规则沿用 `AGENTS.md`。项目 ID 使用持久标识和显式路径映射，项目迁移后可重新绑定；旧会话保留原工作目录记录。

## 模型与资源在本地和云端的关系

### 模型配置

统一 `models.json` 的 Schema，包含 provider ID、协议类型、服务地址、可用模型及 `credentialRef`；默认主模型、子模型和思考参数放在 `settings.json`。CLI、桌面内置服务和云端通过同一个配置解析器生成有效配置。

模型定义的权威副本是账号目录里的配置文件。云端管理页面通过带版本检查的 API 更新文件，后端索引记录当前摘要；更新采用账号锁、临时文件和原子发布。当前数据库配置转换后，索引只保留发现、权限和状态查询所需字段。

凭据由统一 `CredentialStore` 接口读取。本机使用系统凭据保护或受保护的加密存储；云端使用按账号加密的凭据记录及部署注入的主密钥。模型 API Key、OAuth 刷新信息、Zelos 登录凭据和 A2A 凭据按用途建模。配置导出包含凭据引用，密钥迁移走单独的受控导入流程。

### Skill 与插件

- 独立技能的权威内容为 `skills/<name>/`。服务端上传接口解包、校验后写入此目录，数据库维护权限、启用状态及摘要索引。
- 任务开始时记录技能版本摘要；执行过程使用固定版本快照。编辑资源后，新任务加载新版本；运行中任务通过现有资源刷新流程更新。
- 插件安装记录和锁文件按同一 Schema 保存。插件包按来源及 revision 保留一份，插件中的 Skill 通过资源索引就地加载。
- Windows、Linux 和不同 CPU 架构的原生依赖使用各自的环境标识，缓存键包含平台、版本和依赖锁摘要。
- 云端每个账号拥有自己的 `AgentHome` 和资源授权。客户端通过所连接服务的 API 编辑远端配置；本地到远端的迁移使用显式导入/同步及冲突检测。

| 能力 | 本地 | 云端 |
| --- | --- | --- |
| 配置和资源布局 | `~/.zelos/` | `accounts/<accountId>/` 下相同结构 |
| 业务工作目录 | 用户授权的工程目录 | 账号隔离的工作卷 |
| 模型、Skill、插件合同 | 同一 Schema、发现与快照机制 | 同一 Schema、发现与快照机制 |
| 状态与协调 | 本机共享状态仓库 | PostgreSQL 账号、任务、租约、A2A 协调 |
| 文件实体 | 账号内 `objects/` | 账号内文件卷；后续可适配对象存储 |
| 服务部署参数 | 启动参数及独立服务配置 | Compose、环境变量及 secret 挂载 |

## 会话与状态的精简

### 本地统一状态仓库

最终建议本地使用一个 SQLite 状态库 `state/state.sqlite`，供 CLI 和桌面内置后端通过统一存储层访问。它负责会话索引、任务状态、租约、问题、协作消息、幂等键、回执索引和用量记录；会话正文、图片及大文件由文件层保存。云端继续使用 PostgreSQL 实现同一组状态接口，提供账号、鉴权、A2A 和调度的事务保证。

当前实现大量逻辑依赖 PostgreSQL 查询、JSONB、锁和事务，需要先抽离存储接口并完成本地实现适配。仅更换连接字符串尚缺少这项适配。11 个历史 CLI 会话的 PGlite 目录合计 894.70 MiB；其必要业务记录迁入共享状态库后，原目录进入迁移归档流程。

过渡阶段先统一路径和资源解析，现有数据库继续服务；共享状态库通过并发、恢复、权限与业务回归后切换。会话 `sessionId`、任务 `taskId`、父子关系和成果 `fileId` 持续可追溯。历史独立实例的 owner 映射显式记录，保持账号归属。

### 状态权威与一致性

| 内容 | 权威存储 | 可重建内容 |
| --- | --- | --- |
| 模型交互、工具调用及会话分支 | 版本化会话 JSONL | 搜索和会话列表索引 |
| 工具开始/完成状态、幂等键、任务租约、问题答复 | 事务状态仓库 | `receipts.jsonl`、展示事件和检索索引 |
| 输入/成果/检查点的实体字节 | 不可变对象文件及已提交版本清单 | 预览、下载暂存和显示副本 |
| 用户配置与资源定义 | 对应 JSON、Markdown 和包清单 | 解析缓存和数据库发现索引 |

每个会话保持单个写入者。对象先写临时文件、校验哈希并发布，再提交状态引用；JSONL 追加使用序号和条目 ID 去重。数据库通过 outbox 推送派生事件和清单；恢复时补写已提交但尚未落盘的导出项。跨文件及状态库的提交顺序纳入故障注入验收，执行结果保持先确认回执再推进。

### 图片和大结果

输入、快照和工具返回以 `sha256/size/mime` 引用账号对象库，工作目录按任务需要物化。一次上传与一次发布可复用相同字节；文件名、版本、ACL、路径分别保存在清单。去重限定在账号作用域，接口授权仍按文件归属检查。

本次容器单图会话 JSONL 中图片 Base64 占约 94.9%。当前 Pi SDK `SessionManager` 直接维护原生会话文件，恢复、分支、导出及维护代码均会读取其结构。第一阶段保留原生 JSONL，并先对宿主回执、数据库图片和预览副本去重；原生会话图片外置需要单独完成读写适配，验证图片回填、上下文压缩、分支、续跑及导出。通过后再启用版本化引用格式。

执行事件采用小型增量和有界检查点，查询时重建展示状态。当前容器的 290 条 `execution` 事件展开 JSON 约 37.11 MiB；精简时同时验证 SSE 游标补发和重连后的状态衔接。

## 工具与数据生命周期

工具安装通过一个清单登记，例如 `state/tools.json`，对应 `cache/tools/<name>/<version>/<platform>/`。LibreOffice、Poppler 和各类技能依赖统一走该入口。插件自有长期数据保留在 `plugins/data/`；平台相关依赖进入可重建缓存。临时草稿位于系统临时目录下的 Zelos 会话目录，成为成果或恢复必需输入时先登记对象引用。

建议初始保留策略如下，作为可配置默认值：

| 数据 | 建议规则 |
| --- | --- |
| 当前配置、凭据、用户技能、插件清单、项目记忆 | 长期保留，随版本备份 |
| 活动任务、未答问题、恢复中任务、待接收成果 | 保留并固定其对象引用 |
| 已结束会话 | 90 天后压缩归档，继续执行时恢复；标记长期保留的会话保持在线 |
| 诊断日志 | 30 天及容量上限双重轮转 |
| 预览、下载和依赖缓存 | 按最近使用时间、容量和活动租约回收 |
| 原始工具回执 | 保留最小执行事实与幂等标识，大结果随会话引用归档 |
| 业务交付、审核证据、文件检查点 | 按业务/项目归档策略保留，可配置固定版本 |
| 无引用对象 | 经完整引用扫描、迁移/活动租约检查和宽限期后回收 |

增加 `zelos storage inspect`、`zelos storage gc --dry-run`、`zelos storage migrate --dry-run` 等入口。这些是拟新增命令。检查结果应列出用途、归属、大小、最后使用、引用来源和预计回收量，方便用户核对。

## 旧目录迁移映射

| 当前目录或文件 | 目标 |
| --- | --- |
| `settings.json` | 保留入口，升级 Schema 并记录版本 |
| `models.json`、数据库模型设置 | 统一 `models.json` 定义和 `CredentialStore` |
| `runtime/models.key`、`runtime/desktop-session.json` | 凭据保护和 `state/auth/` |
| `skills/`、数据库技能包 | `skills/` 资源目录及固定版本对象 |
| `plugins/`、账号插件数据库定义与执行器副本 | `plugins/` 清单、包版本、环境依赖缓存 |
| `cli/sessions/*/data/postgres`、本地 `data/postgres` | 共享状态仓库及会话文件，原数据库按实例备份 |
| `data/runtime`、CLI 原生会话 | `projects/<id>/sessions/<id>/` |
| `executor/*/receipts` | 事务状态仓库的小型回执、会话导出和对象引用 |
| `executor/*/artifact-snapshots`、`data/uploads`、`artifacts` | 对象文件、版本清单及预览缓存 |
| `executor/*/projects`、`data/workspaces` | 区分恢复状态、缓存和实际工程文件后迁移到相应位置 |
| `executor.json`、设备连接与授权状态 | `state/devices/` |
| `office-engine`、两处 Poppler、CAD/DWG 缓存 | 工具登记与 `cache/tools/`；逐项核对版本和依赖 |
| `data/browser-profiles`、`browser-downloads` | `state/browsers/` 与临时/下载缓存 |
| `logs`、`backups`、`migration.json` | `logs/`、`state/backups/`、`state/migrations/` |
| `container.env`、`container-deployment.json`、`deployments` | 独立部署根，例如本机 `%LOCALAPPDATA%/Zelos/deployments`、服务器 `/opt/zelos/deploy` |

目录迁移本身改变组织方式。实际减量来自减少会话数据库重复、对象去重、事件精简和缓存回收。工具引擎与离线包移动后的字节仍计入安装/部署占用。

## 实施与验收顺序

1. **统一路径与资源合同。** 增加 `AgentHome` 解析器、配置/Skill/插件共同接口、存储清点命令。编写按来源实例分组的迁移清单、版本标记和恢复映射。
2. **统一会话与事务状态。** 抽离任务/消息/权限/模型/凭据存储接口；实现本地 SQLite 和现有 PostgreSQL 适配，迁入 CLI 历史会话。通过跨进程并发和断电恢复回归。
3. **减少重复字节。** 先处理上传、成果、工具回执、预览与数据库事件；再实现和验证 Pi 原生会话图片外置。回收按引用和保留策略执行。
4. **迁移已安装工具及部署文件。** 生成工具清单，核对两套 Poppler，统一平台依赖目录。保留兼容路径映射直至所有调用点迁移。
5. **真实流程复验。** 使用当前单图及后续项目任务，验证 CLI/桌面/云端加载相同资源，主子任务协调、4 路并行、断线恢复、问题答复、取消、成果下载与 XDTerminal 校验。

迁移以已停止写入的源快照为输入，先备份、复制或导出，再比对数量、关系及 SHA256，完成目标回读后切换入口。迁移支持中断续做；失败时使用记录的原入口恢复。验收通过后，旧数据进入明确的保留和回收流程。

必须保存的验收证据包括：全部模型配置可加载、凭据可解密、技能/插件版本一致、历史会话可恢复、文件 ID 与哈希对应、执行回执重放次数为零、账号资源隔离、GC 后固定成果和备份可恢复。用同一图纸、相同模型和资源版本分别测量首次任务增量、第二次任务增量、归档后占用和恢复耗时。

主要改造入口：`apps/server/runtime-home.cjs`、`model-configuration.cjs`、`src/database.ts`、`src/cli/main.ts`、`src/agent-sessions.ts`、`src/session-jsonl.ts`、`src/model-accounts.ts`、`src/skill-packages.ts`、`src/plugin-account-store.ts`、`src/executor/local.ts` 及桌面文件/执行器运行模块。
