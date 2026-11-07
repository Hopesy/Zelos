# Sandbox：执行环境、隔离与部署

服务和工具容器统一使用 `zelos-app`，通过入口与运行权限区分角色。默认采用 `core`：提供 Node.js、Bash、Git 和文件搜索。Python、CAD、PDF、Office 和浏览器由调用方配置的执行环境、独立插件或外部服务提供。构建和验证见 [镜像配置](container-profiles.md)。

更新：2026-10-14。本文是沙箱相关内容的独立副本，汇集现有运行和部署说明；新增本文不修改其他文档。当前运行说明见 [operations.md](operations.md)，部署命令源见 [deploy/README.md](../../deploy/README.md)。

## 1. 沙箱负责什么

Zelos 服务负责账号、模型会话、任务调度、权限、文件登记与事件；沙箱负责需要执行环境的代码、浏览器、文档转换、工作空间和相关工具进程。服务 API 可以正常连接，而执行镜像、Docker 或特定工具依赖仍未就绪。

执行位置取决于任务：连接云端服务时，云端工具依赖远端环境；本机目录任务依赖已授权的桌面执行设备。修复环境前先确认实际执行端。关闭桌面不影响已经在独立云端服务运行的任务；内置服务随本机应用和电脑运行。

多 Agent 的模型并发和沙箱容量分别控制。增加 Agent 数量不能自动增加容器容量；排队等待资源不等于识别失败。主子 Agent 的目录与输入边界见 [多 Agent 机制](multi-agent.md)。

## 2. 执行模式

| 模式 | 配置与职责 | 应用的 Docker 权限 |
| --- | --- | --- |
| 原有 Docker 路径 | 不设置 broker socket，按现有执行实现运行 | 仍需要 |
| 临时执行 broker | 配置 `ZELOS_SANDBOX_BROKER_SOCKET` 和 `ZELOS_SANDBOX_BROKER_TOKEN`，临时 `SandboxService.run` 交给独立服务 | 持久工作空间等仍走原路径，不能直接移除 |
| 完整 broker | 再设置 `ZELOS_SANDBOX_BROKER_MODE=all`，工作空间、扩展安装/运行、stdio MCP、持久浏览器和 Pi 文件搜索进入独立服务 | 配合 isolated Compose 移除 |

显式启用 broker 后，连接失败或能力不足会报错，不自动切回另一条执行路径，不重放状态不明的命令。只写环境变量不会自动创建独立服务，也不会自动去掉应用的 Docker socket。

## 3. 容器与网络边界

动态任务容器使用固定 UID/GID 1000、只读根文件系统、移除 capabilities、禁止提权、独立 IPC、禁直接联网，以及 CPU、内存、swap、进程数量限制。输入挂载只读；用户选择完全权限不会取消这些容器参数。

扩展安装禁用 npm 生命周期脚本，只写当前包 revision。npm/Git 经临时私有代理管道访问通过校验的公开 HTTP(S) 目标，并固定实际 IP；回环、内网、链路本地和元数据地址不默认放行。安装器不继承账号模型密钥或设备令牌。

MCP、浏览器和扩展使用各自执行入口及运行时策略。资源容量和传输大小限制不等于模型累计 token 或轮数预算。完整权限 Shell 与本机进程的可见范围也不能仅凭应用中的目录分离推断，应用授权和操作系统隔离需要分别理解。

## 4. broker 认证与回收

服务入口为 `node apps/server/dist/sandbox-broker.mjs`；应用镜像内为 `node dist/sandbox-broker.mjs`。正式部署使用私有 Unix socket 和至少 32 字符的独立随机令牌，不提供公共 TCP 或通用 Docker API 转发。

建议 socket 目录权限 0700、socket 权限 0600，由服务 UID 拥有；应用与执行服务共用 UID，应用侧 IPC 挂载只读。Windows 命名管道用于测试，生产说明面向 Linux。`ZELOS_SANDBOX_BROKER_CAPACITY` 默认 2，表示执行资源容量。

临时任务使用独立容器与 tmpfs，不挂载账号数据库或密钥。取消、断线触发回收，返回结果必须包含回收确认；未确认回收时明确报错。启动清理只作用于本服务自己的命名空间。

## 5. 持久数据卷与文件隔离

完整模式要求 `ZELOS_EXECUTION_DATA_VOLUME` 指向已有的普通 local named volume，不接受宿主路径或 driver options。`ZELOS_EXECUTION_DATA_ROOT` 与应用 `DATA_DIR` 必须经探针确认属于同一业务卷，并取得独占租约。

任务只挂载所需子目录，客户端不能任意指定镜像、挂载、环境或 Docker 参数。只有可信卷探针短暂只读挂载根目录；任务容器不能看到数据库、模型密钥或 Docker socket。

不能单靠 `volume-subpath` 防止链接越界。服务逐层拒绝符号链接，在 Docker 固定挂载期间冻结可能修改挂载路径的已登记容器，使用 `volume-nocopy`，失败时停止接收新执行。宿主文件访问通过目录描述符和 `O_NOFOLLOW` 拒绝链接与特殊文件；Pi 的 rg/fd 在只读工作目录容器中执行。

上述措施不隔离应用自身解析器的漏洞，磁盘/inode 硬配额也仍有未完成部分，见本文第 8 节。

## 6. 生产部署顺序

生产主机使用专用 Linux 用户、rootless Docker、gVisor `runsc`、cgroup v2 和 systemd controller delegation。正式 Compose 默认 `runsc`，未安装或未注册时失败，不自动降级为普通容器。Compose 与执行服务必须使用同一个 Docker daemon。

完整隔离使用 Docker Compose 2.24.4 或更新版本，将 `deploy/compose.cloud.isolated.yml` 叠加到 `deploy/compose.cloud.yml`。叠加文件通过 `!override` 替换应用挂载、通过 `!reset` 移除 socket 补充组。

部署步骤：

1. 准备固定摘要的统一 Zelos 镜像、数据库、域名与受限环境文件；保留 `ENCRYPTION_KEY`。
2. 设置独立 `ZELOS_SANDBOX_BROKER_TOKEN`，核对 `ZELOS_EXECUTION_DATA_VOLUME` 的真实卷名。全新环境可创建新卷；已有部署不能用空卷替代业务卷。
3. 使用 `cloud-preflight --isolated --host` 检查实际合并配置和主机。检查应用无 Docker socket、IPC 只读、无额外补充组，以及 broker 的运行时、数据卷和能力。
4. 如果迁移已有部署，先停止派发，等待任务结束，停止 app 及旧任务、插件、MCP、浏览器容器，保留备份。
5. 执行 `execution-init`、只读 `execution-audit`，先启动 execution，再启动 app/edge。

以下 Linux 命令从仓库或部署包根目录执行，配置路径和 UID 需替换为实际值；沿用原 `COMPOSE_PROJECT_NAME`，`--project-directory .` 保持项目目录与相对挂载位置：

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

`execution-init` 只设置业务卷和 IPC 卷根目录的 UID/GID 与权限，不递归改写已有文件。`execution-audit` 拒绝符号链接、硬链接和特殊文件，不自动删除或修复数据，必须在写入者停止后执行。

完整模式升级继续保留两份 Compose 文件和 isolated 预检。回退前先停止派发、等待任务结束，停止 app/execution 后恢复原配置；保留业务卷，不自动重放失败或不确定操作。完整操作见 [独立执行服务](../../deploy/README.md#启用独立执行服务)。

## 7. “服务已连接，工具环境未就绪”排查

| 现象 | 核对与处理 |
| --- | --- |
| 聊天和文件读写正常，代码/预览/转换不可用 | API 与执行环境是不同能力；核对实际执行端 Docker、runtime 镜像与源码指纹 |
| 源码开发缺镜像或镜像过期 | 在执行主机运行 `pnpm run sandbox:build`，或启动时使用 `pnpm run launch --desktop --build-runtime`；复用已有后端不会自动构建镜像 |
| 安装版内置服务拉取失败 | 核对本机 Docker、网络和随包 release manifest；按固定摘要拉取，不回退源码编译 |
| 云端连接正常但工具失败 | 在远端服务器检查；本机准备 Docker 不会修复远端环境 |
| 本机目录任务不可执行 | 检查桌面设备在线与目录授权，不自动换到云端执行 |
| broker 无法连接 | 核对 socket 路径、令牌、权限、mode、容量与服务健康，不通过自动回退掩盖失败 |
| 完整模式卷校验失败 | 核对实际业务卷、根路径与 Docker daemon；停止旧写入者后审计，不创建空卷替换 |
| PDF/CAD/Office 单项失败 | 在对应执行环境验证 MCP 固定版本、CAD converter、Python/Poppler/字体和 Office 引擎，不能只看 API 健康 |

文件工具、模型、设备和执行容器各有自己的可用状态；“测试连接成功”不能替代一次实际工具执行。

## 8. 验证记录与剩余工作

已有历史验证包含普通 Docker 下的 PDF/CAD/Office/浏览器、移除应用 Docker socket 后的执行、PostgreSQL 持久化和备份恢复。部分 Windows Office 测试因缺引擎未执行。这些不等于真实 rootless/gVisor 生产主机或公开多租户环境已验收。

后续工作继续以 [TODO.md](../exec-plans/README.md) 的 OPS-01～OPS-03 为准：真实 Linux rootless/gVisor 与完整 broker 验收、恶意任务专项、宿主解析器隔离、磁盘/inode 硬配额、第二台主机恢复和回退、长期负载与断线场景。

定向验证入口有 `pnpm run test:sandbox-broker`、`pnpm run test:managed-execution`、`pnpm run test:release-images`、`pnpm run test:production`，使用前核对脚本参数及测试资源。本次仅新增文档，没有运行上述命令或部署服务。

## 9. 代码入口

| 入口 | 作用 |
| --- | --- |
| [sandbox.ts](../../apps/server/src/sandbox.ts) / [sandbox-policy.mjs](../../apps/server/src/sandbox-policy.mjs) | 沙箱入口与容器策略 |
| [sandbox-broker.mjs](../../apps/server/src/sandbox-broker.mjs) / [客户端](../../apps/server/src/sandbox-broker-client.mjs) | 私有执行服务与调用协议 |
| [managed-execution.mjs](../../apps/server/src/managed-execution.mjs) | 完整模式执行管理 |
| [deploy/compose.cloud.isolated.yml](../../deploy/compose.cloud.isolated.yml) | 应用与执行服务的隔离部署 |
| [cloud-preflight.mjs](../../scripts/cloud-preflight.mjs) | 配置与主机预检 |
| [deploy/Dockerfile](../../deploy/Dockerfile) | 统一服务/执行镜像构建；runtime 源码仍位于 packages/execution-runtime |
