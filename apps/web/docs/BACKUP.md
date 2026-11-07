# 加密备份与恢复

更新：2026-09-26。这是部署管理员的离线操作，覆盖整个实例。设置页的账号 JSON 导出仍只用于个人记录查看，不包含凭据、文件二进制，也不能用来恢复整个实例。

## 备份内容和恢复行为

归档包含账号、团队、项目、任务与消息、事件、定时任务、通知与已读状态、技能、长期记忆与待审建议、服务配置、用量和操作记录；同时保存上传文件、成果、Pi 会话、工作目录、生成回执，以及解密模型凭据所需的实例密钥。使用 scrypt 派生密钥和 AES-256-GCM 加密认证，每个文件另有 SHA-256 校验。

恢复只接受空目录和空数据库，不覆盖现有实例。会重映射文件与任务会话路径；登录会话不恢复，所有用户重新登录。定时任务全部暂停，排队和执行中的任务/作业变为中断状态，由使用者检查后再继续。已经完成的记录、文件与记忆保留。

默认要求数据库结构匹配。本版另外接受上一版完整备份：当归档仅缺少 `notifications` 表和定时任务的 `last_error`、`last_attempt` 两个字段时，恢复过程补空通知表与空字段后校验。除此之外的未知表结构仍明确拒绝，不丢弃未知数据。这是已测试的特定迁移，不代表任意版本兼容。

归档不包含 Docker 镜像、部署 `.env`、数据库连接地址、域名、证书或仅通过环境变量配置的默认模型。部署配置需另行管理。当前采用内存打包，限制为 100,000 条数据库记录、10,000 个文件、128 MB 原始文件、256 MB 解压后的归档内容；超过限制会明确拒绝，应改用数据库原生备份和文件卷快照。

## 本地操作

先构建 `pnpm run build`，停止 `pnpm run dev` / `pnpm start` 对应的 Zelos 进程。数据库服务本身应保持运行。应用和备份命令使用同一目录锁，标准 PostgreSQL 还持有实例互斥锁；应用仍运行时备份会拒绝执行。异常强制退出后可能需要等待 30 秒释放过期目录锁。

备份 CLI **不会自动加载 `.env`**。显式传入源实例的 `DATA_DIR`、`DATABASE_URL`；如果源实例用环境变量 `ENCRYPTION_KEY`，必须传入同一个值。使用开发目录 `.encryption-key` 的实例无需设置这个变量。所有路径建议使用绝对路径。

在项目根目录，用 PowerShell 设置口令和默认开发实例的目录：

```powershell
$env:DATA_DIR = (Resolve-Path .\server\data).Path
# 标准 PostgreSQL 在这里填对应连接地址；本地 SQLite 与旧 PGlite 留空 DATABASE_URL。
Remove-Item Env:DATABASE_URL -ErrorAction SilentlyContinue
$backupSecret = Read-Host '输入独立的备份口令（至少 16 字符）' -AsSecureString
$env:ZELOS_BACKUP_PASSPHRASE = [System.Net.NetworkCredential]::new('', $backupSecret).Password
pnpm run backup create C:\ZelosBackups\zelos-2026-09-26.zelos
pnpm run backup verify C:\ZelosBackups\zelos-2026-09-26.zelos
```

备份文件必须放在数据目录之外；同名文件存在时拒绝覆盖。`verify` 不连接数据库，验证成功只输出日期、文件和账号数量，不打印密钥。

恢复到另一个新的开发目录：

```powershell
$env:DATA_DIR = 'C:\ZelosRestore\data'
# 新开发目录使用归档内的实例密钥；不要继承另一实例的密钥或数据库地址。
Remove-Item Env:DATABASE_URL -ErrorAction SilentlyContinue
Remove-Item Env:ENCRYPTION_KEY -ErrorAction SilentlyContinue
pnpm run backup restore C:\ZelosBackups\zelos-2026-09-26.zelos
Remove-Item Env:ZELOS_BACKUP_PASSPHRASE
```

随后将应用启动配置指向恢复目录，使用原账号密码登录并检查项目、文件、模型连接与定时任务，再逐项启用计划。标准 PostgreSQL 的恢复同样设置 `DATA_DIR`，并将 `DATABASE_URL` 指向管理员事先创建的全新空数据库。环境中的 `ENCRYPTION_KEY` 如已设置，必须与备份相同；否则拒绝恢复。原环境保留，直到新实例验收完成。

需要由文件加载配置时，可显式运行 `node --env-file=source.backup.env apps/server/dist/backup-cli.js create <绝对归档路径>`。进程环境变量优先于配置文件，避免在同一终端遗留旧实例的变量。配置文件与归档应放在版本库之外。

## Compose 环境

应用镜像已包含相同 CLI，不需要另一个常驻后端。先准备宿主机备份目录，并授予容器 UID 1000 写权限；设置 `ZELOS_BACKUP_PASSPHRASE` 后，在维护窗口执行：

以下命令从仓库根目录执行，使用 `deploy/compose.yaml`；`--project-directory .` 保持根目录环境文件及原项目名称。配置文件需包含 `DOCKER_SOCKET` 与容器内的 `DOCKER_GID`，当前 Docker 客户端须连接同一个专用 daemon。云端部署使用相同的备份 CLI，但所有 Compose 命令需携带原部署的 `--env-file`、`-f deploy/compose.cloud.yml` 和项目名称。

```sh
docker compose --project-directory . -f deploy/compose.yaml stop app
docker compose --project-directory . -f deploy/compose.yaml run --rm --no-deps -e ZELOS_BACKUP_PASSPHRASE -v /srv/zelos-backups:/backup app node dist/backup-cli.js create /backup/zelos-2026-09-26.zelos
docker compose --project-directory . -f deploy/compose.yaml run --rm --no-deps -e ZELOS_BACKUP_PASSPHRASE -v /srv/zelos-backups:/backup:ro app node dist/backup-cli.js verify /backup/zelos-2026-09-26.zelos
docker compose --project-directory . -f deploy/compose.yaml start app
```

恢复应使用一个新的 Compose 项目名称、全新的数据库与数据卷。例如先为 `zelos-restore` 准备独立环境文件，保留原 `ENCRYPTION_KEY`，修改数据库密码和预期域名，并配置目标 daemon 的 `DOCKER_SOCKET`、`DOCKER_GID` 与 `SANDBOX_IMAGE`；仅启动该项目的 `db`，再通过一次性 app 容器运行 `restore`，成功后启动 app。不要在原项目数据卷上执行恢复。验证期间原 app 应保持停止，避免绑定相同端口；本地隔离验收脚本使用随机端口验证此流程。

```sh
docker compose --project-directory . -f deploy/compose.yaml -p zelos-restore --env-file /srv/zelos-restore.env up -d db
docker compose --project-directory . -f deploy/compose.yaml -p zelos-restore --env-file /srv/zelos-restore.env run --rm --no-deps -e ZELOS_BACKUP_PASSPHRASE -v /srv/zelos-backups:/backup:ro app node dist/backup-cli.js restore /backup/zelos-2026-09-26.zelos
docker compose --project-directory . -f deploy/compose.yaml -p zelos-restore --env-file /srv/zelos-restore.env up -d app
```

恢复出错不会覆盖旧环境，可能在新的目标目录留下已校验的文件；记录错误并换一个空目录/空卷重试，不要直接覆盖或清除原实例。口令不保存在归档内，丢失后无法解密；将口令与归档分开保管。

## 已验证范围

`test/workflow.test.mjs` 验证本地数据库离线恢复、上一版结构迁移、文件和凭据解密、任务/定时器暂停、旧会话失效、错误口令、归档篡改、越界路径、文件哈希损坏和禁止覆盖。

`pnpm run test:production` 使用一次性 Docker 网络、三个独立数据卷和 PostgreSQL 17，实际运行镜像内的 `create / verify / restore`，启动恢复后的实例并检查账号、项目、中文 PDF 和作业。真实云部署、证书、远程备份存储与灾难切换仍需在选定环境验收。

2026-09-27：归档同时保存 Agent 执行状态、模型能力设置、恢复码哈希及正文索引。旧版归档仅允许白名单内的新增字段缺失，恢复时补默认值；列比较不依赖 PostgreSQL 物理追加顺序。恢复码属于账号凭据，应与加密归档一样保护。

本机多 CLI 会话的完整备份使用 `zelos storage backup --destination <新目录>`，保留配置、全部会话、SQLite 状态库与成果文件。SQLite v3、旧数据迁移和自动清理规则见[存储合同](../../../docs/design/storage-layout.md)。
