# 容器镜像与工具环境

统一交付 `zelos-app`。Web、API/A2A、Pi 会话、主子任务、权限/hooks、资源加载、持久化、恢复及成果交付共用同一 Agent 引擎；隔离执行所需的 worker 和依赖也随同一镜像交付。

## 新资源迁移约束（2026-11-05）

用户明确容器交付与新 ReCAD/RePDF MCP 替换同步完成。当前实施沿[打包合同](packaging.md#新文档资源迁移的交付合同2026-11-05)：Zelos 基础镜像保持通用 Agent 与执行能力，专业引擎由固定版本的独立服务/插件提供。服务端通过调用方资源绑定 HTTP MCP，Compose 配套配置服务地址、鉴权、健康检查和独立持久目录；跨容器地址按实际网络服务名解析。

新默认端口为 ReCAD/RePDF REST 18771/18772、HTTP MCP 18773/18774；显式配置继续优先。独立引擎镜像与 npm 安装使用同一版本和源码，保存镜像 digest 与包 integrity。stdio 进程由声明了本机引擎资源的执行环境管理。D0 已移除 full Docker target、Compose 叠加配置、旧 MCP/Windows worker 准备脚本及 CI full 构建。CLI 与打包 API 仅接受 core，构建摘要沿通用 worker 清单收集输入。旧业务 verifier/CAD bridge 的引用迁移继续按打包合同接续。

后端功能回归仍采用本机进程。资源迁移稳定后进行本次交付所需的实际镜像构建、启动、MCP/文件访问、重启及持久化检查，并记录最终体积及资源清单。以下旧镜像和离线合集为对应历史版本的验证记录。

## 历史离线交付（2026-10-30）

当前交付文件：`release/zelos-app-offline-0.1.0-linux-amd64-20261030.zip`，376,677,707 B（约 377 MB），SHA256 为 `9f545b369781c89543ce26c1d695c300fba088e71c1a3288ebad2f9033b96f9b`。目标为 Windows Docker Desktop 的 Linux containers 模式，包根目录固定为 `runtime/`、`.env.example`、`install.cmd`、`README.md`；镜像、Compose、校验文件和底层脚本归入 `runtime/`。内含统一应用镜像、PostgreSQL、Caddy 和内部 HTTPS 入口；具体操作见 [离线包说明](../../deploy/offline/README.md)。

本轮从当前源码重新构建应用镜像，包含 Web 的“服务任务”分组，并重新导出离线包。`runtime/images.tar` SHA256 为 `47a02a36cd97c52a7a4268f1b2177c12beeac55de63d7a5eb672346e3a23d135`。PostgreSQL 与 Caddy 沿用已验收版本。Windows 实际解压、`install.cmd` 安装入口、Bash 文件校验、12 个固定文件、首次及重复初始化、真实 Compose 启动全部通过。

应用镜像 `zelos-app:offline-d903feb22dd178e3`，ID 为 `sha256:d903feb22dd178e3c2c46a39778c4f4a206476f085d109fff39e935cdd4c293f`，本机 Docker 报告 911,457,614 B。服务与工具执行共用该镜像；版本标签、执行源码标签及离线标签引用同一镜像内容。

默认部署显示为一个 `zelos` Compose 组，包含 app、db、edge 和按需执行容器。执行容器继承宿主的部署组，并标记为 one-off 实例，保留原有账号目录隔离、资源配额和执行权限。旧部署调整组名时，可显式指定四个已有卷名，继续使用历史数据及原 CA。

新镜像通过 15 项镜像内 Agent 回归，涵盖 A2A/Pi 执行与成果交付、4 个子任务并行、恢复、MCP、hooks 和插件热加载。新离线包实际导入后，六项服务检查、可信 HTTPS、WSS 双向通信与重连、SSE 分段响应、执行容器分组、容器重建后的账号/文件/CA 保留和损坏包拒绝均通过。浏览器登录该容器的隔离测试账号后，已实际展开“服务任务”并打开任务详情；该页面验收使用受控 A2A 来源记录。证据见 `logs/service-tasks-20261030/image-agent-tests.log`、`offline-verification.log`、`offline-container-verified.json` 和 `container-service-tasks.jpg`。下文 2026-10-28 体积和镜像 ID 保留为历史对照。

## 镜像与运行角色

| 容器角色 | 入口 | 运行配置 |
| --- | --- | --- |
| Web/API/A2A 服务 | 默认 `node dist/main.js` | 单个写入进程，连接 PostgreSQL 和应用数据卷 |
| 独立执行服务（可选 broker） | `node dist/sandbox-broker.mjs` | 私有 IPC、执行数据卷、Docker socket |
| 临时或持久工具容器 | 显式选择 `/opt/zelos/runner.mjs` 或对应 worker | UID 1000、只读根目录、工作目录挂载、网络及资源限制 |

以上角色复用同一个镜像 ID。执行容器按需创建、复用和回收，关闭服务端 HTTP 健康检查。PostgreSQL 保持独立容器；模型由配置的推理服务提供。

默认 core 包含 Node.js、Bash、Git、rg/fd、图片/文本读写、命令执行、项目 MCP 和插件工具能力。CAD/PDF/Office/OCR、Python 和浏览器可由业务方转换资产或外部服务提供；业务工具的版本和运行依赖由对应资源声明管理。A2A 始终作为标准 Zelos 接口提供。

## 构建和部署

从仓库根目录运行：

```powershell
# 构建标准统一镜像并写入执行源码指纹
pnpm run image:build
# sandbox:build 保留为兼容入口，同样构建 zelos-app

# 准备根目录 .env 后，一次构建并启动服务和数据库
pnpm run deploy:source up -d --build

# 本机 XDTerminal 联调，按 deploy/local.env.example 准备独立环境文件
# 保持既有项目名、数据卷和加密密钥
# docker compose --project-directory . --env-file <环境文件> -p zelos-local -f deploy/compose.yaml -f deploy/compose.local.yml up -d --build

```

源码 Compose 的 `ZELOS_APP_IMAGE` 同时设置应用标签和 `SANDBOX_IMAGE`；默认 `zelos-app:0.1.0`。本机叠加配置仅调整监听端口、Docker Desktop 运行时及容量。发布清单为兼容现有读取方保留 `images.app`、`images.runtime` 两个字段，二者写入同一个 `zelos-app` 摘要；拉取与发布按实际镜像引用去重。云端环境文件中的两个变量也指向同一摘要。

`packages/execution-runtime/` 继续维护工具执行源码和依赖合同。其 Dockerfile 保留组件级独立验证入口；标准构建、部署和发布均使用 `deploy/Dockerfile` 生成统一镜像。

core 发布验收使用 Node、Shell、通用 MCP 协议夹具验证文件交换、隔离、取消和资源回收。`sandbox.verify.mjs` / `sandbox-broker.verify.mjs` 中的 Office/Chromium 真实转换检查需要调用方提供具备相应能力的 `SANDBOX_IMAGE` 并显式设置 `ZELOS_TEST_TOOL_RUNTIME=1`；默认报告这四项为 skipped。独立 ReCAD/RePDF 由文档能力验收覆盖；插件环境的容器实测记录单独保存。

## 依赖与体积

`scripts/package-container.mjs` 从 pnpm 锁定的已安装依赖中复制各角色所需的依赖闭包，保留版本与 peer 解析路径。`scripts/package-image.mjs` 将应用和执行文件放入同一暂存树，跨角色按内容和权限创建硬链接，再通过一次 Docker COPY 导入。

裁剪类型声明、source map、编译缓存及演示视频；运行时 TypeScript、原生模块、许可证和 SDK 文档继续保留。镜像中的 `/app/server/image-inventory.json` 记录整体共享量，各角色目录中的 `container-profile.json` 记录依赖清单和裁剪量。基础 Node/Debian 摘要固定，fd 10.5.0 按哈希校验并验证 Pi 使用的搜索参数。

历史对照（同一 Docker Desktop containerd daemon，2026-10-28）：

| 阶段 | 本机磁盘占用 | 压缩内容 |
| --- | ---: | ---: |
| 第一轮应用镜像 | 978,274,758 B | 218 MB |
| 第二轮应用镜像（Web/API、尚未合并执行程序） | 779,400,635 B | 195 MB |
| 第二轮独立执行镜像 | 590,433,204 B | 135 MB |

曾验证的 API 精简候选占用 680,620,304 B，压缩内容 156 MB；本轮已撤销该独立构建目标。历史证据保留在 `logs/slim2-*.log`、`logs/slim2-size-comparison.json`。各镜像共享基础层，本机总占用通过实际共享层统计；Docker 的 DISK USAGE 同时包含压缩内容与展开数据，参见 [存储说明](https://docs.docker.com/engine/storage/containerd/#disk-space-usage)。

## 验证

```powershell
$env:VERIFY_APP_IMAGE = 'zelos-app:0.1.0'
$env:VERIFY_RUNTIME_IMAGE = $env:VERIFY_APP_IMAGE
$env:SANDBOX_IMAGE = $env:VERIFY_APP_IMAGE
node scripts/verify-release-images.mjs
node scripts/verify-app-agent.mjs
node scripts/verify-production.mjs
node scripts/verify-managed-execution.mjs
```

离线镜像探针分别验证同一镜像的服务和执行角色：真实依赖闭包、共享硬链接、模块加载、图片输入、文本搜索、Node/Shell/Git、runner 与成果导出。Agent 回归使用临时 PostgreSQL 和受控模型，覆盖 A2A/JSON 交付、4 个识别子任务并行和自动补位、项目恢复、动态 MCP、TS 插件、hooks/权限及副作用恢复。生产验证覆盖管理页面、账号与配置、工作卷、插件安装/重启和加密备份恢复。

XDTerminal 的实际业务请求和成果合同切换、Computer Use 真实图纸验收继续在 [服务切换计划](xdterminal-service-deployment.md) 和 [TODO](../exec-plans/README.md) 跟踪。

### 2026-10-28 统一镜像验收

最终标准标签为 `zelos-app:0.1.0`，镜像 ID 为 `sha256:7ac174e826529689d5664f93c44089fda4e857074e6f319be6845011a17e83bb`。

| 产物 | 本机 DISK USAGE | 压缩 CONTENT SIZE |
| --- | ---: | ---: |
| 统一 Web/API/A2A/Agent 与通用执行环境 | 909,262,814 B（约 909 MB） | 225 MB |

合并暂存树按内容共用 113,507,973 B 文件数据（含原角色内共享），应用和执行侧的依赖路径分别保留。最终镜像纳入临时浏览器预算修复，执行源码指纹与当前源码一致。

已通过：

- 发布、依赖和运行文件裁剪 21 项测试，包含单镜像拉取去重及兼容字段写入。
- 镜像内 PostgreSQL/Pi Agent 回归 15 项，覆盖 A2A、JSON 成果交付、主子任务调度、恢复、MCP、插件及权限/hooks。
- 同一镜像启动应用与执行服务，隔离执行回归通过 15 项；Python 挂载竞态和 Chromium 两项由可选 full 工具构建验证。
- 服务/执行双角色离线探针通过，包含跨目录硬链接、模块、图片、搜索、Git、Node/Shell 和成果导出。
- PostgreSQL、管理页面、持久工作卷、插件安装与重启、索引下载及加密备份恢复通过。
- 直接临时执行入口通过；首次检查遇到短暂 Docker 探测失败，复查 Docker 后重试通过。源码、本机和 full Compose 配置及发布 YAML 校验通过。

证据为 `logs/unified-final-image-identity.json`、`logs/unified-final-probes.log`、`logs/unified-final-agent.log`、`logs/unified-managed.log`、`logs/unified-production.log`、`logs/unified-release-tests.log` 和 `logs/unified-config-checks.log`。Docker 恢复过程保留在 `logs/unified-docker-recovery.json`，常规数据盘、原镜像身份和已有数据卷已核对。

可选 `zelos-app:0.1.0-full` 也已完成合并与重建：本机占用 3,262,642,828 B，压缩内容 888 MB；该工具组合按需选择。最终 full 镜像的服务/执行探针及 17 项隔离执行回归通过，覆盖新增的临时浏览器截图回归、Python 挂载竞态和独立浏览器。临时沙箱与 broker 的 22 项测试、中文 PDF/OCR 和生产持久化验证通过。

本轮定位了普通临时任务 128 线程预算导致 Chromium 崩溃的问题，浏览器及页面审查操作现使用既有 browser 配额，其他代码任务继续使用原配额。OCR 样本固定使用已随 full 携带的 Liberation Sans，保证测试输入字形完整。记录见 `logs/unified-browser-limit-diagnosis.json`、`logs/unified-final-full-managed.log`、`logs/unified-final-full-probes.log`、`logs/unified-full-sandbox.log` 和 `logs/unified-full-production.log`。
