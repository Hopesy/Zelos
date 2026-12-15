# 云端助手部署与恢复

默认构建统一的 `zelos-app`（core），包含 Web、API/A2A、完整 Agent 引擎和通用文件、命令、MCP 执行程序。服务容器和工具容器共用同一镜像，各自使用独立入口、权限和挂载。CAD、PDF、Python、Office、OCR 和浏览器由独立插件或调用方配置的服务提供，按需准备各自资源。详见 [容器镜像与工具环境](../docs/design/container-profiles.md)。

XDTerminal、XDTrace、XDTag 分别使用专用账号和 Token 访问同一 Zelos 服务的 A2A 接口，模型和资源按账号配置。本机叠加 `compose.local.yml`，默认监听回环端口 3110。2026-11-19 用户确认的部署与接入进度见[本轮计划](../docs/exec-plans/active/platform-roadmap.md#本轮本机部署与三项目接入)。

## 内部服务 HTTP 与可选 HTTPS

从仓库或发布包根目录运行。新服务默认使用 `deploy/compose.http.yml`，只启动 app 和 db。按 `cloud.env.example` 准备独立环境文件，设置同一发布版本的应用与执行镜像摘要、数据库镜像、密码、加密密钥、执行运行时和 Docker socket。Windows 在线安装由脚本写入应用和执行镜像摘要。

```sh
docker compose --project-directory . --env-file /secure/zelos/service.env -p zelos-server -f deploy/compose.http.yml up -d --wait
```

- 默认 Web 入口为 `http://127.0.0.1:3100`。在可信局域网显式设置 `ZELOS_BIND_ADDRESS` 为本机内网 IPv4，并按需指定 `ZELOS_PORT`。使用独立域名或通配监听时将 `ZELOS_PUBLIC_URL` 设为浏览器可访问的完整根地址。生产登录仅对已配置的 HTTP Web 入口放行非 Secure Cookie。
- 同一 Docker 主机的业务容器加入 `<项目名>_services`，统一访问 `http://zelos:3100`。该网络由 Zelos 创建，数据库只连接项目私有网络。工具沙箱保持原隔离配置。名称可通过 `ZELOS_SERVICE_NETWORK` 指定。
- 外部 HTTPS 按下文单独使用 `compose.cloud.yml`。内外入口共享 `compose.service.yml` 的服务、卷及版本配置。选择 HTTPS 时仍保留容器内部 HTTP。切换入口前备份数据并停止旧入口，沿用项目名与密钥。
- `A2A_INTERNAL_URL` 默认 `http://zelos:3100`。匹配该入口的请求使用内部地址生成 Agent Card、文件及项目成果链接。其他请求回到 `A2A_PUBLIC_URL`，默认沿用外部 Web 地址。访问端始终用同一入口上传与提交。HTTP 明文传输令牌与内容，仅限受信任的服务网络。公网使用 HTTPS。

**完全独立部署**时，只在业务系统中填写 Zelos 的局域网根地址，如 `http://<内网 IP>:3100`，继续使用已有的专用服务凭据。确认 Agent Card 和下载链接返回相同的局域网地址。该方式适用于各自维护生命周期的 Compose 项目，包括当前 XD-OFFICE 的 XDTerminal 和 Zelos。

**可选的共享网络模式**下，业务方在自己的 Compose 文件里为实际调用服务追加网络，保留原有业务网络。以项目名 `zelos-server` 为例：

```yaml
services:
  caller:
    networks: [default, zelos]
networks:
  zelos:
    external: true
    name: zelos-server_services
```

从调用容器读取 `http://zelos:3100/.well-known/agent-card.json`，确认 JSONRPC 地址为 `http://zelos:3100/api/a2a`，然后用专用账号的 Token 调用。跨主机网络使用实际可达的对外入口。

## 独立文档 MCP

`compose.documents.yml` 提供可选的 ReCAD/RePDF HTTP MCP 进程，使用两个独立镜像、Token 和数据卷。已有文档能力的 XDTerminal/XDTrace 可直接提供自身服务入口；Zelos 通过账号资源绑定连接。桌面 stdio 能力包继续按需使用。

先按两个模块的 Dockerfile 构建已核验 npm 候选对应镜像，正式部署将 `RECAD_MCP_IMAGE` / `REPDF_MCP_IMAGE` 固定为镜像摘要。将 `documents.env.example` 复制到受限位置，各 Token 设置为独立的至少 16 字符随机值。独立配置检查命令：

```sh
docker compose --project-directory . --env-file /secure/zelos/documents.env -f deploy/compose.documents.yml config --quiet
```

与 Zelos 同组部署时，在现有命令追加 `--env-file /secure/zelos/documents.env -f deploy/compose.documents.yml`。同组应用连接 `http://recad-mcp:18773/mcp`、`http://repdf-mcp:18774/mcp`，分别设置 `Authorization: Bearer <对应 Token>`。宿主端口绑定 127.0.0.1，外部访问通过自有 TLS 入口代理；每个服务的 `/mcp`、`/v1/documents`、`/v1/jobs/.../artifacts/...` 和 `/health` 保持同一路由及凭据。

HTTP 使用现有包 CLI 的 `--allowed-host` / `--allowed-origin`：内部服务名与回环健康检查已声明，代理转发的精确 Host 写入 `*_PUBLIC_HOST`。有 Origin 的请求须匹配 `DOCUMENT_MCP_ORIGIN`；留空适用于省略 Origin 的服务间客户端。代理需保留或固定这些头，并支持 MCP 的 POST/GET/DELETE 和 SSE。数据卷随 Compose 项目隔离，同一数据根由一个引擎进程持有。

本配置复用公开 npm 包的 HTTP 传输和授权处理。源码、本机协议验收与后续 Linux 容器验收分别记录于桌面 D0 计划。

本目录用于部署独立容器服务，当前目标为其他 Windows 服务器上的 Docker Desktop，使用 Linux containers 模式；同时支持 Linux Docker Engine。应用维持 **一个 app 写入进程**，其他电脑通过 HTTPS 连接。

## 发布材料

离线部署使用 `pnpm run deploy:offline:pack`，将本地已构建的 `zelos-app:0.1.0`、`postgres:17-bookworm` 和 `caddy:2-alpine` 导出为 `release/zelos-app-offline-*.zip`，同时生成外层 SHA256。包根目录固定为 `runtime/`、`.env.example`、`install.cmd`、`README.md`；镜像、内部 CA HTTPS 代理、Compose、底层脚本及校验文件归入 `runtime/`。Windows 双击 `install.cmd` 即可导入、初始化和启动，Linux 使用 `bash runtime/deploy.sh`。`up` 导出公开根证书，客户端按说明导入信任。详情见 [离线包说明](offline/README.md)。源码更新后先执行 `pnpm run image:build`；生成离线包本身使用现有镜像。

生成后可运行 `pnpm run test:offline-bundle <离线包路径>`：使用临时部署目录及独立 Compose 项目验证校验、导入、配置保留、Web/A2A、同镜像工具执行和重建后的数据持久化，完成后清理测试资源。

包内 `deploy.sh check` / `deploy.ps1 check` 检查当前部署的 API/数据库、Web 资源、账号初始化接口、A2A、隔离执行及可信证书下的 HTTPS 代理；`up` 完成后自动运行同一检查。源码端可执行 `pnpm run service:check --url https://目标主机 --ca 根证书路径 --json` 检查远程 HTTPS 入口。

以下路径均相对于仓库或部署包根目录，命令也从该根目录执行。Compose 统一携带 `--project-directory .`，使构建上下文、根目录 `.env`、相对挂载和默认项目名沿用原目录。已有部署继续使用原 `COMPOSE_PROJECT_NAME` 或 `-p` 值，保持数据库、应用数据和证书卷的名称。

- `deploy/compose.cloud.yml`：独立的云端发布入口，单 app、PostgreSQL 17、Caddy HTTPS，已包含工具执行环境接入；数据和浏览器 profile 使用持久卷。
- `deploy/compose.cloud.isolated.yml`：显式叠加到云端入口，应用移除 Docker socket，由独立执行服务接管全部执行；包含初始化、只读数据审计和健康检查。
- `deploy/compose.yaml`：从源码构建应用的独立入口，同样包含工具执行环境接入，自行配置 HTTPS 反向代理。按部署方式选择一个入口。
- `deploy/cloud.env.example`：环境配置模板，复制到仓库之外的受限文件。不要提交实际密钥。
- `scripts/cloud-preflight.mjs`：只读检查，默认校验配置；`--isolated` 校验完整隔离配置的实际合并结果；`--host` 另外检查当前 Docker 端点、rootless、cgroup、镜像及隔离数据卷。
- `deploy/Dockerfile`：统一应用与执行角色的镜像，构建上下文为仓库根目录，使用根目录 `.dockerignore`。发布后记录 registry 的不可变 `@sha256:` 摘要。
- `scripts/verify-production.mjs`：在隔离的本机 Docker 资源中验证生产镜像、数据库、工作目录和备份恢复。它不部署实际云主机。

版本标签通过 GitHub Actions 构建和验证一个 Zelos 镜像的服务/执行角色及 Windows 安装包，全部通过后发布到 GHCR / GitHub Release。具体步骤见 [版本打包与发布](../docs/design/operations.md)。普通分支 push 不发布版本，也不自动部署或重启现有服务。

源码仓库提供以下 pnpm 入口，脚本名后的参数直接交给 Compose；源码部署先按根目录 `.env.example` 准备 `.env`。发布包保持相同的 `deploy/` 布局，使用后文的 Docker Compose 命令。

```sh
pnpm run deploy:source config --quiet
pnpm run deploy:source up -d --build
pnpm run deploy:cloud --env-file /secure/zelos/cloud.env config --quiet
pnpm run deploy:isolated --env-file /secure/zelos/cloud.env config --quiet
# 单独构建统一镜像，同样从仓库根目录执行。
docker build -f deploy/Dockerfile -t zelos-app:0.1.0 .
```

## 主机准备

使用专用 Linux 用户及其 rootless Docker daemon。Compose 和应用启动的执行容器必须使用同一个 daemon，否则无法正确定位数据卷。不要复用存放其他业务的 Docker socket。

正式 Compose 默认使用 `ZELOS_SANDBOX_RUNTIME=runsc`。需在该 daemon 注册 gVisor，并完成 [沙盒安全边界](../docs/design/operations.md) 中的主机和功能验收；缺少运行时会报错，不自动降级。完整隔离配置可移除 Web/API 的 Docker socket；宿主解析器隔离和磁盘硬配额仍有待进一步收敛，不能仅凭预检通过就开放任意不可信用户执行代码。

rootless Docker 应通过用户级 systemd 服务开机启动，并启用 linger；资源配额需要 cgroup v2、systemd 及对应 controller delegation。80/443 的绑定还需要按主机策略配置 privileged-port 支持。具体设置遵循 [Docker rootless 文档](https://docs.docker.com/engine/security/rootless/tips/)；发行版差异见 [故障排查](https://docs.docker.com/engine/security/rootless/troubleshoot/)。

`DOCKER_SOCKET` 填主机 `/run/user/<uid>/docker.sock`。`DOCKER_GID` 是 socket **在 rootless 容器内映射后的组 ID**，通常为 `0`，不是主机用户的数值 GID。部署前检查容器内能够以应用用户访问 socket。不得通过 `chmod 666` 或特权容器绕过权限问题。

配置域名解析及 80/443 入口，数据库和 app 端口保持内部网络。Caddy 设置 `flush_interval -1` 用于及时转发 SSE，参照 [Caddy reverse_proxy](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy)。公开多租户发布还需要独立 VM/microVM 或等效隔离验证；本次容器测试不能替代这项验收。

## 配置与启动

1. 下载对应 GitHub Release 的部署包与清单，核对 SHA-256 后解压。保存应用版本、清单和备份编号。部署包只包含使用成品镜像所需的配置、脚本和文档；源码构建文件仍在 Git 仓库中。
2. 首次部署将模板复制为仓库外的 `cloud.env`，权限设为仅部署用户可读。数据库密码使用至少 24 位 URL-safe 随机字符串，`ENCRYPTION_KEY` 使用随机 32 字节的 Base64。保存加密密钥到独立的受控备份位置。升级沿用已有配置及密钥。
3. 在解压目录执行以下命令。示例路径须替换为真实配置位置，当前 Docker client 必须指向该配置的专用 rootless socket。拉取成功后才更新镜像地址，拉取命令不会重启服务。

```sh
export DOCKER_HOST=unix:///run/user/1000/docker.sock
node scripts/pull-release.mjs release-manifest.json --env /secure/zelos/cloud.env
node scripts/cloud-preflight.mjs /secure/zelos/cloud.env --host
docker compose --project-directory . --env-file /secure/zelos/cloud.env -f deploy/compose.cloud.yml up -d db
```

4. 在开放 HTTPS 前迁入已授权账号的数据，或在仅部署者可访问的入口完成首个账号创建。`ALLOW_REGISTRATION=false` 会拒绝后续开放注册，但空数据库仍允许初始化第一个账号，不能把空站点先暴露到公网。
5. 迁移确认后启动单个应用与入口：

```sh
docker compose --project-directory . --env-file /secure/zelos/cloud.env -f deploy/compose.cloud.yml up -d app edge
docker compose --project-directory . --env-file /secure/zelos/cloud.env -f deploy/compose.cloud.yml ps
```

检查 HTTPS、`/api/health`，并在登录后检查 `/api/assistant/health` 的 dispatcher、积压事件和失效租约。HTTP 健康不等于助手调度正常。桌面版通过既有服务连接设置或 `ZELOS_SERVER_URL=https://实际域名` 连接远端；不要用 `scripts/launch.mjs --desktop` 的本机开发服务冒充远端服务。

并发数和环境容量控制同时运行的资源数量。超出容量的工作排队，不按累计 token、模型轮数或任务总时长截断。模型供应商自身的请求限制仍会如实报错。

## 启用独立执行服务

使用 Docker Compose 2.24.4 或更新版本，在同一部署目录将 `deploy/compose.cloud.isolated.yml` 叠加到 `deploy/compose.cloud.yml`。它通过 `!override` 替换应用挂载、通过 `!reset` 移除 socket 补充组；仅添加一个 broker 环境变量不足以完成隔离。发布包包含服务定义、入口和隔离执行配置。

先在测试数据卷和正式 Linux 隔离主机完成业务验收，再安排生产维护窗口。旧部署迁移必须停止派发、等待任务完成，停止 app，并确认旧任务、插件、MCP 和浏览器容器均已停止；不要让旧路径和独立服务同时写入同一卷。保留备份及原部署配置。

在原 `cloud.env` 补充两项配置：

- `ZELOS_SANDBOX_BROKER_TOKEN`：独立随机令牌，用 `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"` 生成，不复用数据库密码或加密密钥。
- `ZELOS_EXECUTION_DATA_VOLUME`：原 app 的 `/app/data` 所用卷的**实际名称**，例如原 Compose 项目生成的 `zelos_cloud-data`。通过原 app 的挂载信息核对；不要在迁移时创建空卷来替代它。首次全新部署才使用 `docker volume create <已选定的名称>` 创建空卷。卷必须是无 driver options 的普通 local named volume。

保持原 Compose 项目名不变（必要时设置 `COMPOSE_PROJECT_NAME`），否则数据库和证书可能选中另一组卷。以下命令从部署包根目录执行：

```sh
export DOCKER_HOST=unix:///run/user/1000/docker.sock
export COMPOSE_FILE=deploy/compose.cloud.yml:deploy/compose.cloud.isolated.yml
node scripts/cloud-preflight.mjs /secure/zelos/cloud.env --isolated --host
docker compose --project-directory . --env-file /secure/zelos/cloud.env --profile isolated-init run --rm --no-deps execution-init
docker compose --project-directory . --env-file /secure/zelos/cloud.env --profile isolated-init run --rm --no-deps execution-audit
docker compose --project-directory . --env-file /secure/zelos/cloud.env up -d execution
docker compose --project-directory . --env-file /secure/zelos/cloud.env ps
docker compose --project-directory . --env-file /secure/zelos/cloud.env up -d app edge
```

`execution-init` 仅将业务卷和 IPC 卷的根目录设置为 UID/GID 1000、权限 0700，不递归修改已有文件。`execution-audit` 以只读方式检查可供任务写入的目录，拒绝符号链接、硬链接和特殊文件；发现问题应先处理并重新审计，不会自动删除数据。扫描必须在写入者停止后进行，不能当作在线快照或解析器安全检查。

执行服务没有网络接口、数据库连接配置或模型密钥，只接专用 Docker socket、业务卷和私有 IPC 卷。应用挂载 IPC 为只读；健康检查使用令牌访问私有 socket，并确认完整执行能力，日志不打印令牌。执行服务未就绪时 app 不会启动；启动后失联也不会降级到本机 Docker。预检会检查合并后的挂载、补充组、运行时和数据卷身份，避免 Compose 合并意外保留旧权限。

完整模式启用后的升级继续使用两份 Compose 文件，并使用 `cloud-preflight --isolated --host`。回退前同样等待任务结束，先停止 app 和 execution，再恢复原配置与挂载；保留业务卷，不自动重放失败或状态不明的命令。

## 腾讯云邮件

注册验证、已登录账号的邮箱验证和邮件找回密码共用腾讯云 SES 官方 Node.js SDK（仅安装 `tencentcloud-sdk-nodejs-ses` 分包）。密码登录不会发送邮件。验证码由 Zelos 生成和校验，腾讯云只负责投递。

**当前注册保持关闭：`ALLOW_REGISTRATION=false`。** 配置邮件服务不会自动开放注册。已有账号继续正常登录；配置好邮件后仍可验证邮箱、通过已验证邮箱找回密码。以下示例同样保留关闭状态，待实际收信验证完成并决定开放注册时，再单独改为 `true` 并重启后端。

先准备一个你能管理 DNS 的域名。下面的 `example.com` 只是示例，所有相关地址都要替换成自己的域名。建议使用专门的发信子域名，避免影响现有企业邮箱。

1. **开通邮件推送。** 打开[腾讯云邮件推送控制台](https://console.cloud.tencent.com/ses)，按提示完成实名认证并开通服务。建议选择广州地域，与程序默认的 `ap-guangzhou` 一致；也支持香港 `ap-hongkong`。参见[官方入门说明](https://cloud.tencent.com/document/product/1288/47454)。

2. **添加并验证发信域名。** 进入「邮件配置 → 发信域名 → 新建」，填写例如 `notify.example.com`。点击「验证」，将控制台列出的 MX、SPF、DKIM、DMARC 记录添加到该域名的 DNS 管理页面，记录类型、主机记录和记录值均以控制台实际给出的内容为准。域名在腾讯云托管时使用 DNSPod，在其他服务商托管时去对应服务商配置。返回腾讯云点击「提交验证」，待状态显示验证通过；DNS 生效需要时间。参见[域名配置说明](https://cloud.tencent.com/document/product/1288/55191)。

3. **创建发信地址。** 进入「邮件配置 → 发信地址 → 新建」，发信域名选刚验证的 `notify.example.com`，邮箱前缀填 `noreply`，发件人别名填 `Zelos`。最终得到 `noreply@notify.example.com`，这是后面的 `TENCENT_SES_FROM`。参见[发信地址说明](https://cloud.tencent.com/document/product/1288/47454)。

4. **上传验证码模板。** 在同一地域进入「邮件配置 → 发信模板 → 新建」，名称填 `Zelos账号验证码`，类型选 HTML 富文本，上传本目录的 [zelos-email-code.html](zelos-email-code.html)。保留模板中的 `{{code}}` 变量；程序会在发送时提供六位验证码，无须手动替换。提交审核，审核通过后记录数字模板 ID。参见[模板操作说明](https://cloud.tencent.com/document/product/1288/55193)和[发送 API](https://cloud.tencent.com/document/api/1288/51034)。

5. **创建应用专用密钥。** 打开[访问管理控制台](https://console.cloud.tencent.com/cam)，创建子用户，例如 `zelos-mail`。进入「策略 → 新建自定义策略 → 按策略生成器创建」，选择允许、邮件推送（ses）、操作 `SendEmail`、所有资源（`*`），保存为例如 `ZelosSendEmail`，将策略关联给该子用户。再进入子用户详情的「API 密钥 → 新建密钥」，保存 SecretId 和 SecretKey；SecretKey 只在创建时展示。参见[策略创建说明](https://cloud.tencent.com/document/product/598/37739)、[邮件发送权限说明](https://cloud.tencent.com/document/product/598/70009)和[密钥操作说明](https://cloud.tencent.com/document/product/598/37140)。

6. **填写 Zelos 服务端配置。** 当前电脑使用 `C:\Users\zhouh\.zelos\.env`，其他桌面开发环境使用 `~/.zelos/.env`。Docker 使用启动 Compose 时指定的环境文件，两个 Compose 文件均已转发这些变量。修改或追加以下字段，保留文件中原来的其他配置。密钥仅写入服务端环境文件，勿放到客户端模型配置或聊天中；请一次填齐真实邮件配置后再重启。

```dotenv
TENCENT_SES_SECRET_ID=填写专用密钥ID
TENCENT_SES_SECRET_KEY=填写专用密钥
TENCENT_SES_REGION=ap-guangzhou
TENCENT_SES_FROM=noreply@notify.example.com
TENCENT_SES_TEMPLATE_ID=填写已审核通过的数字模板ID
ALLOW_REGISTRATION=false
```

香港地域填 `ap-hongkong`。发信地址、模板和 API 地域必须一致；不要将 SMTP 密码填写为 API SecretKey。填齐后重启后端。生产环境未配置邮件时，后续开放注册入口会关闭，已有账号仍可登录；空数据库的首次初始化仍须在受保护的入口完成。配置了邮件后，首次注册也必须验证邮箱。非生产环境未配置邮件时保留原有开发注册流程。

`deploy/compose.cloud.yml` 的 app 不发布端口，只信任内部反向代理转发的来源地址，验证码限流可区分实际客户端。其他部署默认不信任转发头；若前面有反向代理，应将 `TRUST_PROXY` 设为该代理的 IP/CIDR，并禁止绕过代理直接访问后端。

已有账号不会被自动标记为邮箱已验证。用户登录后在「安全中心 → 邮箱验证」完成验证，才可用邮件找回密码；原有恢复码继续可用。重设密码会注销旧登录、撤销云端助手原授权并清除原恢复码，用户重新登录后自行恢复助手。

验证码十分钟有效、单次使用，五次错误后失效，按邮箱和用途隔离。重发会替换该用途的旧码。发送间隔至少六十秒；每邮箱每小时五封、每天二十封，每来源 IP 每小时二十次，全站每天一千次，用于控制验证码滥发。发送计数保存在数据库中，重启不会清零；供应商失败也保留发送预约。数据库只存带服务端密钥的摘要，日志不写验证码和邮件正文；备份保留邮箱验证状态，不恢复短期验证码及发送记录。

关闭注册期间的收信验收：已有用户登录后在「安全中心 → 邮箱验证」获取验证码，确认真实收信并完成验证。随后可以使用测试账号从未登录窗口发起邮件找回，确认新密码可登录且旧会话失效。注册流程应在隔离环境中验收，或在明确开放注册后再执行。腾讯云返回 MessageId 仅表示接受发送，最终到达收件箱仍需实测。目前代码回归以隔离测试邮箱和模拟 SES 接口执行，不代表已完成真实投递验收。

## 账号迁移与备份

迁移必须得到原数据所有者授权，使用对应数据库、文件目录、JSONL、profile 和密钥；相同邮箱不等于已完成数据迁移。原本地工作目录不会自动上传为云端目录。

离线备份的步骤为：暂停助手、停止 app、确认浏览器与执行环境无在途写入，再运行备份 CLI。小型备份使用 `node dist/backup-cli.js create|verify|restore /backup/name.zelos`，传入 `ZELOS_BACKUP_PASSPHRASE`、原 `ENCRYPTION_KEY`，并挂载对应数据卷、外部备份目录及数据库网络。创建命令拒绝覆盖已有文件；恢复目标必须为空。可参照 `scripts/verify-production.mjs` 中实际通过的容器调用。

小型备份当前限制为 128 MB 文件、10,000 个文件、100,000 条记录及 256 MB 归档内容。浏览器 profile 或大工作目录可能超过限制，或包含 Chromium 创建的链接；应先正常关闭浏览器，再采用已停止写入的数据卷快照及对应数据库备份。不要删除有效 profile 或绕过检查来强行生成小型备份。

恢复后的助手默认暂停，周期跟进、外部订阅和可执行扩展默认禁用；浏览器控制权不自动交给模型。核对任务回执、事项、文件与 profile 后重新安装扩展，重新接入事件源并明确恢复工作。生产与恢复副本不得同时启用相同安排。恢复登录账号不会恢复旧客户端 Cookie。

## 升级与回退

升级前保存一致备份及旧镜像摘要，暂停派发，关闭 app 后切换镜像。新版本检查 `harness_schema`，遇到未来版本数据库会拒绝启动。启动后验证原任务/主对话 ID、授权状态、文件、浏览器 profile 和事件积压，再恢复工作。

**尚未引入兼容性门槛的历史二进制无法识别这个门槛。** 不可把它直接指向已经升级的数据库。回退到此类版本必须使用升级前对应的数据库与文件备份，先在隔离副本验证，并冻结新队列。不要只回退镜像标签后让旧 worker 继续认领新任务。

## 浏览器与事件接入

云端电脑入口提供浏览器观察、截图、点击、输入、滚动、上传下载及用户接管。登录/MFA 提示需要用户操作，关闭面板不会自动交还控制权。交还后模型必须重新观察。profile 按账号和服务授权代次持久化；撤销服务授权后，新授权不会重用旧 Cookie。

浏览器容器没有直接网络；HTTP 和 HTTPS 经校验目标并固定解析地址的代理转发，禁止内网和元数据地址。普通 HTTP 重定向、POST 和多 Cookie 已实测。当前不支持 WebSocket 网页功能及任意桌面 GUI，目标网站登录兼容性需要逐站验证。

事项的“事件源”可以创建 GitHub webhook 或通用签名回调。只有用户主动创建才会监听，安装 MCP 不会自动订阅。回调 URL 必须是外部服务能够访问的正式 HTTPS 地址；本机开发地址不可用。

GitHub 使用原始请求体校验 `X-Hub-Signature-256`，支持发布、议题、合并请求、推送与工作流事件；配置说明见 [GitHub 签名验证](https://docs.github.com/en/webhooks/using-webhooks/validating-webhook-deliveries)。通用服务的 `zelos-hmac-v1` 格式在生成接入信息后展示。密钥只在创建时返回，数据库加密保存，撤销会清除密钥。

重复事件按持久标识去重。乱序事件是核对外部当前状态的线索，不是覆盖当前目标或升级权限的命令。外部写入缺少可靠回执时进入待核对，不能承诺不可验证副作用恰好执行一次。

## 实际远端验收

本机自动测试完成后，仍须在目标主机记录以下结果：

1. 桌面接受一项纯云端任务后关闭本机，远端继续完成；重新登录仍是同一条主对话。
2. 两客户端接管竞争、登录/MFA、主动交还、浏览器重建及目标网站 HTTPS 流程。
3. 主机重启/断网恢复、真实模型长任务、实际 GitHub 重送及事件乱序。
4. 将一致卷备份恢复到另一主机，确认默认不执行旧安排，再明确切换。
5. 若提供公开多租户服务，完成独立隔离与资源压力验收。

本次尚未提供云主机、域名或可用远端连接，以上项目没有标记为通过。
