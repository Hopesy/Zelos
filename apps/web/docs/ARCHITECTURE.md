# Zelos 架构与实现

更新：2026-09-26。核心流程已实现；部署形式为一个业务后端应用，Agent 不单独部署。

```mermaid
flowchart LR
  UI[Vue / Pinia / shadcn-vue] -->|REST / SSE| API
  subgraph APP[一个 Node.js 应用]
    API[NestJS + Fastify]
    Queue[任务队列与定时器]
    Pi[Pi SDK]
    API --> Queue
    Queue --> Pi
    Pi -->|持久化事件| API
  end
  API --> DB[(PostgreSQL)]
  Queue --> DB
  Pi --> Model[用户配置的模型服务]
  Pi --> Volume[任务工作目录 / 会话 / 文件卷]
```

## 运行方式

开发时 Vite 5173 与 API 3100 分别运行，`pnpm run dev` 统一启动。生产静态构建由 Fastify 提供，与 API 使用同一域名和镜像。模型调用、任务领取、SSE 和调度器都在同一个 Node 进程中。

业务数据和事件使用 SQL 保存。开发默认 PGlite，生产由 `DATABASE_URL` 连接 PostgreSQL。PGlite 与外部 PostgreSQL 不是同一份数据，切换连接需要单独迁移。数据库 schema 由 `database.ts` 的幂等 DDL 初始化；后续正式演进应添加带版本的迁移。

当前按单实例运行。`AGENT_CONCURRENCY` 限制并发会话，同一会话运行中拒绝追加提交。任务的创建幂等键用于防止重复入队；定时触发键由规则 ID 和计划时间组成。工具重试本身不保证外部副作用幂等。

## 模块与协议

| 文件 | 职责 |
| --- | --- |
| `app.ts` / `api.ts` | Fastify 装配、路由、校验、跨域、认证限流、SSE |
| `auth.ts` | scrypt 密码、HttpOnly/SameSite Cookie、会话撤销、账号归属 |
| `database.ts` | PostgreSQL/PGlite 适配与事务 |
| `projects.ts` / `files.ts` | 项目计划与指令、资料、文档、成果和下载 |
| `documents.ts` / `document-worker.mjs` | 统一文档提取、内存缓存、分段读取、关键词检索及应用内解析线程 |
| `models.ts` / `config.ts` | 模型配置、AES-256-GCM 凭据加密 |
| `tasks.ts` | 持久化队列、状态机、取消、追问、事件与并发限制 |
| `agent.ts` | Pi 会话、资源边界、受限文件工具、事件适配 |
| `extensions-api.ts` / `services.ts` / `jobs.ts` | 加密执行服务配置、持久化工具作业、取消与进度 |
| `http.ts` / `web-tools.ts` / `sandbox.ts` | 公共网络校验、搜索正文、隔离执行与浏览器代理 |
| `pdf.ts` / `ocr.ts` / `media.ts` | PDF、OCR 和媒体供应商协议 |
| `teams.ts` / `access.ts` / `usage.ts` | 团队角色、邀请、共享资源权限、任务与 token 计量 |
| `schedules.ts` / `schedule-time.ts` | IANA 时区、日历规则、执行预览、手动/自动幂等触发和失败隔离 |
| `activity.ts` / `activity-api.ts` | 按权限分页检索、事务内通知写入、持久未读状态 |

主要接口：`/api/auth/*`、`/api/projects`、`/api/tasks`、`/api/tasks/:id/messages`、`/api/tasks/:id/cancel`、`/api/tasks/:id/events`、`/api/files`、`/api/documents`、`/api/schedules`、`/api/models`、`/api/settings`、`/api/skills`、`/api/account/export`。

SSE 使用 `event: task`，事件有递增 `id` 和 `{ id, type, data }`。支持 `Last-Event-ID` 或 `?after=` 重放。类型为 `state`、`delta`、`assistant`、`tool_start`、`tool_end`、`artifact`。浏览器离开只关闭订阅；服务端任务继续执行。任务完成后存储权威消息，前端重新打开时从数据库恢复。

状态流：`queued → running → completed / failed / cancelled`。重启后遗留运行任务成为 `interrupted`，不会自动重新执行。队列中尚未开始的任务保留待运行状态。服务停止时会中止仍在执行的会话。

## Pi 边界

锁定 `@earendil-works/pi-coding-agent@1.0.2`，同步使用官方 `pi-mcp@1.0.2`，用 SDK 创建会话，不启动独立 RPC 服务。每次运行显式指定模型、工作目录、会话目录、设置、工具白名单和资源加载器。关闭默认 Shell 工具与项目/全局扩展发现。

- `list_files`：列出当前任务中的输入和输出。
- `read_file`：读取 PDF / DOCX / XLSX / PPTX / UTF-8 文本，按字符偏移分页，默认 12,000 字符，单次最多 16,000 字符，返回下一段偏移。
- `search_file`：在提取全文中检索关键词，返回匹配偏移、上下文及页码/工作表名称，最多返回 20 处。
- `write_file`：生成 UTF-8 文本文件，上限 2 MB，并创建用户可下载的成果记录。
- `create_document` / `create_spreadsheet` / `create_presentation`：通过共享 `OfficeService` 生成原生 DOCX/XLSX/PPTX；验证结构、资源上限、输入只读与对应文件扩展名，并创建成果记录。

路径拒绝越界、绝对驱动器路径与符号链接。输入资料禁止覆盖。任务会复制用户明确附加的最多 10 份资料，以及所属项目最近 20 份上传文件/文档。上传最大 20 MB；PDF / Office 文字提取与 OCR 分别通过显式工具调用。共享项目输入先验证当前团队成员权限。

网络工具由 `pi-web-access@0.36.0` 提供，通过官方 MCP 入口暴露 `web_search`、`fetch_content`、`get_search_content`；其进程、配置与缓存按账号/会话隔离，默认搜索无需密钥，已有 Tavily 配置继续生效。其余扩展包括 `create_pdf`、`ocr_file`、`run_code`、`browse_url`、`convert_document`、`create_media`、`get_media_job`、`suggest_memory` 和任务计划/交付工具。代码、浏览器与 LibreOffice 在临时 Docker 容器中运行；父进程只复制输入/输出文件，浏览器请求经过公共网络校验代理。容器不挂载用户目录，不启用网络，具备资源与超时限制。详见 [工具与团队](EXTENSIONS.md)。

文档提取使用 Node `worker_threads`，仍随同一个后端应用部署。最多同时运行 2 个解析线程，每次 15 秒，V8 老生代上限 192 MB。Office 压缩包先检查并读取条目验证真实大小，限制展开内容 40 MB / 2,000 条目；提取结果限制 20 万字符并显式标记截断。缓存最多 32 条、400 万字符，由文件路径、修改时间、大小和扩展名决定键值；每次预览仍先校验文件归属。线程是性能与资源控制措施，不是操作系统沙箱。详细字段和格式限制见 [文档处理](DOCUMENTS.md)。

个人模型密钥加密存入数据库，浏览器只收到 `hasApiKey` 和 `configured`。空密钥只在服务地址与协议不变时保留旧凭据。Pi 使用每次会话的运行时凭据，不读取用户电脑已有的 Agent 配置。

`POST /api/models/test` 和任务复用 `createModelRuntime`，使用已保存的模型发送一次简短请求。Chat Completions / Anthropic 上限 64 输出 token、20 秒；Responses 上限 1024 token（包含推理）、90 秒，前端同步等待至 95 秒。每账号 10 秒间隔、不产生任务/消息记录，错误中的 API Key 脱敏。只能由用户主动触发；保存配置不会自动调用供应商。

`openai-responses` 直接注册为 Pi 原生 Responses API，由 SDK 处理 SSE 语义事件、函数参数增量和 `function_call_output`。调用地址是配置的 API 根路径加 `/responses`，不通过 Chat Completions 转换。协议实现对照 [OpenAI 流式文档](https://developers.openai.com/api/docs/guides/streaming-responses) 与 [工具调用文档](https://developers.openai.com/api/docs/guides/function-calling)。

`memories` 表保存每账号最多 50 条、每条最多 500 字的手动记忆；创建时对账号行加锁以约束并发上限。`GET/POST /api/memories` 与 `PATCH/DELETE /api/memories/:id` 均验证所有权。项目记忆随项目删除，不转为全局记忆。每次 Agent 运行仅载入该账号启用的全局记忆与当前项目记忆，`settings.memory=false` 时不加载。变更不会撤回已发送给模型的上下文，也不修改历史消息。账号导出包含记忆，页面切换账号会清空记忆状态并忽略旧请求的结果。

## 当前范围

全局搜索由 `GET /api/search` 执行 SQL 子串检索，覆盖任务标题/提示词/历史消息、项目标题/描述/指令和文件名及已索引正文；返回匹配片段与每页 20 条记录。用户输入的 `%`、`_` 和反斜杠按字面量处理，每次请求重新检查当前共享权限，移除团队成员后不会继续暴露原项目结果。不使用前端最近任务列表作为搜索范围，后台复用受限解析器提取 PDF/Office/文本正文，以修订号防止旧索引覆盖编辑结果；索引与权限流程见 [Agent 文档](AGENT.md)。

`notifications` 保存收件人、唯一事件键、任务/作业/计划关联和 `read_at`。任务执行结束和作业成功/失败时，在更新状态的事务内写入通知，事件键避免重复。接口验证收件人和当前资源访问权；前端 15 秒刷新计数，支持全部/未读、分页、单条与全部已读。升级前的历史事件不补录。应用重启与完整备份恢复保留已读状态，退出账号时清空前端缓存。

调度支持单次、每天、周一至周五、每周多个执行日和每月指定日期；`POST /api/schedules/preview` 返回未来五次（单次为一次），按所选 IANA 时区计算。缺少指定日的月份跳过，工作日不计算节假日；单次落在夏令时不存在的本地时间会拒绝。`POST /api/schedules/:id/run` 使用幂等键，并复用同计划正在排队或运行的任务；手动运行不改变计划时间与启停状态。调度器逐条捕获入队异常，暂停问题计划、记录原因并通知本人，继续处理其他计划。暂停不撤回已入队任务，模型执行阶段失败按正常任务失败处理。

`integration_jobs.task_id` 关联原任务，记录 prepare/submit/retrieve/save/done 阶段、提交状态与尝试次数。媒体回执存入数据目录并随实例备份；图片下载、语音/转写保存和视频查询可复用已有结果。只有用户明确确认重新提交时才清理回执和远端任务 ID。`JobCard` 在工作台和对话复用；`TaskJobs` 独立轮询，Agent 文本输出完成后仍更新媒体状态。共享成员只读，操作需要任务作者和当前项目访问权。续聊将本任务最近 20 份成果加入输入目录。

`memory_suggestions` 与正式 `memories` 分开。`suggest_memory` 必须提供同任务用户消息中可核对的原话，限制每任务 3 条、每账号 20 条待审；相同内容与范围去重，忽略后的建议不反复出现。接受时加账号/建议行锁，在同一事务中创建或复用记忆；未经确认的内容不加入长期记忆上下文。用户可关闭 `memorySuggestions`，关闭 `memory` 也停止新建议。无需额外常驻进程或后台模型扫描。

备份是管理员离线 CLI，复用 `Database` 和应用表结构。目录锁与 PostgreSQL advisory lock 阻止应用和备份并行写入；锁用于单实例维护，不提供多副本队列调度。完整归档加密、校验并拒绝越界路径；恢复只写新目录/空数据库，撤销登录会话，暂停计划与未完成任务。详见 [备份恢复](BACKUP.md)。

账号、项目、资料、任务、流式事件、继续对话、取消、断点重试、定时运行、Office/PDF 成果、OCR、隔离代码/浏览器、经审核的记忆建议、模型测试、团队共享、用量计量、操作记录和离线备份恢复已实现。图像/视频/语音适配器已完成协议联调，真实供应商需有效凭据验收。按用户要求暂缓第三方 OAuth、连接器、邮箱及消息渠道。商业支付尚未实现。市场页面的技能以提示词模板实现，不安装第三方可执行插件。逐页清单见 [功能完成状态](IMPLEMENTATION-STATUS.md)。

本地存储仅保留显示偏好。旧原型的数据先备份至 `zelos-prototype-backup-v1`，可在数据管理页导出；不信任旧 `authenticated` 标记，也不会把旧演示任务当成成功的云端执行记录。

## 上游参考

- [NestJS Fastify 适配器](https://docs.nestjs.com/techniques/performance)
- [Pi SDK](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/docs/sdk.md)
- [Pi 隔离说明](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/docs/containerization.md)
- [cron-parser](https://github.com/harrisiirak/cron-parser)

具体调用以安装版本的类型声明和实际集成测试为准。业务镜像、执行镜像及临时 PostgreSQL 的备份恢复已在本地验证；实际云服务器、HTTPS 和灾难切换仍需部署环境验收。

Pi 原生重试、压缩、追加要求、持久计划、预算控制、交付核验、任务恢复和一次性账号恢复码的实现细节见 [Agent 文档](AGENT.md)。

MCP 通用工具接入已于 2026-09-29 实现，支持云端远程服务与本机执行器。OAuth 和具体业务连接器仍暂缓；范围与使用见 [MCP 工具接入](MCP.md)。
