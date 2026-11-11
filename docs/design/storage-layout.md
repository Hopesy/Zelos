# 统一存储布局 v3

桌面端、CLI 和后端共用 `storage-layout.cjs` 定义的目录合同。默认本机根目录是 `~/.zelos`；`ZELOS_HOME` 选择其他本机配置目录。容器使用 `DATA_DIR=/app/data`，持久化到数据卷。`state/layout.json` 记录布局版本和账号模式。

Linux数据库broker在socket路径超过100字节时使用随机abstract Unix端点，避免长路径或中文路径超出系统地址长度。连接信息仍保存于0600的`state/database-broker.json`，所有客户端在SQL/范围访问前验证随机token；进程退出由内核回收端点。短路径继续使用0600文件socket，Windows沿原命名管道。

## 控制空间与满盘恢复

2026-11-10：宿主控制层复用固定 Pi 1.4.0 / pi-code 1.5.2 的执行流程；数据库、协调账本和执行回执通过 `storage-emergency.mjs` 处理空间耗尽。三个位置分别为 `state/state.sqlite.emergency-reserve`、协调目录的 `control.sqlite.emergency-reserve`、执行器目录的 `receipts.emergency-reserve`。每个文件总长 1 MiB，其中 4 KiB 为固定身份头；逐块实际写入并同步，多个进程通过既有 proper-lockfile 复用同一路径。

遇到 ENOSPC、EDQUOT、EFBIG、SQLite FULL（原生 errcode 的低 8 位为 13）时，在目录、普通文件、链接数及打开句柄身份核验后截短到 4 KiB。错误转换保留原始 cause，对外只传安全原因和恢复提示。锁争用、锁目录创建失败、文件身份变化或释放失败时保留原始错误，最小回执采用尽力保存。严格物理隔离与其他进程抢占空间继续沿系统配额门槛验收。

预留文件大小记录 `ready/pressure/missing`，截短时间作为持久冷却起点。压力状态经历 60 秒冷却且卷剩余空间达到默认恢复阈值 6 GiB 加 1 MiB 后，在后续准入检查补充。长连接 SQLite 在后续事务入口每分钟最多尝试一次维护；控制事务、查询、结算、取消和回收沿原入口继续。协调账本的新增/扩展预留、执行器新的持久工具调用检查控制空间；`storage status` 的账本状态附带 `emergency`。既有文件按实际字节进入库存和原有范围计量，实例小配额须包含控制空间；服务账号范围沿下文归属索引，本机CLI共享身份沿桌面目录合同。

SQLite 在 FULL 后可能自行回滚。宿主按 `isTransaction` 决定回滚，保留最初错误；事务已自动回滚时，同回调的后续 SQL 保持失败直到事务结束。本地 broker 显式事务出错后保留失败状态，客户端 rollback 后才接收新事务。PostgreSQL `53100` 统一为结构化存储错误，次生 rollback 失败保留原始原因；远程数据卷的物理空间仍由其部署环境管理。数据库 callback 均只执行一次。

桌面在工具执行前持久化 `started`。完成结果保存失败时，释放应急空间并尝试保存紧凑失败回执；最小回执再次失败时仍返回 `EXECUTION_UNCERTAIN`，磁盘中的 `started` 继续保护同 ID 的重放。开始回执写入失败保持零工具副作用；普通预算准入拒绝继续返回原预算错误。仅调用方发起的新 ID 会在恢复后进入新执行，旧 ID 按原回执返回。逻辑备份跳过控制预留及锁文件，恢复时在新位置重建；最终回执暂存由本次发布者清理。

本机小型验证使用 SQLite 页数上限、系统 rename 故障注入、四真实进程及执行器重建，过程目录由 128 MiB 受控入口回收。[验证记录](../histories/evidence/2026-11-10-storage-emergency.json)区分真实 SQLite/文件系统/桌面协议验证与 PostgreSQL 故障注入；真实磁盘填满、远端 PostgreSQL 数据卷及跨平台配额沿原计划安排。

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

取消最后一个已选模型时，服务同步保存空 `model` 与空 `modelIds`，保留加密连接凭据；文件回读及状态均显示未配置可用模型。该状态由服务显式提交，普通本机配置入口继续要求有效模型。重新选择模型后复用原连接凭据。

原生技能安装会写入 `skills/`，数据库保存名称、启用状态和内容摘要。任务运行时生成固定版本副本；修改或卸载用户技能保留已有任务副本。插件安装和升级沿用事务入口，`installed.json` 支持调整已有版本的启用状态和资源过滤。

附件和二进制工具结果按内容哈希保存。较大的执行回执与成果快照引用经过哈希校验的 gzip 对象；缺失回执对象会报告错误，已完成操作保持幂等。Pi 原始 JSONL 正文保留原格式。

## 有界库存与预算评估

2026-11-08 已接入源码 CLI，桌面发行版随后续发布更新。`storage inspect` 复用 `storage-inventory.mjs` 的纯元数据扫描，直接读取明确指定的根；入口跳过默认 AgentHome 和模型凭据初始化。云端数据根的库存支持 `--cloud --home <目录>` 或 `--cloud` 配合 `DATA_DIR`，扫描使用本机文件系统权限。

```powershell
node scripts/zelos.mjs storage inspect --home C:/Users/zhouh/.zelos --timeout-ms 45000 --max-entries 400000
node scripts/zelos.mjs storage inspect --home ./release --kind development
pnpm run test:storage-inventory
```

报告保持原来的 `root/layout/groups/bytes/files` 字段，并增加版本、执行主机、真实路径、卷信息、分类区域、归属线索、扫描完整性与预算评估。归属由目录合同推导，`ownershipSource` 标注来源；引用与租约状态为 `not-inspected`，`reclaimableBytes` 为 `null`。可回收量由具有引用依据的清理策略另行计算。外部原件和额外缓存根按显式根单独扫描，设备注册、跨根去重和引用登记沿 DISK-04 接续。

- 默认上限为 200000 个目录项、64 层、15 秒、4096 个分类区域。CLI 开放 `--max-entries/--max-depth/--timeout-ms/--kind`；内部 API 支持 `maxAreas` 与取消信号。超限、目录变化、权限错误、链接或挂载边界返回 `partial` 及具体原因，缺失根返回 `missing`，根读取失败返回 `error`。CLI 对 `missing/error` 返回退出码 2，完整或部分报告返回 0，调用方同时检查 `status`。
- 扫描逐层检查根及父目录，跳过符号链接和 Windows junction；目录身份变化会写入报告。文件业务内容保持原位，仅布局描述与预算设置采用有界 JSON 读取，并投影已知字段。错误输出保留路径/操作/代码，设置中的凭据保持私密。
- `bytes` 为文件逻辑大小之和；硬链接每个路径计入逻辑大小，`uniqueFileBytes` 按本次扫描中的设备/inode 去重。Linux 可报告 `allocatedBytes=blocks×512`，Windows 此字段为 `null`；卷 `availableBytes` 来自 `statfs`。跨目录硬链接的唯一字节归首次遇到的区域，分类统计用于盘点；多根资源计费仍需资源登记。
- 扫描结果是带时间戳的在线观察，`measurement.consistency=live-best-effort`。发生目录变动或覆盖缺口会显式报告，删除许可由后续资源登记、租约和删除前校验提供。开发目录的 `kind=development` 采用 `review-required` 保留类别。

预算配置入口为 AgentHome 的 `settings.json` 中 `storage.budget`。当前已实现配置解析与评估；报告明确标记 `mode=assessment-only`。默认值如下，可通过部分配置覆盖：

```json
{
  "storage": {
    "budget": {
      "version": 1,
      "volume": { "reserveMiB": 2048, "warningMiB": 4096, "resumeMiB": 6144 },
      "limits": { "instanceMiB": null, "accountMiB": null, "workspaceMiB": 512, "taskMiB": 512, "taskFiles": null },
      "maxMeasurementAgeMs": 30000
    }
  }
}
```

容量配置单位为 MiB，整数必须在字节转换后的安全范围内；`limits` 的 `null` 表示该层未配置上限。未提供字段继承默认值，未知字段、非法类型和阈值顺序错误会报告配置异常。阈值满足 `reserve < warning < resume`：预计剩余低于 2 GiB 为 `blocked`，低于 4 GiB 为 `warning`；从 `blocked` 恢复需达到 6 GiB，预留安全余量供数据库、检查点和回执使用。该默认安全余量为宿主策略值，应结合部署卷与业务规模调整。

只读库存提供卷余量和可选实例逻辑总量评估，其独立输出保留 `admission=awaiting-reservation-ledger`、`availableToReserveBytes=null`。实际写入通过下节协调账本申请额度，CLI `storage status` 查询活动预留。测量超过30秒、扫描不完整或配置异常时评估为unknown，写入采用保守准入。评估器覆盖用量/预留/本次请求合计、实例上限与恢复滞回，预算汇总溢出会拒绝计算。

现行 `storage.cleanup` 保留参数继续沿统一保留解析器生效。工作区原512MiB门槛已迁入`storage.budget.limits.workspaceMiB`默认值，服务端执行环境采用下文常驻监测；账号覆盖及配置来源统一由预算解析器提供。其余数据类别及平台能力验证沿[DISK-02–08](../exec-plans/active/platform-roadmap.md#磁盘治理与沙箱演进实施顺序)完成。Pi主循环、历史和压缩沿现行SDK集成。

### 分层策略与宿主协调账本

2026-11-08持续目标第二切片已接入资源下载、离线导入、嵌入清单、准备记录和原生依赖展开的写入准入。CLI库存继续提供独立的只读评估；实际资源写入通过 `storage-governance.mjs` 进入共享账本并按实际保留增量结算。

- `storage.budget.limits` 增加 `instanceFiles/accountFiles/workspaceFiles`，默认均为null；`accounts.<账号ID>` 支持覆盖账号、工作区、任务的字节和文件数额度。覆盖由实例管理设置提供，实例总额与卷安全余量保持上级约束。`limitSources` 标注default/instance/account。
- `streamChunkMiB` 默认16，未知长度写入先取得一块额度，继续增长前追加；下载与解包按已固定清单预留。峰值估算按物理资源键去重，区分已有用量和新增副本，覆盖压缩包、展开文件、源文件复制、替换暂存与标记文件。原生目录复制和解压流会在每个写入块前核对额度。
- `storage-retention.mjs` 统一解析旧 `storage.cleanup`，退出清理继续使用相同默认值。新增 `storage.retention.categories` 覆盖staging、temporary、failure、preview、observation、download、capability、log的days/maxMiB/maxFiles/keepVersions。预览和日志继承旧配置；新分类的候选还需要资源登记、零持久引用、已核实空闲租约、任务终态和回退版本校验。原件、外部项目、成果、会话、检查点、配置与备份采用持久规则。
- `requirements.hardBytes/hardFiles` 默认false；启用后要求后端提供实测通过的能力，普通目录预算入口会返回 `STORAGE_CAPABILITY_REQUIRED`。平台硬配额探测和部署验证继续沿DISK-02/SBX记录。

协调账本采用Node内置SQLite，位于AgentHome的 `state/storage-control/control.sqlite`，WAL/FULL、事务预留和格式版本13，数据库页数限制为64MiB；WAL每128页自动检查点，检查点后日志目标上限8MiB。格式1–12通过增量建表与字段升级接续。schema 12新增路径来源、项目账号绑定和受管根迁移意图；schema 13增加复制上下文与失效根移除回执，原操作、用量、引用及租约继续保留。它处理同一执行主机上的文件系统状态，与应用账号数据库及Pi历史各自负责对应数据；所有事务短时提交，目录扫描在事务外完成并复核账目版本。独立缓存通过同级 `.zelos-storage-control/` 保存协调状态；共用卷的多个实例需将 `ZELOS_STORAGE_CONTROL_DIR` 配置为同一可访问协调目录。跨主机共享文件系统与生产挂载的锁语义随部署专项验收。

根登记保存真实路径、设备与inode身份；普通登记拒绝目录重叠或身份变化，可信宿主的空闲计量根合并按下文专用入口执行。同一卷的活动预留共同计量；实例/账号/工作区/任务按完整且有效的用量快照及尚未纳入快照的已结算增量计量。活动写入期间重新扫描保留更保守的增量，空闲完整扫描刷新基线。重试复用操作身份，跨进程竞争同一操作返回占用状态；扩容、结算和重复回执有一致性校验。

资源写入每秒检查卷余量，预算紧张时通过原取消信号中止后续写入；清理自身暂存后再释放预留。暂存删除失败时保留账目，随后由清理恢复处理。宿主直接写入进程崩溃后，需核实进程已退出并完整扫描后重新对账；外部进程树和未知设备状态保留预留，等待执行器的回收证明。原子预留属于宿主准入与监测层，平台硬配额能力单列。

运行中的每次预算检查先核对当前快照完整性与有效期。新进程登记共享scope路径会立即使旧快照失效，旧消费者随即刷新再判断额度；刷新与检查之间再次登记导致的纯计量缺失按短时有界重试处理。真实超额和持续不完整仍沿原取消/恢复流程，保留原预算门槛。并行Job用例曾复现新目录登记误停旧消费者，独立确定性回归及生产进程复验见[2026-11-11证据](../histories/evidence/2026-11-11-update-resource-lifetimes.json)。

### 业务文件发布与账号准入

`putStoredFile`作为业务写入入口，覆盖HTTP上传、FilesService成果保存、项目旧工作记录转换及统一布局的工具图片/文件资产。固定内容地址的原件/成果沿现有对象存储路径保存；旧布局沿uploads路径保存。底层`writeImmutableStorageFile`同时供迁移的`putObject`复用，迁移整体峰值预留与完整目录重绑定继续在DISK-03实现。

同一内容路径通过跨进程发布锁协调：先复核已有文件，命中则直接复用；新文件预留一份临时副本的字节及文件数，独占创建、写入/sync、从同一文件句柄回读校验SHA256，再以硬链接原子发布。删除自身临时链接后按新增长量结算；失败或取消在清理成功后结算零增量，清理失败保持预留。输入摘要在首次异步等待前固定，缓冲区变化会在发布前报告。外部硬链接、junction、已损坏对象及目录变化沿路径/内容核验处理。

业务文件申请instance/account预算；accounts布局按账号完整目录测量，local及旧布局由宿主项目归属索引提供账号目录，具体范围见[旧布局账号归属与目录迁移](#旧布局账号归属与目录迁移)。账号配额继续由`storage.budget.accounts.<账号ID>`覆盖。工作区/任务持久对象关联计量继续沿DISK-04推进。仅对已配置额度的范围扫描；有效期前半段内复用完整基线并叠加预留和已结算增量，扫描遇到并发账目变化做有界重试。无布局的独立根同样读取根settings.json。

HTTP预算拒绝返回507和`STORAGE_BUDGET_EXCEEDED`，包含安全的原因列表、retryable与恢复动作。ENOSPC、EDQUOT、EFBIG分别映射为磁盘满、配额耗尽及单文件限制；路径和原生错误保留在宿主cause中。工具可选资产因预算或已分类磁盘错误保存失败时，保留文字与结构化结果，将附件位置替换为带安全错误代码的文字提示，省略失效附件链接，并返回storageWarnings。重复回执从持久结果投影相同状态；已存附件保持。其他任务/检查点以及应用数据库自身写满的应急处理继续列入DISK-03。

逻辑备份与恢复继续保存账号数据库和持久对象；缓存、执行器及主机协调账本沿各自运行生命周期重新建立。导出跳过默认及显式配置的协调目录，导入拒绝默认协调账本保留路径。完整目录备份/迁移继续保留原索引，同卷受管根迁移和显式重绑定沿下文合同。真实HTTP上传、双账号权限、四进程争用、项目/工具资产、逻辑恢复后的写入及故障注入见[业务文件预算证据](../histories/evidence/2026-11-08-storage-business-writes.json)。

### 旧布局账号归属与目录迁移

2026-11-11按用户指定TODO接入`storage-account-index.mjs`。服务数据库提供workspace_catalog、projects和tasks派生的项目ID/owner_id；工作区创建入口可补入已认证的项目归属。`storage_owner_projects`保存追加式绑定，同项目改绑其他账号报告`STORAGE_SCOPE_CONFLICT`，删除后的历史归属继续保留。单次数据库清单最多10000行、协调目录最多20000项绑定；local项目目录枚举最多2048项，账号目录索引最多1024项。目录分批登记，每次准入用代表路径触发该scope完整索引计量，70项目合并预算已验。

local账号计量包含`objects/<owner>`、已确认属于该账号及归属待核的projects目录，以及共享plugins、skills、runtime、uploads、connectors、checkpoints、browsers和下载/模型/Skill导入缓存。其他账号已确认项目按各自归属计量；数据库、控制预留与配置等实例开销归instance预算。旧布局按workspaces、runtime、plugins、uploads、connectors、checkpoints、browser-profiles、browser-downloads及objects下的账号前缀计量。accounts布局沿原账号完整目录。来源缺失时保留未知项目的保守收费；归属索引的来源为宿主数据库和可信工作区入口。

`rebindStorageScope`用`scope_path_sources`区分服务账号清单与其他桌面/设备路径。新增目录沿普通登记与快照失效机制接入，已有活动写入继续测量；收缩旧whole-home覆盖、替换目录和修复`paths_complete=0`需要该根写入/维护空闲，并在完整库存、身份和revision复核后原子替换来源路径及用量。其他来源路径保留。旧项目转换事务内保存文件时，账号查询复用当前数据库事务，避免排到自身事务之后；实际local HTTP启动、上传与恢复已验。

宿主CLI提供`storage relocate --home <AgentHome> --from <登记根> --destination <目标>`和`storage consolidate --home <AgentHome> --from <共同父目录>`，均支持只读`--dry-run`。操作前停止相关消费者和写入，目标父目录须已存在；配置中的路径随部署调整。relocate沿同实例、同协调目录且协调账本位于移动树之外的已登记根执行。同卷默认先持久保存源/目标、目录身份、宿主PID和意图，再原子rename，最后提交新根路径并使旧用量失效；跨卷复制见下节。根ID、资源ID、相对路径、持久引用与租约历史保持。pending期间准入、资源获取和维护沿`STORAGE_ROOT_MOVING`返回；强杀后重跑相同命令可根据两侧身份接续。原宿主存活或路径被替换时保留意图和现场。

consolidate按显式`migrateResources`合并同实例、同设备的空闲根，文件保持原位，事务转换区域/资源路径与物理键，并保留ID、依赖边、引用、租约历史、账号绑定及来源路径。普通自动扩根继续要求受管资源走显式合并。实际释放后GC、合并后再次登记及旧路径复用已验。`storage status`作为宿主管理入口输出索引来源、历史保守scope计数与待恢复迁移；账号过滤API和界面继续列入TODO。

Windows真实进程强杀、迁移后身份替换哨兵、CLI预演/执行、资源合并外键/依赖/回收、旧用量重基线、账号竞争及accounts/local HTTP读写恢复见[分阶段证据](../histories/evidence/2026-11-11-account-index-root-migration.json)。持久对象任务引用、失效根移除及跨卷复制由下节接续；整个AgentHome与跨协调目录迁移由后节承接。

### 持久对象任务引用与跨卷复制

2026-11-11按用户TODO增加应用数据库`task_file_references(task_id,file_id,kind)`，以不可变文件版本关联账号对象。同一任务/文件去重，任务创建、追加附件、子任务、分支、项目来源/交付及成果保存与引用在同一事务提交。历史附件和旧成果一次性按128行批次补录；已有缺失文件沿原历史及交付核验报告。任务长期保留其已用版本，切换消息、选用新成果及完成任务继续保留引用；永久删除任务时外键释放该任务的引用。多任务共享时最后一份引用释放后才可删除文件记录，服务删除入口对活动引用返回409。对象实体继续按持久保留合同处理，跨表孤立对象GC沿S1门槛。

SQLite增量目录与PostgreSQL schema共用新增表；逻辑备份保存引用，旧备份按兼容规则补表，恢复后在导入事务内重新补录。`GET /api/storage/status`沿当前认证账号返回账号额度、最近持久测量与在途预留，以及任务/文件/引用计数；请求中的其他owner参数保持当前认证归属。测量缺失/过期分别为unmeasured/stale，读取沿快照进行。文件列表的`task_reference_count`也按当前账号任务过滤。宿主路径、协调目录、其他账号用量和迁移细节由管理端CLI维护；桌面展示已由后节接入。

`relocate`根据目标父目录设备号选择复制协议，也可显式`--copy`使用相同协议。先生成普通目录/独立文件清单（最多20000项、64层、8MiB日志），保存身份、大小、权限位及SHA256；链接和特殊文件要求先整理。目标副本的全部字节/文件数进入实例峰值预算，目标卷剩余预留与普通写入共同计量；每256KiB检查余量及取消，已完成文件更新复制进度。只读预演可独立检查实例库存与峰值。源根在迁移期间保持冻结，活动租约/写入/维护结束后进入协议。

复制写入目标同级的独占暂存目录，恢复时核对已有前缀再续写。完整源/目标哈希一致后发布目标，重建资源物理身份与指纹，原子切换根路径/设备并保留根、区域和资源ID及引用/依赖/租约历史。最后依据原清单逐文件复核并unlink，空目录逐项rmdir；取消、强杀或中途失败保存阶段与额外空间账目，重跑原命令继续。未知新增项、替换目录及内容变化保留现场。再次同卷rename会清除上一复制上下文，避免混用恢复协议。目标消费者显式配置原`ZELOS_STORAGE_CONTROL_DIR`时，从该账本已完成迁移及目录身份复用原实例/根；能力生产入口也复用已合并父根。

`storage forget --home <AgentHome> --root-id <登记ID> [--dry-run]`用于已缺失根：核对最近存在的父目录仍属于原卷，并检查写入、迁移、维护、活动租约、持久引用、跨根依赖及固定保留状态。符合条件后只移除账本登记，保存最多1024条移除回执；重复执行复用原回执，旧路径重新登记获得新ID。离线卷、存在或被替换的目录及活动资源保持登记。`storage status`增加复制阶段/进度与失效根回执。

本轮在Windows单一可用C盘上以显式`--copy`实测完整复制、真实进程强杀、部分文件续写、切换后清理恢复、预算拒绝、CLI和后续能力登记；双账号API、真实HTTP上传及备份恢复已验。独立受管根的真实双卷与NTFS专项继续待验；整根与协调账本的复制、ACL/备用流校验由后节承接。[分阶段证据与源码指纹](../histories/evidence/2026-11-11-persistent-object-root-copy.json)。

### 整个 AgentHome 迁移与桌面状态

2026-11-11新增并接续`storage relocate-home --home <原目录> --destination <新目录> [--copy] [--dry-run]`，用于v3 SQLite布局的离线整根迁移。同卷默认rename，跨卷自动选择复制，`--copy`可在单卷显式验证复制流程。目标父目录预先存在、目标空缺；关闭相关服务、CLI和桌面后执行。预演只读核对布局、进程、账目、源清单和目标卷/实例复制峰值。支持内置账本以及由环境或`.env`指定的外部共享协调账本；整根以外的登记根保持原位，外部PostgreSQL与独立DATA_DIR按部署迁移接续。

整根复制复用普通文件SHA256清单（最多20000项、64层、16MiB恢复清单），先冻结写入，再复制至目标同级私有暂存；中断按已复制文件和匹配前缀恢复，变化内容保留待核对。原始源/目标回读通过后发布，完成路径和资源身份重绑定，再保存目标最终清单；源回收前再次验证目标、全部剩余源条目及身份，最后逐文件unlink与空目录rmdir。实例内其他登记根计入复制峰值，目标卷余量逐文件检查。Windows额外保存并核对文件备用数据流、所有者/组/DACL与属性，恢复文件/目录时间戳；配置重写后重新应用原权限和备用流。链接、硬链接和特殊文件先整理；超出支持元数据或有界清单时保留源数据。真正双物理卷及特殊文件系统组合继续待验。

`storage relocate-control --from <共享协调目录> --destination <新目录> [--copy] [--dry-run]`迁移完整外部账本。同卷默认rename，跨卷或显式copy执行相同校验复制与源回收协议。预先结束全部实例的活动写入、租约、维护和资源恢复；源/目标位于登记根之外。源侧`.zelos-control-move.json`和目标指针保护入口，SQLite事务内核对空闲并发布冻结记录，已打开句柄在事务开始前后及根访问时检查标记。目标回读完整性与外键关系，保留全部实例、根/资源ID、引用、用量和历史；按回执统一调整`ZELOS_STORAGE_CONTROL_DIR`。旧入口持续提示目标。外部账本关联的AgentHome搬迁期间，用指向整根日志的冻结记录协调全部实例，只重绑定移动树内根，完成后释放冻结条件。

源目录旁的`.zelos-home-move.json`保存源/目标身份、阶段、宿主和核验结果，目标目录旁的`.zelos-home-target.json`指向同一记录。runtime-home、数据库连接与存储写入共同核对标记；迁移期间两侧启动等待恢复，完成后旧路径提示新目录，避免重新初始化旧入口。恢复核对原宿主退出、锁目录身份及目标身份；重复原命令接续prepared/copying/publishing/rebasing/cleanup阶段。两份小型回执随迁移保留，维护时与当前入口共同管理。

同卷rename保留对象、缓存、浏览器资料与数据库文件；随后在全部SQLite scope事务内重写本机文件、任务会话、分享、云端环境、Skill/MCP已知绝对路径。设置、CLI会话、设备配置、能力准备记录和`.env`指定路径字段按目录关系重绑定；原生Pi只调整session头的cwd/parentSession，业务消息和工具载荷保持原字节。目录外路径保持原值。完成后的layout保存原storageInstanceId，协调账本保持根/资源ID、持久引用与租约历史，并刷新物理指纹、使旧计量失效。重写元数据沿原子文件发布；复制模式随后恢复权限及备用流。

新版桌面在取得单实例锁后登记PID与宿主，远端服务模式也参与离线迁移检查。迁移完成后按命令回执调整`ZELOS_HOME`、显式`DATA_DIR`及协调目录环境配置；源码真实Electron的退出、迁移、重新启动与账号状态回读已验。公共/CLI双SQLite scope的文件引用、会话头、备份关系与迁移后数据库broker重连另有机制验收。

桌面“设置 → 通用 → 账号存储”及Web共用认证状态API，显示已用字节/文件数、在途预留、账号额度、任务引用、测量时间与stale/unmeasured/unavailable状态。刷新读取持久快照；写入和维护推进计量。账号切换清除旧结果、取消旧请求，页面退出停止请求；达到额度时显示释放空间/调整额度提示。本机应用占用、磁盘余量和配置目录继续由桌面原生入口显示。账号回收细目显示可回收、保留及待恢复数量/逻辑大小、保留原因，最多20条资源细目与20条最近回收回执。GC逐项记录认证归属、实际unlink逻辑字节和文件数；共享资源与其他账号数据留在宿主管理视图。物理回收量保持单独口径。设备/卷告警及自动指标接续DISK-07。[前阶段源码与桌面证据](../histories/evidence/2026-11-11-agent-home-desktop-storage.json)、[复制/协调/回收细目证据](../histories/evidence/2026-11-11-home-copy-coordinator-recovery.json)。

### 工作区导入与可信任务范围

`storage-workspace.mjs`从宿主确认的ownerId/workspaceId/taskId及现有目录合同建立instance/account/workspace/task测量范围，并复用同一reserveStorageWrite。任务路径需位于所属工作区内；显式独立任务目录可单独测量，共享任务根采用工作区保守基线。accounts布局的account范围沿完整账号目录，local/旧布局沿前节归属索引合同。

工作区导入已在生产接入：导入前按全部缓冲文件的实际长度和数量预留，逐文件使用取消信号写入；再次核对预算后提交工作区目录记录，成功时结算实际保留量。写入/目录提交失败时，仅回收本次服务端生成UUID的新目录及空项目父目录，再结算零用量；清理失败保留预留。额度拒绝沿统一HTTP507回执。服务端子任务快照与常驻执行分别沿下节合同。

执行写入按环境及代次绑定：WorkspacesService在命令返回后持续监测预览和后台进程，原命令期du巡检已退出。实现、恢复与保障层见[常驻执行生命周期](#常驻执行环境的预算生命周期)。

[当前验证](../histories/evidence/2026-11-08-storage-workspace-import.json)覆盖真实HTTP导入/拒绝、scope争用及失败清理；失败数据库提交使用协议夹具，其他文件/协调账本和HTTP链路实际运行。

### 子任务输入快照的准入与恢复

服务端 `Agent.run` 在模型启动前，把可信任务的账号、工作区和任务目录传入 `prepareSubtaskWorkspace`，复用现有范围预留。任务准备锁串行化同一快照的首次发布、恢复与补跑。复制前预留缺失输入文件及完整回执的字节数和文件数；流式复制使用共用不可变发布器，256KiB分块校验源文件与复用文件，暂存文件回读长度/SHA256后原子发布，最后发布 `subtask-inputs.json`。成功按本次新增量结算。

完整快照恢复先核对任务身份、输入清单、来源及逐文件摘要，再直接复用。中断留下的同内容文件已属于测量基线，仅为缺失内容预留；若原有文件在复制前消失，发布器在打开暂存前追加额度。补跑读取上次尝试的核验快照，原件后续变更继续保留其新内容。发现冲突快照时保留原有文件，等待用户核对或新建尝试。

失败或取消只回收本次创建且摘要仍匹配的文件，回收成功后结算零增长。清理失败、文件发布后的解锁失败或结算回执失败会携带保留量待对账标记，聚合操作保留预留；当前沿宿主退出及完整扫描恢复，存活进程内的主动对账继续待实现。桌面私有任务目录沿共用校验/发布流程，其账号与预算绑定见下节；Linux descriptor-relative link分支等待平台验收。

[2026-11-09证据](../histories/evidence/2026-11-09-storage-subtask-snapshots.json)：完整存储/文档消费者/项目合同134项通过；随后故障注入复现并修复发布后解锁失败的预留释放缺口，最终编译及23项专项通过。真实Agent入口使用本机SQLite与宿主准备，模型启动边界使用显式中止夹具；Pi会话主循环沿既有实现。

### 桌面快照与多目录归属

2026-11-09，`storage-desktop.mjs`复用共用协调账本、预算解析及`reserveStorageWrite`，从LocalExecutor注入`prepareSubtaskWorkspace`的准入回调。桌面账号来自主进程经`/auth/me`与设备注册核验的身份，再经worker启动设置传递。CLI每个会话的数据库用户独立；共享CLI home采用`cli-<规范home路径的SHA256>`作为稳定本机存储身份，以合并同一本机目录中的会话用量。直接使用LocalExecutor的嵌入调用保留由stateDir派生的稳定身份。

执行器先绑定账号目录，再读取持久工具回执或进入工具效果。同一stateDir与其他账号的独占目录重叠时返回`STORAGE_SCOPE_CONFLICT`。身份绑定在已跟踪的执行调用内等待，关闭时取消并等待准备收尾，防止关闭后继续进入工具。私有layout 3将输入快照放在`stateDir/projects/<工程路径摘要>/tasks/<taskId>`；layout 1/2沿原`.zelos-tasks`或`.zelos/runtime`位置，以精确运行命名空间登记额外根，共用中央协调及实例/账号额度。外部工程的原件与其他文件保持原路径；运行范围的预算登记与资源回收授权分别维护。

宿主和测试夹具回收整个执行器目录前，先`await executor.close()`，等待维护、日志、在途调用和资源实例退出；同一目录的重启实例一并登记关闭。测试使用同一清理hook按依赖顺序收尾，嵌套测试将执行器挂在自身hook，随后由父夹具删除根目录。目录删除重试用于文件系统短暂占用，执行器生命周期由显式关闭保证。

schema 10增加`scope_paths`目录索引和`usage.paths_complete`。同一账号、工作区、任务的多个设备路径持续合并，新增路径使对应旧测量失效。扫描先折叠父子路径，再按设备/inode合并同一文件的逻辑字节，文件数按路径入口累计；inode为0时按完整路径单独计量。每scope最多1024路径、整个目录索引最多50000项，单scope扫描累计最多200000条目/30秒。链接仅计入口，不遍历目标。已有账号目录独占关系在同一事务校验，整批登记失败保持原目录索引。

schema 9及更早用量缺少持久路径索引，升级保留旧用量上界并标记`paths_complete=0`。后续局部扫描与宿主退出恢复均保留保守计量，宿主提供完整目录来源后按上节显式重绑定重建基线；新建范围采用完整目录索引。目录消失、链接替换与扫描不完整继续返回可追踪状态，失效根移除接续DISK-03。

同一快照复用已有共享准备器，各调用独立取消；一位订阅者退出后其余调用继续，全部退出时取消实际准备，执行器关闭等待零增长结算或保留待对账预留。输入文件、快照来源、摘要与重试规则沿上一节。检查点和标准导出见下节；Shell、预览与转换等剩余写入入口继续按活动计划接入。

[最终验证证据](../histories/evidence/2026-11-09-storage-desktop-scopes.json)：服务器构建、45项专项与完整205项通过，包含真实桌面worker身份传递及CLI多会话；关闭初始化竞态先复现后修复。原件保持、超额拒绝、多设备累计、旧目录、迁移保守量及取消/关闭均有本机文件和SQLite证据。

### 检查点、成果导出与跨目录准入

`reserveOwnedDirectoriesWrite`由宿主的账号记录、工作区记录和已授权目录提供路径映射；检查点与桌面标准导出共用该入口，服务端导出沿已有`reserveWorkspaceWrite`。同一scope的中央home、历史目录及外部工程贡献汇总到同一实例；过期测量会刷新各已登记根。单次最多32条可信路径，目录登记沿schema 10上限，预算登记只用于计量，GC权限继续依据资源登记与引用关系。

`registerAccountingRoot`复用已登记父根；扩展到外部工程父目录时，原子合并同实例、同设备且空闲的计量根，保留操作身份、回执、scope相对目录及未知历史用量上界。活动写入、超额待对账记录、维护锁或资源变更返回`STORAGE_ROOT_BUSY`；含受管资源区域时返回`STORAGE_ROOT_MIGRATION_REQUIRED`，由上节显式consolidate接续。文件保持原位。普通写入入口将旧相对路径转换为新父根下的坐标，所以layout 1/2旧运行目录继续有效；该入口复用父根，范围扩大由可信宿主触发。

`FileCheckpoints`在跨进程锁内先扫描/校验源文件，按内容哈希合并缺失blob，再整体预留缺失内容与manifest。blob经共用不可变发布器流式校验，每次发布报告已落盘增长；二次扫描确认源版本后发布manifest。失败仅清理本次新增且摘要匹配的内容；清理失败保留预留待对账。已存在ID及同内容blob复用，历史目录、manifest、blob及恢复日志校验父路径和文件类型。

恢复先生成可用undo检查点，再为工程替换文件和两份日志副本分别预留；两处准入完成后进入工程修改。替换复用`replaceStorageFile`，共用临时文件、sync、回读SHA256、取消和Windows有界重试，并在发布前核对预览版本及目标文件身份。恢复日志持久保存running/completed/interrupted与undo ID。中断后按实际保留增长结算，暂存清理或最终扫描失败时保持预留。工作区完整目录在恢复时纳入预算基线；新旧内容同时占用的峰值在写入前计算。服务端旧独立子任务保持原历史身份，额度归属父工作区。

`writeProjectOutput`持有项目导出锁，预检已有revision，再整体预留缺失成果、标准JSON/校验清单和固定manifest的临时副本。来源读取在准入后执行，逐文件SHA256通过才发布不可变revision，固定入口最后替换；较旧版本保持拒绝。中断保留已写且已计量的文件和原固定入口，重试只写缺失内容。桌面按`deliverables/<主任务ID>`精确命名空间计量，成果通过原持久数据流程保留；流式ZIP下载沿既有网络流实现。

额度不足时，服务端检查点operation及桌面回执保留`STORAGE_*`原因。[2026-11-09证据](../histories/evidence/2026-11-09-storage-checkpoint-output.json)包含39项专项及完整241项通过，覆盖真实API、桌面worker、备份迁移、并发/撤销、超额和部分恢复；短测量有效期的重复计量已先复现后修复。跨卷物理部署、系统硬配额、完整资源根迁移及存活宿主内应急对账继续按DISK/SBX验收。

### 工具输出、压缩对象与文档输入准入

桌面和CLI继续使用固定Pi公开文件工具operations。`write/edit`、文档生成/转换的最终输出、浏览器下载、附件导入和文档MCP返回图片，沿`reserveOwnedDirectoriesWrite`登记可信账号、工作区与任务范围，复用`writeImmutableStorageFile/replaceStorageFile`预留临时副本、回读哈希、原子发布和清理后结算。多任务共享工程时合并同一工作区用量；外部项目和私有运行目录同时参与账号计量。现有共享工程按完整授权目录提供保守任务基线，目录登记继续只授予计量职责。

替换已有文件保留“先读取当前版本”的合同，准入通过后才写暂存内容；发布前校验本机授权、文件版本和目标身份，并保存可回读的成果快照。新增配额拒绝保持原文件字节。现代私有附件目录与旧`.zelos-input/.zelos/inputs`路径均沿实际位置计量；相同输入与哈希可重试复用。浏览器下载在结果保存时沿本合同准入，原始下载另沿[浏览器下载与缓存预算](#浏览器下载与缓存预算)管理生命周期。

`LocalSnapshots`与大回执共用的gzip对象按实际压缩字节预留；对象与快照引用分别原子发布，已有相同对象复用。桌面账号由认证宿主注入，计量覆盖实例及账号；共享对象的逐任务引用投影继续按DISK-04实施。服务端静态预览和迁移等独立消费者沿相同存储根实例预算。已有快照可在后续写入受限时继续读取。压缩对象准入失败时仍通过现有紧凑失败回执记录状态，数据库和控制文件的物理满盘应急空间继续由DISK-03接续。

文档Worker的私有输入按实际源字节和一个文件预留，获准后创建；成功、取消或失败均等待Worker终止、输入目录删除后零增长结算。回收待确认时保留目录与预留。Office、MCP、Skill的Windows本机进程及其TEMP已接入下文[外部进程持续预算](#外部进程持续预算)；其余系统临时目录消费者继续沿执行生命周期治理接续。

文档MCP图片在保存前校验整批大小：每张8MiB、每批32MiB/32张。桌面和服务端各自提供宿主授权的发布器及账号/任务预算，逐张发布并结算；中途额度拒绝时，已发布且已计量的图片保持原内容，相同调用标识可复用。MCP协议发现、工具schema及Pi会话生命周期保持现行接口。

### 持续写入观测与剩余预留

schema 8在操作回执保存`observed_bytes/files`，宿主通过`observe({actualBytes, actualFiles})`报告相对原始基线的实际保留增长。观测来源为可信宿主的文件系统测量；模型输出及命令自报值仅作业务信息。剩余预留为`max(0, allocated-observed)`，卷剩余容量沿statfs，四层scope用量由扫描基线、尚未计入的实际增长及剩余预留合计。超出已预留量时仍记录实际占用并中止该预留的signal。

`usage_observations`记录每个scope最近扫描已经包含的操作观测量。观测修改根revision，并发扫描须重试；活动扫描以实际测量和既有账目投影中的较大值为新基线，保留尚未报告的截短所对应占用。之后确认的观测缩减通过有符号差值释放用量；所有写入者结束后的完整扫描可采用实际测量。终态回执轮转复用同一增量算法，删除回执时级联回收观测标记，保持已计量内容只收费一次。

观测计量基础的版本证据见[142项回归](../histories/evidence/2026-11-09-storage-write-observations.json)，常驻环境接入已沿下节完成源码和本机协议验收。

### 常驻执行环境的预算生命周期

2026-11-09，`WorkspacesService`接入`storage-execution.mjs`。启动前在同一协调事务保存schema 9外部写入上下文：稳定执行范围、唯一环境代次名、可信账号/工作区/独立任务scope、根目录身份及原始用量。每代采用新的运行名称；同范围已有held写入者时保持原归属。滚动额度复用`streamChunkMiB`（默认16MiB）及256个文件窗口，在同一事务内按各scope和卷剩余额度裁剪。工作区512MiB和任务512MiB沿统一默认值，实例设置及账号覆盖按原优先级生效。

环境存续期间每2秒触发有界宿主测量；schema 11 的目录观察按同一计量根获取一次完整元数据库存，最多200000条目/30秒，同根所有观察域及其scope均从该库存投影，目录和账目变化可短暂重试。每秒卷/范围预算检查沿已有预留接口。命令结束后监测继续运行，超额或持续无法测量会请求停止该代次。停止成功或完整清单确认代次已不存在后，再扫描并按实际保留增量结算。停止失败保留预留、环境记录和执行槽位，进入已有维护周期重试；并发停止共享同一停止操作，槽位仅释放一次。结算回执确认失败可在同一宿主重试，已提交的回执保持幂等。

正常服务关闭时，对空闲预览及常驻环境先发送暂停并等待确认，再交还预留所有权。重启时先取得同一代次的预留，核对登记信息、运行镜像及隔离配置，在暂停状态下检查预算，随后恢复环境并启用监测。旧宿主仍存活时保持其所有权；跨宿主或存活状态未知时保留预留。交接及已证明原宿主退出后的接管都会轮换token。中断命令、缺失业务登记和旧版无预留环境会退出计算环境，项目文件保留；终止后的cloud_environments代次行删除，存储回执沿30天历史策略保留。

服务端 `kind=workspace` 父执行观测排除宿主保留的`.zelos-tasks`及`.zelos/runtime/tasks`目录，独立子任务分别计量，工作区scope汇总包含二者。桌面等其他执行类别完整测量授权目录，旧式子任务目录名称同样计入。预算扫描计入符号链接入口的lstat大小与文件数，并保持目标不遍历；普通只读库存仍报告链接和扫描范围。其他宿主写入入口的完整归属继续沿DISK-03，特别是后续转换、导出和检查点接入。

此层提供准入、滚动预留与采样后的停止控制，采样间隔内的突发写入可能越过额度。严格字节/文件数限额仍由`requirements.hardBytes/hardFiles`要求已验证的系统机制。当前验收使用真实文件、SQLite、独立宿主/后台写入进程，以及Docker/Broker控制与业务SQL协议夹具；实际容器暂停/恢复、引擎故障及内核配额按单独部署安排验收。[源码指纹与验证证据](../histories/evidence/2026-11-09-storage-execution-lifecycle.json)。

桌面 Shell 已建立[Windows 进程归属及可恢复身份](sandbox.md#windows-shell-进程归属)，作为持续预算接入的停止证明来源。共享 `createExecutionStorage` 已支持可信 `reserve` 适配、执行 `kind`、持久 `context` 及较小初始字节/文件窗口；默认服务端准入保持。`listExecutionStorage` 按同实例全部登记根和类别发现预留，覆盖应用数据目录外的工程。恢复核对完整身份后才接管，真实 Windows 宿主退出、会话不匹配保留、停止确认及原成果结算已有[33项组合回归证据](../histories/evidence/2026-11-09-desktop-execution-recovery.json)。

`LocalCommandLogs` 已按任务run/工作区/实际目录复用Job及Pi worker；服务端在任务终态、等待取消、删除与重启恢复的原事务登记 `execution_releases`，经宿主控制通道等待准确run的退出确认，离线及失败持久重试。释放标记保存在执行器 `command-logs/<task>/.released-<摘要>.json`，使重启后的迟到命令继续受控；日志及已写成果保持。SQLite目录沿已知hash链做增量迁移，账号备份清空本机释放意图。详见[进程合同](sandbox.md#windows-shell-进程归属)。

2026-11-10 桌面生产路径已接入 `executor/shell-storage.ts`：由可信账号和已授权根映射工程、`command-logs/<task>`、`logs/<task>`三类目录，各持有初始256KiB/16文件的裁剪窗口；启动Job前登记同名Job、Windows会话、执行器目录和task/run身份。进程存活期间持续观察，停止等待OS证明及日志finally后结算。执行器初始化先恢复旧宿主的账目及Job，再连接设备通道；存活旧宿主保持归属，失败保留记录，原成果和日志保留。真实三类1200000字节超额、强杀宿主、初始化恢复及多任务进程归属已验；完整版本证据沿平台计划接续。

schema 11引入`external.accounting=directory-v1`。目录增长包含宿主文件和其他进程的写入，直接进入完整scope快照；每操作的预留、代次所有权与停止确认继续独立。普通写入差量沿原`usage_observations`结算，目录观测使用共享库存及同一revision事务更新所有观察值、scope用量和可用滚动窗口；删除后的闲置高水位预留缩回当前窗口。被动扫描保持既有观测收费，主动目录扫描确认所有目录观察域；其他活动普通写入者与`paths_complete=0`旧目录继续保守保留。扫描失败、目录替换及revision竞争保留上一完整账目。已有外部旧代次按原模式完成恢复，新代次使用新模式；schema版本门槛防止旧进程按旧增量规则读取新观察。

释放队列容量、原设备归属及新版无标记协议见[进程合同](sandbox.md#桌面运行轮次核验与旧标记回收)。Windows转换/MCP/Skill与浏览器接线见下节；其余系统临时目录、文件/网络限制及硬配额沿DISK/SBX对应平台验收。

### 外部进程持续预算

2026-11-10，`ProcessStorage`统一Windows本机Office、Skill和MCP进程的磁盘生命周期，复用`createExecutionStorage`、`reserveOwnedDirectoriesWrite`和既有Windows Job Object后端。调用前持久保存账号/工作区/任务scope、执行器位置、Job随机名称、Windows SessionId及目录身份；工程目录、私有运行目录、Skill可写环境和ReCAD/RePDF持久文档目录一起进入范围计量。初始窗口为每目录256KiB/16文件，按剩余额度裁剪；每2秒采样与原有每秒预算检查沿共用实现运行。

私有路径为`<executor>/process-jobs/<scope摘要>/<随机代次>/`，三个环境变量`TEMP/TMP/TMPDIR`指向其中的`tmp/`。scope摘要保留SHA256前96位，以16字符base64url编码；代次以22字符编码完整UUID，缩短Windows原生工具内部路径，并保持旧24字符十六进制scope/36字符UUID目录的恢复能力。稳定scope父目录用于连续计量，结束清除当次代次目录，空scope父目录保留供后续调用复用。目录或inode变化时保留现场和预留。

Office输入副本、输出、独立profile及TEMP统一纳入私有目录，真实引擎等待整个Job自然完成；取消、超时或预算压力请求整树停止。Skill在进程启动前保存Job身份，结束先等待退出，再验证结果与预算；清理失败保存`cleanup-pending`和原执行结果，后续flush恢复停止、清理与结算，完成状态随后恢复。心跳在清理前停止并等待最后一次写入。

MCP继续复用Pi官方客户端、stdio/HTTP传输、tools/list、工具schema、认证与取消，仅Windows宿主到runner的控制通道使用JSON行桥接。runner及本地stdio后代共享Job，显式环境白名单和连接器env继续生效，TEMP始终指向受管目录。成功调用后会话保持监测，空闲期间后台超额同样停止。会话按原conversation键跨run复用，最新run控制释放归属；旧run释放保留新run会话。释放回执等待同run在途工具、MCP及预算恢复完成。

回收顺序固定为OS零成员证明 → 释放该进程代次的能力租约 → 核验并清理私有内容 → 扫描保留工程/环境/文档数据 → 结算 → 移除当次空目录。宿主崩溃后按原Job和SessionId恢复；退出或目录身份待核对时保留预留。普通工程成果、Skill环境、MCP持久文档按其原保留规则管理。能力依赖闭包的代次绑定与跨协调目录恢复见[下方合同](#按进程代次释放能力资源)。

本层采用应用准入与采样停止，突发写入可在采样间隔内超过额度。Linux本机进程归属、系统硬配额以及其余使用系统TEMP的消费者分别按计划验收；云端继续沿已有Broker/容器合同。真实LibreOffice三类转换/渲染、超额后台写入、强杀宿主、停止失败/目录替换恢复、Skill清理恢复和Pi回归的版本证据见[本轮记录](../histories/evidence/2026-11-10-external-process-budgets.json)。

### 浏览器下载与缓存预算

收到下载终态与页面销毁证明后，Windows可能短暂保留待删除的子目录项。下载目录及页面目录使用最多10次空目录删除尝试，间隔25–225毫秒；每次重新核验原目录身份。身份变化立即保留现场，实际非空目录在重试上限后沿既有待回收路径处理。该等待覆盖原生句柄关闭后的可见性延迟。

2026-11-10，Electron Main的`BrowserHost`复用服务端`BrowserStorage`和`reserveOwnedDirectoriesWrite`。每个下载独立原子预留，scope取可信账号/工作区/任务；原始文件位于`cache/browser-downloads/<profile摘要>/<工作区及任务摘要>/<页面代次>/<下载UUID>/payload`。profile父目录参与账号计量，稳定任务根参与工作区/任务汇总；私有页面及下载目录保存设备/inode身份。源码与安装版通过各自serviceRoot加载同一编译模块，Pi工具协议与公开SDK接口保持。

`will-download`设置私有路径并暂停接收，已知长度申请完整字节额度，未知长度从256KiB开始滚动申请，每秒扫描和检查。Chromium暂停与异步准入之间仍可能创建初始临时文件，预算拒绝后等待`DownloadItem.done`再清理；原预算错误与次生清理错误分别保存。单项上限64MiB、每页20项保持。并发下载分别占用额度，完成但尚未关闭页面的原始文件继续保留预留；最终工程文件沿既有发布预算另行计量。未知长度写入及进程突发写入沿采样控制，系统硬配额按平台门槛验收。

下载完成时验证实际长度及文件身份，保存时通过同一文件句柄有界读取，检查普通单链接文件、inode、长度和修改时间。`.crdownload`重命名引起的ENOENT扫描最多重试两次。页面关闭先取消下载并等待WebContents销毁、全部准入/下载终态及在途操作，然后验证并清理私有目录，结算零占用。停止证明失败、目录替换或清理失败保留待重试状态；`clear/dispose`等待在途创建和失败关闭的收尾，成功后移除监听器。下载的终态在清理完成后发布。

持久profile通过Electron公开session API的`cache:false`关闭HTTP缓存，现行路径选择沿下节`session.fromPath`合同；首次打开profile和最后页面关闭时调用`clearCache/clearCodeCaches`清理可再生成缓存。cookie和localStorage沿原资料保留，真实Electron退出重启已验证；缓存清理失败可以在后续关闭/清理中重试。

正常下载与关闭的版本证据见[首轮记录](../histories/evidence/2026-11-10-browser-download-budgets.json)。强杀恢复和完整资料沿下节合同。

### 浏览器强杀恢复与完整资料预算

2026-11-10，Windows宿主在页面建立前记录Electron主进程PID、Windows创建时间、可执行文件、登录会话和sessionData路径。页面代次另持有持久预留，覆盖暂停或准入拒绝期间Chromium已经写出的临时文件；每个下载继续独立预留。桌面启动在后台恢复旧记录，浏览器入口等待恢复结果，失败对象保留供重试。

恢复先取得原预留的所有权；原宿主存活时保持原记录。`browser-process-proof.mjs`核对旧进程创建时间，再通过Windows进程快照找到同可执行文件、同Windows会话及精确`--user-data-dir`的残留Chromium进程，排除当前宿主及其后代。终止前用同一Windows句柄复核创建时间和映像路径，等待退出并重新枚举至匹配残留为零。元数据缺失、进程代次变化、登录会话不同或停止超时均保留预留与目录。页面及下载目录继续核对设备/inode；完成和进行中的原始下载回收后结算，持久资料按实际保留内容结算。多个桌面home共用协调账本时，各自核对sessionData归属。

Chromium网络服务使用自己的原生沙箱。本轮曾测试在主进程外补挂Windows Job，实际出现子进程拒绝归属和网络服务反复重启，已撤回该路径；现行方案保留Chromium沙箱，使用上述句柄/创建时间/目录归属证明。其他Office、Skill和MCP继续沿原Windows Job生命周期。

完整资料监测覆盖Cookie、localStorage、IndexedDB、ServiceWorker、CacheStorage及profile内其他文件。新资料使用Electron公开`session.fromPath`和`<sessionData>/bp/<完整SHA256>/`短路径，避免Windows CacheStorage内部哈希目录超过原生路径长度；已有`Partitions/zelos-browser-<SHA256>`原路径优先复用。HTTP缓存继续关闭，HTTP/code cache在首次打开和最后页面关闭时回收；持久站点数据保留。

`storage.budget.limits.browserProfileMiB`默认256、`browserProfileFiles`默认20000，接受正整数或null；`storage.budget.accounts.<ownerId>`可以覆盖这两个字段。profile按账号共享归属，同时参与实例/卷/账号预算；多个任务及工作区复用同一个profile观察器。每秒有界采样，Chromium文件重命名或目录内容变化最多补采两次。文件数、profile体积、账号和卷预算均可触发暂停；已有数据持续计量。

触发暂停后关闭该profile的网络入口和页面，以独立的短生命周期控制WebContents调用公开CDP `ServiceWorker.enable/stopAllWorkers`，核对运行worker归零，关闭连接并刷新持久数据。关闭事件在下载、页面及后台工作进程收尾后发布；并发页面关闭共享同一次后台停止操作。目录身份变化时保留文件现场。资料预算观察覆盖空闲session；退出时保留持久预留，下一宿主取得退出证明后结算，覆盖最后页面关闭后的Chromium维护写入。本层使用准入和采样停止，突发增长按实际保留体积计量；系统硬配额继续按平台门槛验收。

Windows实际验收包括强杀、残留进程停止、另一资料目录进程保护、已完成/进行中下载回收、替换目录哨兵保护、跨任务共享、CacheStorage超额与ServiceWorker停止，以及Cookie/localStorage/IndexedDB/CacheStorage重启回读。旧版缺少生产者身份的下载和未登记目录，按可信任务路径纳入计量并保留现场，历史身份补录及主动回收继续在DISK-05/06；Linux原生证明和对应profile持续预算按平台专项接入。[本轮证据](../histories/evidence/2026-11-10-browser-profile-recovery.json)。

### 插件附件与企业模型私有目录

2026-11-11，Windows插件worker与企业模型worker复用`ProcessStorage`的持久Job代次和退出证明。桌面插件由`LocalExecutor`传入可信账号、工作区、任务与执行器根；服务端模型在`createModelRuntime`及供应商包装层绑定相同来源的scope，重新包装供应商时保留该归属。存储坐标作为宿主参数传递，模型请求与插件消息继续使用原Pi协议。账号连接测试按账号归属，任务模型调用按任务归属。

私有代次包含`host/`、`worker/`附件目录和`tmp/`，三个TEMP变量统一指向`tmp/`；企业模型的HOME、USERPROFILE、APPDATA、LOCALAPPDATA和cwd一并指向该代次。凭据JSON、SDK认证/模型缓存和后台文件由同一观察器计量。缓存WebSocket继续按会话、凭据、网络及存储scope复用，五分钟闲置回收沿既有策略；期间持续监测预算。

插件大消息保留192KiB分帧、128MiB单条、256MiB缓冲及8附件限制。两端按声明长度取得独立原子预留后建立文件，输入队列等待异步准入；分块写入原文件句柄，结束从同一句柄回读并复核SHA256。私有根和附件子目录核对设备/inode；清理前核对文件身份与单链接属性。损坏、超额和身份变化保留原会话及恢复依据。成功、取消与关闭等待进程树退出、输出及接收队列结束，随后清理、结算，失败收尾保留重试对象。每份附件预留保存Job代次、私有根身份与scope，强杀恢复取得父预留并确认Job停止、目录清空后，结清匹配代次的中断附件预留，再结束父预留；正常结束和强杀后的全部held余额均有断言。

同一根的并发目录观察共享当前扫描，因为一次完整扫描会原子更新该根全部观察器；新附件复用已认证的代次目录映射，额度策略仍逐次读取。140次参数准备夹具固定两个测试模型，保留回入、回调和脱敏断言；大目录/附件另以真实40MiB请求→宿主回调→结果验收，避免把每次约0.95MB的全局模型目录重复传输叠加到无关回归。

服务启动恢复`cache/private-processes/<账号摘要>`下已登记的旧Job；桌面沿执行器现有启动恢复。旧v1临时标记只记录父PID，其文件保留待生产者树及目录来源核对，新Windows代次采用上述证明。Linux原生后端和容器侧附件额度沿平台专项；容器现有tmpfs上限保持，镜像源码清单同步包含共用附件准入模块。独立测试夹具使用自己的layout 3 home，防止把测试父目录登记成跨轮公共实例。

### Codemode完整输出与数字化核验目录

2026-11-11，codemode继续使用固定Pi的公开工具与输出回执。宿主收到`fullOutputPath`后，记录源文件设备/inode、长度、修改时间和SHA256，再持久保存恢复记录。完整输出以已声明大小取得账号/工作区/任务预算，沿共用不可变文件发布器流式写入任务历史；源文件在副本核验后清理。配额拒绝保留源文件和恢复入口，重启从原偏移接续附件发布，任务副作用保持原执行结果。恢复记录的原子替换同样纳入准入；失败诊断保存尽力执行，原待恢复记录持续保留。旧恢复记录在接续时补齐内容核对。

Pi 1.4.0的`CodemodeToolOptions`提供工具目录、models、appendEntry、mode与inlineBudget；已安装`output-files`将初次溢出文本与图片写到系统TEMP，当前公开选项未提供写入器或目录注入。本切片治理完整文本的接收、持久副本和恢复，初次SDK写入及图片临时文件继续列入TODO，优先跟进公开接口；宿主进程的全局TEMP保持现有配置。

独立数字化核验复用执行器的`SkillRuntime`、可信任务ID与`ProcessStorage`；单独调用使用受管私有状态根。临时请求、工作文件及TEMP沿既有Skill退出证明清理，固定能力缓存继续复用。原系统TEMP下每次新建整套核验状态的路径退出当前调用链。源码运行入口通过URL路径识别`.ts`，兼容tsx附加查询参数；真实核验使用已准备的源码Python环境。[本切片验证与源码指纹](../histories/evidence/2026-11-11-plugin-temporary-budgets.json)。更新暂存和进程代次租约由下方合同承接。

### 桌面更新暂存与助手恢复

`stageUpdate`将安装包、清单和固定安装助手复制到AgentHome的`cache/updates/<UUID>`。复制前一次预留三份输入的实际长度、1MiB助手元数据/日志余量及12个额外文件位；实例预算与卷余量共同准入。流式复制按声明长度限制，完成后逐文件核对SHA256；取消、输入变化或准备失败沿目录身份核验清理本次副本并结算。源安装包保持用户管理。暂存与启动恢复共用桌面传入的serviceRoot：源码使用apps/server，安装版使用resources/service。

暂存保存随机目录身份、安装包摘要、外部写入预留及`preparing/prepared/launching/handed-off/cleaning`阶段。启动助手前持久化`launching`；ready后交接并detach账本，使助手跨Electron退出继续执行。启动恢复重新取得预留；准备阶段可直接回收，已启动阶段需安装摘要匹配的`installed`或`rolled-back`回执及助手PID已退出。状态缺失、PID仍存在、结果待核对和目录替换保留文件及额度；下次启动或有界重试继续核对。恢复尝试保留可再次接管的detached状态。

本项覆盖更新输入副本与固定元数据余量；助手日志使用预留余量，持续硬限额列入后续部署能力。程序安装目标、备份及失败安装目录继续沿[Windows升级与回退合同](packaging.md#windows-长路径升级与卸载2026-11-05)管理。测试使用小型安装包数据和真实PowerShell助手，验收跨父进程退出及两类终态回执；完整安装、回退与GUI操作随安装交付任务验收。[阶段证据](../histories/evidence/2026-11-11-update-resource-lifetimes.json)。

### 按进程代次释放能力资源

Windows `ProcessStorage`为每个随机Job创建独立`StorageResourceUse`；Skill原生/嵌入能力和MCP本机文档准备沿该消费者取得完整依赖闭包。每30秒续租，租约异常进入同一取消信号。MCP会话跨run保留同代次，最后会话释放/空闲驱逐/失败清理等待Job退出后释放；旧run释放保持较新会话。

每次获取租约前，在身份核验过的私有目录写入协调目录日志；租约actor和consumer同时记录Job代次。关闭等待在途获取/续租结束，OS零成员证明成功后，按本机host和精确代次释放相应协调账本的租约，再清理私有内容。启动恢复读取持久Job/SessionId和协调目录日志，执行同一顺序；多个外置能力协调目录均可回收。并行代次保持各自租约，停止证明失败、日志损坏或目录身份变化保留待核状态，恢复重试保持幂等。

直接加载到宿主的模块继续沿宿主寿命；Linux及缺少原生归属证明的外部消费者沿既有进程级保护，后续接入对应平台。已验证真实Job并发共享、失败停止、宿主强杀、跨协调目录、日志损坏、真实Skill释放与MCP复用/关闭，以及最后消费者退出后的四资源闭包GC，见[本轮证据](../histories/evidence/2026-11-11-update-resource-lifetimes.json)。

### 资源登记、租约与在线回收

2026-11-08第三切片提供 `StorageResources`、`collectStorageResources` 与宿主CLI入口，已通过本机真实进程和Windows独占文件验证。第四切片已将能力清单/归档/展开目录/准备记录绑定到同一资源图，并接入文档Worker及进程级使用租约；第五切片接入自动维护与旧退出清理协调，具体见下方合同。外部进程树回收、浏览器等其他类别与账号API投影继续在DISK-04/06/07接入。现存未登记目录由只读库存报告。

登记使用同一协调账本，保存受管区域、允许类别、资源身份、规范相对路径、物理键、版本族、账号/工作区/任务归属、任务状态、最后使用、固定保留、离线需要及状态版本。每个资源经过完整有界元数据扫描，记录设备/inode与元数据指纹；普通扫描可按需生成清单。路径包含关系的重复资源登记会拒绝，协调账本自身排除在受管资源区域外。登记上限20000个活动资源，依赖闭包上限4096，活动租约上限8192。

持久引用与依赖边共同保护资源。租约绑定资源、消费者、主机、进程身份和Worker线程，默认120秒；每个消费者独立取得token，整个依赖闭包随同租用。过期租约重新获取时生成新token，旧token释放保持幂等。到期核对只自动处理已证实退出的本机主线程直接宿主消费者；外部进程树、Worker和未知设备继续保持引用，等待各执行器提供回收证明。租约与GC claim共用事务，已进入回收的资源会拒绝新增租约与引用。

`capability.keepVersions` 默认2：保留最新版本和至少一个回退版本，活动引用、离线保留和pin继续优先。候选按下载/展开暂存、下载缓存、终态临时产物、失败现场、预览/观察、能力版本和日志的顺序选择，同类优先较大资源；候选始终遵循最少一天闲置、类别保留和任务终态要求。`storage.cleanup.enabled=false` 同时暂停在线登记资源回收。

回收状态依次为 `ready → claiming → quarantined → deleted`。事务先取得claim，重新核验根、父路径、设备/inode、完整元数据指纹与引用，随后持久保存删除清单，原子移动至登记根的 `.storage-trash/<资源ID>-<标识>`。移动后再次核验并保存隔离阶段。实际删除仅对清单中的文件执行unlink，目录按深度倒序执行空目录rmdir；每项删除前检查路径与身份，文件继续核对指纹。目录元数据随子项删除而变化，恢复时以目录身份和空目录检查为依据。清单外新增文件使目录保留并进入可追踪重试。

删除清单最多50000条、8MiB；一次调用默认处理32个资源、256个目录项、5秒，参数上限100个资源、10000项、60秒。大资源扫描可由调用方增加本批时间；扫描尚未完整时保留原文件。取消和批次上限保存进度、交还claim；Windows占用和普通I/O失败按5秒起的指数退避重试，最多8次后保留为failed。身份或路径变化保留为changed。崩溃恢复核对原claim进程退出，依据prepared/quarantined持久阶段接续，覆盖移动后未记回执、删除后未记回执以及部分清单完成的窗口。

报告区分 `unlinkedBytes`（本轮成功unlink的逻辑字节）、`missingEntries`（恢复时已缺失的清单项）与前后statfs卷可用空间；物理实际回收量保持null，卷变化包含其他进程写入影响。硬链接按登记物理键参与候选用量去重，删除别名导致元数据变化时保守保留剩余条目。回收报告最多保存50份，单次条目列表上限100；预留操作及资源墓碑的历史轮转见下方元数据合同。Node路径API提供应用层核验；原生handle相对操作、恶意并发路径替换的系统防护沿SBX补齐。

源码CLI新增：

```powershell
node apps/server/cli-entry.mjs storage status --home C:/Users/zhouh/.zelos
node apps/server/cli-entry.mjs storage gc --online --dry-run --home C:/Users/zhouh/.zelos
node apps/server/cli-entry.mjs storage gc --online --home C:/Users/zhouh/.zelos --max-entries 256 --timeout-ms 30000
```

`status`与在线dry-run通过只读SQLite连接查询已经登记的根、预留、活动租约、持久引用、候选、跳过原因和最近五份回收报告，缺少账本返回uninitialized；读取旧账本时提示先通过实际写入入口升级格式。执行入口支持服务保持连接时使用，省略`--online`继续沿本地退出维护合同。当前CLI面向有文件系统权限的宿主管理员，账号API需采用后续经过认证的范围投影。根身份或卷测量错误保留明确状态。固定版本、61项完整回归及临时数据回收见[证据](../histories/evidence/2026-11-08-storage-resources-gc.json)。

共享资源锁现按资源锁路径建立独立身份。此前proper-lockfile以缓存目录作为内部键，两个不同资源交错持锁会互相覆盖；独立回归已复现旧版 `ERELEASED`，修复后完整资源准备与取消回归通过。

验证入口为 `pnpm run test:storage-governance`，它把测试运行数据集中到 `.Zelos-temp/storage-governance/run-*`，监测128MiB/25000条目预算，结束后回收本轮目录；加 `--consumers` 同时运行真实PDF/Office/OCR、Worker取消和Skill资源准备，`--only=<测试名,测试名>`支持有界专项回归。账号任务派发、上传/成果导出、外部进程回收与迁移后的根重绑定仍按活动计划接续。

### 协调元数据的有界保留

`storage-history.mjs`统一处理空间预留回执、已释放租约和已删除/替代资源记录。每次新预留、资源登记、消费者获取和在线维护按相应类别分批轮转；CLI展示保留门槛和各根记录数量，GC报告列出本轮移除的元数据条数。schema 7为终态资源增加`closed_at`，旧终态记录升级时以升级时间开始计算保留期，已有引用与租约保持原值。

- 空间预留回执保留30天，20000条为协调器准入上限。活动预留、待对账的overdrawn记录继续保留；达到容量时新操作收到`STORAGE_HISTORY_CAPACITY`，查询、取消、结算和已有回执复用继续可用。任务/工具副作用回执沿原有持久存储合同。跨过30天的存储预留操作ID由调用方重新建立新操作身份。
- 过期回执移除前，把各scope尚未包含在快照中的actual增量合入同一个usage快照，保持测量时间和基线；缺少测量的scope继续标为missing。已覆盖的增量直接移除，活动预留维持单独计量。完整扫描随后刷新快照，轮转事务增加根revision使并发扫描重新核对。
- 已释放租约最多保留最近4096条，超过30天可提前轮转；旧token释放保持幂等，续期返回租约已变化。活动租约始终保留。
- 已删除/替代资源保留最近2000条、最长30天，并继续核对持久引用、活动租约、未完成删除清单及活动父依赖。存在这些恢复依据的记录继续保留。受管区域登记持续存在，使旧退出维护保持正确的区域归属。
- 默认单批最多256条预留回执、256条资源记录和512条已释放租约；消费者获取时可清理至8192条租约历史。根、受管区域和usage范围分别设1024/4096/20000条准入上限，实际SQLite页与WAL继续使用前述容量控制。

容量准入、分层用量保持、重复回执、活动/超额保护及schema6升级经过本机验证；[当前源码和完整/专项运行记录](../histories/evidence/2026-11-08-storage-history-retention.json)保留首次夹具表示差异与修正结果。

### 常驻自动维护与退出清理协调

`StorageMaintenance`由服务端Nest生命周期和桌面LocalExecutor启动/关闭，复用同一登记资源清理器。启动、每分钟检查、任务结束、资源释放、插件卸载和预算压力发出维护提示；进程内250ms合并请求，正在运行时只保留下一批提示，关闭时取消并等待当前批次。持久调度记录在同根的多个进程间合并工作：普通事件最小60秒、压力事件最小10秒；空闲周期沿`storage.cleanup.intervalHours`（默认24小时）。未完成批次按分钟接续，资源I/O重试沿既有退避，根级异常另记代码并指数退避到1小时。每次默认最多4个根、总时间预算5秒，并轮转根游标。

schema 6的根维护锁将在线GC与旧退出清理互斥。锁绑定主机、进程及线程，确认本机进程退出后才自动接管；活动或未知所有者保留。旧清理器持锁后读取已登记区域，跳过区域内路径及包含该区域的父候选，资源登记事务同步核对旧维护锁。这使退出维护与在线租约保护保持一致，常驻数据库查询及其他路径任务继续工作。

自动维护仅打开已存在的协调账本与已登记根；已移除的目录保持缺失状态。每个根重新读取自己的保留配置，`storage.cleanup.enabled=false`暂停登记资源自动回收。CLI状态附带维护所有者类型、最近/下次检查时间及失败代码；回收报告记录触发来源并沿50份上限轮转。状态和自动维护共用固定入口发现：传入state目录、其cache/native-runtimes，以及能力缓存的objects/runtimes/prepared；能力缓存沿ZELOS_CAPABILITY_CACHE覆盖。仅打开既存协调账本，按账本去重并限制在所发现范围内；共享账本其他项目列为detachedRoots，缺失/异常入口保留诊断。每批4根/5秒预算跨账本共享，轮转游标包含账本身份，外置缓存的释放和压力提示同样触发。插件/预览/下载登记、自定义根及账号状态投影继续接续计划。[发现验证](../histories/evidence/2026-11-08-storage-root-discovery.json)。

真实数据库长连接、四个服务进程竞争、维护进程kill、旧清理协调、突发请求合并、关闭等待及实际服务/桌面生命周期均通过。编译及91项本机组合回归、测试目录回收、源码指纹见[自动维护证据](../histories/evidence/2026-11-08-storage-automatic-maintenance.json)。

### 能力发布与消费者生命周期

`storage-resource-lifecycle.mjs`集中提供发布互斥和使用租约，继续复用原有 `sharePreparation`、资源锁、摘要校验、下载/导入及原生展开流程。`lockManagedResource`先取得资源文件锁，再在协调账本建立绑定主机/进程/线程的准备标记；准备、校验、修复、登记和依赖提交都在该标记内。新租约和GC claim同时检查准备标记，已有消费者可以继续读已验证的资源。实际替换前调用 `assertMutable`，存在活动消费者时保留旧目录并返回 `STORAGE_RESOURCE_IN_USE`。主线程直接发布者崩溃后的标记接管需进程已退出；未知Worker或设备状态保留标记。

普通资源身份变化继续遵循引用校验。固定版本的download/capability资源在持有准备标记、活动租约为零、类别/版本/归属匹配时，允许重新发布后更新物理身份与generation，同时保留原resource ID及依赖边。这样已固定的能力清单可继续引用修复后的同版本资源。准备记录内容一致时保留原文件与preparedAt，避免每次准备改写正在使用的清单。

能力准备登记四类实体：manifest和archive为download资源，runtime和prepared record为capability资源；prepared record依赖前三项。运行目录沿既有descriptor/sourceIndex摘要生成，归档沿SHA256保存。一次共享准备持有直接宿主临时租约，调用方通过独立 `StorageResourceUse` 保持实际使用寿命；每个消费者租用完整依赖闭包。离线导入为归档、清单与准备记录设置offline保留，普通后续读取保持该标记。宿主可通过 `setProtection` 显式调整pin/offline，面向账号的管理入口继续后续接入。

| 使用路径 | 当前租约寿命与回收依据 |
| --- | --- |
| 仅准备/离线导入 | 共享准备完成后释放临时租约，依赖边和离线标记继续生效 |
| 本机文档、DocumentsService、OCR | 显式消费者每30秒续租；取消信号包含租约故障；等待Worker.terminate成功后释放，终止失败保留租约 |
| 宿主import/require加载的内置模块 | 直接宿主进程寿命；模块可继续使用至进程退出，随后按已核实退出流程对账 |
| Windows本机MCP准备、Skill原生/嵌入资源 | 绑定ProcessStorage随机Job代次；确认进程树退出后释放，宿主强杀后沿私有协调目录日志恢复 |
| 其他外部能力消费者 | 保留既有进程级external保护，对应平台归属证明与释放继续接入 |

消费者账本只在操作期间打开，续租使用既存协调文件；协调目录消失时返回错误并保留明确状态。`close({reclaimed:false})` 停止本地续租并保留活动租约；Windows受管消费者随后在OS退出证明下通过精确代次结算。跨平台兼容租约继续保留原保护，详见[代次释放合同](#按进程代次释放能力资源)。

当前能力/文档消费者验收、源码指纹、测试夹具清理及下一动作见[接入证据](../histories/evidence/2026-11-08-storage-capability-lifecycle.json)。旧退出清理的区域仍为预览和日志，本切片登记的能力对象/运行目录位于独立区域；预览登记前需先完成两种清理入口的共享协调。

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

本节描述已实现的本地退出清理。2026-11-08 用户确认优先补运行中的磁盘预算与自动回收；新增合同见[磁盘治理](sandbox.md#磁盘治理合同)，唯一实施清单见[DISK-01–08](../exec-plans/active/platform-roadmap.md#磁盘治理与沙箱演进实施顺序)。下列默认值与运行入口在相应改造验收前继续作为当前基线。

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
