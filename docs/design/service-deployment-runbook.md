# 既有服务部署操作

适用于后续单独安排的服务部署。当前主线为桌面源码、本机进程和独立插件。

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

使用 `pnpm run backup create|verify|restore <归档路径>` 进行完整加密备份，需先停止应用并显式指定环境。具体命令、Compose 恢复流程及容量限制见 [备份与恢复](../../apps/web/docs/BACKUP.md)。本地使用 SQLite，既有 PGlite 可通过 `zelos storage migrate` 迁移；连接云端数据库使用显式导入流程。生产模式使用 Secure Cookie，纯 HTTP 无法维持登录。

来源：[原始 README](../../README.md)。
