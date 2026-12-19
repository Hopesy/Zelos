# Zelos 架构总览

核对日期：2026-11-03。代码基线为 `cb97e58` 加当前工作区改动；本轮依据源码入口、包配置、后端构建和 Pi 合同检查整理。详细 Agent 合同见 [agent-architecture](design/agent-architecture.md)。

## 模块与依赖

| 模块 / 入口 | 职责与依赖 |
|---|---|
| [apps/web](../apps/web/package.json) | Vue/Vite 工作空间，通过 HTTP、SSE 和设备通道呈现任务、工具、文件与插件工作区 |
| [server main](../apps/server/src/main.ts)、[app](../apps/server/src/app.ts) | NestJS/Fastify 业务应用，承载 API/A2A、账号、项目及后台调度 |
| [agent](../apps/server/src/agent.ts)、[tasks](../apps/server/src/tasks.ts)、[Pi 适配](../apps/server/src/pi/contracts.mjs) | [Pi 1.10.0](design/pi-integration.md) 管理会话、历史、工具、压缩和重试；pi-code 1.10.3 配合宿主 hooks，内部适配集中管理 |
| [coordination](../apps/server/src/agent-coordination.ts)、[inputs](../apps/server/src/agent-inputs.ts) | 原图派发、持久消息、输入、协调唤醒及任务恢复 |
| [device execution](../apps/server/src/device-execution.ts)、[LocalExecutor](../apps/server/src/executor/local.ts) | 设备鉴权、权限、工具执行、回执、排队和生命周期 |
| [desktop main](../apps/desktop/main.cjs)、[backend](../apps/desktop/main/backend.cjs)、[shared entry](../apps/server/desktop-entry.mjs) | Electron 窗口/浏览器与本机后端所有权；源码和安装版共用后端入口 |
| [CLI](../apps/cli/cli-entry.mjs) | 复用业务服务、本机执行器及统一配置的命令行入口 |
| [database](../apps/server/src/database.ts)、[storage](../apps/server/src/storage.ts) | 本地 SQLite / 原生会话与文件；独立生产服务使用 PostgreSQL，旧数据通过显式迁移处理 |
| [scene library](../packages/scene-library/scenes.json)、[runtime](../packages/execution-runtime/package.json)、[skills](../skills/) | 场景、Skill、MCP 及固定版本能力资源按需加载，业务运行环境独立准备 |

## 关键数据流

网页、桌面或 CLI 输入 → 账号/项目与权限 → 持久任务及输入 → Pi 会话 → 原生工具/插件/MCP → 本机或隔离执行器 → 可信回执、文件与交付核验 → 事件流及工作区展示。

2026-12-15 核对了三个跨模块约定。[待答问题](../apps/server/src/task-questions.ts)统一任务取消和 [A2A](../apps/server/src/a2a-service.ts) 的问题筛选条件，服务实例按当前公开地址生成终态成果链接。[执行器](../apps/server/src/storage-execution.mjs)负责确认退出，[存储计量](../apps/server/src/storage-governance.mjs)用退出后启动的扫描结算。[目录迁移](../apps/server/src/storage-tree-transfer.mjs)按迁移生命周期管理 Windows 元数据进程。详细行为见[会话与持久化](design/xdterminal-service-deployment.md#4-会话工具记录与持久化)和[存储合同](design/storage-layout.md#持续写入观测与剩余预留)。

图纸项目由主任务清点原件并按整份原件派发，子任务返回可追溯结果；主任务核对并汇总，宿主生成版本化交付。默认四个工作槽，保留协调能力，其余原件排队。已登记的项目以来源身份和任务版本核对派发、恢复与交付。

标准项目入口为 `deliverables/<主任务ID>/manifest.json`；API、下载、ZIP 与磁盘目录共享交付索引和 SHA256。固定合同见 [项目交付](design/project-output.md)，可机读模式与示例位于 [docs/design/contracts](design/contracts/)。

## 当前约束与设计入口

- 当前开发与回归采用本机进程、独立数据目录和协议夹具；桌面基础程序与独立插件按明确发布需求分别构建。
- 模型会话与工具管线遵循 [Pi 接入合同](design/pi-integration.md)，先核对公开 API 和资源加载能力，再补宿主适配。
- [Zelos Agent 进化路线](design/agent-evolution.md)结合现场数据，说明执行评测、自适应调度、故障恢复与经验复用的设计建议。
- 2026-11-08 用户确认的执行治理方向：账号管理归属，工作区复用环境，隔离子任务拥有独立执行实例；先补磁盘预算、活动租约和在线回收，再统一权限合同及桌面原生/服务端容器后端。Codex/Grok 参考来源、能力条件与已实现范围见[沙箱专题](design/sandbox.md#磁盘优先与参考设计吸收)，实施与验收沿[平台 DISK/SBX](exec-plans/active/platform-roadmap.md#磁盘治理与沙箱演进实施顺序)。
- 桌面内置服务与远端服务分别管理账号、任务、配置和工作空间；数据迁移按 [存储合同](design/storage-layout.md) 显式执行。
- [场景插件](design/scenario-plugins.md)、[插件工作区](design/plugin-workspace-api.md)、[浏览器](design/browser-workspace.md)、[资源与权限](design/resources.md)、[Hooks](design/hooks.md) 分别维护各自规则。
- 2026-11-04 单实例服务中 XDTerminal、XDTrace 各用专用账号/Token，模型与资源分别配置。已实现 `service:accounts` 身份管理、命名模型配置及任务加密版本绑定，继续复用 Pi ModelRuntime 与 CredentialStore。现有文件分析、HTTP 传输及独立存储作为接入基线；账号、模型、持久化、执行位置与资源合同见 [独立服务方案](design/xdterminal-service-deployment.md)，实施依赖和验收见 [平台路线](exec-plans/active/platform-roadmap.md#独立服务接入实施顺序)。A2A 调用方提供相应 Skill、MCP、环境与入口，资源绑定接续 SVC-03。
- 2026-11-02 两原件已发布标准交付并留有评分；字段角色、电缆出口与主任务收尾的修复后真实复测见 [当前计划](exec-plans/active/desktop-continuity.md)。
- 2026-11-05 ReCAD/RePDF独立npm包与MCP处于方案阶段：六个公开包、HTTP与本地stdio同为首版要求，传输与local/remote后端分别配置；业务项目提供资源和入口，Zelos继续复用Pi工具管线。设计见[共享文档能力](design/document-services-packages.md)，实施统一见[平台DOC-00–08](exec-plans/active/platform-roadmap.md#共享文档能力实施计划)。

结构事实随实现更新，TODO 和验收状态沿活动计划维护。详细结构与接口由 design 中的主题维护，历史版本通过 Git 追溯。
