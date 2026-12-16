# 独立服务部署操作

当前主线为独立服务部署和调用方 A2A 接入。2026-11-19 用户确认先在本机 Docker Desktop 部署最新版，完成 XDTerminal/XDTrace 双账号及新增 XDTag 账号验收，再接续三个项目的业务接入。具体进度见[本轮部署与接入](../exec-plans/active/platform-roadmap.md#本轮本机部署与三项目接入)，账号及资源合同见[独立服务方案](xdterminal-service-deployment.md)。

## 既有服务部署方式

### 内部 HTTP 服务入口

2026-12-15 用户确认内部 HTTP、可选 HTTPS。部署和业务容器配置见 [HTTP 与可选 HTTPS](../../deploy/README.md#内部服务-http-与可选-https)。新装 Windows 服务默认选择 `ZELOS_ENTRYPOINT=http`。既有设置了 `ZELOS_TLS_HOST` 的部署保留 HTTPS，显式选择 `https` 可启用 Caddy。当前集中入口由 `compose.service.yml`、`compose.http.yml`、`compose.cloud.yml`、`compose.windows-lan.yml`、`offline/Caddyfile` 和 `windows-lan.ps1` 共同提供。同步这些部署文件与 `scripts/check-deployed-service.mjs` 后再更新应用。保留原有私有配置、账号与数据卷。纯 HTTP 模式仅启动应用和数据库，执行内部服务与运行环境检查。HTTPS 模式追加证书与代理检查。

可选的共享网络模式下，同机应用容器连接 `zelos-server_services`，仅业务服务接入该网络。内部 A2A 用 `http://zelos:3100`，管理界面可沿用既有 HTTPS 地址。切换时先更新服务并验证内部发现和下载，再逐一切换调用方。既有 HTTPS 服务切到纯 HTTP 时应先停止旧 edge 容器。保留证书卷以支持回退。

### Windows 局域网在线更新

XD-OFFICE 的 Compose 分组为 `zelos-server`（`app`、`db`）和 `xdterminal-server`（`app`）。子容器名固定为项目名加服务名。现有 Zelos 的 `.env` 保留 `ZELOS_VOLUME_PREFIX=zelos-office` 和 `ZELOS_EXTERNAL_VOLUMES=true`，指向原应用与数据库卷。旧证书及 Caddy 配置卷保留供回退。更新或切换协议前用 `compose config` 核对卷名。XDTerminal 沿用安装记录和 images.env 中的数据与工作卷。全新实例默认由 Compose 以当前项目名创建卷。

2026-12-15 用户指定 XD-OFFICE 经局域网 SSH 管理，服务器从 GHCR 拉取由公开 GitHub main 指定提交构建的成品镜像。首次版本与验证证据见[部署记录](../histories/desktop-pi-evolution.md#office-ghcr-20261215)。本地工作区的未提交改动独立保留。

**日常检查**由 [Quick checks](../../.github/workflows/quick-checks.yml) 在 main 提交和 PR 上运行。按路径选择 Linux 编译、类型检查、Pi、发布合同及相关测试，涉及打包时另跑 Windows 合同。文档提交跳过。目标为 1～3 分钟。

**服务端发布**在 main 的 [Server release](https://github.com/Hopesy/Zelos/actions/workflows/server-release.yml) 填入该分支历史中的完整 40 位提交 SHA。默认预演会校验提交，构建含 Web 的应用，运行服务端、A2A、账号、文件、调度、双角色、PostgreSQL、Pi Agent 和隔离执行测试，目标为 5～10 分钟。预演只读，记录提交和镜像 ID。明确发布时勾选 `publish`，独立任务取回同次实测的镜像、校验 ID，依次推送 `ghcr.io/hopesy/zelos-app:sha-<SHA>` 和 `:main`。普通源码推送保持现有服务标签。

**完整回归**由 [Full regression](../../.github/workflows/full-regression.yml) 每日北京时间 02:17、手动运行或[正式版本](../../.github/workflows/release.yml)调用，目标为 15～30 分钟。正式发布先锁定标签提交，全部检查通过且提交仍一致后继续。Windows 桌面、Web、服务端四个分片覆盖 CLI、ACP、插件、图形、Office 和图纸算法，四个分片共用同次构建的应用镜像。

**依赖环境**由 [Build test environments](../../.github/workflows/test-environments.yml) 在 main 依赖变化时更新，手动运行可刷新系统包。执行 `node deploy/ci/images.mjs` 查看依赖标签。Linux 作业按标签匿名拉取 `ghcr.io/hopesy/zelos-core`、`ghcr.io/hopesy/zelos-graphics`、`ghcr.io/hopesy/zelos-drawing`，记录实际摘要。依赖尚未发布时就地构建。图形测试复用 Electron 和本地 deb 缓存，保留原生 Chromium 沙箱，系统包差异由 apt 补齐。

**运行端**使用 Docker Desktop 的 Linux 容器模式。[Windows 脚本](../../deploy/windows-lan.ps1)在部署目录组合 [cloud](../../deploy/compose.cloud.yml) 和 [Windows 局域网配置](../../deploy/compose.windows-lan.yml)，复用 [Caddy 内部 CA](../../deploy/offline/Caddyfile) 和 [服务检查](../../scripts/check-deployed-service.mjs)。管理员通过 SSH 进入 Windows 后执行以下 PowerShell 命令，按需选择一项。

```powershell
Set-Location "$HOME\.zelos-services\office"
.\deploy\windows-lan.ps1 status
.\deploy\windows-lan.ps1 check
.\deploy\windows-lan.ps1 update
.\deploy\windows-lan.ps1 rollback
```

更新前等在途任务结束，按下文备份数据库、应用卷与配置。更新时先在线拉取 `:main` 并解析不可变摘要，摘要相同则复检当前服务，更新成功后 `version.env` 固定新摘要，`previous.env` 保留上一个版本。也可用 `update -Revision <40位提交SHA>` 选择已发布的提交。回退切换应用和工具镜像，涉及数据格式变化时需配合相应备份恢复。

首次安装使用受限目录中的 `.env`，沿用 [cloud.env.example](../../deploy/cloud.env.example) 的数据库密码、加密密钥、镜像摘要和容量设置，另设固定的 `COMPOSE_PROJECT_NAME`、`ZELOS_TLS_HOST`（局域网 IPv4）、`ZELOS_HTTPS_PORT` 和 `ZELOS_DOMAIN`（IP:端口）。Docker Desktop 使用 `/var/run/docker.sock` 和 `runc`，仅供受信任的内部账号执行。以 `install -Revision <40位提交SHA>` 初始化，先启动数据库并通过服务 CLI 写入三个独立账号，再开放 HTTPS。首次凭据在服务器私有目录 `credentials/`，仅分发对应项目的凭据。客户端校验证书时使用 `certs/zelos-root.crt`，可用 `pnpm run service:check --url https://目标地址:端口 --ca 证书路径 --json` 验证。

**XDTerminal 调用端**采用独立部署。2026-12-15 用户确认只通过 XDTerminal 的服务地址接入 Zelos。当前使用真实局域网地址 `http://<XD-OFFICE 内网 IPv4>:3100`，两个项目各自维护网络和生命周期。Zelos 环境设为 `ZELOS_ENTRYPOINT=http`，`ZELOS_BIND_ADDRESS` 使用内网 IPv4，`ZELOS_PUBLIC_URL` 和 `A2A_PUBLIC_URL` 均为该 HTTP 根地址。旧 edge 已移除，XDTerminal 已移除 Zelos 根证书与附加信任配置。更换地址时复用同一服务账号的授权，确认服务身份、任务查询、模型配置和成果回读。HTTP 凭据与数据明文传输，保持可信内网范围。XD-OFFICE 上的 `xdterminal-service` 模型连接使用 Windows 主机已有 HTTP 代理，排查上游超时时一并检查该代理的可用性。模型与思考档位留空即沿用服务账号默认值。详见 [XDTerminal 验收](../../../XDTerminal/docs/histories/validation/2026-12-15-office-1.0.36.md#zelos-office)。

**回退**。本次更新的切换前备份位于专用服务目录 `backups/pi-http-4d742fc/`。恢复此前 HTTPS 拓扑时，先确认无在途任务和新数据，备份现状，再同步恢复旧部署文件、环境和镜像摘要，沿用原卷并恢复 edge。XDTerminal 恢复专用 CA、环境和先前的服务地址，核对账号身份并复测。常规镜像回退只变更应用和执行镜像。数据库和数据归档仅用于确需数据恢复的场景，先核对 `hashes.json` 和备份后的新增数据。详见[现场记录](../histories/desktop-pi-evolution.md#office-http-live)。

### 当前本机部署

2026-11-19 已部署 Compose 项目 `zelos-a2a`，服务地址 `http://127.0.0.1:3110`。配置文件为 `C:/Users/zhouh/.zelos-services/local-a2a/service.env`，三个专用账号的首次登录和 A2A 凭据分别保存在同目录 `credentials/`；目录 ACL 限定当前用户与 SYSTEM。模型及资源通过各自账号管理，真实供应商与业务接入状态见[本轮计划](../exec-plans/active/platform-roadmap.md#本轮本机部署与三项目接入)。

从仓库根目录管理已部署实例：

2026-11-24 已切换服务镜像 `zelos-app:native-config-20261124`（sha256:75751516e1949a5d546e7c9d3039129e1b90bf980b82292de50432dca5df4f09），支持原生 profile 的固定版本发布、提交核对和凭据引用更新。`ZELOS_EXECUTION_IMAGE` 继续为 `zelos-app:service-20261119-24bd6371`。健康、三账号登录/A2A探测、跨账号隔离及 XDTerminal 固定版本真实观察通过；完整图纸沿调用方路线验收。切换前的实际服务镜像为 `zelos-app:complex-agents-fix-v3-20261123`。

本轮数据库与应用卷备份保存在私有目录 `backups/20261124-native-config/`。旧环境文件中的镜像名仍为更早的 observation 版本；回退须选择上面的实际旧镜像并核对数据备份。部署与回读记录位于 `.Zelos-temp/agent-config-unification-20261124/deployment.json` 和 `deployed-verification.json`。

```powershell
docker compose --project-directory . --env-file 'C:\Users\zhouh\.zelos-services\local-a2a\service.env' -p zelos-a2a -f deploy/compose.yaml -f deploy/compose.local.yml ps
docker compose --project-directory . --env-file 'C:\Users\zhouh\.zelos-services\local-a2a\service.env' -p zelos-a2a -f deploy/compose.yaml -f deploy/compose.local.yml up -d
pnpm run service:check --url http://127.0.0.1:3110 --json
```

源码更新后先构建、独立验收并记录新镜像标识，再更新该环境文件；运行镜像变化时按资源合同发布新的账号资源版本。数据库、应用卷和加密密钥沿用当前部署。

`ZELOS_APP_IMAGE` 固定服务端版本，`ZELOS_EXECUTION_IMAGE` 可独立固定工具执行镜像，省略时沿用服务端镜像。仅更新 API、持久化或服务适配时，可以保留已验收的工具镜像及其他调用方的资源版本；工具实现变化则升级执行镜像，并同步发布受影响账号资源及调用方引用。切换前等待在途任务结束，保留原镜像与数据备份。

Linux 数据卷重挂载可能改变 `st_dev`。存储账本保存文件系统 ID 和目录 inode；两者一致且写入、租约、迁移及回收均空闲时，刷新设备编号与资源物理信息，保留操作及引用历史，令用量重新测量。旧账本首次遇到已变化设备号时，先离线备份并核对实际命名卷，再登记文件系统身份；现有记录和文件继续保留。

### 三项目服务连接

2026-11-20用户确认[服务提供与MCP加载](xdterminal-service-deployment.md#服务提供与-mcp-加载)：独立后端的业务服务与资源由各项目提供，当前三套账号资源沿用空MCP清单；在Zelos客户端执行时才加载对应服务的MCP。部署与接入继续按这一分工验收。

2026-11-20本机服务保持 `http://127.0.0.1:3110`，各调用方服务端保存专用Token，用户登录用于管理本系统设置。XDTerminal的SDMS登录用于保存连接和业务页面验收；A2A调用使用独立 `xdterminal-service` Token。

| 调用方 | 服务账号 | 模型配置 | 固定资源 | 当前入口 |
| --- | --- | --- | --- | --- |
| XDTerminal | xdterminal-service | default@3 / deepseek-flash，输出预算32K | base@5；历史terminal-recognition@2保留 | 识别连接设置revision3，观察模式及更新后的服务端配置已回读 |
| XDTrace | xdtrace-service | default | trace-cad@1 | 启动环境设置 `XDTRACE_ZELOS_SERVICE_CONFIG`，设置页选择Zelos A2A |
| XDTag | xdtag-service | default | tag-vision@1 | 设置→Agent执行选择Zelos A2A；连接已保存revision17，当前Claude/shadow保持 |

三个私有连接文件在 `C:/Users/zhouh/.zelos-services/local-a2a/`；Token、账号密码和模型密钥留在受限目录。每个Token只访问所属账号任务/文件，命名模型和资源版本分别归属该账号。重发凭证后更新相应调用方；在途任务保留原Origin、taskId/contextId及资源版本。

XDTrace启动示例（在XDTrace仓库根目录）：

```powershell
$env:XDTRACE_ZELOS_SERVICE_CONFIG = 'C:\Users\zhouh\.zelos-services\local-a2a\xdtrace-connection.json'
node --import tsx scripts/check-zelos.ts
# 在正式实例停机安排后，用同一环境运行 npm run start:local。
```

`XDTRACE_ZELOS_CONFIG` 继续用于旧CLI模型配置。调用方CAD/Python镜像固定为 `zelos-skill-xdtrace-cad:122ad696455b52c5`，XDTerminal运行镜像为 `zelos-skill-terminal-strip:943f3b0ff63af753`。迁移主机时一并导入这些镜像和账号Skill包，再验证各资源绑定；XDTag沿自身像素/CAD/OCR准备和业务提示提供分轮材料。

接入实现和实际验收分别见 [XDTrace合同](../../../XDTrace/docs/design/后端架构.md#zelos-独立服务接入)、[XDTag合同](../../../XDTag/docs/design/model-integration-plan.md#zelos-独立服务账号与资源配置2026-11-19)。XDTerminal真实图纸链路、问题/取消/恢复和成果下载已通过，内容与效率待办见[2026-11-22记录](../histories/desktop-pi-evolution.md#xdterminal-full-20261122)；其他调用方按各自业务计划验收。

以下复用现有 core 容器服务的部署入口；基础程序与按需插件分别交付。本机部署使用 `deploy/compose.yaml` 叠加 `deploy/compose.local.yml`，独立 Compose 项目和持久卷承载服务数据；离线包按需要准备。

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

2026-10-30 的 Windows Docker Desktop 验收包记录为 `release/zelos-app-offline-0.1.0-linux-amd64-20261030.zip`，包含 Web 的“服务任务”分组；当时的镜像 ID、SHA256 和验收证据见 [镜像交付记录](container-profiles.md)。本机产物可按空间清理安排删除。文件名中的 `linux-amd64` 表示容器平台。该部署方式在 Docker Desktop 中显示为一个 `zelos` Compose 组，包含应用、数据库、HTTPS 入口及按需执行容器。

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

安装证书后重新打开桌面，在「设备与助理 → 服务连接」填写 `https://zelos.internal`，保存并重启。默认本机测试地址为 `https://localhost`，同样先导入该部署的根证书。首次访问创建账号，再配置模型和 A2A 凭据。Linux 客户端证书安装、Node/Python 信任配置及完整步骤见 [包内安装说明](../../deploy/offline/README.md)。

使用 `install.cmd export-ca` 或 `bash runtime/deploy.sh export-ca` 可再次导出公开根证书。CA 私钥及证书保存在 Caddy 持久卷；升级时沿用项目名并备份这些卷，使客户端信任持续有效。模型服务、业务 MCP 与技能资源按接入项目的实际环境配置。

查看状态或日志，将上述启动脚本的动作换成 `status` 或 `logs`；`down` 停止服务并保留数据与证书卷。升级时先备份数据、Caddy 卷和 `.env`，等待任务结束，用旧包执行 `down`，再将旧 `.env` 复制到新包目录并执行 `up`，沿用项目名与密钥。从早期 HTTP 包升级时，按上表补充 HTTPS 配置。

### 源码与云端部署

Compose 保留两个独立入口：`deploy/compose.yaml` 从源码构建应用，包含 PostgreSQL 与工具执行环境接入；`deploy/compose.cloud.yml` 使用固定摘要的发布镜像，并提供 Caddy HTTPS，见 [云端部署](../../deploy/README.md)。以下是源码部署步骤：

1. 在 Linux 上准备专用 rootless Docker daemon。将根目录 `.env.example` 复制为 `.env`，设置随机数据库密码、`ENCRYPTION_KEY`、真实 HTTPS 域名和 `DOCKER_SOCKET`；`DOCKER_GID` 使用 socket 在容器内的组 ID，通常为 `0`。
2. 生成加密密钥：`node -e "console.log(require('node:crypto').randomBytes(32).toString('base64'))"`。将当前 Docker 客户端指向同一个 daemon，例如 `export DOCKER_HOST=unix:///run/user/1000/docker.sock`，其中路径须与 `.env` 的 `DOCKER_SOCKET` 一致。
3. 执行 `pnpm run deploy:source up -d --build`，构建并启动 `zelos-app` 与数据库；工具容器自动复用该应用镜像。自定义标签时设置 `ZELOS_APP_IMAGE`，Compose 同步传给执行器。
4. 将 HTTPS 反向代理转发到 `127.0.0.1:3100`，关闭 `/api/tasks/*/events` 的代理缓冲；流式连接超时至少 15 分钟。`WEB_ORIGINS` 填完整 HTTPS origin，不带路径。
5. 第一次对外开放前完成初始账号创建。公开注册保持关闭。

根目录提供 `deploy:source`、`deploy:cloud`、`deploy:isolated` 三个 pnpm 入口，脚本名后传入 Compose 参数，例如 `pnpm run deploy:source config --quiet`。入口统一指定 `--project-directory .`，沿用根目录 `.env`、原项目名与命名卷；云端入口额外传入 `--env-file /secure/zelos/cloud.env`。直接调用示例为 `docker compose --project-directory . -f deploy/compose.yaml up -d --build`。已有部署继续使用原 `COMPOSE_PROJECT_NAME` 或 `-p` 值。

只运行 **一个 app 副本**。队列和定时器在此进程内运行；已有执行租约用于隔离失效执行者，不代表支持多个应用竞争写同一原生会话。协作任务运行中断保留现场、不自动重放未知副作用；常驻助手按自己的恢复规则核对，详见 [Agent 架构](../architecture.md)。

使用 `pnpm run backup create|verify|restore <归档路径>` 进行完整加密备份，需先停止应用并显式指定环境。具体命令、Compose 恢复流程及容量限制见 [备份与恢复](../../apps/web/docs/BACKUP.md)。本地使用 SQLite，既有 PGlite 可通过 `zelos storage migrate` 迁移；连接云端数据库使用显式导入流程。生产模式默认使用 Secure Cookie。显式配置的 HTTP Web 入口可在可信内网维持登录。

来源：[原始 README](../../README.md)。
