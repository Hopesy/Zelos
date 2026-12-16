# Zelos 打包与分发方案

服务端镜像预演、正式版本的全量回归和基础镜像维护见[三级 CI 与服务端镜像发布](ci-release.md)。

## 固定资源的 Git 字节合同（2026-11-11）

数字化 Skill 的 runtime 与 XDTrace 来源快照按 SHA-256 固定版本；`.gitattributes`对这两个目录保留原始字节，跨平台检出保持原有 LF/CRLF。原始索引与checksum随来源版本维护；常规打包复用这份字节身份。CI合同从Git索引建立临时检出，逐文件核对两份source.json共109项，避免本机文件正确而提交内容被换行转换。`.gitattributes` 变更触发快速检查与 Windows 打包检查。

## 源码与编译版的执行文件身份（2026-11-06）

桌面本机执行器的源码模式沿tsx加载TypeScript，安装版沿编译JavaScript。交付核验器按实际执行树计算自身及关联合同文件摘要；源码文件系统读取使用.ts路径，共享.mjs保持原路径。独立文档Worker显式接收源码模式并在自身线程注册tsx，编译版保持空execArgv；权限检查、文件快照、取消与回收沿同一LocalDocuments路径。真实源码Word/Excel/PPT生成与回读、编译版PDF/OCR及交付回归11项通过，两原图原任务恢复验收记录见[桌面计划](../exec-plans/active/desktop-continuity.md)。这两处修复当前为源码变更，安装候选以另行记录的构建指纹验收。

## 新文档资源迁移的交付合同（2026-11-05）

来源：用户确认场景与 XDTerminal 最新 Skill、MCP、提示词和任务合同对齐，旧 CAD/PDF MCP 退出并使用新 ReCAD/RePDF MCP；随后明确安装打包与容器也在本次迁移范围内。此节补充并优先于下文旧资源装配方式，实施 TODO 统一在 [桌面计划 D0](../exec-plans/active/desktop-continuity.md#进度与剩余工作) 和平台 R1/R3。

交付继续采用精简基础程序与独立插件/资源。Zelos 基础安装包、CLI 与基础镜像承担 Pi Agent、通用工具、MCP 客户端、插件/资源管理及业务接入。新 ReCAD/RePDF 专业引擎通过固定版本独立包/服务装配；桌面插件按需准备本机 stdio 或连接 HTTP，服务部署优先连接独立 HTTP MCP。业务脚本运行环境由业务资源声明，文档引擎运行依赖随其独立包/镜像管理。

| 交付层 | 本次同步修改 | 验收依据 |
| --- | --- | --- |
| 依赖与资源目录 | 核对 server/execution-runtime 的旧 DWG MCP、PDF connector 依赖及锁文件；更新插件清单、工具 schema、Skill/提示词与固定版本 | 逐入口引用分析；通用文档功能按实际调用归属保留；新资源版本与运行快照一致 |
| 桌面准备与安装器 | 更新 prepare-desktop、package-desktop-service、能力包生成、electron-builder 资源规则、暂存缓存指纹和升级清理 | 全新目录启动、插件首次安装/更新/卸载、stdio/HTTP、文件/图片回执；最终包内清单和 SHA256 |
| 服务与执行镜像 | 更新 package-container/package-image、Dockerfile、执行环境闭包，退出依赖旧资源的 full 装配分支及调用配置 | 基础镜像与执行角色启动，独立新 MCP 可达；最终层/文件清单核对旧资源退出，保留通用能力回归 |
| 独立文档包与容器 | 固定 zelos-recad/zelos-repdf 版本与 integrity，维护各自 Dockerfile、Node/Python/WASM/字体和许可证、健康检查 | npm 安装产物和容器消费相同引擎版本；REST/MCP、上传/下载、重启持久化与取消 |
| 部署与更新 | 同步 Compose、环境样例、安装脚本、域名/端口、鉴权、数据卷和资源缓存位置；升级清理按资源引用处理 | 跨容器 HTTP 使用服务可达地址；已有显式配置迁移；安装/更新/重启/卸载的资源生命周期 |
| 发行记录与体积 | 桌面、镜像、插件分别记录版本、所用资源、压缩/解包大小及哈希；更新体积预算与排除断言 | 使用最终实际产物统计，和新业务基线关联；按插件准备离线资源 |

2026-11-05 迁移状态：server/execution-runtime 已固定 zelos-recad/zelos-repdf@0.1.0，文档能力包与同源 Skill 已切换。full Docker target、Compose 叠加配置、旧 prepare-document-mcp/prepare-cad-windows 及 CI full 构建已退出；core 发布探针核对专业引擎独立装配。桌面安装检查沿新 MCP 动态发现、作业渲染、读图/导出和恢复验证，SQLite 检查复用 Node 内置接口。旧 terminal-strip 默认 verifier/CAD bridge 已退出；数字化固定流程改用新包公开 worker，安装器/实际容器与真实图纸模型验收保持待执行。

数字化依赖独立锁定于 `skills/digitize-drawing/runtime/package-lock.json`，源资源索引排除旧 `recad/`，Docker 上下文同时排除该目录。Python 与 Node 依赖随数字化能力资源独立分发，沿现有 SHA256、离线导入、并发准备与缓存加载机制运行。准备缓存核对 requirements 和 npm lock 摘要；版本变化重新准备。固定业务的完整 PDF、CAD 回读/打印和独立原图重验由 `pnpm run test:digitization` 验证，具体入口与保留的业务依赖见[数字化运行合同](xdtrace-digitization-scene.md#当前运行方式)。旧源目录清理由桌面计划记录当前策略拒绝状态。

后端功能与识别回归继续使用本机进程和独立数据。此次交付验收包含实际桌面安装包与容器构建/启动，按资源迁移稳定后的里程碑执行。构建前检查可用空间，串行构建并及时回收本轮自建暂存、测试容器及输出副本；保留必要证据与一个最终候选，旧审批拒绝路径沿既有约束。当前调整不使用历史产物体积作为新版本结论。

## 当前交付约定（2026-11-01）

- 基础程序提供界面、Pi Agent 核心、任务管理、插件加载及通用执行入口。场景、Skill、MCP 和业务运行环境通过插件声明，重型资源按需获取并复用固定版本缓存。
- 插件、能力资源和基础程序分别分发、分别验证。离线使用按所需插件及其依赖导入；完整工具镜像、全能力安装包与完整离线合集退出当前交付目标。
- 当前开发以源码、本机进程和独立测试目录为主。仅在明确发布或安装验收时构建基础程序，按插件变更准备所需资源，避免每轮回归积累安装副本与打包缓存。
- 优先复用 Pi 公开包管理、资源加载、Skill、MCP 和扩展接口；Zelos 补充平台资源、下载校验、权限、任务版本固定及桌面呈现。合同见 [场景插件](scenario-plugins.md)。
- 后续重点为插件资源托管、首次获取、版本兼容、更新与卸载、缓存复用和真实四路图纸长任务验收；独立服务及 A2A 按后续单独安排推进。

以下保留既有发行形式和历史验收记录，当前实施顺序与交付约定以本节和 [开发 TODO](../exec-plans/README.md) 为准。

2026-11-01 经用户单独安排，core 服务镜像已实测构建并完成容器验收：Docker Size **811.49 MiB**、压缩层合计 **192.99 MiB**；生产 PostgreSQL 初始化、HTTP 健康/Web/账号与路由、服务重启、Pi 插件与 Skill、基础工具及成果输出通过。统一镜像打包保留共享 worker 的 `pi/` 相对目录。可重复入口为 `node scripts/verify-core-image.mjs <本地core镜像>`，测试数据使用 tmpfs，容器和网络自动清理。完整数字与统计口径见 [体积审计](../histories/desktop-pi-evolution.md#packaging)。

既有容器部署使用 `zelos-app`、PostgreSQL 和 Caddy。`pnpm run deploy:offline:pack` 与 `pnpm run desktop:offline` 为单独调用的历史合集入口，供明确的特定交付任务使用。服务离线包目录与格式见 [离线部署](../../deploy/offline/README.md)，镜像合同见 [容器镜像与工具环境](container-profiles.md)。

## ReCAD 桌面首次环境（2026-11-05）

Windows x64 独立 `cad` 能力包包含 `zelos-recad@0.1.0` 的 npm 闭包，以及 CPython 3.12.10、PyMuPDF 1.28.2、fonttools 4.65.0。固定来源与 SHA256 维护于 `scripts/recad-python.lock.json`；`prepare-recad-python.mjs` 在构建时核对公开包的 `requirements.txt`，复用能力资源的下载、文件索引、校验、锁和解包接口，再用相对路径装配私有解释器。原始许可证与包内版权文件随能力包保留。

基础安装器记录该能力包的摘要引用。首次使用由现有能力准备流程下载或导入、校验并解包；MCP 命令通过公开 `--python` 参数选择该版本私有解释器，连接配置显式指定的 `RECAD_PYTHON` 优先。解释器与依赖由能力清单共同覆盖，缓存损坏通过现有资源修复机制恢复；用户机器无需另行安装 Python 或执行 pip。源码与 Linux 部署沿公开包的环境配置使用相应解释器。

独立能力验收入口为 `node scripts/verify-document-capabilities.mjs`，覆盖隐藏系统 Python、空白用户数据、离线导入、四路缓存复用、解释器损坏修复、真实 PDF/CAD 渲染及作业重启恢复。安装版探针也移除系统 Python 配置，使用同一能力包与 Pi MCP 管线。

## 工作区与构建入口（2026-10-27）

源码统一采用 pnpm workspace：`apps/` 保存 web、server、desktop、cli，`packages/execution-runtime/` 保存隔离执行环境，`tests/tooling/` 保存跨项目脚本与交付测试。工程脚本位于 `scripts/`，应用部署文件位于 `deploy/`。项目名、职责和命令见[根目录说明](../../README.md)。

使用 Node.js 24+ 和根 `packageManager` 固定的 pnpm 11.25.0，从根目录执行 `pnpm install --frozen-lockfile`。全部工作区共享 `pnpm-lock.yaml`；依赖版本覆盖、安装脚本许可与工作区范围统一在 `pnpm-workspace.yaml` 中维护。版本发布脚本同步各项目的版本号并更新工作区锁文件。

Docker 通过 `scripts/package-container.mjs` 收集 pnpm 锁定的对应生产依赖闭包，并裁剪非运行文件、以硬链接共享重复内容。桌面构建继续通过 `pnpm --filter @zelos/server --prod deploy <目录>` 收集依赖。Windows 桌面与便携 CLI 在生成发行包时解析 pnpm 链接，保留依赖版本冲突并写入普通文件，支持安装到独立目录。CLI npm tarball 继续采用标准 npm 分发格式；技能私有运行环境沿用各自锁文件。

工程回归入口为 `pnpm run test:tooling`，应用测试保留在各自项目中，支持 `pnpm --filter @zelos/web test` 和 `pnpm --filter @zelos/server test`。

迁移验证记录（2026-10-27）：

- `pnpm install --frozen-lockfile --offline` 与前后端完整构建通过。
- 前端 190 项、服务端与 CLI 定向回归 31 项、发布检查 18 项通过；迁移后的 Python 评分脚本测试 6 项通过。
- npm CLI 完成全新安装、重装、卸载与会话恢复验收；便携 CLI 完成中文路径解压、SHA256 和独立运行验收。
- 部署 ZIP 解压后，普通与隔离云端 Compose 配置校验通过；应用 Docker 镜像构建及容器内依赖、原生模块、网页资源检查通过；执行环境镜像的 `runtime-deps` 阶段构建与依赖检查通过。
- Windows NSIS 安装包完成解包后的 17 项运行检查，涵盖启动、SDK、数据库、真实 CAD/PDF、Office/OCR、技能、任务执行、退出和重启。发行清单从最终安装包提取的 59,422 个文件生成，记录实际文件大小及 SHA256；工作目录内生成命令脚本的路径注释按同一发行副本同步。

本机日志位于 `logs/pnpm-*.log`，发行记录位于 `release/desktop-package.json`、`release/npm-verification.json`、`release/cli-verification.json`，桌面运行记录位于 `apps/desktop/.qa/verification.json`。

## 1. 发行方向

当前桌面交付采用基础程序与按需插件；CLI 的主要发行形式为独立 npm 包 `zelos-cli`。桌面、CLI 与后端复用同一套 Agent 核心代码和配置规则，各发行形式按实际职责装配依赖。服务部署按后续单独安排开展。

**2026-10-23 接入约定修正：Zelos CLI 是通用 Agent 执行器。XDTerminal / XDTrace 负责提供任务提示、已有 Skill、项目 MCP 配置、Python、Recad、符号库和字体；接入沿用业务项目现有环境。额外安装 Zelos 业务 Skill 包或 PDF/CAD/OCR 工具包不作为 CLI 接入前置条件。** CLI 保留模型会话、主子 Agent、文件读写与搜索、命令执行、图片输入、MCP 客户端、权限、hooks、状态恢复和结果协议。项目声明的外部工具由项目管理和启动。

本机代码核对依据：XDTerminal 的 `drawing/api/skill_prompts.py` 从自身 Skill 读取提示词，`model_client.py` 将提示词、图片和 JSON 合同传入 Codex / Claude；XDTrace 的 `execution/recognition.ts` 将项目 Skill、Python、引擎和符号库快照路径写入任务，通过 stdin 交给 CLI，随后由 XDTrace 后端接续 Recad 核验。业务资源安装与维护均归属各自项目。

npm CLI 使用本机 Node.js 24+，可独立安装、配置和执行。XDTerminal、XDTrace 通过 CLI 使用各自已有的 Skill 和业务流程；独立后端服务及 A2A 接入沿后续安排推进。

| 发行形式 | 计划包含的内容 | 主要用途 |
| --- | --- | --- |
| 桌面安装包 `Zelos-<version>-win-x64-setup.exe` | Electron 界面、Agent 核心、内置 Node、CLI 入口及通用本机工具 | 日常交互、调试、本机执行及业务项目调用 |
| npm 包 `zelos-cli` / `zelos-cli-<version>.tgz` | CLI 代码、通用搜索工具；npm 自动安装执行依赖，使用本机 Node | 独立安装、初始化配置并执行项目任务 |
| 历史便携 CLI 包 `zelos-cli-<version>-win-x64.zip` | 通用 Agent 执行核心、内置 Node、必要文件/命令工具、MCP 客户端和命令入口 | 直接使用 XDTerminal / XDTrace 已有资源执行任务 |
| 服务端 Docker 镜像 | Web、后端、任务调度、配置与成果接口及通用执行程序；服务/执行容器使用同一镜像 | 独立服务及 A2A 接入 |
| Skill 资源包 | Skill 指令、脚本、私有运行环境、业务资产及版本清单 | Zelos 自身场景的独立能力分发；业务项目 CLI 接入沿用项目资源 |

CLI 保持命令式调用，使用 `exec`、`resume`、`status` 以及标准输入、文本和 JSONL 协议。协议见 [CLI 文档](cli.md)。

## 2. 当前已有基础

截至记录日期，已核对以下代码与本机产物：

- 桌面已有 Electron + NSIS 安装包流程。配置在 [electron-builder.yml](../../apps/desktop/electron-builder.yml)，根目录 `pnpm run desktop:dist` 负责准备运行环境、构建桌面程序和生成安装包。
- 桌面构建缓存位于 `apps/desktop/.stage/`，发行产物位于 `release/`。现有构建会准备 Node、服务依赖、通用工具以及声明了运行环境的 Skill。
- 桌面服务载荷复用生产裁剪规则：删除 `.d.ts/.d.mts/.d.cts`、源码映射、编译缓存和演示视频，保留运行时 TypeScript、原生模块、许可证与 SDK 文档。依赖复制及裁剪策略变化会使暂存缓存失效。`apps/desktop/.stage/pruning-report.json` 保存本轮裁剪统计。
- Windows 基础安装器采用 7z/LZMA2 载荷，由内嵌的独立 7-Zip 引擎处理中文和长路径。`apps/desktop/packaging-budget.json` 限制安装器、安装内容、服务依赖与文件数量；构建记录清单时执行预算检查，并将按路径计算的真实体积写入 `desktop-package.json` 的 `footprint`。暂存目录中的硬链接共享单独记录。
- 文档读取统一为 `zelos-recad` / `zelos-repdf` 独立 MCP 能力包，基础程序保留命令解析及动态发现入口。构建已移除 `zelos-cad`、.NET、旧 CAD bridge 与 terminal-strip 默认核验包；增量构建清理已退出的 dist 文件，安装清单检查新入口并拒绝旧 bridge/核验资源。验收与已知解析问题见 [CAD 读取](cad-mcp-migration.md)。
- OCR 与 CAD 拆为独立能力包，桌面发行载荷只保留固定版本引用，首次调用复用下载、哈希校验、缓存与离线导入。基础安装器预算为 200 MiB；独立能力资源按各自清单与 SHA256 验收。完整离线合集的既有验证归入历史交付记录。实现和已验收体积见 [桌面能力资源优化](desktop-capability-optimization.md)。
- 2026-11-01 后续精简：文档处理 `documents`、PDF 连接器 `pdf-connector`、旧库兼容 `legacy-storage` 加入同一能力目录。桌面基础依赖直接从锁定工作区选择并复制，业务依赖分别生成能力包；包内校验拒绝重新夹带这些依赖。独立生成入口为 `node scripts/prepare-document-capabilities.mjs apps/server <输出目录> <能力名...>`，生成结果写入输出目录，源码运行目录保持原状。
- 历史数据库的首次启动可先运行 `zelos storage prepare --from <清单.capability.json> --home <AgentHome>` 导入匹配的兼容能力，再启动桌面或运行 `storage migrate`。此入口可在后端启动前使用，复用相同缓存及固定哈希校验；已配置发布地址时也支持 `storage prepare --home <AgentHome>` 下载准备。
- 构建空间门槛保留 8 GiB 用户空间，并为桌面准备、安装器及镜像入口分别预留工作预算。能力包串行生成，每个任务在 `finally` 中清理经过绝对路径及真实路径验证的临时目录；成功和失败均执行。`node scripts/verify-detached-runtime.mjs` 使用隔离临时目录验证基础闭包、Pi、文档与旧库能力，结束后删除全部验证副本，仅保存小型 JSON 证据。
- 服务与执行镜像的最终阶段使用固定 Debian 基础，复制固定 Node 镜像中的 Node、npm 和许可文件，保留证书、Git、rg、fd 及执行合同；Yarn、Node 头文件和构建阶段内容留在构建层。容器实际发布验证按部署安排执行。
- 2026-10-31 优化包 `0.1.0-67890d707295` 的安装器为 485.41 MiB，较同日原包减少 24.62%；安装内容为 1,194.51 MiB、31,325 个文件。分项统计、运行验证和本机升级记录见[桌面优化与安装验收](../histories/desktop-pi-evolution.md#packaging)。
- 源码 CLI 入口为 [scripts/zelos.mjs](../../scripts/zelos.mjs)，与桌面和独立包共用 [cli-entry.mjs](../../apps/server/cli-entry.mjs)。桌面安装器登记用户 PATH 和安装描述文件，两个业务项目已支持发现正式安装；独立 ZIP 使用 `cli/runtime.ts` 装配任务执行上下文，按 `scripts/cli-dependencies.mjs` 的通用依赖清单和原锁文件打包。
- 桌面与 CLI 已共用用户配置目录，并读取桌面当前账号的模型设置；实际接入与部署证据见 2026-10-23 接入记录（原引用 `cli-integrations-2026-10-23.md`，接入时来源缺失）。
- 2026-10-20 的安装包为上一轮基线；新版桌面与独立 CLI 产物均输出到 `release/`，大小、SHA256、文件明细和源码版本由 `desktop-package.json` / `cli-package.json` 记录。
- 服务端已有 Docker 构建、固定摘要发布清单和版本核验机制，详见 [运行与版本发布](operations.md)。

## 3. 程序、配置和 Skill 的组织

### 程序与命令入口

桌面安装包沿用 NSIS，将稳定的 `zelos` 命令入口一起安装并注册到当前用户 PATH。XDTerminal、XDTrace 优先发现已安装入口，也保留显式指定执行路径的方式。同一台机器上的两个项目可共享一份 Zelos 安装。

npm 包的发布模板位于 `apps/cli/`，从共享执行核心构建。用户安装 `zelos-cli` 后获得 `zelos` 命令，由本机 Node 运行。文件搜索工具随包提供，运行依赖由 npm 安装；构建机、桌面程序和业务项目的目录均通过明确入口解耦。

便携 ZIP 作为已有发行形式保留，需要自带 Node 的环境可继续使用 `cli:portable:dist` 构建。

安装后的启动、资源加载和工具执行以发行目录为依据。开发仓库路径及构建机环境从发行运行路径中移除。

### 共享配置与用户数据

安装目录保存程序；用户配置和会话默认保存到 `%USERPROFILE%/.zelos`，`ZELOS_HOME` 统一指定其他位置。桌面与 CLI 沿用同一配置来源，模型供应商、主子模型、凭证和参数继续通过统一设置维护。

首次运行自动初始化 `settings.json`、`models.json` 和运行目录；`zelos init` 可重复执行并保留配置。CLI 可通过 `configure --provider --base-url --model --api-key-stdin` 独立设置模型。`models.json` 保存主子模型及凭据引用，加密凭据与密钥在 `state/auth/`；桌面和 CLI 共用此文件格式及读写模块。已有数据升级步骤见 [统一存储布局](storage-layout.md)。

桌面启动时接入 CLI 保存的配置，桌面模型修改后同步同一份本机文件。CLI 每次直接读取该文件；旧版桌面账号的配置支持一次导入和显式 `configure --sync`。运行模式、配置覆盖顺序及备份说明见 [CLI 文档](cli.md)。

升级替换程序资源并保留用户配置、账号资料、会话和业务成果。卸载默认保留用户数据。发行清单收录程序、通用工具及声明的资源；账号资料和业务数据留在用户数据目录。

### Skill 与业务依赖

Recad、数字化 Python 依赖、符号库和字体随数字化 Skill 管理。2026-11-01 已拆为独立能力资源包，使用 `zelos.skill-runtime.v2` 固定平台、架构、清单大小及 SHA256。基础桌面端携带轻量 Skill 和引用，按需准备运行环境；发布地址可通过 `ZELOS_CAPABILITY_BASE_URL` 配置，当前内部交付通过桌面扩展包页面离线导入。完整合同见 [场景插件与按需运行环境](scenario-plugins.md)。

现有桌面构建由 `scripts/prepare-skill-capabilities.mjs` 生成 `release/capabilities/` 中的能力清单及 ZIP，并把数字化运行环境从基础安装器移出。逐文件哈希、源码索引与 Skill 引用共同进入打包核验；`pnpm run desktop:verify-capabilities` 使用随包执行器导入并执行真实自检。后续进一步完善插件独立构建入口，使单项资源更新按其实际依赖准备。既有尺寸和验证结果见 [交付验收](../histories/desktop-pi-evolution.md#scenes)。

2026-10-23 全量 CLI 验收包为 496 MiB，解压后的清单文件合计约 1.22 GiB：数字化 Skill 私有环境与资源 572 MiB、服务依赖 456 MiB、Node/npm 100 MiB、通用本机工具 86 MiB、网页资源 34 MiB、其余核心文件 4 MiB。以上分项均为解压体积。该产物记录了直接复用完整后端的阶段性实现。轻量 CLI 已改用独立执行上下文、通用依赖白名单和项目资源加载，实际尺寸与验证结果记录在本节下方。

私有 Python 环境和原生组件按目标平台准备，在最终安装位置验证启动与资源定位。资源包可以独立升级，任务保留所使用的资源版本，便于复现和回退。

XDTerminal、XDTrace 经 CLI 调用时，继续加载各自项目中的 Skill、任务提示和业务资源。业务项目维护原图准备、Recad 核验及交付流程；Zelos 核心维护通用 Agent 执行能力。


### 2026-10-23 轻量包实测

| 项目 | 实测结果 |
| --- | --- |
| 原全量 CLI ZIP | 519,906,269 字节，495.8 MiB |
| 轻量 CLI ZIP | 100,916,909 字节，96.2 MiB |
| 压缩包减少 | 80.6% |
| 解压文件 | 程序文件 274.4 MiB，加约 5.0 MiB 的 SHA256 清单 |
| 通用运行依赖 | 273 个锁定版本的依赖包；23,868 个清单文件 |

剩余程序文件主要为 Node/npm（100.5 MiB）、Agent/模型 SDK、图片解码及会话数据库依赖（163.3 MiB）、搜索工具（8.0 MiB）和核心代码/入口（2.6 MiB），均为解压体积。ZIP 的 SHA256 为 `a9ae99effb2ff87719df01577691c7a08e1ee3dbdeca33d1220d3f528de5d984`。

实现入口：`apps/server/src/cli/runtime.ts` 使用独立 Nest application context 装配共享任务引擎，CLI 启动全过程通过本机执行器处理文件与命令；网页服务与后台业务作业留在服务端。`scripts/cli-dependencies.mjs` 从服务端锁文件已安装版本复制通用依赖闭包，并生成裁剪后的锁文件。发行时排除内置 Skill、Skill 私有环境、网页、PDF/CAD/OCR 服务与构建缓存。CLI 的模型工具目录和附件提示同步采用通用执行器约定，历史 CLI 会话中的内置文档连接器自动停用，项目声明的连接器保留。

验证记录：

- 轻量 ZIP 在中文和空格路径解压，逐文件 SHA256 核验，并在移除全局 Node/npm 的 PATH 下运行。覆盖共享登录与主子模型配置、原 Skill、文件及图片、子任务、并发会话、权限答复、取消、跨进程恢复、项目 MCP、hooks 与脚本。
- XDTerminal 与 XDTrace 的现有适配器分别完成 6 项测试，实际调用轻量包入口并加载各自 Skill；业务仓库流程沿用原实现。
- 经轻量 CLI 实际运行两个项目原有 Python，导入 XDTrace 的 ezdxf/shapely 和 XDTerminal 的 PDF 依赖；XDTrace 原 recognition_workflow.py --help 通过，已有 Recad HTTP 健康检查通过。
- 实际共享配置核对主模型 deepseek-flash、子模型 deepseek-v4-pro，与桌面账号的配置、凭证一致。验证只读取本机配置接口；模型执行测试使用本机夹具。
- 共享代码的文档/Office/内置场景 16 项回归，以及发行脚本 13 项检查通过。

证据：`release/cli-package.json`、`release/cli-verification.json`、`.qa/cli-light-xdterminal.log`、`.qa/cli-light-xdtrace.log`、`.qa/cli-light-business-environments.json`、`.qa/cli-light-shared-live.json`。本轮完成 CLI 发行与接入基础验收，真实图纸识别效果和完整 Recad 成果由后续图纸运行记录验收。

### 2026-10-23 npm 包最终验收

| 项目 | 实测 |
| --- | --- |
| 包名 / 版本 | `@zelos/cli@0.1.0` |
| npm tarball | 4,050,480 字节，3.86 MiB（npm 显示 4.1 MB） |
| Zelos 包展开文件 | 10,964,799 字节，10.46 MiB，300 个文件 |
| 全新安装目录（含 npm 自动安装的依赖） | 230,526,846 字节，219.85 MiB，28,369 个文件 |
| 依赖 | 33 个固定版本直接依赖；本次实际安装 275 个依赖包 |
| SHA256 | `4a95fa5a498292043a7937a11b932a6da6dade311f3fcdc34efe4f2bdbea8264` |

Node 和 npm 共享缓存按本机环境另计。npm 包提供通用代码及 rg/fd，业务 Skill、Python、Recad、符号和字体继续来自调用项目。

最终 tarball 在全新中文/空格目录经 `npm install -g --prefix ... --ignore-scripts` 安装：16 项 CLI 回归通过，覆盖共享文件配置、独立初始化、主子模型、文件和图片、权限、挂起恢复、超时取消、项目 MCP、hooks 及脚本。重新安装后实际会话恢复通过，卸载保留用户配置和会话。两业务项目通过 npm 命令调用同一 tarball 的接入测试各 7 项通过。

本机现有桌面配置已一次导入共享文件：主模型 `deepseek-flash`、子模型 `deepseek-v4-pro`，禁用网络读取后的配置与凭证保持一致。全部模型执行回归使用本机夹具，真实模型请求为 0。桌面自动同步的源码已接入并通过模块测试、前端账号回归和构建；运行中的旧桌面可使用 CLI 的首次导入及 `configure --sync`。

发布预演通过；本机 `npm whoami` 返回 `ENEEDAUTH`，正式 npm Registry 发布待具备 `@zelos` 发布权限的账号登录。发行文件可先本地安装：

```powershell
npm install -g ./release/zelos-cli-0.1.0.tgz
zelos init
zelos configure --show
```

证据：`release/npm-package.json`、`release/npm-verification.json`、`.qa/npm-shared-configuration.json`、`.qa/npm-publish-dry-run.log`、`.qa/npm-xdterminal-tests.log`、`.qa/npm-xdtrace-tests.log`。

## 4. 统一版本和升级

### Windows 长路径升级与卸载（2026-11-05）

2026-11-11更新输入副本迁入AgentHome的受管暂存，按实例预算预留并在取消/确认终态后回收；助手继续跨Electron退出运行，安装目标、备份和回退语义沿本节。持久阶段、恢复证明及源码夹具验收见[更新暂存合同](storage-layout.md#桌面更新暂存与助手恢复)，完整新安装验收随交付任务执行。

固定 electron-builder 26.17.0 的卸载器以逐文件移动和失败恢复保护旧安装。深层 Pi/OpenAI 依赖超过 MAX_PATH 后，原模板会在目录判定或移动时失败；安装解压已使用独立 7-Zip，卸载侧同样采用 Windows 扩展路径。`scripts/nsis-long-paths.mjs` 在临时构建目录转换上游模板，保留原子移动、文件占用回滚、用户数据保留、快捷方式和注册表流程，覆盖本机及 UNC 路径语法。

升级时沿上游注册表定位旧安装，使用本次构建并按发布策略签名的卸载器处理旧目录，避免已安装旧卸载器继续触发路径缺陷。模板版本与替换位置有断言，编译宏确认覆盖生效；模板变化时构建失败并要求复核。NSIS编译工作目录使用临时模板覆盖目录，保留上游根目录模板的搜索优先级；直接调整include路径会受到当前目录和NSIS同名MultiUser模板影响。

真实 Windows 回归覆盖旧算法复现、中文深路径实际移动、占用文件回滚、普通卸载清理，以及小型载荷的完整安装器/卸载器编译。入口为 `tests/tooling/nsis-long-paths.test.mjs`，随 `test:desktop` 执行。实际旧版覆盖安装与完整安装检查继续作为交付验收。

基础程序、插件和能力资源分别记录各自版本、源码版本、Pi SDK 版本及兼容信息，在清单中关联宿主与依赖要求，运行时可查看实际加载版本。旧任务沿已固定的插件 revision 和能力资源引用恢复。

继续沿用 SHA256 和逐文件清单核验。按实际发布的基础程序、CLI、插件或能力资源保存版本及回退记录；涉及数据迁移时记录迁移版本和恢复方式。构建机的临时安装副本和展开目录在验收结束后清理，已发布产物按发布渠道管理。后续自动更新沿用版本与校验机制。

## 5. 实施顺序

1. **插件与能力资源独立准备。** 完善单项构建和发布入口，按插件声明与固定依赖生成资源，继续复用 Pi 包管理和资源加载。
2. **按需分发与生命周期。** 配置 HTTPS 托管，补充首次获取、版本兼容、升级与卸载、失败恢复、缓存复用及单插件离线导入验收。
3. **本机真实任务验收。** 在独立数据目录运行四路图纸长任务，记录任务推进、识别质量、恢复、成本与延迟及实际版本。
4. **按发布需要交付基础程序。** 基础桌面和 npm CLI 分别构建、核验；关联实际插件与资源清单，按更新范围保存回退记录。

具体待办及完成状态统一维护在 [开发 TODO](../exec-plans/README.md)。

下列命令按明确的基础程序或 CLI 发布需要执行；日常插件回归入口见 [场景插件](scenario-plugins.md)：

```powershell
pnpm run desktop:dist
# 默认构建 npm CLI：
pnpm run cli:dist
pnpm run cli:verify
pnpm run desktop:verify
```

`pnpm run cli:dist` / `cli:verify` 默认构建并验收 npm 包，也可显式调用 `cli:npm:pack` / `cli:npm:verify`。直接依赖及 Pi SDK/peer 包固定到当前服务锁定版本，npm 解析传递依赖；验收报告记录实际安装依赖树与占用。

npm 验收在仓库外的中文/空格目录全新全局安装 `.tgz`，覆盖安装脚本关闭、命令入口、文件搜索、独立模型初始化、共享配置、子任务、恢复、项目 MCP/hooks/脚本。重新安装后恢复真实会话，卸载后核对用户数据保留。报告为 `release/npm-package.json` 和 `release/npm-verification.json`。

公开包为 [zelos-cli](https://www.npmjs.com/package/zelos-cli)，命令为 `zelos`。首发使用已登录的 npm 维护者账号。运行 `pnpm run cli:npm:publish --dry-run` 校验包名、版本和已验收文件的 SHA256 与 SHA512，再通过 `pnpm run cli:npm:publish` 发布同一文件到 `latest`。

后续沿用 ReCAD、RePDF 的两阶段发布。可信发布方绑定 `Hopesy/Zelos` 的 `npm-cli.yml`，GitHub Actions 使用 OIDC 临时身份。CLI 使用独立标签，原 `v*` 标签继续负责桌面和镜像。

在 [npm 包设置](https://www.npmjs.com/package/zelos-cli/access) 的 Trusted Publisher 中为该工作流同时启用 `Allow npm publish` 和 `Allow npm dist-tag`。前者负责发布，后者负责提升版本。若提升时 npm 返回标签权限 403，维护者完成安全密钥验证并保存权限后，在原工作流运行中重试失败的提升作业。

1. 用 `pnpm run release:version <版本>` 同步版本并提交。推送 `cli-v<版本>` 后，Windows 作业构建并在独立目录安装验收，发布作业核对同一份归档后发布到 `next`，比对官方仓库完整性并回装。
2. 确认版本作业成功后，在同一提交上推送 `cli-latest-v<版本>`。工作流校验提交、成功记录及 `next` 标签后，将该版本提升到 `latest`。官方仓库可能延迟展示标签，工作流复用发布作业的归档，等待标签生效并校验 SHA512。预发布版本保留在 `next`。
3. 手动触发工作流只构建和验收。标签版本与 `apps/cli/package.json` 须一致。

历史便携 ZIP 的命令为 `cli:portable:dist` / `cli:portable:verify`，报告为 `release/cli-package.json` / `release/cli-verification.json`。已有桌面/镜像发行工作流保持独立。

## 6. 安装与业务验收

分别验证程序发行与业务场景：npm CLI 使用仅含系统工具、本机 Node 的 PATH 和空白用户目录，并沿用业务项目资源；桌面场景另外验证其 Skill 私有环境。核对：

- 安装、命令发现、版本显示和资源定位，覆盖中文及带空格路径。
- XDTerminal / XDTrace 调用已安装 CLI，加载原项目 Skill，接收 JSONL 和最终成果。
- 桌面与 CLI 的共享配置、首次配置、登录、会话恢复，以及桌面关闭后的预期运行方式。
- 升级保留配置与会话，卸载保留用户数据，回退按清单和数据版本执行。
- Skill 私有运行环境、Recad、符号库和字体在目标机器上的加载与执行。

基础安装与调用回归可沿用本机模型夹具。用户已取消额外的模型连通性测试；真实图纸识别质量、Recad 核验与完整交付由用户在 XDTerminal / XDTrace 中继续验收，记录原图、成果及人工介入情况。

## 7. 代码与参考入口

- [桌面准备脚本](../../scripts/prepare-desktop.mjs)、[安装包构建](../../scripts/build-desktop-installer.mjs)、[安装包核验](../../scripts/desktop-package.mjs)。
- [Skill 运行环境准备](../../scripts/prepare-skill-runtimes.mjs)、[Skill 镜像构建](../../scripts/build-skill-runtimes.mjs)。
- [共享用户目录](../../apps/server/runtime-home.cjs)、[CLI 配置读取](../../apps/server/src/cli/configuration.ts)。
- [NSIS 官方文档](https://github.com/electron-userland/electron-builder/blob/master/website/docs/nsis.md)。
