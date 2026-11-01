# Zelos 打包与分发方案

服务端统一交付 `zelos-app`，A2A 与 Web/API 共用完整 Agent 引擎，隔离工具容器也复用此镜像。默认 core 提供 Node.js、Shell、Git、文件和 MCP 能力；可选 full 增加内置 CAD/PDF/Office/OCR/Python/浏览器工具。构建和验证见 [容器镜像与工具环境](container-profiles.md)。

标准服务离线包入口为 `pnpm run deploy:offline:pack`，默认导出本地 `zelos-app:0.1.0`（core）、`postgres:17-bookworm` 和 `caddy:2-alpine`，生成 `release/zelos-app-offline-<版本>-<平台>-<时间>.zip` 及 `.sha256`。当前目标为 Windows Docker Desktop 的 Linux containers 模式，解压后根目录固定为 `runtime/`、`.env.example`、`install.cmd`、`README.md`；通过 `install.cmd` 安装与运维，镜像、校验文件和底层脚本归入 `runtime/`。包内也保留 Linux 启动脚本和内部 CA HTTPS 入口，支持 WebSocket 与流式响应，按实际镜像 ID 固定各角色；首次部署生成密钥和 CA，后续保留 `.env`、数据与证书卷。`up` 自动导出公开根证书供客户端信任。使用 `--app`、`--postgres`、`--caddy` 指定已构建的同平台镜像，`--output` 指定 `.zip` 或 `.tar.gz` 输出文件，两种格式都使用相同的包根目录结构。具体配置与升级步骤见 [离线部署](../deploy/offline/README.md)。

记录日期：2026-10-23。本文记录发行形式、配置与资源组织、实施顺序及验收要求；开发状态统一跟踪在 [开发 TODO](TODO.md)。

## 工作区与构建入口（2026-10-27）

源码统一采用 pnpm workspace：`apps/` 保存 web、server、desktop、cli，`packages/execution-runtime/` 保存隔离执行环境，`tests/tooling/` 保存跨项目脚本与交付测试。工程脚本位于 `scripts/`，应用部署文件位于 `deploy/`。项目名、职责和命令见[根目录说明](../README.md)。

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

CLI 的主要发行形式为独立 npm 包 `@zelos/cli`；桌面安装包继续附带 CLI，服务端继续通过 Docker 发布。桌面、CLI 与后端复用同一套 Agent 核心代码和配置规则，各发行形式按实际职责装配依赖。

**2026-10-23 接入约定修正：Zelos CLI 是通用 Agent 执行器。XDTerminal / XDTrace 负责提供任务提示、已有 Skill、项目 MCP 配置、Python、Recad、符号库和字体；接入沿用业务项目现有环境。额外安装 Zelos 业务 Skill 包或 PDF/CAD/OCR 工具包不作为 CLI 接入前置条件。** CLI 保留模型会话、主子 Agent、文件读写与搜索、命令执行、图片输入、MCP 客户端、权限、hooks、状态恢复和结果协议。项目声明的外部工具由项目管理和启动。

本机代码核对依据：XDTerminal 的 `drawing/api/skill_prompts.py` 从自身 Skill 读取提示词，`model_client.py` 将提示词、图片和 JSON 合同传入 Codex / Claude；XDTrace 的 `execution/recognition.ts` 将项目 Skill、Python、引擎和符号库快照路径写入任务，通过 stdin 交给 CLI，随后由 XDTrace 后端接续 Recad 核验。业务资源安装与维护均归属各自项目。

当前优先交付可独立安装、配置和执行的 npm CLI，使用本机 Node.js 24+。XDTerminal、XDTrace 通过 CLI 使用各自已有的 Skill 和业务流程；真实图纸验收通过后，继续推进独立后端服务及 A2A 接入。

| 发行形式 | 计划包含的内容 | 主要用途 |
| --- | --- | --- |
| 桌面安装包 `Zelos-<version>-win-x64-setup.exe` | Electron 界面、Agent 核心、内置 Node、CLI 入口及通用本机工具 | 日常交互、调试、本机执行及业务项目调用 |
| npm 包 `@zelos/cli` / `zelos-cli-<version>.tgz` | CLI 代码、通用搜索工具；npm 自动安装执行依赖，使用本机 Node | 独立安装、初始化配置并执行项目任务 |
| 历史便携 CLI 包 `zelos-cli-<version>-win-x64.zip` | 通用 Agent 执行核心、内置 Node、必要文件/命令工具、MCP 客户端和命令入口 | 直接使用 XDTerminal / XDTrace 已有资源执行任务 |
| 服务端 Docker 镜像 | Web、后端、任务调度、配置与成果接口及通用执行程序；服务/执行容器使用同一镜像 | 独立服务及 A2A 接入 |
| Skill 资源包 | Skill 指令、脚本、私有运行环境、业务资产及版本清单 | Zelos 自身场景的独立能力分发；业务项目 CLI 接入沿用项目资源 |

CLI 保持命令式调用，使用 `exec`、`resume`、`status` 以及标准输入、文本和 JSONL 协议。协议见 [CLI 文档](cli.md)。

## 2. 当前已有基础

截至记录日期，已核对以下代码与本机产物：

- 桌面已有 Electron + NSIS 安装包流程。配置在 [electron-builder.yml](../apps/desktop/electron-builder.yml)，根目录 `pnpm run desktop:dist` 负责准备运行环境、构建桌面程序和生成安装包。
- 桌面构建缓存位于 `apps/desktop/.stage/`，发行产物位于 `release/`。现有构建会准备 Node、服务依赖、通用工具以及声明了运行环境的 Skill。
- 桌面服务载荷复用生产裁剪规则：删除 `.d.ts/.d.mts/.d.cts`、源码映射、编译缓存和演示视频，保留运行时 TypeScript、原生模块、许可证与 SDK 文档。依赖复制及裁剪策略变化会使暂存缓存失效。`apps/desktop/.stage/pruning-report.json` 保存本轮裁剪统计。
- Windows 完整安装器采用 7z/LZMA2 载荷，由内嵌的独立 7-Zip 引擎处理中文和长路径。`apps/desktop/packaging-budget.json` 限制安装器、安装内容、服务依赖与文件数量；构建记录清单时执行预算检查，并将按路径计算的真实体积写入 `desktop-package.json` 的 `footprint`。暂存目录中的硬链接共享单独记录。
- CAD 读取统一为 DWG MCP；构建已移除 `zelos-cad` 和 .NET 发布步骤，打包校验会拒绝旧转换器、ACadSharp 及 coreclr/hostfxr/hostpolicy 运行库。Skill 转换和宿主原件核验复用 Pi MCP 公开 API，验收与已知解析问题见 [CAD 迁移记录](cad-mcp-migration.md)。
- OCR 与 CAD 拆为独立能力包，桌面发行载荷只保留固定版本引用，首次调用复用下载、哈希校验、缓存与离线导入。`pnpm run desktop:offline` 生成含三类资源的完整交付，`pnpm run desktop:verify-offline` 核对安装器、宿主/Skill 引用和离线 ZIP；安装器预算收紧到 200 MiB。实现和最新体积见 [桌面能力资源优化](desktop-capability-optimization.md)。
- 2026-10-31 优化包 `0.1.0-67890d707295` 的安装器为 485.41 MiB，较同日原包减少 24.62%；安装内容为 1,194.51 MiB、31,325 个文件。分项统计、运行验证和本机升级记录见[桌面优化与安装验收](desktop-optimization-2026-10-31.md)。
- 源码 CLI 入口为 [scripts/zelos.mjs](../scripts/zelos.mjs)，与桌面和独立包共用 [cli-entry.mjs](../apps/server/cli-entry.mjs)。桌面安装器登记用户 PATH 和安装描述文件，两个业务项目已支持发现正式安装；独立 ZIP 使用 `cli/runtime.ts` 装配任务执行上下文，按 `scripts/cli-dependencies.mjs` 的通用依赖清单和原锁文件打包。
- 桌面与 CLI 已共用用户配置目录，并读取桌面当前账号的模型设置；实际接入与部署证据见 [2026-10-23 接入记录](cli-integrations-2026-10-23.md)。
- 2026-10-20 的安装包为上一轮基线；新版桌面与独立 CLI 产物均输出到 `release/`，大小、SHA256、文件明细和源码版本由 `desktop-package.json` / `cli-package.json` 记录。
- 服务端已有 Docker 构建、固定摘要发布清单和版本核验机制，详见 [运行与版本发布](operations.md)。

## 3. 程序、配置和 Skill 的组织

### 程序与命令入口

桌面安装包沿用 NSIS，将稳定的 `zelos` 命令入口一起安装并注册到当前用户 PATH。XDTerminal、XDTrace 优先发现已安装入口，也保留显式指定执行路径的方式。同一台机器上的两个项目可共享一份 Zelos 安装。

npm 包的发布模板位于 `apps/cli/`，从共享执行核心构建。用户安装 `@zelos/cli` 后获得 `zelos` 命令，由本机 Node 运行。文件搜索工具随包提供，运行依赖由 npm 安装；构建机、桌面程序和业务项目的目录均通过明确入口解耦。

便携 ZIP 作为已有发行形式保留，需要自带 Node 的环境可继续使用 `cli:portable:dist` 构建。

安装后的启动、资源加载和工具执行以发行目录为依据。开发仓库路径及构建机环境从发行运行路径中移除。

### 共享配置与用户数据

安装目录保存程序；用户配置和会话默认保存到 `%USERPROFILE%/.zelos`，`ZELOS_HOME` 统一指定其他位置。桌面与 CLI 沿用同一配置来源，模型供应商、主子模型、凭证和参数继续通过统一设置维护。

首次运行自动初始化 `settings.json`、`models.json` 和运行目录；`zelos init` 可重复执行并保留配置。CLI 可通过 `configure --provider --base-url --model --api-key-stdin` 独立设置模型。`models.json` 保存主子模型及凭据引用，加密凭据与密钥在 `state/auth/`；桌面和 CLI 共用此文件格式及读写模块。已有数据升级步骤见 [统一存储布局](storage-layout.md)。

桌面启动时接入 CLI 保存的配置，桌面模型修改后同步同一份本机文件。CLI 每次直接读取该文件；旧版桌面账号的配置支持一次导入和显式 `configure --sync`。运行模式、配置覆盖顺序及备份说明见 [CLI 文档](cli.md)。

升级替换程序资源并保留用户配置、账号资料、会话和业务成果。卸载默认保留用户数据。发行清单收录程序、通用工具及声明的资源；账号资料和业务数据留在用户数据目录。

### Skill 与业务依赖

Recad、数字化 Python 依赖、符号库和字体随数字化 Skill 管理。2026-11-01 已拆为独立能力资源包，使用 `zelos.skill-runtime.v2` 固定平台、架构、清单大小及 SHA256。基础桌面端携带轻量 Skill 和引用，按需准备运行环境；发布地址可通过 `ZELOS_CAPABILITY_BASE_URL` 配置，当前内部交付通过桌面扩展包页面离线导入。完整合同见 [场景插件与按需运行环境](scenario-plugins.md)。

桌面构建由 `scripts/prepare-skill-capabilities.mjs` 生成 `release/capabilities/` 中的能力清单及 ZIP，并把数字化运行环境从基础安装器移出。逐文件哈希、源码索引与 Skill 引用共同进入打包核验。`pnpm run desktop:offline` 生成包含基础安装器、能力资源、标准 Pi 图纸插件及使用说明的完整离线 ZIP，`pnpm run desktop:verify-capabilities` 使用随包执行器导入并执行真实自检。最终尺寸和验证结果见 [交付验收](scenario-plugin-verification-2026-11-01.md)。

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

同一次发布统一记录 Zelos 版本、源码版本、Agent 核心及 Pi SDK 版本、CLI 协议版本和资源兼容信息。桌面、CLI、服务镜像与 Skill 包在发布清单中关联，运行时可查看实际版本。

继续沿用现有安装包 SHA256、文件清单和镜像摘要核验机制，补充独立 CLI 与 Skill 资源包清单。每次发布保留可回退产物；涉及数据迁移时记录迁移版本和恢复方式。后续自动更新沿用该版本与校验机制。

## 5. 实施顺序

1. **桌面安装包附带 CLI。** 补齐命令入口、PATH 注册、业务项目发现逻辑和安装后的资源定位，重新生成 Windows 安装包。
2. **独立 npm CLI。** 提取通用执行核心、初始化共享配置和必要执行工具，使用本机 Node；加载原项目资源完成调用、恢复、升级和卸载验收。
3. **Zelos 自身场景的 Skill 分发。** 在现有 Skill 私有运行环境基础上补齐资源包安装、离线导入、兼容检查、版本选择和升级机制，作为独立交付事项推进。
4. **统一发布流程。** 将桌面、CLI、服务镜像及 Skill 资源包纳入统一发布清单、构建核验和回退记录。

具体待办及完成状态统一维护在 [开发 TODO](TODO.md#2026-10-23-打包与分发)。

构建和验收命令：

```powershell
pnpm run desktop:dist
# 默认构建 npm CLI：
pnpm run cli:dist
pnpm run cli:verify
pnpm run desktop:verify
```

`pnpm run cli:dist` / `cli:verify` 默认构建并验收 npm 包，也可显式调用 `cli:npm:pack` / `cli:npm:verify`。直接依赖及 Pi SDK/peer 包固定到当前服务锁定版本，npm 解析传递依赖；验收报告记录实际安装依赖树与占用。

npm 验收在仓库外的中文/空格目录全新全局安装 `.tgz`，覆盖安装脚本关闭、命令入口、文件搜索、独立模型初始化、共享配置、子任务、恢复、项目 MCP/hooks/脚本。重新安装后恢复真实会话，卸载后核对用户数据保留。报告为 `release/npm-package.json` 和 `release/npm-verification.json`。

`pnpm run cli:npm:publish --dry-run` 校验已验收 tarball 后预演发布；`pnpm run cli:npm:publish` 发布同一 SHA256 的文件。正式发布使用拥有 `@zelos` 作用域权限的 npm 账号。独立手动工作流 `.github/workflows/npm-cli.yml` 负责构建、验收和上传产物，发布选项默认关闭；启用时使用仓库的 `NPM_TOKEN`。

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

- [桌面准备脚本](../scripts/prepare-desktop.mjs)、[安装包构建](../scripts/build-desktop-installer.mjs)、[安装包核验](../scripts/desktop-package.mjs)。
- [Skill 运行环境准备](../scripts/prepare-skill-runtimes.mjs)、[Skill 镜像构建](../scripts/build-skill-runtimes.mjs)。
- [共享用户目录](../apps/server/runtime-home.cjs)、[CLI 配置读取](../apps/server/src/cli/configuration.ts)。
- [NSIS 官方文档](https://github.com/electron-userland/electron-builder/blob/master/website/docs/nsis.md)。
