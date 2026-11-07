# 统一存储布局 v3

桌面端、CLI 和后端共用 `storage-layout.cjs` 定义的目录合同。默认本机根目录是 `~/.zelos`；`ZELOS_HOME` 选择其他本机配置目录。容器使用 `DATA_DIR=/app/data`，持久化到数据卷。`state/layout.json` 记录布局版本和账号模式。

## 目录与数据来源

本机使用一个 AgentHome。云端每个账号的 AgentHome 位于 `/app/data/accounts/<账号 ID>`，内部文件名称相同；数据库连接和服务密钥归部署环境管理。

```text
AgentHome/
  settings.json                  用户设置、桌面连接设置
  models.json                    模型供应商、默认模型、凭据引用
  mcp.json                       连接配置导出及项目资源连接设置
  AGENTS.md                      用户规则（按需创建）
  skills/<名称>/SKILL.md          技能源文件及随包脚本、资料
  plugins/installed.json         账号插件安装清单及启用状态
  plugins/lock.json              插件版本和完整性索引
  plugins/packages/              已准备的执行包
  plugins/legacy/                兼容的个人插件资源
  projects/<项目 ID>/
    project.json                 项目来源、名称和执行方式
    sessions/<任务 ID>/          Pi JSONL、任务和 CLI 会话记录
    workspace/                   服务端项目文件（本机授权项目继续在原目录）
    memory/                      已迁移的项目记忆导出
  objects/                       按 SHA256 保存的附件和工具结果
  state/auth/                    加密凭据、密钥和登录会话
  state/devices/                 本机设备及授权目录配置
  state/executors/               执行回执、项目运行文件和成果快照
  state/cli-sessions/            CLI ID 到项目会话和数据库 schema 的索引
  state/state.sqlite             本机共享 SQLite 状态数据库
  state/maintenance/             自动清理结果与执行时间
  state/checkpoints/             服务端文件检查点
  state/browsers/                浏览器登录与操作状态
  state/connectors/              MCP 运行目录
  state/migrations/              迁移记录
  state/backups/                 配置版本、资源卸载副本和迁移备份
  state/legacy/                  带来源的兼容数据
  cache/                        可重新准备的缓存和工具安装
  logs/                         运行诊断日志
```

云端实例级状态位于 `/app/data/state/`，缓存位于 `/app/data/cache/`。本机的对象库增加逻辑所有者分区，云端对象库位于各自账号目录。检查点、成果快照和会话内的资源快照继续保留授权范围与版本校验。

本地状态统一保存在 `state/state.sqlite`，使用 Node.js 内置 SQLite、WAL 和 FULL 同步写入。桌面服务使用 `public__` 表前缀，各 CLI 会话使用自己的 `cli_<会话 ID>__` 前缀。本机管道服务持有数据库，事务串行提交，并保留调度、恢复与独占会话租约。最后一个连接退出时检查自动清理规则、完成 WAL checkpoint 并关闭存储进程。独立服务首次建立目录默认采用账号分层；桌面与 CLI 使用本机根目录。`ZELOS_STORAGE_SCOPE` 可显式选择模式。云端继续使用 PostgreSQL。

版本 3 沿用 v2 的配置、资源及项目目录。旧版 v2 程序会提示升级版本；新版可读取 v2，并通过显式迁移切换到 SQLite。既有配置与会话正文保持原值。

模型 API Key 和请求头通过 `credentialRef` 读取 `state/auth/credentials.json` 中的加密项。本机凭据密钥在同目录，云端使用部署的 `ENCRYPTION_KEY`。服务中的模型保存操作同步更新配置文件；手动修改已存在的模型参数在下次解析时生效。原生供应商 OAuth 和 MCP 动态连接、插件安装事务及项目记忆仍由状态数据库管理，迁移时生成配置或资源索引；这些导出项的后续全量双向编辑另行实现。

原生技能安装会写入 `skills/`，数据库保存名称、启用状态和内容摘要。任务运行时生成固定版本副本；修改或卸载用户技能保留已有任务副本。插件安装和升级沿用事务入口，`installed.json` 支持调整已有版本的启用状态和资源过滤。

附件和二进制工具结果按内容哈希保存。较大的执行回执与成果快照引用经过哈希校验的 gzip 对象；缺失回执对象会报告错误，已完成操作保持幂等。Pi 原始 JSONL 正文保留原格式。

## v2 目录迁移验收记录（2026-10-29）

- `C:\Users\zhouh\.zelos` 已迁移，31 个桌面任务、11 个 CLI 历史会话及 816 条消息保留。112,749 个原始文件经过复制校验，21 个服务附件重新核对内容哈希，模型配置和解密结果一致。
- 迁移时活动目录从 6.96 GiB 降至 5.34 GiB，节省约 1.62 GiB。迁移前完整副本为 `C:\Users\zhouh\.zelos-backup-2026-10-29T04-09-51-832Z-e34d96fa`；备份占用单独计量。11 个历史 CLI 项目的外部工作目录此前已删除，记录可查询，状态返回 `workspace_available: false`。
- 已安装的桌面与 CLI 位于 `C:\Users\zhouh\AppData\Local\Programs\Zelos`，更新前程序保留在同级 `Zelos-before-storage-20261029`。59,432 个发行文件核对 SHA256；安装版通过独立配置目录启动、账号注册、关闭重启和登录持久化测试，旧 CLI 会话查询通过。
- 容器项目 `zelos-xdterminal-lab` 使用同一 PostgreSQL、文件卷和内部 CA，服务地址为 `https://localhost:8443`。2 个原有历史任务的成果哈希与迁移前一致；新增 A2A 验证任务 `19141e9b-a6ae-4c38-840f-d63a40071287` 完成文件写入、Node 读回和成果下载，重建后再次查询及下载通过。
- 首次迁移包的 SHA256 为 `ccea1882a6c118ac5883303121969aba7582f87994f5e92856a0f1917ce0bf25`，该轮旧发行文件已清理。当前 Windows Docker Desktop 交付采用 `release/zelos-app-offline-<版本>-<容器平台>-<构建时间>.zip`，校验值随同名 `.sha256` 文件交付，安装步骤见 [README](../../README.md)。本机测试服务已关闭；历史部署配置及备份保留在 `.zelos/deployments/` 与 `.zelos/state/backups/deployments/`。
- 复核脚本包括 `scripts/verify-storage-local.mjs`、`scripts/verify-storage-service.mjs`、`scripts/verify-storage-a2a.mjs` 和 `scripts/verify-storage-desktop.mjs`。本轮输出在 `logs/storage-*-20261029.*`，CLI 发行验证在 `release/npm-verification.json`。服务与 A2A 复核使用私有账号文件，报告只记录验证结果与文件摘要。

存储、技能、插件、执行回执、备份恢复和 CLI 安装/卸载回归通过。最终离线包完整复测通过 SHA256、Windows/Linux 初始化、HTTPS、WSS 重连、SSE 分段响应、容器重建后账号/证书/文件保留与损坏包拒绝。并行构建期间曾出现一次执行镜像探测失败，镜像存在，完整复测通过；Docker 探测当前有 3 秒超时。Chromium 网页截图单独回归出现 `UnknownVizError`，保留为待排查项；后续事项见 [TODO](../exec-plans/README.md)。

## 迁移已有本机目录

关闭桌面内置服务和正在运行的 CLI 后，从仓库根目录执行：

```powershell
pnpm --filter @zelos/server build
pnpm run storage:migrate --home C:/Users/zhouh/.zelos --dry-run
pnpm run storage:migrate --home C:/Users/zhouh/.zelos
pnpm run storage:inspect --home C:/Users/zhouh/.zelos
```

发行 CLI 对应命令为 `zelos storage migrate` 和 `zelos storage inspect`。v1 目录先完成 v2 整理，再迁移 SQLite。v2 转 v3 使用独占源锁，复制全目录到同级暂存目录、逐文件核对 SHA256，然后逐个导入 `public` 和各 CLI 范围，目标结构为 61 张表。早期 CLI 范围缺少的 `harness_schema` 版本标记表会自动建立。每张历史表核对行数和规范化行摘要，保留微秒时间戳、JSON、序列进度，验证外键和 SQLite integrity_check。切换后原目录保留为 `.zelos-backup-sqlite-<时间>-<标识>`，报告保存在 `state/migrations/sqlite-v3.json`。

迁移只改写 Pi 会话头中由系统管理的路径；用户消息与工具记录正文保留原文。缺失会话文件、附件哈希冲突或同名资源内容冲突会停止切换，并记录失败位置。重新执行已完成的迁移返回 `current`。

迁移原始备份保留至实际验收后由管理员处理；`state/legacy/` 的来源信息可用于逐项核对。旧离线交付包暂时保留在 `deployments/`，不会当作会话内容导入。

## 升级已有容器数据卷

先保留旧镜像和部署 `.env`，对 PostgreSQL 和数据卷做同一停写窗口内的快照，再使用新离线包：

```powershell
.\deploy.ps1 load
.\deploy.ps1 migrate-storage
.\deploy.ps1 up
.\deploy.ps1 check
```

Linux 使用 `bash deploy.sh` 加相同动作。`migrate-storage` 停止应用，保持数据库就绪，使用新镜像运行一次性迁移容器，挂载同一数据卷。迁移会保留卷内原始文件副本和数据库行导出，路径记录在 `state/migrations/layout-v2.json`。数据库提交标记与文件迁移标记共同支持中断后再次执行；启动器会提示尚未完成的迁移。

源码部署可在停止应用后执行：

```bash
pnpm run deploy:source run --rm --no-deps app node cli-entry.mjs storage migrate --cloud --home /app/data
```

云端现有 v2 目录继续工作；`--cloud` 迁移保留 PostgreSQL，沿用账号目录合同。SQLite 和本节自动清理作用于本地 AgentHome。

## 备份、恢复与清理

本机完整备份：停止所有使用该 AgentHome 的 Zelos 进程，执行 `zelos storage backup --home <运行目录> --destination <全新备份目录>`。命令取得数据库独占锁，复制配置、全部 schema、对象和历史，并校验文件哈希。目标需有足够空间。

同机回滚：停止新版进程，将当前目录改名保留，再将迁移前备份恢复到原路径，使用旧版本应用。完整备份按原绝对路径恢复；跨机器迁移需重新核对本机授权目录和绑定。云端回滚同时恢复迁移前 PostgreSQL、文件卷、部署密钥与旧镜像，随后检查历史任务和成果下载。

原有有容量上限的加密备份支持单服务逻辑导出。包含多个 CLI schema 的本地目录应使用完整备份命令。大型云端使用 PostgreSQL 原生备份和文件卷快照。

`cache/` 下的工具引擎清除后需要重新准备；浏览器状态、密钥、历史回执、成果对象和恢复检查点属于持久数据。当前版本保留这些内容，尚未启用跨表对象回收和按天删除历史。Pi JSONL 图片对象化、统一工具安装注册表与跨表孤立对象回收仍列为后续工作。

## 自动清理

本地 SQLite 存储在最后一个服务或 CLI 连接退出时检查一次，距离上次成功清理满 24 小时后执行。活动任务持续持有连接；自动清理等待所有连接退出。清理报告写入 `state/maintenance/cleanup.json`。检查中出现异常会记入 `logs/database-worker.log`，下次退出时重试。

默认规则：

| 区域 | 到期时间 | 容量目标 |
| --- | --- | --- |
| `cache/previews/`、`cache/office-previews/`、`cache/project-previews/` | 7 天无修改 | 每区域 1024 MiB |
| `logs/` 中 `.log`、轮转日志和 `.jsonl` | 30 天无修改 | 128 MiB |

超过容量目标时，优先清理最旧文件；最近 24 小时产生的内容继续保留。`database-worker.log` 使用中保持原位，下次存储进程启动时超过 16 MiB 会轮转。符号链接与目录链接跳过。

配置、原始会话、项目文件、成果与下载、对象库、检查点、执行回执、浏览器状态、技能、插件、工具安装和全部备份持续保留。历史记录按用户的保留要求长期保存。

在现有 `settings.json` 中合并以下字段即可调整参数，其他设置保持原值：

```json
{
  "storage": {
    "cleanup": {
      "enabled": true,
      "intervalHours": 24,
      "cacheDays": 7,
      "logDays": 30,
      "cacheMaxMiB": 1024,
      "logMaxMiB": 128
    }
  }
}
```

手动清理取得相同的独占锁，先退出使用该目录的本地服务与 CLI：

```powershell
zelos storage gc --dry-run
zelos storage gc
# 仓库入口
pnpm run storage:gc --home C:/Users/zhouh/.zelos --dry-run
pnpm run storage:gc --home C:/Users/zhouh/.zelos
```

`--dry-run` 只返回候选路径、原因和容量。`enabled: false` 关闭自动执行，手动命令仍可使用。

## SQLite 开发与验证

`sqlite-catalog.mjs` 由现有 PostgreSQL 建表迁移生成。变更 `databaseSchema` 后运行 `node scripts/generate-sqlite-catalog.mjs`，服务构建会检查目录结构摘要；已部署 SQLite 的结构升级需添加显式版本迁移。查询编译器保留参数绑定，遇到未支持的语法会报错。云端继续执行原始 PostgreSQL 查询。

`pnpm run test:storage` 覆盖旧目录导入、SQLite 多范围隔离、事务回滚、凭据保留、备份恢复及清理规则。数据库迁移测试包含微秒时间戳和删除后有间隔的序列，逐表摘要记录便于复核。历史文件的 `starred` 收藏标记继续保存；缺少此字段的旧 CLI 范围补默认值。实际本机历史使用 `scripts/verify-storage-local.mjs` 核对消息数量、会话路径、附件摘要及模型配置解密结果。完整性检查通过应用注册 JSON 等索引函数后执行。

## 2026-10-29 SQLite 实际验收

本机 `C:\Users\zhouh\.zelos` 已切换为 v3，数据库位于 `state\state.sqlite`。本次复制并校验 109,855 个文件；12 个数据库范围的 722 张历史表、250,889 条记录逐表核对通过。目标包含各范围当前的 61 张表。

- 42 个任务、816 条消息、11 个 CLI 会话保持完整；21 个服务端托管附件的 SHA256 与历史会话路径核对通过。
- `.env`、`container.env`、`container-deployment.json`、`mcp.json`、`models.json`、`settings.json` 与迁移前逐字节一致；模型凭据解密回读一致。旧 CLI 会话通过已安装的 `zelos status` 正常查询。
- 数据库从 1,048,535,080 字节（约 1,000 MiB）降至 557,850,624 字节（532 MiB）；活动目录从 6,122,121,176 降至 5,630,986,151 字节，减少约 468 MiB。备份与暂存副本单独计量。
- 自动清理实际移除 21 个过期缓存或日志文件、605,408 字节；随后手动清理候选为 0。再次核对配置、消息、任务、附件及数据库完整性通过。
- `pnpm run test:storage` 的 17 项测试通过；CLI、子任务、助手、认证与共享存储 55 项回归通过。项目成果交付、工作区资源、A2A、恢复及加密备份相关回归通过。
- 桌面已安装目录的 59,726 个发行文件哈希核对通过，两轮启动完成首次注册与重启登录。最终 npm 包实际安装、技能/图片/子任务/权限/恢复/MCP/hooks、升级恢复和卸载保留历史通过。
- 容器插件测试先前已通过；最后一次追加复测时 Docker 已退出，该次依赖 Docker 的测试失败记录保留。本轮本地存储验收已完成。

完整原数据备份：`C:\Users\zhouh\.zelos-backup-sqlite-2026-10-29T06-08-31-001Z-805161fa`。原程序备份：`C:\Users\zhouh\AppData\Local\Programs\Zelos-before-sqlite-20261029`。仓库验收摘要为 `logs/sqlite-acceptance.json`，逐表迁移凭据为当前 AgentHome 的 `state/migrations/sqlite-v3.json`。

两份失败尝试的暂存副本仍保留，执行工具的自动审批拒绝了删除操作，返回 `blocked by policy`：

- `C:\Users\zhouh\.zelos-sqlite-stage-2026-10-29T05-47-52-238Z-aab653f7`
- `C:\Users\zhouh\.zelos-sqlite-stage-2026-10-29T05-59-29-473Z-c71d4161`

以上暂存副本已退出运行链路，回滚使用前述完整原数据备份。日常自动清理仍按预览缓存和日志的保留规则执行。

用户手动删除这两份暂存副本可使用固定路径脚本。脚本校验当前 SQLite 迁移完成、完整原备份存在，以及两份副本的失败记录；默认预览，指定 `-Execute` 执行。配置目录和完整备份持续保留。脚本要求 PowerShell 7 以处理长路径；本机已验证的运行时路径如下。预览合计约 11.57 GiB。

```powershell
# 在仓库根目录预览
$shell = 'C:\Users\zhouh\.cache\codex-runtimes\codex-primary-runtime\dependencies\native\powershell\pwsh.exe'
& $shell -NoProfile -File .\scripts\cleanup-sqlite-migration-stages.ps1
# 删除已核对的两份暂存副本
& $shell -NoProfile -File .\scripts\cleanup-sqlite-migration-stages.ps1 -Execute
```
