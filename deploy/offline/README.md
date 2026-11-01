# Zelos 离线部署包（Windows Docker Desktop）

包内包含统一的 `zelos-app`、PostgreSQL 17、Caddy 2 HTTPS 入口、Compose 和 Windows/Linux 启动脚本。Web、API/A2A、Agent 和隔离工具容器使用同一份 Zelos 镜像。默认 core 提供 Node.js、Shell、Git、文件、MCP 和插件执行；CAD/Python 等业务资源按接入项目准备。

当前部署目标是 Windows Docker Desktop，启用 Linux containers 模式。标准交付使用 ZIP，文件名中的 `linux-amd64` 表示容器平台。解压到自行选择的安装目录后，根目录结构如下：

```text
runtime/
.env.example
install.cmd
README.md
```

`runtime/` 保存镜像、Compose、底层脚本和校验文件。安装后在根目录生成 `.env`，用户地址和密钥保存在此文件；公开根证书导出到 `runtime/certs/zelos-root.crt`。

首次部署默认显示为 Docker Desktop Containers 页中的一个 `zelos` Compose 组，展开可见 `app`、`db` 和 `edge`。任务、插件、MCP 等按需执行容器也加入所属组，并标记为一次性执行实例。`up`、`down`、`status`、`logs` 统一管理这一组。镜像列表保留应用、PostgreSQL 和 Caddy 三个组件；后端与工具执行共用同一版 `zelos-app`。

## 在构建机生成

在 Zelos 源码仓库根目录准备 Node.js 24+、pnpm 11.25.0、Docker 和 tar（Windows 自带），执行；在 Linux 构建机生成 ZIP 时另需 zip：

```sh
pnpm install --frozen-lockfile
pnpm run image:build
docker pull postgres:17-bookworm
docker pull caddy:2-alpine
pnpm run deploy:offline:pack
```

已有对应镜像时可以直接打包。`release/` 生成 `zelos-app-offline-<版本>-<平台>-<时间>.zip` 和同名 `.sha256`。可用 `--app`、`--postgres`、`--caddy` 指定同平台的本地镜像，用 `--output release/自定义名称.zip` 指定新的输出路径；也支持显式指定 `.tar.gz`。两种格式均保持上述四项根目录结构。包内按实际镜像 ID 固定标签，记录源标签与 SHA256。

## 准备目标机器

Windows 目标机预装 Docker Desktop，启用 Linux containers，并准备 Docker Compose v2.24+、PowerShell 5.1+。CPU 架构与包的平台保持一致，应用和检查脚本使用镜像内的 Node.js。Linux 目标机使用 Docker Engine、Compose、Bash、unzip 和 sha256sum。

传输压缩包和 `.sha256` 到长期部署目录，核对 SHA256 后解压。把以下变量替换为实际文件名。

Windows：

```powershell
$offlinePackage = '实际离线包文件名.zip'
certutil -hashfile $offlinePackage SHA256
Get-Content -LiteralPath "$offlinePackage.sha256"
# 核对哈希一致后解压
$installDirectory = 'C:\Zelos'
Expand-Archive -LiteralPath $offlinePackage -DestinationPath $installDirectory
Set-Location -LiteralPath $installDirectory
.\install.cmd init
```

Linux：

```sh
offline_package='实际离线包文件名.zip'
sha256sum -c "$offline_package.sha256"
# 显示 OK 后解压
install_directory='./zelos'
unzip "$offline_package" -d "$install_directory"
cd "$install_directory"
bash runtime/deploy.sh init
```

`init` 校验固定文件，导入缺少的镜像，首次生成数据库密码、32 字节加密密钥和 `.env`；已有 `.env` 保持原样。部署时通过本地 `docker load` 启动，所有服务使用 `pull_policy: never`。

## 设置 HTTPS 地址

编辑 `.env`。默认是本机测试入口 `https://localhost`；向其他电脑提供服务时，改成实际内网域名或固定 IP。例如服务器 `192.168.1.20` 使用内网名称 `zelos.internal`：

```dotenv
ZELOS_TLS_HOST=zelos.internal
ZELOS_HTTPS_BIND_ADDRESS=0.0.0.0
ZELOS_HTTPS_PORT=443
ZELOS_PUBLIC_URL=https://zelos.internal
```

通过内网 DNS，或在各客户端的 hosts 文件中配置 `192.168.1.20 zelos.internal`，使该名称指向服务器。Windows hosts 文件通常为 `C:\Windows\System32\drivers\etc\hosts`，Linux 为 `/etc/hosts`，编辑时使用相应管理员权限。客户端使用这个名称访问，证书也签发给这个名称。使用固定 IP 时，将 `ZELOS_TLS_HOST` 和 `ZELOS_PUBLIC_URL` 中的主机同时改为该 IP。

使用 8443 等自定义端口时，同时设置 `ZELOS_HTTPS_PORT=8443` 和 `ZELOS_PUBLIC_URL=https://zelos.internal:8443`。`ZELOS_TLS_HOST` 只填主机名或 IP。按实际网络放通所选 HTTPS TCP 端口。Caddy 在容器内监听 443，管理接口留在入口容器内部。

| 配置项 | 说明 |
| --- | --- |
| `ZELOS_TLS_HOST` | 证书名称；默认 `localhost` |
| `ZELOS_HTTPS_BIND_ADDRESS` / `ZELOS_HTTPS_PORT` | HTTPS 监听地址；默认 `127.0.0.1:443` |
| `ZELOS_PUBLIC_URL` | 桌面、浏览器和 XDTerminal 的服务根地址，同时传给应用的 `WEB_ORIGINS` 与 `A2A_PUBLIC_URL` |
| `ZELOS_BIND_ADDRESS` / `ZELOS_PORT` | 应用调试 HTTP 端口，默认保持 `127.0.0.1:3100` |
| `COMPOSE_PROJECT_NAME` | 默认 `zelos`，决定容器分组；已有部署升级沿用原值 |
| `ZELOS_DATA_VOLUME` / `ZELOS_POSTGRES_VOLUME` / `ZELOS_CADDY_DATA_VOLUME` / `ZELOS_CADDY_CONFIG_VOLUME` | 可选，指定已有卷的实际名称；调整组名时显式填写，以继续使用原数据和证书 |
| `POSTGRES_PASSWORD` / `ENCRYPTION_KEY` | 首次自动生成，升级与恢复沿用并备份 |
| `DOCKER_SOCKET` / `DOCKER_GID` | 执行 daemon 的 socket 和容器内映射组；Docker Desktop 默认 `/var/run/docker.sock`、`0` |
| `ZELOS_SANDBOX_RUNTIME` | 本机默认 `runc`；正式 Linux 按项目约定准备专用 rootless Docker、gVisor，再设置 `runsc` |
| `AGENT_CONCURRENCY` / `CLOUD_ENVIRONMENT_CAPACITY` | 默认 4 个识别槽位、5 个环境容量，保留主 Agent 的协调空间 |

## 启动与导出证书

Windows 可直接双击 `install.cmd`，自动导入镜像、初始化配置、启动服务并检查，窗口保留执行结果。配置远程访问时，先执行 `install.cmd init`，按上节编辑根目录 `.env`，再执行 `install.cmd up`。

Windows：

```powershell
.\install.cmd up
.\install.cmd check
```

Linux：

```sh
bash runtime/deploy.sh up
bash runtime/deploy.sh check
```

`up` 等待三个服务健康，自动检查后端、隔离执行和 HTTPS 代理，并导出公开根证书到 `runtime/certs/zelos-root.crt`，打印其 SHA256。需要再次导出时执行 `install.cmd export-ca` 或 `bash runtime/deploy.sh export-ca`。

Caddy 使用 `tls internal`，在本机生成 CA 并签发、续期服务证书，签发流程可在离线网络运行。每套部署首次生成自己的 CA；私钥和证书状态保存在 `caddy-data` 持久卷，导出文件包含公开根证书。客户端信任配置按下一节执行。

## 让桌面电脑信任内部证书

将 `runtime/certs/zelos-root.crt` 复制到需要连接的客户端，核对文件 SHA256 与部署机导出值一致。安装这份根证书表示信任该部署 CA 签发的证书；按组织的内网证书管理方式分发。

Windows 当前用户（在保存证书的目录执行）：

```powershell
certutil -hashfile .\zelos-root.crt SHA256
certutil -user -addstore Root .\zelos-root.crt
```

Debian/Ubuntu 客户端系统证书库：

```sh
sha256sum zelos-root.crt
sudo install -m 0644 zelos-root.crt /usr/local/share/ca-certificates/zelos-root.crt
sudo update-ca-certificates
```

其他系统、独立浏览器证书库或公司受管设备使用对应的证书管理入口。重新打开浏览器及 Zelos 桌面，在「设备与助理 → 服务连接」填写 `ZELOS_PUBLIC_URL`，测试、保存并重启。首次访问创建初始账号，再配置模型与 A2A 凭据。使用桌面本机工具时，桌面版本需包含执行器的 `--use-system-ca` 更新，以便独立 Node 进程读取系统信任库；当前源码已包含此改动，旧安装版需重新构建或更新。

Node.js 调用方可在启动前设置 `NODE_EXTRA_CA_CERTS` 为根证书绝对路径；Python Requests 调用方可设置 `REQUESTS_CA_BUNDLE`。XDTerminal 按其实际 HTTP 客户端配置相同信任。连接保持正常证书链和主机名校验。

## 查看 A2A 服务任务

首次打开 Web 页面时创建账号，使用邮箱和自行设置的密码登录。A2A 调用使用该账号创建的服务凭证；登录同一账号后，在左侧“任务 → 服务任务”展开调用记录，可查看任务详情、执行状态及成果文件。已有 A2A 记录会自动归类；已归档的服务任务通过“已归档会话”筛选查看，取消归档后回到当前列表。

## 检查实时通信

Caddy 将请求转发到 `app:3100`，自动处理 WebSocket Upgrade；`flush_interval -1` 及时转发流式输出，`stream_close_delay 5m` 为配置重载时的已有流连接提供过渡时间。参考 [Caddy 代理与流式配置](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy) 和 [内部 HTTPS 证书](https://caddyserver.com/docs/automatic-https#local-https)。

`check` 输出 6 项 PASS/FAIL：API/数据库、Web/JS、账号初始化接口、A2A、真实 Shell/Node/Git 隔离执行，以及使用本部署根证书验证的 HTTPS 代理。失败返回非零退出码。它从容器网络检查入口；客户端网络入口可使用 Node.js 24+ 执行：

```sh
node runtime/scripts/check-deployed-service.mjs --url https://zelos.internal --ca runtime/certs/zelos-root.crt --json
```

从源码仓库运行 `pnpm run test:offline-bundle release/实际包名.zip`，会在独立临时项目中检查导入、HTTPS 证书校验、账号与文件、真实设备 WSS 鉴权及双向通信/重连、真实任务 SSE 分段到达，以及重建后的数据和 CA 保留。测试后清理临时资源。模型推理和 XDTerminal 图纸识别继续按实际业务联调验收。

## 运维、备份与升级

| 动作 | 行为 |
| --- | --- |
| `verify-files` | 校验包内所有固定文件，直接运行 `install.cmd verify-files`，无需启动 Docker |
| `load` / `verify` | 导入镜像 / 校验包和本地镜像 ID |
| `init` | 导入缺少的镜像，首次生成配置 |
| `up` / `check` | 启动并检查 / 重复检查当前部署 |
| `export-ca` | 导出公开根证书及文件 SHA256 |
| `status` / `logs` | 查看服务状态 / 持续查看最近日志 |
| `down` | 停止服务，保留应用、数据库及证书卷 |

首次部署默认持久卷为 `zelos_zelos-data`、`zelos_postgres-data`、`zelos_caddy-data` 和 `zelos_caddy-config`。备份应用数据、数据库、`.env` 及 Caddy 卷；CA 私钥备份使用受控存储。保留 CA 身份可让已信任的客户端在恢复后继续连接。

如需将现有部署的显示组调整为 `zelos`，先备份并用原配置执行 `down`，再修改 `COMPOSE_PROJECT_NAME`，同时将上表四个卷变量填为原卷的实际名称。执行 `up` 后核对挂载、历史账号与根证书。单纯修改组名会选择一套按新组名命名的卷，已有数据的迁移应按此步骤完成。

升级时等待任务结束，使用旧包执行 `down`，将旧 `.env` 复制到新包，沿用 `COMPOSE_PROJECT_NAME`、密码和加密密钥，再执行新包 `up`。从早期 HTTP 包升级时，按本说明补充 `ZELOS_TLS_HOST`、`ZELOS_HTTPS_BIND_ADDRESS`、`ZELOS_HTTPS_PORT`、`ZELOS_PUBLIC_URL`；HTTPS 入口会创建新的证书卷，应用和数据库继续使用原卷。保持单个 app 写入进程。PostgreSQL 跨主版本升级按数据库迁移流程执行。

模型服务需在目标网络可达；模型权重、业务 MCP、插件、技能资源、Docker 和 gVisor 按目标环境准备。包内 `runtime/offline-manifest.json` 记录镜像 ID、平台、源标签和镜像归档哈希；`.env` 与运行后生成的证书独立于固定文件校验清单。
# 已有数据升级到统一存储布局

新数据卷首次启动会建立 v2 目录。已有部署升级时，保留旧镜像和 `.env`，先备份 PostgreSQL 与文件卷，再执行 `install.cmd load`、`install.cmd migrate-storage`、`install.cmd up`（Linux 为 `bash runtime/deploy.sh` 加相同动作）。迁移过程停止应用，备份并核验原文件、配置和历史记录，完成后通过 `check` 检查 HTTPS、WebSocket、流式响应与执行环境。详见包内 [存储与恢复说明](runtime/storage-layout.md)。
