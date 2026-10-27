# 固定项目交付合同

Zelos 后端为固定程序（包括 XDTerminal）生成 `zelos.project-output.v1`。交付由宿主读取已登记、独立核验且版本匹配的文件生成，模型负责的业务 JSON 保持原样。

数字化图纸场景复用该入口。其 `drawings[]` 项使用 `format="zelos.digitized-drawing.v1"`、`directory` 和 `result`，`result` 指向 `digitization-result.json`，按原始页序关联各页 DXF、MCDESIGN JSON、PDF 和核验证据；端子排场景继续提供原有 `result` 与 `spreadsheet`。详见 [XDTrace 场景](xdtrace-digitization-scene.md)。

## 目录与入口

```text
deliverables/
└── <projectTaskId>/
    ├── manifest.json                 # 固定解析入口，最后原子发布
    └── r<version>-<revision前16位>/   # 每版独立保存
        ├── manifest.json             # 本版索引副本
        ├── summary.json              # 项目状态、覆盖计数、逐图输出映射
        ├── sources.json              # 完整原图清单及分类依据
        ├── relations.json            # 跨图关系及证据引用
        ├── checksums.sha256          # 文件及索引的 SHA256 清单
        └── drawings/
            └── <原图SHA256前16位>/
                ├── terminal-result.json
                ├── terminal-result.xlsx
                ├── manifest.json
                ├── review-queue.json
                ├── validation-report.json
                ├── terminal-review.html
                ├── raw/、evidence/…  # 保持单图成果的内部相对结构
                └── attachments/     # 原件及结果目录外的转换附件
```

文件夹名只使用固定名称和身份，显示名称从 `sourceManifest` 中的引用读取。短哈希出现冲突时导出失败，完整 SHA256 始终保存在索引中。附件以原路径的短哈希加扩展名命名，`files[].originalPath` 保留原路径，便于恢复转换引用。

新识别子任务的工作结果目录默认 `deliverables/`。主任务 `verify_project_delivery` 的 `directory` 参数默认该值；历史任务可以显式传入已有目录。项目层的目录和单图层分别处在各自隔离工作空间。

工作空间根目录下的 `deliverables/` 保留为输出。根目录原件清点会跳过它，避免后续运行把旧成果重复登记为原图；明确指定该目录作为输入时仍可读取。

## 程序读取顺序

1. 读取固定入口，检查 `schemaVersion` 和目标 `projectTaskId`。
2. 保存 `revision`、`version` 和 `revisionDirectory`；本轮读取始终使用这一份索引。
3. 按 `entries` 展示全部原图及状态。`drawings` 只提供已核验成果的 JSON、Excel 路径；其余条目仍保留缺交、未核验或执行失败状态。
4. 文件的 `path`、`drawings[].result`、`drawings[].spreadsheet` 均相对 `revisionDirectory`。可直接从磁盘读取，或用 `fileId` 下载。
5. 比较 `bytes` 和 `sha256` 后解析业务 JSON；原图按 `sourceId` 关联，子任务按 `taskId` 关联。
6. 分别展示 `executionStatus`、`deliveryStatus` 和 `reviewStatus`。识别准确率有独立证据与复核流程，`recognitionAccuracyVerified` 保持 `false`。

宿主先写完整版本目录，最后原子替换固定入口。导出中断保留此前入口；重试会核对已写文件，相同版本幂等，已存在的不同内容会报错。低版本输出无法覆盖高版本入口。摘要、来源清单、关系表和校验表由同一索引生成；标准 ZIP 包含同样的路径和字节。

## 接口与备用读取方式

应用会话接口：

| 方法和路径 | 返回 |
| --- | --- |
| `GET /api/tasks/:id/project-output` | 标准索引 JSON |
| `GET /api/tasks/:id/project-output/manifest.json` | 索引文件 |
| `GET /api/tasks/:id/project-output/summary.json` | 项目汇总 JSON |
| `GET /api/tasks/:id/project-output/sources.json` | 原图清单 |
| `GET /api/tasks/:id/project-output/relations.json` | 跨图关系 |
| `GET /api/tasks/:id/project-output/checksums.sha256` | SHA256 清单 |
| `GET /api/tasks/:id/project-output/archive.zip` | 标准目录 ZIP |
| `POST /api/tasks/:id/project-output` | 重新物化固定目录，仅任务所有者 |

A2A 凭证使用相同的只读路由，前缀替换成 `/api/a2a/tasks/:id/project-output`。逐文件下载沿用 `/api/a2a/files/:fileId`。A2A 的 Task metadata 包含 `projectOutput.manifestUrl`、`archiveUrl` 和 `manifestPath`。旧 `project-manifest`、`project-archive` 及已有业务 Schema 保持兼容。

项目终态后自动物化目录，包括 `blocked`、`failed` 和 `cancelled` 的部分交付。导出以独立宿主操作运行，在 Agent 执行租约结束后继续完成。`project_output` 事件依次记录 `publishing` 和 `ready` / `failed`；失败可通过 POST 重试。服务重启遗留的发布中状态会显示为可重试中断。目录物化失败时，JSON 接口和逐文件下载继续从登记版本读取。桌面模式在本机从不可变快照复制，云端模式在任务工作目录生成；本机设备文件继续遵循现有本机存储策略。

`GET /api/tasks/:id/project-delivery` 提供宿主最新汇总及 `output` 发布回执。桌面终态卡片独立刷新发布进度，展示汇总版本、固定入口和标准 ZIP；“生成标准目录”仅触发交付发布。模型通过 `get_task_state` / `finish_task` 获取当前逐图核验进度及发布时机。历史最终回复保留当时的记录，当前状态由宿主卡片展示。

当项目已完成全部逐图核验、执行仅被标准目录发布检查阻塞时，宿主发布成功后同步 `tasks.status=completed`、执行检查、项目汇总及 A2A 终态缓存。标准清单同时升版并使用 `executionStatus=completed`，`reviewStatus=pending` 单独保留。`project_completion` 事件保存原始阻塞检查及摘要；新 `execution` / `state` 事件更新当前展示，保持原执行耗时。发布失败保留原状态；其他失败检查、待完成步骤、未确认回执及待答问题继续参与完成判定。旧任务可通过“同步完成状态”再次执行相同发布流程。

页面移除重复的“任务存在待处理项”卡片及“继续执行”按钮，待人工复核在交付区域单独标记。发布状态变化后刷新任务详情，运行记录展示更新后的检查结果。本机项目在结束、失败或中断后，通过原对话发送消息继续处理；同一会话保留原图清单、协调关系、子任务、核验记录与已发布版本。A2A 服务任务及已有后续补跑的历史项目继续遵循各自的关联运行合同。

新建图纸场景及补跑继承 `zelos.terminal-quality.v1`：每张裁图需实际查看并保存哈希回执，每行核对字段角色、连接片及组成员。`recognition-audit.json` 随单图成果归档。详细约定见 [逐行视觉核对与字段约定](../skills/terminal-strip/references/recognition-audit.md)。历史交付沿用原核验策略；新策略的覆盖计数与原图准确率评分分别记录。

这些读取方式提供三条路径：JSON 接口配合逐文件下载、固定磁盘入口、标准 ZIP。接收端可以选择其中一条，使用同一份 SHA256 规则检查文件。

运行时 Schema 由 `apps/server/src/project-contracts.ts` 定义，索引和汇总的发布版本分别位于 `docs/contracts/project-output.schema.json`、`project-summary.schema.json`。旧第六轮任务的人工归档目录保留原样；部署新版本后可显式导出标准目录。

## 验证与部署记录（2026-10-18）

服务端构建通过。本次定向回归 40 项通过：交付/生命周期/本机工具/调度恢复共 21 项，独立桌面进程与 WebSocket 端到端 16 项，原件清点和配置层级 3 项。涉及 Python 的测试使用已安装识别工具环境，通过 `ZELOS_TERMINAL_PYTHON` 指定解释器。

覆盖目录、接口与 ZIP 的字节一致性，真实 JSON/Excel 宿主校验，本机不可变快照复制，中断重试与旧入口保留，路径及 SHA256 异常，完成/阻塞/等待中取消后的自动落盘，以及失败后的 API 读取与重试。当时的测试遗漏了协调任务完成后关闭执行租约的场景；2026-10-19 已补齐该回归并修复。

## 第七轮修复与实际发布（2026-10-19）

- 原因：终态发布沿用了已关闭的 Agent 执行租约；结项前查找标准目录的提示又与宿主发布时机冲突。现由独立宿主流程在执行终结后发布，模型获取实时逐图进度，桌面获取持久发布回执。
- 回归：服务端业务 86 项、场景加载 3 项、Python 识别与交付 84 项全部通过；前端全量 178 项和新增发布状态 2 项通过，交付 UI 8 项通过。按最新安排聚焦业务回归，自动压缩专项停止。
- 部署：`zelos-app:seventh-business-fixes` 已启动且健康；服务端 567 个构建文件与本地匹配。桌面重新打包、重启，286 个服务文件及 Web 入口哈希匹配，随包 CAD/PDF 运行检查通过。数据卷仍为 `zelos-local-data`，Docker 数据盘仍在常规目录。
- 实测：通过 Computer Use 打开主任务 `aaef0115-8cec-41d5-b19b-326dc778a78b`，执行“生成标准目录”，下载标准清单和 ZIP。项目根下固定入口已落盘，版本目录为 `r4-cbd81b92b7341c39`。
- 校验：11 份图纸、714 个登记文件及 5 份标准文档的磁盘/HTTP 清单/ZIP 内容一致，40 份原图哈希全部保持。ZIP 为 76,791,623 字节，SHA256 `c5cdff31b22e86b5b76216a2638cb342ac033f5cc4cad9c191768e8ce08b49a5`。
- 首次发布 v4 时交付 `complete`、人工复核 `pending`，任务状态仍为 `blocked`；后续终态同步已修复这一残留状态。新增质量策略已部署，历史识别字段及其 49 条机器复核、4 项父任务发现保留原版本，按原图复核推进。

证据保存在 `.qa/seventh-fixes/`：`business-regression.log`、`deployment.json`、`desktop-build-verification.json`、`standard-delivery-audit.json`。

## 第七轮终态同步及对话续接（2026-10-19）

- 状态同步回归：服务端 48 项、前端 180 项通过；移除额外继续按钮后，补充前端 20 项及服务端 2 组对话/项目生命周期回归通过。
- 实际检查时，第七轮任务已显示“已完成”，标准入口为 v5，revision `1aa578b235aa45f9d6634d6768ce9d59f40cd573b913f4329b96cbe1c79a64b3`。运行记录的旧检查异常已消失，交付区域单独显示“待人工复核”。磁盘清单为 `executionStatus=completed`、`deliveryStatus=complete`、`reviewStatus=pending`。
- 原始阻塞检查及模型最终回复保留为历史记录。宿主后续检查通过 `project_completion`、`execution` 和 `state` 事件同步当前状态。
- 构建、部署及磁盘核验证据保存于 `.qa/seventh-state-sync/`。
