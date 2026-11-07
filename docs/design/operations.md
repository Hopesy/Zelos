# 运行、部署与发布

服务端统一交付 `zelos-app`，A2A 与 Web/API 共用完整 Agent 引擎，隔离工具容器也复用此镜像。默认 core 提供 Node.js、Shell、Git、文件和 MCP 能力；CAD/PDF/Office/OCR/Python/浏览器通过独立插件或项目配置的服务接入。构建和验证见 [容器镜像与工具环境](container-profiles.md)。

更新：2026-10-14。面向当前源码和部署配置；历史构建/镜像验证不代表已经更新运行中的服务。资源发现细则见 [资源与工具](resources.md)，未完成部署验收见 [TODO](../exec-plans/README.md)。

## 1. 启动方式与目录

需要 Node.js 24+。源码可通过 `start.cmd` / `pnpm run launch` 启动，桌面入口 `pnpm run desktop:dev`；`pnpm run dev` 只启动前后端，开发端口为 API 3100 / Vite 5173。`pnpm run build` 后 `pnpm start` 由一个后端提供网页和 API。依赖准备使用根目录 `pnpm install --frozen-lockfile`。

桌面有两种模式：连接云端时服务与执行环境由远端管理，关闭桌面不停止云端任务；内置模式在 PC 运行同一后端，电脑关机后任务不能继续。两种模式的账号、任务和数据互相独立，切换服务不自动迁移。安装版内置服务使用随机回环端口。

默认配置目录 `~/.zelos`，Windows 为 `%USERPROFILE%\.zelos`。`ZELOS_HOME` 可指定独立环境，优先于兼容的 `ZELOS_USER_DATA`；显式隔离目录不导入其他用户数据。

| 位置 | 内容与生效方式 |
| --- | --- |
| `settings.json` | desktop 窗口/服务地址、server 非敏感启动参数、个人资源路径；启动参数重启生效，资源按会话刷新 |
| `.env` | 部署参数和模型启动默认值，重启生效 |
| `AGENTS.md`、`skills/`、`mcp.json` | 本机用户规则/资源；托管生产不注入宿主个人规则 |
| `models.json`、`state/auth/` | 模型供应商配置、加密凭据及登录状态 |
| `projects/`、`objects/`、`state/state.sqlite` | 会话文件、内容对象、本机共享状态库 |
| `state/devices/`、`state/executors/` | 当前电脑连接、目录授权、执行回执与快照 |
| `cache/tools/libreoffice/` | 按需安装的本机文档引擎 |
| `cache/`、`logs/`、`state/backups/` | 可重建缓存、日志、配置备份 |

默认 Electron 登录存储沿用 `%APPDATA%\Zelos`；显式 ZELOS_HOME 新测试环境使用 `<home>/cache/desktop`，兼容旧测试目录约定。启动器日志在 `~/.zelos/logs/launch-*.log`。页面开发修改自动更新，后端和 Electron 主进程改动需要重新加载对应进程；安装包需要重新构建。

## 2. 配置优先级与迁移

已有 `.zelos` 使用 `pnpm run storage:migrate --dry-run` 预检，再执行 `pnpm run storage:migrate`。CLI、桌面和云端 v2 路径与备份恢复步骤见 [统一存储布局](storage-layout.md)。以下旧来源自动导入仅用于兼容早期安装。

服务启动配置：进程环境变量 → `~/.zelos/.env` → settings.json.server → 默认值。`DOTENV_CONFIG_PATH` 可显式选择环境文件；ZELOS_HOME 仅从启动环境读取，不能由环境文件改变自身位置。配置文件中的相对 dataDir/DATA_DIR 相对该配置目录，显式进程 DATA_DIR 保持部署语义。

账号保存的模型配置优先于环境默认值。账号密钥加密保存；本机目录不替代账号服务。同一服务的同一账号可跨客户端访问会话，独立本机服务之间没有自动云同步。

首次迁移先关闭旧服务：复制旧 apps/server/.env、桌面/执行器/文档引擎配置，保留原文件。数据候选为旧 apps/server/data 与 `%APPDATA%/Zelos/data`，唯一来源才自动复制；多份数据时使用 `ZELOS_MIGRATE_FROM` 明确来源，不合并数据库。迁移使用源锁、暂存和原子切换，启动后更新文件/会话路径并记录 migration.json，已有目标数据不覆盖。测试环境迁移需同时显式设置 ZELOS_HOME 与 ZELOS_MIGRATE_FROM。

本机回环端口改变时只在同一账号、同一电脑和仍有效授权下复用目录绑定；远程服务、不同账号或撤销授权不自动恢复。

## 3. 服务连接成功但工具未就绪

服务连接、模型连接、本机设备连接和云端执行镜像是不同能力。HTTP/API 可用并不证明 Docker、运行镜像、MCP 或文档引擎已就绪。

| 情况 | 检查与处理 |
| --- | --- |
| 普通聊天/文件读写可用，代码/预览/转换不可用 | 检查实际执行端的 Docker、runtime 镜像及源码指纹；连接云端时在服务器修复，不在桌面重复准备 |
| 源码启动提示镜像缺失或过期 | 显式运行 `pnpm run sandbox:build`，或 `pnpm run launch --desktop --build-runtime`；也可使用匹配的 ZELOS_RELEASE_MANIFEST |
| 安装版内置服务准备镜像失败 | 检查本机 Docker 与镜像下载；随包清单按固定摘要拉取，不回退源码编译 |
| 本机工具环境未就绪 | 打开桌面，核对执行设备在线和文件夹授权；不会悄悄改到云端执行 |
| PDF/CAD 或 Office 工具不可用 | 在实际设备验证固定版本 MCP、CAD converter、Python/Poppler/字体及 Office 引擎；运行 Skill doctor 和样本渲染 |
| broker 模式不可用 | 核对 socket、独立令牌、模式及卷身份；显式配置后连接失败不回退旧路径，不重放命令 |

源码启动器复用已有后端时不自动构建镜像；指纹不匹配的旧镜像不能执行新代码。Windows 可后台启动已有 Docker Desktop，Zelos 退出不会关闭 Docker。具体文档/CAD 依赖见 [资源与工具](resources.md)。

## 4. 生产部署与备份

生产采用单个 app 副本、PostgreSQL、HTTPS。`deploy/compose.yaml` 支持源码构建，`deploy/compose.cloud.yml` 使用固定摘要镜像并提供 Caddy；详细命令和环境模板见 [云端部署](../../deploy/README.md)。保留 ENCRYPTION_KEY，不在升级时重新生成；模型凭据、数据库和文件必须一起备份。更改 DATABASE_URL 不会自动迁移 PGlite 数据。

部署命令统一从仓库或部署包根目录执行，并携带 `--project-directory .`。源码仓库可使用 `pnpm run deploy:source <Compose 参数>`，云端对应 `deploy:cloud` / `deploy:isolated` 入口。已有部署沿用原 `COMPOSE_PROJECT_NAME` 或 `-p` 值，保持数据卷与证书卷的名称。

生产执行主机需要专用 rootless Docker、gVisor runsc、cgroup v2 和 systemd controller delegation。正式 Compose 默认 runsc，缺失时报错，不回退普通容器。HTTPS origin/代理配置须支持长连接与 SSE，不能缓冲任务事件。独立云主机和关闭本机后的验收仍需真实环境执行。

离线备份通过 `pnpm run backup create|verify|restore <归档路径>`，先停止应用并显式确认运行环境。完整过程和容量限制见 [备份与恢复](../../apps/web/docs/BACKUP.md)。备份包含数据库、文件、会话、协作消息、任务回执和模型凭据；恢复到新环境暂停安排/未完成工作，撤销 A2A 服务凭证。平台相关插件依赖需重新安装，不能仅凭恢复记录自动执行。

协调任务运行中断保留现场，不自动重放未知副作用。常驻助手恢复另有可恢复条件核对，不能泛化为所有任务一律自动继续。回退使用上一版清单与备份；不兼容数据结构不能让旧代码直接写入新数据库。

## 5. 执行隔离与可选 broker

所有动态任务容器使用固定 UID/GID 1000、只读根文件系统、移除 capabilities、禁止提权、独立 IPC、禁直接联网及 CPU/内存/swap/进程限制；用户完全权限不改变容器参数。input 只读。任务授权与容器边界不等于已通过公开多租户强沙箱验收。

扩展安装禁 npm 生命周期脚本，只写当前包 revision。npm/Git 通过临时私有代理管道访问校验过的公开 HTTP(S) 目标，固定实际 IP；回环、内网、链路本地和元数据地址不默认放行。安装器不继承账号模型密钥或设备令牌。MCP/浏览器/扩展共享运行时策略，大附件传输限制只约束资源，不属于模型轮次预算。

| 模式 | 行为 |
| --- | --- |
| 无 broker socket | 使用现有 Docker 路径，默认不切换 |
| 配置 `ZELOS_SANDBOX_BROKER_SOCKET` 和 TOKEN | 临时 `SandboxService.run` 进入独立执行服务；持久工作空间等仍走原路径，不能据此移除 app 的 Docker 权限 |
| 再设 `ZELOS_SANDBOX_BROKER_MODE=all` | 工作空间、扩展安装/运行、stdio MCP、持久浏览器及 Pi 文件搜索进入独立服务；缺能力明确失败 |

broker 入口 `node apps/server/dist/sandbox-broker.mjs`（应用镜像内 `node dist/sandbox-broker.mjs`），通过私有 Unix socket 与至少 32 字符独立随机令牌认证，无公共 TCP/Docker API 转发。建议目录 0700、socket 0600，由服务 UID 拥有；应用与服务共用 UID，IPC 可对应用只读。Windows 命名管道仅用于测试，正式入口为 Linux。可选 `ZELOS_SANDBOX_BROKER_CAPACITY` 默认 2，属于资源容量。

临时任务独立容器/tmpfs，不挂载账号数据或密钥；取消、断线触发回收。结果必须带回收确认，没有确认就报错，不能自动切回另一执行路径或重放。启动清理仅作用于自己的命名空间。

完整模式固定 `ZELOS_EXECUTION_DATA_VOLUME` 为已有普通 named volume，不接受宿主路径或 driver options；`ZELOS_EXECUTION_DATA_ROOT` 与应用 DATA_DIR 必须经探针确认同卷，取得独占租约。任务只挂所需子目录，客户端不能自定镜像、挂载、环境、Docker 参数。仅可信卷探针短暂只读挂根；任务看不到数据库、模型密钥或 Docker socket。

不能单靠 volume-subpath 防链接越界。服务逐层拒绝符号链接，冻结可能修改挂载路径的已登记容器直到 Docker 固定挂载，使用 volume-nocopy，失败时停止接收新执行。宿主工作文件通过目录描述符/O_NOFOLLOW 拒绝链接与特殊文件；Pi rg/fd 在只读工作目录容器执行。描述符保护不隔离应用自身解析器漏洞。

完整部署必须叠加 `deploy/compose.cloud.isolated.yml`，具体初始化、迁移、审计、预检与回退见 [独立执行服务](../../deploy/README.md#启用独立执行服务)。`cloud-preflight --isolated --host` 检查实际合并配置：app 无 Docker socket、IPC 只读、无额外补充组；broker 有正确 runtime/卷和私有健康检查。仅写环境变量不会自动建立服务。先停旧写入者，再只读 execution-audit；不自动修复或删除数据。回退先停派发并等任务结束。

## 6. 版本打包与发布

`.github/workflows/release.yml` 由 v* 标签触发：GHCR 保存 Linux amd64 统一 `zelos-app` 镜像，GitHub Release 保存 Windows x64 安装包、部署 ZIP、release-manifest.json 与 SHA256SUMS。尚无 ARM64、Windows 发布者签名及桌面自动更新。

发布前配置 Actions 的 packages/contents 写权限；匿名拉取需要将 GHCR 包设为 Public，仓库公开不自动代表镜像公开。私有部署使用 Docker 现有登录，应用不保存仓库密码。保护标签，固定版本不可覆盖。

```sh
pnpm run release:version 0.2.0
pnpm run test:release
git add <本次准备发布的文件>
git commit -m "Release 0.2.0"
git push
git tag v0.2.0
git push origin v0.2.0
```

这些是发布者显式操作说明，不代表本轮执行。版本命令同步根/server/web/sandbox 与锁文件；CI 核对标签、提交、Pi 版本。构建统一镜像，验证服务与执行角色、PostgreSQL/持久化/备份，生成发布清单；app/runtime 两个兼容字段写入相同摘要，基础设施保留各自摘要，再打包并验证 Windows。全部成功才公开 Release；失败候选镜像不是正式版本，预发布不替代 latest。

桌面携带 Node、rg/fd、PDF/DWG MCP、Windows CAD converter；CAD 使用不要求用户装 .NET SDK，技能 Python 和 Office 引擎仍按对应流程准备。使用者拉取成品 runtime，不在识别中 npx 下载。

```sh
export DOCKER_HOST=unix:///run/user/1000/docker.sock
node scripts/pull-release.mjs release-manifest.json --env /secure/zelos/cloud.env
node scripts/cloud-preflight.mjs /secure/zelos/cloud.env --host
# 先备份、确认运行任务和维护窗口，再切换基础模式服务。
docker compose --project-directory . --env-file /secure/zelos/cloud.env -f deploy/compose.cloud.yml up -d
```

pull-release 只拉取/核对镜像并更新四个镜像地址，不启动服务、不改密钥或业务数据。完整隔离模式升级时保留 isolated 叠加文件与预检，不能用基础命令覆盖。清单里的 @sha256 是部署依据。

## 7. 验证口径和剩余边界

常用定向入口：`pnpm run test:release`、`test:release-images`、`test:sandbox-broker`、`test:managed-execution`、`test:production`。运行镜像检查使用测试镜像和临时资源；详见脚本参数，不能当作真实 gVisor 主机验收。

既有历史记录包含 Windows 安装包、普通 Docker 的 PDF/CAD/Office/浏览器、无 Docker socket 的应用容器、PostgreSQL 持久化与备份恢复验证。部分 Windows Office 测试曾因缺引擎未执行。2026-10-13 多 Agent 仅做受控模型与定向程序验证。本次文档整理不重新运行这些测试，也不声明远程已发布。

尚待正式环境完成：rootless/gVisor 兼容与恶意任务验收、宿主解析器隔离、工作空间/日志/下载的磁盘和 inode 硬配额、第二台主机恢复与回退、正式站点登录/MFA、事件回调及长连接/长期负载。这些保留在 TODO OPS-01–OPS-03，不能由一般功能测试替代。

参考：[gVisor](https://gvisor.dev/docs/architecture_guide/intro/)、[rootless 资源限制](https://docs.docker.com/engine/security/rootless/tips/)、[GHCR 权限](https://docs.github.com/en/packages/working-with-a-github-packages-registry/working-with-the-container-registry)。
