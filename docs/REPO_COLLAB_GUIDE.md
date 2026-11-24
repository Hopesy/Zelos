# Zelos 仓库协作与长期约定

## 仓库目录

- 应用源码统一放在 `apps/`：`apps/web` 为前端、`apps/server` 为后端、`apps/desktop` 为桌面端、`apps/cli` 为 CLI 入口。共享模块及执行环境统一放在 `packages/`，执行环境包为 `packages/execution-runtime/`。
- 工程脚本放在 `scripts/`，跨项目工具与交付测试放在 `tests/tooling/`，应用自身测试跟随应用；业务技能放在 `skills/`，项目文档放在 `docs/`，部署配置放在 `deploy/`。
- 使用根 `package.json` 固定的 pnpm 版本，通过 `pnpm-workspace.yaml` 管理 `apps/*` 与 `packages/*`，主工作区统一使用根 `pnpm-lock.yaml`。从根目录执行 `pnpm install --frozen-lockfile` 和开发、构建、打包、部署命令；通过 `pnpm --filter @zelos/<包名>` 选择项目。技能私有运行环境按各自合同维护独立依赖锁。
- 应用 Dockerfile、Compose、Caddy 与云端环境模板统一放在 `deploy/`；根目录保留 `.dockerignore` 和源码部署的 `.env.example`。Compose 命令统一携带 `--project-directory .`，保持根目录构建上下文、环境文件与项目名称；使用 `pnpm run deploy:source <Compose 参数>` 等入口。`packages/execution-runtime/` 和技能目录各自维护其运行环境 Dockerfile。
- 桌面构建缓存位于 `apps/desktop/.stage/`，发行产物位于根目录 `release/`。
- 当前交付路线为精简基础程序与独立插件。场景、Skill、MCP 和业务运行环境按插件声明及固定版本按需加载、获取与缓存；离线准备按单个插件及其依赖提供资源包。
- 当前开发使用源码和本机测试。基础程序与插件按明确的发布或验收需要分别构建；完整工具镜像、全能力安装包和完整离线合集退出当前交付目标，后续优化聚焦插件的安装、更新、卸载、版本兼容与按需准备。
- 既有服务容器及离线部署方式按后续单独部署安排使用，其目录与交付格式见 `docs/design/packaging.md` 和 `deploy/offline/README.md`。

## Pi SDK 复用优先

- Agent 架构与后续优化优先复用当前固定版本 Pi SDK 的完整能力。实现顺序为：公开 API 与原生配置 → 官方扩展、hooks 和资源加载接口 → 薄宿主适配 → 已登记的内部兼容接口；独立实现须先记录实际能力缺口及采用理由。
- 模型会话主循环、原生历史投影、工具调用管线、扩展生命周期、上下文压缩及原生重试持续交由 Pi 管理。Zelos 聚焦任务调度、账号与权限、执行环境、持久消息和回执、项目交付及 A2A。
- 开始一项优化前，先核对当前源码与已安装 Pi 的公开导出、配置和扩展事件，记录已有能力、拟复用入口及宿主需要补充的内容。参考项目用于吸收设计和验证方法，技术选型遵循 Zelos 的服务与业务合同。
- 内部依赖集中在 `apps/server/src/pi/`，维护固定版本、接口清单、使用原因和行为回归；上游新增公开替代入口时优先迁移并删除相应适配。
- 上下文预算与观测、分类公平调度、统一能力目录，以及恢复、资源重载、模型路由和进程隔离等后续工作均沿用上述优先级。指标注明供应商实测、SDK 估算或宿主计时来源，策略调整以任务完整性、成本与延迟证据验收。
- Pi 升级和相关改造执行 `pnpm run verify:pi`、`pnpm run test:pi`，并按变更补充打包与真实业务验收。合同与后续路线见 `docs/design/pi-integration.md`。

## 部署目标与 XDTerminal 的关系

- 2026-11-19 用户明确核心目标并追加 XDTag：独立部署 Zelos 服务端，通过 A2A 为 XDTerminal、XDTrace、XDTag 等项目提供执行服务。已确认先在本机 Docker Desktop 完成最新版本部署和服务账号验收，再按 XDTerminal → XDTrace → XDTag 接续。桌面交互、调试与同源业务验证支持服务接入、稳定执行和成果交付；现行依据见[核心目标与优先级](design/xdterminal-service-deployment.md#核心目标与优先级)。
- 当前阶段（2026-11-04）按用户要求顺序实施独立服务接入能力，桌面待办保留原计划。用户已确认 XDTerminal、XDTrace 各用专用账号与 Token，模型和资源分别配置；现有文件分析、HTTP 上传/下载及文件 ID 引用继续沿用。现行合同见 `docs/design/xdterminal-service-deployment.md`，TODO 与实施证据集中在平台路线 SVC-01–05 与 INT/ACC。
- 2026-11-20 用户确认服务分工：独立后端模式由各调用项目提供业务服务、准备资产、Skill与执行资源，Zelos负责通用Agent执行、资源绑定、权限、调度和记录；在Zelos客户端执行时才加载对应服务的MCP。该决定承接2026-11-05复用调用方PDF/DWG能力的要求，当前三个服务资源的空MCP清单符合此分工。客户端MCP加载与调用方服务接入分别验收，详见[服务提供与MCP加载](design/xdterminal-service-deployment.md#服务提供与-mcp-加载)。
- 2026-11-05 用户指定：业务 Skill、提示词和工具资源以 XDTerminal 最新源码为准，先对齐桌面任务配置并复测原图，再优先完成 XDTerminal 替换，XDTrace 接续后续迁移。共用执行核心与有效任务配置分别核验，具体合同见 [桌面验证一致性](design/xdterminal-service-deployment.md#桌面验证与-xdterminal-的一致性)。
- 独立服务交付分别核对部署运行、服务账号与调用方 A2A 业务成果；本轮部署和接入顺序沿 2026-11-19 用户安排，原图质量按真实成果持续验收。
- 2026-11-05 用户要求 ReCAD/RePDF 独立 npm 包与 MCP 方案，HTTP 和本地 stdio 同为首版支持要求。共享引擎与协议独立维护，调用项目提供部署配置和资源入口；设计与实施状态见 [共享文档能力](design/document-services-packages.md) 及平台计划 DOC-00–08。
- Zelos 后端负责 Pi SDK 模型会话、项目配置和资源加载、工具执行、权限与 hooks、主子任务调度、消息协调、状态持久化、恢复及成果交付。
- XDTerminal 当前图纸节点模式由调用方的 Skill 运行器推进预检、识别、复核、几何核验与导出，Zelos 按 A2A 节点合同读取有限证据并交付结构化观察。存量整项目模式继续由 Zelos 管理原件子任务、交付核验和汇总；同一原始 PDF/DWG 的全部页与视图归属同一子任务。
- XDTerminal 负责工程项目、图纸库、原件与转换资产、识别任务提交、成果接收校验、人工审核、标准入库，以及后续现场采集比对和验收报告。
- Zelos 桌面端用于交互、调试与本机工具执行。面向 XDTerminal 的正式服务链路应支持独立运行：XDTerminal 调用 Zelos 后端，由服务端完成任务并提供状态与成果。

## 实际测试与验收重点

- 后端开发与回归测试使用本机进程、独立测试数据目录和本地协议夹具；容器及真实模型验证沿当前用户授权的部署、业务验收切片执行。

- 实际测试使用“图纸识别 → 完整识别”场景，以全程自主完成为验收目标：主 Agent 自动清点、筛选和分类项目图纸，自动派发子 Agent 并行识别，处理协作消息并汇总交付。
- 每个项目默认并行执行 4 个识别子 Agent；其余图纸自动排队并随空闲槽位接续。主 Agent 保留协调能力。
- 测试启动时配置好模型、项目目录和完全权限，运行中由 Agent 自行推进。人工选图、手动派发、代答业务问题或替 Agent 修正成果等介入，均须如实记录为自主流程验收中的问题。
- 围绕“真实图纸输入 → 主任务组织 → 子任务持续推进 → 识别成果核验 → 项目汇总 → XDTerminal 消费”验证完整流程。
- 重点记录端子排和端子行的检出情况、漏识别与重复识别、端子编号及连接字段准确率，并保留原图、评分分母、证据与待复核项。
- 重点验证子任务派发、问题答复、继续执行、失败恢复、交付和主任务汇总，确认任务能够持续推进。
- 打包、构建和自动化回归作为基础检查；真实识别效果与任务推进以实际运行记录和原图核对结果验收。
- 服务接入验收覆盖 A2A 提交、状态查询、问题答复、取消、成果下载，以及断线和重启后的状态衔接；核对交付格式与 XDTerminal 接收逻辑的兼容性。
- 分别记录已经实现、已经实际验收和仍待接入的内容。按用户安排推进 XDTerminal 仓库的接入改造。

## 本机 Docker 数据目录

- Docker 数据盘统一使用 `C:\Users\zhouh\AppData\Local\Docker\wsl\disk\docker_data.vhdx`。
- 从 Codex 启动或重启 Docker 后，核对实际磁盘路径及容器清单，确保使用常规目录中的同一份数据。Windows 应用目录重定向曾造成 Codex `LocalCache\Local\Docker` 下出现另一份数据盘。
- 发现目录分叉时，先清点两侧容器、镜像和数据卷，完成迁移与内容校验，再清理旧盘；同名业务数据需分别保留并注明来源。

## 参考文档

- 项目标准交付入口固定为 `deliverables/<主任务ID>/manifest.json`，由宿主从核验文件版本生成。JSON API、逐文件下载、标准 ZIP 和磁盘目录共享同一索引及 SHA256；单图结果目录默认 `deliverables/`，历史任务可沿用已存在目录。具体合同见 `docs/design/project-output.md`。

- `docs/architecture.md`：Agent 架构、主子任务及 A2A 交付合同。
- `docs/exec-plans/README.md`：开发与验收待办，包含 XDTerminal 接入事项。
- XDTerminal 仓库的 `docs/design/运行部署与外部服务.md#远程执行`：业务侧接入与成果校验流程。

## 沟通约定

- 使用中文，直接说明结论、实际证据和下一步。
- 避免“不是 A 而是 B”句式；除用户明确关心相关边界外，避免以“不能／不等于／不把／不是／不能看作”等措辞限定边界。
