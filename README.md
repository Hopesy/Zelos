# Zelos

当前采用精简基础程序与独立插件的交付方式。场景、Skill、MCP 和业务运行环境按需加载，插件与资源按固定版本独立分发、校验和缓存；离线准备使用所需插件及其依赖包。开发使用源码和本机进程，基础程序按明确发布需要构建。当前安排见 [插件合同](docs/scenario-plugins.md) 和 [打包与分发](docs/packaging.md)。

本地、CLI 和容器使用统一存储布局。已有目录可通过 `pnpm run storage:migrate --dry-run` 预检，再执行 `pnpm run storage:migrate`；迁移保留原始备份。目录说明、云端升级和恢复操作见 [统一存储布局](docs/storage-layout.md)。

## 项目目录

```text
Zelos/
├── apps/
│   ├── web/          # Vue 前端
│   ├── server/       # Agent 后端
│   ├── desktop/      # Electron 桌面端
│   └── cli/          # CLI 发行入口
├── packages/
│   └── execution-runtime/ # 隔离执行环境包
├── scripts/          # 开发、构建、打包与验证入口
├── tests/
│   └── tooling/      # 跨项目工具、发布与交付测试
├── skills/           # 内置业务技能及其私有运行环境
├── docs/             # 项目文档
├── deploy/           # 部署配置
├── release/          # 构建产物（忽略目录）
├── pnpm-workspace.yaml
└── pnpm-lock.yaml    # 主工作区统一依赖锁
```

开发、测试和打包命令均从仓库根目录执行。

应用目录使用小写复数 `apps/`，复用包与执行环境放在 `packages/`。根目录使用 pnpm workspace 管理全部应用与执行环境；包名统一为 `@zelos/web`、`@zelos/server`、`@zelos/desktop`、`@zelos/cli` 和 `@zelos/execution-runtime`。

使用 Node.js 24+ 和 `packageManager` 固定的 pnpm 11.25.0。首次安装可执行 `npm install --global pnpm@11.25.0`，随后从仓库根目录执行 `pnpm install --frozen-lockfile`。共享依赖通过 `workspace:*` 声明；技能的第三方私有运行环境按技能自己的锁文件构建。

应用 Dockerfile、Compose 和反向代理配置统一放在 `deploy/`。构建上下文保持仓库根目录，根目录 `.dockerignore` 继续生效；`packages/execution-runtime/` 与各技能保留各自的 Dockerfile。

项目文档统一从 [文档索引](docs/README.md) 进入。下一步多 Agent 的并行、通信、文件交付与 XDTerminal 接入统一跟踪在 [开发 TODO](docs/TODO.md)。

Vue 工作空间 + NestJS/Fastify 单体后端，Pi SDK 嵌入同一个进程。前后端源码独立，生产部署只有一个业务应用，不需要额外 Agent Worker 或 Redis。正式云端部署中，Docker 容器就是 Zelos 的服务端和执行环境：任务、账号、模型配置、工作空间和沙箱都由云端服务负责；桌面端是连接服务的客户端壳，不是云端服务本身。

Windows Electron 测试版：安装包位于 `release/`，执行 `pnpm run desktop:dist` 构建。双击启动内置服务，也支持连接云端；账号初始化、数据位置和测试方法见 [桌面版说明](apps/desktop/README.md)。

桌面附带 CLI、独立 CLI 包、服务镜像及 Skill 资源包的发行安排见 [打包与分发方案](docs/packaging.md)，实施状态统一记录在 [开发 TODO](docs/TODO.md)。

桌面端支持两种部署模式。云端模式只连接远端 Zelos 根地址，关闭桌面不会停止云端任务；内置模式在 PC 上启动同一套服务端和本机执行环境，数据保存在本机，不需要连接云端。两种模式的账号、任务、模型配置和工作空间彼此独立，切换不会自动迁移数据。

已支持「云端 Agent 循环 + 本机工具执行」：桌面选择并授权本机目录，通过同一后端的 WSS 通道运行 Pi 原生文件、搜索和命令工具。执行位置、权限、断线恢复、成果传输和当前范围见 [本机执行器说明](apps/web/docs/LOCAL-EXECUTOR.md)。

本机成果保留历史快照并显示文件差异；工具工作台的 PDF/OCR/文档转换/代码支持本机执行，定时任务支持绑定本机目录和离线等待。最新验证及剩余问题见 [功能审计与修复记录](apps/web/qa/feature-audit-2026-09-28/README.md)。

## 本地启动

需要 Node.js 24+。在项目根目录运行：

Windows 可双击根目录 `start.cmd`，选择桌面版（默认）或网页版。也可运行 `pnpm run launch`；直接启动桌面版使用 `pnpm run desktop:dev`。启动器加载当前源码，运行配置和数据统一保存到 `%USERPROFILE%/.zelos`。首次升级自动复制唯一一份旧数据并保留原目录。页面修改自动更新，后端和 Electron 主进程修改后需重新启动。目录布局、加载优先级与迁移说明见 [运行配置](docs/operations.md)。

启动器会等待服务就绪、复用已运行的开发服务，退出时只关闭本次启动的进程；启动日志位于 `~/.zelos/logs/launch-*.log`。已有打包版桌面窗口需先退出，再启动开发桌面。依赖缺失时，先运行 `pnpm install --frozen-lockfile`。

`start.cmd` / `pnpm run launch` 复用已有后端时不准备本机执行镜像。启动源码后端时检查镜像指纹，缺失或过期时提示显式运行 `pnpm run sandbox:build`，也可增加 `--build-runtime`，不再自动开始耗时编译。设置 `ZELOS_RELEASE_MANIFEST` 后按发布清单拉取固定摘要的镜像。Windows 可后台启动已安装的 Docker Desktop，Docker 不随 Zelos 退出而关闭。正式发版、CAD 依赖打包和部署步骤见 [版本打包与发布](docs/operations.md)。

```powershell
pnpm run setup
pnpm run dev
```

打开 http://127.0.0.1:5173/ 。前端将 `/api` 代理到 3100 端口。开发环境的 SQLite 数据库和本机目录工具不依赖 Docker；云端代码执行、预览和文档转换需要 Docker。上面的 `pnpm run dev` 只启动前后端；执行镜像通过发布清单拉取或显式开发构建准备。

1. 点击左下角「登录」，首次运行会创建第一个账号；后续公开注册默认关闭。
2. 在「设置 → 模型」填写接口协议、API 地址、模型 ID 和 API Key，保存后点击「测试连接」。支持 OpenAI Chat Completions、Responses 兼容接口与 Anthropic Messages。连接测试实际调用模型，通常最多 64 输出 token；Responses 最多 1024 token（包含推理），等待上限 90 秒，可能产生少量模型费用。
3. 创建项目、添加项目指令、上传 PDF / DOCX / XLSX / PPTX / 文本资料，然后发送任务。输入框支持最多 10 个附件，也可从资料库搜索选择；对话中可查看实时输出、工具执行、生成文件和失败原因。
4. 可要求生成原生 Word、Excel、PowerPoint；在任务页直接预览文字、下载可编辑原文件，或再次附加到任务。在「设置 → 记忆与进化」维护全局或项目记忆。

也可复制 `apps/server/.env.example` 为 `apps/server/.env`，用 `AGENT_*` 设置服务端默认模型。界面保存的个人配置优先于环境默认值。不要把真实密钥提交到版本库。

```powershell
pnpm run build
pnpm start
```

构建后的单个后端同时提供网页和 API：http://127.0.0.1:3100/ 。这是本地生产构建预览；正式生产设置 `NODE_ENV=production` 后必须配置标准 PostgreSQL，并通过 HTTPS 访问。

## 已实现

- 邮箱密码登录、HttpOnly 会话、退出登录、修改密码、一次性恢复码、账号数据隔离。
- 项目创建/编辑/删除、计划表/看板、留言、项目指令、项目文件。
- 任务入队、Pi 调用、SSE 实时输出与重连、工具记录、继续对话、停止、失败恢复、刷新恢复；持久计划、原生压缩/退避重试、运行中追加要求、预算与交付核验。
- 上传/下载、Markdown 文档编辑/预览、成果列表、收藏、文件删除。
- PDF / DOCX / XLSX / PPTX 内容提取与预览、预览内关键词高亮、Agent 分段读取与全文关键词检索；批量上传和多附件选择。
- 原生 DOCX（段落、列表、表格）、XLSX（多表、类型化单元格、求和公式）、PPTX（封面、内容页、演讲备注）生成；任务内预览与成果格式筛选。
- 长期记忆的增删改查、启停、全局/项目范围、账号隔离和导出；Agent 可按用户原话提出建议，经用户编辑确认后才载入后续任务。
- 后台媒体作业回到原对话，显示进度、图片/音视频预览和成果；保留供应商回执，从下载或保存步骤恢复，重新生成需确认。
- 管理员离线加密备份、完整性验证与恢复，覆盖数据库、文件、Pi 会话、生成回执和模型凭据；恢复到新环境后暂停计划与未完成作业。
- 单次/每天/工作日/每周多天/每月日期的定时任务，IANA 时区、未来五次预览、立即运行、启停和记录；调度失败独立暂停并提示原因。
- 自定义模型配置、加密请求头与 API Key、实际连接测试；主题、字体、个人信息、自定义指令、灵感收藏同步到账号。
- 服务端全局搜索任务标题和对话正文、项目描述/指令、PDF/Office/文本正文与文件名称，按当前权限分页；通知中心保留任务/作业完成失败消息、未读状态和跳转入口。
- 提示词技能/专家模板的保存、启用和停用；原生技能包按运行同步到本机，固定版本、参考文件读取和脚本逐次授权；账号记录导出。
- 本机 Office 同类格式转换/PDF 导出、PDF 与 Office 分页截图；文档引擎在桌面设置中按需下载，执行面板记录实际渲染页码。

Pi 工具按当前权限、资源选择和执行环境提供，支持原生技能包、视觉输入、持久工作空间、依赖安装、源码导入、Git、预览及成果检查。顶层任务可按当前规则读取附加资料和项目近期文件；子任务仅注入显式输入，不默认继承全部父附件或项目近期文件。工具详情包含输入、输出、增量日志、文件差异及历次执行；支持消息编辑后分支重跑、提问、等待和答复后继续。当前合同见 [Agent 架构](docs/architecture.md)。

文档支持文字提取，PDF / 图片 / 音视频可直接预览。扫描 PDF、PNG 和 JPEG 可进行本地中英文 OCR；Office 转换使用隔离环境内的 LibreOffice。Excel 预览不重算公式，复杂 Office 排版转换可能有差异。单文件上限 20 MB，更多限制见 [文档处理说明](apps/web/docs/DOCUMENTS.md)。

用量页只展示模型返回的 Token 用量、趋势和调用明细，支持模型及日期筛选，每页 10 条。不再统计其他用量、记录账号操作或设置月任务额度；团队协作入口与相关接口已移除。

MCP 通用接入、文件配置和 PDF/CAD 连接器已实现，实际能力取决于配置、权限与执行环境。云端助手具备事项、跟进、事件订阅和浏览器接管；正式回调、目标网站登录及独立云主机仍需实际验收。不同供应商和具体业务连接器不能由一次协议测试一概认定可用。完整备份仍通过管理员命令使用，当前边界统一见 [开发 TODO](docs/TODO.md)。

新增业务能力优先通过插件声明 Skill、MCP 和运行环境，复用 Pi SDK 的资源加载与工具管线。桌面插件与独立能力包见 [场景插件合同](docs/scenario-plugins.md)；已有隔离环境配置见 [工具与团队说明](apps/web/docs/EXTENSIONS.md)。容器部署按后续单独安排开展。

## 既有服务部署方式

以下保留既有容器服务的部署操作，供单独部署任务使用。当前开发与交付以基础程序和按需插件为主，完整镜像与完整离线合集已退出当前工作计划。

统一的 `zelos-app` 镜像包含网页、API/A2A、调度器、Pi 和隔离工具执行程序。PostgreSQL 是数据依赖；可以使用托管数据库，或通过 Compose 一并启动。

### 生成离线部署包

在可联网的构建机上准备 Node.js 24+、pnpm 11.25.0、Docker（Linux 容器）和 tar，然后从仓库根目录执行：

```sh
pnpm install --frozen-lockfile
pnpm run image:build
docker pull postgres:17-bookworm
docker pull caddy:2-alpine
pnpm run deploy:offline:pack
```

`image:build` 构建默认 core 版 `zelos-app:0.1.0`；打包脚本导出本地应用、PostgreSQL 和 Caddy HTTPS 入口镜像。已有对应镜像时可直接执行打包命令；源码更新后先重建应用镜像。

生成文件位于 `release/`：

- `zelos-app-offline-<版本>-<平台>-<时间>.zip`：镜像、Compose、环境模板、Windows/Linux 启动脚本、服务检查脚本和安装说明，包根目录为 runtime/、.env.example、install.cmd 和 README.md。
- 同名 `.zip.sha256`：压缩包的 SHA256 校验值，随包一起传输。

服务容器和工具执行容器共用包内的 `zelos-app`。可通过 `--app`、`--postgres`、`--caddy` 指定同平台的本地 core 应用、PostgreSQL 17 与 Caddy 2 镜像，通过 `--output release/自定义名称.zip` 指定输出文件；每次使用新的构建时间。也支持显式指定 `.tar.gz`。Windows 自带 tar 用于构建 ZIP，Linux 构建机另需 zip。

2026-10-30 的 Windows Docker Desktop 验收包记录为 `release/zelos-app-offline-0.1.0-linux-amd64-20261030.zip`，包含 Web 的“服务任务”分组；当时的镜像 ID、SHA256 和验收证据见 [镜像交付记录](docs/container-profiles.md)。本机产物可按空间清理安排删除。文件名中的 `linux-amd64` 表示容器平台。该部署方式在 Docker Desktop 中显示为一个 `zelos` Compose 组，包含应用、数据库、HTTPS 入口及按需执行容器。

生成后可从仓库根目录验证整个包，将下例中的文件名替换为实际产物：

```sh
pnpm run test:offline-bundle release/实际离线包文件名.zip
```

此命令在临时目录和独立 Compose 项目中验证导入、HTTPS 证书校验、服务接口、真实设备 WebSocket 双向通信与重连、任务事件 SSE 分段到达、隔离工具执行，以及重建后的数据和 CA 保留，结束后清理测试资源。

### 安装离线部署包

当前目标机为 Windows Docker Desktop，启用 Linux containers 模式，并准备 Docker Compose v2.24+、PowerShell 5.1+，CPU 架构与包的平台一致。应用及检查脚本使用镜像内的 Node.js。将 ZIP 和对应 `.sha256` 文件一起复制到目标机，解压到长期保留的部署目录；通过解压目录中的 install.cmd 安装；镜像、配置和底层脚本归入 runtime/。

**Windows**：在压缩包所在目录打开 PowerShell，把 `$offlinePackage` 改为实际文件名：

```powershell
$offlinePackage = '实际离线包文件名.zip'
certutil -hashfile $offlinePackage SHA256
Get-Content -LiteralPath "$offlinePackage.sha256"
# 核对两处 SHA256 一致后解压
$installDirectory = 'C:\Zelos'
Expand-Archive -LiteralPath $offlinePackage -DestinationPath $installDirectory
Set-Location -LiteralPath $installDirectory
.\install.cmd init
# 按下表编辑 .env，保存后启动
.\install.cmd up
.\install.cmd check
```

**Linux（兼容部署）**：准备 Docker Engine、Compose、Bash、unzip 和 sha256sum，在压缩包所在目录执行，把 `offline_package` 改为实际文件名：

```sh
offline_package='实际离线包文件名.zip'
sha256sum -c "$offline_package.sha256"
# 校验显示 OK 后解压
install_directory='./zelos'
unzip "$offline_package" -d "$install_directory"
cd "$install_directory"
bash runtime/deploy.sh init
# 按下表编辑 .env，保存后启动
bash runtime/deploy.sh up
bash runtime/deploy.sh check
```

`init` 导入缺少的镜像，首次生成 `.env`、随机数据库密码和加密密钥；重复执行保留已有配置。主要配置如下：

| 配置项 | 用途与默认值 |
| --- | --- |
| `ZELOS_TLS_HOST` | HTTPS 证书对应的主机名或 IP，默认 `localhost` |
| `ZELOS_HTTPS_BIND_ADDRESS` / `ZELOS_HTTPS_PORT` | HTTPS 入口默认 `127.0.0.1:443`；供其他电脑访问时填写实际监听地址 |
| `ZELOS_PUBLIC_URL` | 默认 `https://localhost`，同时用于应用的 `WEB_ORIGINS` 和 `A2A_PUBLIC_URL` |
| `ZELOS_BIND_ADDRESS` / `ZELOS_PORT` | 调试 HTTP 端口默认保持 `127.0.0.1:3100` |
| `COMPOSE_PROJECT_NAME` | 默认 `zelos`，决定容器分组与默认卷名前缀；升级时沿用 |
| `ZELOS_DATA_VOLUME` / `ZELOS_POSTGRES_VOLUME` / `ZELOS_CADDY_DATA_VOLUME` / `ZELOS_CADDY_CONFIG_VOLUME` | 可选，指定已有卷的实际名称；调整组名时填写以继续使用历史数据和证书 |
| `POSTGRES_PASSWORD` / `ENCRYPTION_KEY` | 首次自动生成，后续部署与恢复沿用并妥善备份 |
| `DOCKER_SOCKET` / `DOCKER_GID` | 当前执行 daemon 的 socket 及容器内映射组；Docker Desktop 默认 `/var/run/docker.sock`、`0` |
| `ZELOS_SANDBOX_RUNTIME` | 本机默认 `runc`；正式 Linux 按部署约定准备专用 rootless Docker 和 gVisor，再设置 `runsc` |

`up` 等待服务健康，自动执行 6 项检查并导出公开根证书到 `runtime/certs/zelos-root.crt`。`check` 可随时重复执行，检查 API/数据库、Web/JS、账号接口、A2A、真实隔离执行及可信证书下的 HTTPS 代理，逐项输出 PASS/FAIL，失败返回非零退出码。

包内 Caddy 使用内部 CA 离线签发、续期证书，提供 WebSocket 与流式响应转发。例如远程服务器使用 `zelos.internal`，在 `.env` 中设置：

```dotenv
ZELOS_TLS_HOST=zelos.internal
ZELOS_HTTPS_BIND_ADDRESS=0.0.0.0
ZELOS_HTTPS_PORT=443
ZELOS_PUBLIC_URL=https://zelos.internal
```

在客户端通过内网 DNS 或 hosts 将 `zelos.internal` 指向服务器 IP，放通 HTTPS 端口。使用 8443 等端口时，`ZELOS_PUBLIC_URL` 也填写该端口。保持名称、证书和访问地址一致。

将 `runtime/certs/zelos-root.crt` 复制到桌面所在电脑，核对 SHA256 与服务器导出值一致，再安装到当前用户的信任根证书库：

```powershell
certutil -hashfile .\zelos-root.crt SHA256
certutil -user -addstore Root .\zelos-root.crt
```

安装证书后重新打开桌面，在「设备与助理 → 服务连接」填写 `https://zelos.internal`，保存并重启。默认本机测试地址为 `https://localhost`，同样先导入该部署的根证书。首次访问创建账号，再配置模型和 A2A 凭据。Linux 客户端证书安装、Node/Python 信任配置及完整步骤见 [包内安装说明](deploy/offline/README.md)。

使用 `install.cmd export-ca` 或 `bash runtime/deploy.sh export-ca` 可再次导出公开根证书。CA 私钥及证书保存在 Caddy 持久卷；升级时沿用项目名并备份这些卷，使客户端信任持续有效。模型服务、业务 MCP 与技能资源按接入项目的实际环境配置。

查看状态或日志，将上述启动脚本的动作换成 `status` 或 `logs`；`down` 停止服务并保留数据与证书卷。升级时先备份数据、Caddy 卷和 `.env`，等待任务结束，用旧包执行 `down`，再将旧 `.env` 复制到新包目录并执行 `up`，沿用项目名与密钥。从早期 HTTP 包升级时，按上表补充 HTTPS 配置。

### 源码与云端部署

Compose 保留两个独立入口：`deploy/compose.yaml` 从源码构建应用，包含 PostgreSQL 与工具执行环境接入；`deploy/compose.cloud.yml` 使用固定摘要的发布镜像，并提供 Caddy HTTPS，见 [云端部署](deploy/README.md)。以下是源码部署步骤：

1. 在 Linux 上准备专用 rootless Docker daemon。将根目录 `.env.example` 复制为 `.env`，设置随机数据库密码、`ENCRYPTION_KEY`、真实 HTTPS 域名和 `DOCKER_SOCKET`；`DOCKER_GID` 使用 socket 在容器内的组 ID，通常为 `0`。
2. 生成加密密钥：`node -e "console.log(require('node:crypto').randomBytes(32).toString('base64'))"`。将当前 Docker 客户端指向同一个 daemon，例如 `export DOCKER_HOST=unix:///run/user/1000/docker.sock`，其中路径须与 `.env` 的 `DOCKER_SOCKET` 一致。
3. 执行 `pnpm run deploy:source up -d --build`，构建并启动 `zelos-app` 与数据库；工具容器自动复用该应用镜像。自定义标签时设置 `ZELOS_APP_IMAGE`，Compose 同步传给执行器。
4. 将 HTTPS 反向代理转发到 `127.0.0.1:3100`，关闭 `/api/tasks/*/events` 的代理缓冲；流式连接超时至少 15 分钟。`WEB_ORIGINS` 填完整 HTTPS origin，不带路径。
5. 第一次对外开放前完成初始账号创建。公开注册保持关闭。

根目录提供 `deploy:source`、`deploy:cloud`、`deploy:isolated` 三个 pnpm 入口，脚本名后传入 Compose 参数，例如 `pnpm run deploy:source config --quiet`。入口统一指定 `--project-directory .`，沿用根目录 `.env`、原项目名与命名卷；云端入口额外传入 `--env-file /secure/zelos/cloud.env`。直接调用示例为 `docker compose --project-directory . -f deploy/compose.yaml up -d --build`。已有部署继续使用原 `COMPOSE_PROJECT_NAME` 或 `-p` 值。

只运行 **一个 app 副本**。队列和定时器在此进程内运行；已有执行租约用于隔离失效执行者，不代表支持多个应用竞争写同一原生会话。协作任务运行中断保留现场、不自动重放未知副作用；常驻助手按自己的恢复规则核对，详见 [Agent 架构](docs/architecture.md)。

使用 `pnpm run backup create|verify|restore <归档路径>` 进行完整加密备份，需先停止应用并显式指定环境。具体命令、Compose 恢复流程及容量限制见 [备份与恢复](apps/web/docs/BACKUP.md)。本地使用 SQLite，既有 PGlite 可通过 `zelos storage migrate` 迁移；连接云端数据库使用显式导入流程。生产模式使用 Secure Cookie，纯 HTTP 无法维持登录。

## 验证

```powershell
pnpm test
pnpm run build
```

测试命令用于按改动选择验证范围，历史计数不代表当前分支全量通过率。2026-10-13 多 Agent 定向验证已通过，使用真实 Pi 会话和受控模型响应；真实图纸项目与生产环境仍待验收。证据日期和边界见 [架构文档](docs/architecture.md#10-验证记录与代码入口)。镜像、持久化和备份等检查可通过 `pnpm run test:production` 等专项入口运行，不应以本机 Docker 结果替代正式云主机验收。

后端集成测试使用临时数据库与本地模型协议服务器，**实际执行 Pi SDK**，覆盖 OpenAI Chat Completions、Responses 与 Anthropic Messages 三种协议，以及鉴权、归属校验、上传下载、工具生成文件、流式事件重放、追问、停止、错误、定时去重、重启中断和密码更新。不会调用收费模型。前端测试检查旧数据备份、服务端身份、提交失败、退出清理和异步账号切换。

使用已配置的真实模型验收（会调用供应商接口）：在 `apps/server` 运行 `node --env-file=.env test/real-task.verify.mjs`，直接提交任务，验证文件生成、回读和同会话追问修改，不依赖连接测试通过。可用 `--model=模型ID` 临时指定模型、`--resume-once` 验证网关错误后的单次继续执行；这些参数不修改默认模型。脱敏报告和成果保存在 `apps/web/qa/real-task/`，结果见 [Responses 实测记录](apps/web/qa/RESPONSES-VERIFY.md)。

可选浏览器验收环境：在 `server` 运行 `node test/ui-server.mjs`，访问 http://127.0.0.1:3001/ 。仅此独立测试环境提供 `qa@zelos.test` / `Zelos-UI-test-only-2026` 和本地协议测试模型。它使用临时目录，不接触正式数据，不能作为生产启动方式。

文档流程验收：使用 `node test/ui-server.mjs --documents` 创建含 PDF / Word / Excel 样本的新临时环境。首页选择三份资料并输入包含「资料分析验收」的任务，即可通过本地协议模型驱动真实读取、检索和文件生成工具。

Office 流程验收：在独立测试环境发送包含「Office 成果验收」的任务，真实 Pi SDK 会生成三类二进制 Office 文件并回读 PPT。测试模型仅决定工具调用，文件内容由应用的实际生成与解析服务处理。

后台流程验收：运行 `node test/ui-server.mjs --workflow`，发送「任务流程验收：请生成一张项目封面。以后我的工作报告都请先列结论，再列依据和建议。」。本地媒体接口第一次下载故意失败，可在原任务验证“继续获取成果”与记忆编辑确认。这里的 PNG 是确定性测试图，不代表商业图片模型质量。

搜索、通知和调度的历史验收见 [记录](apps/web/qa/ACTIVITY-VERIFY.md)，新增正文索引与 Agent 验收见 [本轮记录](apps/web/qa/AGENT-VERIFY.md)。工作日仅指周一至周五；每月选择 29/30/31 日时，没有该日期的月份会跳过。全局搜索已索引受支持的 PDF、Office 与文本正文；扫描件需先 OCR，提取与索引有长度限制。

## 代码位置

架构决策、主子 Agent 通信与上下文、A2A/XDTerminal 合同及 Codex/Claude 研究结论已合并到 [Agent 架构与 A2A](docs/architecture.md)。后续工作只在 [TODO](docs/TODO.md) 维护，运行配置、资源加载与界面规范从 [文档索引](docs/README.md) 进入。

界面视觉规范与组件分工见 [Zelos 视觉规范](apps/web/docs/VISUAL-SYSTEM.md)，包含 sinos 风格标记、本地苹方、聊天与工具展示、动效及设计 token。

| 目录 | 内容 |
| --- | --- |
| `apps/web/src/components` | 复用组件、shadcn-vue 控件、输入框、文件表格、文档编辑器、账号和模型设置 |
| `apps/web/src/pages` | 页面组件 |
| `apps/web/src/stores/zelos.ts` | Pinia 服务端状态与 UI 状态 |
| `apps/web/src/lib/api.ts` | API 请求、错误与状态格式化 |
| `apps/server/src` | Nest 控制器、认证、数据、项目、模型、文件、任务、Pi 和定时服务 |
| `~/.zelos` | 统一配置目录；`projects/` 保存项目会话，`objects/` 保存内容对象，`state/` 保存数据库与加密凭据；[迁移与备份](docs/storage-layout.md) |
| `apps/server/test` | 集成测试、测试模型与验收资料 |
| `workbuddy-design-audit` | 历史界面调研和原版截图；保留来源名称 |

[架构说明](apps/web/docs/ARCHITECTURE.md) · [设计 Token](apps/web/design-tokens/README.md) · [功能完成清单](apps/web/docs/IMPLEMENTATION-STATUS.md) · [备份恢复](apps/web/docs/BACKUP.md) · [后台任务与记忆验收](apps/web/qa/WORKFLOW-VERIFY.md) · [第一轮功能验收](apps/web/qa/FUNCTIONAL-VERIFY.md) · [文档与多附件验收](apps/web/qa/DOCUMENTS-VERIFY.md) · [Office 与记忆验收](apps/web/qa/OFFICE-MEMORY-VERIFY.md)

Agent 执行与恢复说明见 [Agent 文档](apps/web/docs/AGENT.md)，新增能力、实际测试与尚未完成项见 [Agent 能力扩展验收](apps/web/qa/AGENT-EXPANSION-VERIFY.md)。可运行 `pnpm run test:workspaces` 和 `pnpm run test:render` 检查真实 Docker 环境。

MCP 的当前配置、来源优先级、连接授权和 PDF/CAD 工具规则见 [资源与工具](docs/resources.md)；历史专项说明保留在 apps/web/docs，不作为当前版本的完成声明。

### 独立 npm CLI

CLI 的 npm 包名为 `@zelos/cli`，当前面向 Windows x64 / Node.js 24+。`pnpm run cli:dist` 生成 `release/zelos-cli-<version>.tgz`，`pnpm run cli:verify` 在全新目录验收实际安装；发布前可通过 `npm install -g ./release/zelos-cli-0.1.0.tgz` 使用。正式 npm 发布状态见 [打包与分发](docs/packaging.md)。

首次运行自动初始化 `%USERPROFILE%/.zelos`，已有配置沿用。`zelos init` 查看初始化结果，`zelos configure --help` 配置本机模型。桌面与 CLI 共用模型文件，项目 Skill 和业务工具继续由 XDTerminal / XDTrace 提供。见 [CLI 文档](docs/cli.md)。
