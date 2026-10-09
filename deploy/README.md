# 云端助手部署与恢复

本目录用于部署独立 Linux 服务。桌面开发启动器仍在本机运行后端，不能用于“关闭电脑后继续工作”的验收。应用维持 **一个 app 写入进程**，不要增加 Compose 的 app 副本数。

## 发布材料

- `compose.cloud.yml`：单 app、PostgreSQL 17、Caddy HTTPS；数据和浏览器 profile 使用持久卷。
- `deploy/cloud.env.example`：环境配置模板，复制到仓库之外的受限文件。不要提交实际密钥。
- `scripts/cloud-preflight.mjs`：只读检查，默认校验配置；`--host` 另外检查当前 Docker 端点、rootless、cgroup 和镜像存在性。
- `Dockerfile` / `sandbox/Dockerfile`：应用镜像与执行镜像。发布后记录 registry 的不可变 `@sha256:` 摘要，不能填写开发标签。
- `scripts/verify-production.mjs`：在隔离的本机 Docker 资源中验证生产镜像、数据库、工作目录和备份恢复。它不部署实际云主机。

本次本地镜像标签是 `zelos-app:assistant-20261009` 和 `zelos-runtime:0.1.0`，不是已上传到镜像仓库的发布版本。Git push 不会自动执行本目录的部署。

## 主机准备

使用专用 Linux 用户及其 rootless Docker daemon。Compose 和应用启动的执行容器必须使用同一个 daemon，否则无法正确定位数据卷。不要复用存放其他业务的 Docker socket。

rootless Docker 应通过用户级 systemd 服务开机启动，并启用 linger；资源配额需要 cgroup v2、systemd 及对应 controller delegation。80/443 的绑定还需要按主机策略配置 privileged-port 支持。具体设置遵循 [Docker rootless 文档](https://docs.docker.com/engine/security/rootless/tips/)；发行版差异见 [故障排查](https://docs.docker.com/engine/security/rootless/troubleshoot/)。

`DOCKER_SOCKET` 填主机 `/run/user/<uid>/docker.sock`。`DOCKER_GID` 是 socket **在 rootless 容器内映射后的组 ID**，通常为 `0`，不是主机用户的数值 GID。部署前检查容器内能够以应用用户访问 socket。不得通过 `chmod 666` 或特权容器绕过权限问题。

配置域名解析及 80/443 入口，数据库和 app 端口保持内部网络。Caddy 设置 `flush_interval -1` 用于及时转发 SSE，参照 [Caddy reverse_proxy](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy)。公开多租户发布还需要独立 VM/microVM 或等效隔离验证；本次容器测试不能替代这项验收。

## 配置与启动

1. 构建、验证、推送应用及 runtime 镜像；在目标 daemon 拉取四个指定摘要的镜像。保存应用版本、runtime 摘要和备份编号。
2. 将模板复制为仓库外的 `cloud.env`，权限设为仅部署用户可读。数据库密码使用至少 24 位 URL-safe 随机字符串，`ENCRYPTION_KEY` 使用随机 32 字节的 Base64。保存加密密钥到独立的受控备份位置。
3. 在仓库根目录执行以下命令。示例路径须替换为真实配置位置，当前 Docker client 必须指向该配置的专用 rootless socket。

```sh
node scripts/cloud-preflight.mjs /secure/zelos/cloud.env --host
docker compose --env-file /secure/zelos/cloud.env -f compose.cloud.yml up -d db
```

4. 在开放 HTTPS 前迁入已授权账号的数据，或在仅部署者可访问的入口完成首个账号创建。`ALLOW_REGISTRATION=false` 会拒绝后续开放注册，但空数据库仍允许初始化第一个账号，不能把空站点先暴露到公网。
5. 迁移确认后启动单个应用与入口：

```sh
docker compose --env-file /secure/zelos/cloud.env -f compose.cloud.yml up -d app edge
docker compose --env-file /secure/zelos/cloud.env -f compose.cloud.yml ps
```

检查 HTTPS、`/api/health`，并在登录后检查 `/api/assistant/health` 的 dispatcher、积压事件和失效租约。HTTP 健康不等于助手调度正常。桌面版通过既有服务连接设置或 `ZELOS_SERVER_URL=https://实际域名` 连接远端；不要用 `scripts/launch.mjs --desktop` 的本机开发服务冒充远端服务。

并发数和环境容量控制同时运行的资源数量。超出容量的工作排队，不按累计 token、模型轮数或任务总时长截断。模型供应商自身的请求限制仍会如实报错。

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
