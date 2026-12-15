# DOC-11：ReCAD / RePDF 本地 API 与三项目 Agent 完整接入改造计划

## 接续摘要

- **用户目标与来源**：2026-11-25 用户要求把 `recad`、`repdf`、`XDTerminal`、`XDTag`、`XDTrace` 一起考虑，默认安装 npm 包后通过本地 API 调用，保留项目内和独立 Agent 的完整能力，并要求形成详细计划交给 Gemini 实施。
- **交付状态（2026-11-26 第二轮整改关闭及最终汇总）**：第 16.9 节所列全部 **F01—F07 本地缺陷与验收缺口已全部修复并完成无替代实测验收**（含 WSL2 Ubuntu 活跃子进程强杀与超时清理 `3/3`、标准 `--allowedTools` 无 `bypassPermissions` 的真实 Claude `local`/`attached` 重连、零开发源码路径的 `XDTrace`/`XDTerminal` 独立交付、去重区分的 `XDTag` 引擎 `19/19` + `@xdtag/server` `9/9` (`94/94`)、以及隔离 `160.95 MiB` PDF + 20 页矢量 + 2,000 实体 Bundle 大负载压测）。第二轮总门禁 [master-verification-gate-r2.json](../../../../XDTrace/.xdtrace-temp/local-api-remediation/stage6-r2/master-verification-gate-r2.json)：`requiredTotal=71`、`requiredPassed=65`、`failedIds=[]`、`missingIds=[]`、`pendingExternalIds=6`（仅公共 npm 发布 `A01-public-npm-registry`/`V01`、Docker 守护进程实机构建/运行 `A09-container-runtime`/`V26` 与外部云端 A2A 部署 `A06-external-cloud-a2a`/`V23`）。详见[第 16.10 节第二轮整体验收](#doc11-round2-verification-20261126)。
- **唯一执行清单**：第 10 节维护 LAPI-00—23 状态；[第 16 节整改清单](#doc11-remediation-20261126)与[第 16.10 节](#doc11-round2-verification-20261126)维护 R01—R11、H01、F01—F07 与 V01—V28 逐行证据与分类验收报告。各仓仅维护导航指向本文件，整改勾选集中维护。
- **核心决定**：三项目各自拥有本地文档运行环境；Node 通过异步 API 调用；项目内 Agent / Python 接入宿主持有的执行入口；独立 Agent 使用自有 stdio MCP / CLI；HTTP / HTTP MCP 保留为显式远端适配。
- **实施默认**：复用现有 DocumentStore、JobQueue、计算 Worker、存储保护和协议。包内受管进程负责同步入队及计算调度，宿主 API 保持异步；通过本地 IPC 接入外部 Agent/Python，默认运行链退出 CAD/PDF TCP HTTP 监听。
- **当前冻结制品身份（第二轮同步更新，2026-11-26，[stage5-frozen-artifacts-r2.json](../../../../XDTrace/.xdtrace-temp/local-api-remediation/stage6-r2/stage5-frozen-artifacts-r2.json)）**：
  - `zelos-recad@0.5.0`（能力 36，保持不变）：`C:/Users/zhouh/Desktop/recad/build/zelos-recad-0.5.0.tgz`（`32,248,992` 字节，SHA-256 `2797c41a188f4a22db8c401d1a1dc63ea310268599a584bdab311ed8fb3c8c75`，SRI `sha512-xDqXsm8kQb3ksynGoHW4TvfpRhwQa41QkVsSMYTdjeFnGgByXLAuxFUIMsOcC5cqoWMXvvVoF90ZR8UNo5mt0A==`，构建指纹 `21da237a90ad53d5f85a68f9b240b43628ed7225479be0c8b366b2304b723acf`）。
  - `zelos-repdf@0.3.0`（能力 3 / 证据 4，保持不变）：`C:/Users/zhouh/Desktop/repdf/build/zelos-repdf-0.3.0.tgz`（`180,765` 字节，SHA-256 `06727f2e71fab642a780be6fb3db017695c98fd14ccc2f90b65a526da1406ee5`，SRI `sha512-hfyZez+mnOfE1TeOx/etCjAfP5YJjSH4gJdd0BSspDQV1kRYHRXXjJCkVd3dA095pkpFKfxh7aTScqXYJMJ3JQ==`，构建指纹 `b30103a42b5d34d1cc70abc2eace7c6b1b326c0d6646b37d6839b3b8fca7abfe`）。
  - `XDTrace.SkillDistribution/1`：`C:/Users/zhouh/Desktop/XDTrace/.xdtrace-temp/sd-r2/release-Ayp2o4`（11 制品/30 文档/29 依赖，`distribution.json` SHA-256 `200679cf72d7942eb85e6fa5a78a2a137375cb4eb5481ecbee09452bcc7b10a0`；已干净安装至 `.xdtrace-temp/local-api-remediation/stage6/skill-installed-r2`）。
  - `XDTerminal` wheel 与 Skill 包（第二轮重建）：`xdterminal-0.1.0-py3-none-any.whl`（`940,466` 字节，SHA-256 `6190a0e0372819907b80d67275646ef0b172519e51097ce0ecb74005fca5c3d5`）、`xdterminal-cabinet-wiring.zip`（`548,719` 字节，71 文件，SHA-256 `fd4e6d6c0cdeb16c2baf9aed10cb349286f305039f5303a0975ede2bc5d7a9eb`）与 `zelos-skill-r2.json`（`1,386,504` 字节，SHA-256 `066309d098249def6d55456db2063f53ae7a0e7ae64a71c4501c1d215ac171c9`）。
  - 四消费端 5 处工作区安装（`XDTag`、`XDTerminal`、`XDTrace`、`Zelos/apps/server`、`Zelos/skills/digitize-drawing/runtime`）+ 第二轮独立 clean-install `SkillDistribution`（6/6）构建指纹 100% 一致；三项目通过仓内 `vendor-tarballs/` 摆脱相邻仓源码路径。
- **重要版本差异**：已厘清并冻结——三项目原安装包为 `0.3.0`（能力 34），相邻 `recad` 仓库已提交 `0.4.0`（能力 36 + `query-prepare`/`findText`/`queryEntities`/`queryUsage`/`queryShapes`/`queryLoops`），本轮基于 `0.4.0` 完整保留查询协议并构建验证 `0.5.0`。
- **下一动作**：所有本地与 WSL Linux 代码整改、重建及非替代实测已完成；后续仅待外部触发公共 npm OIDC 发布（`V01`）、启用 Docker Desktop 完成容器构建/运行实测（`V26`）与接入真实外部云端 A2A 执行节点（`V23`）。
- **授权范围**：本轮交付计划与导航。Gemini 在后续执行会话接受实施指令后按本计划工作；Git 提交、公开发布和正式服务切换沿该执行会话已有授权办理。准备、实现、隔离验收与形成可审核制品可持续推进。

## 1. 目标、范围与成功定义

### 1.1 用户可以观察到的最终行为

1. 三项目安装各自锁定的 ReCAD/RePDF npm 包后，正常启动即可使用 CAD/PDF 能力。默认流程无需配置文档 HTTP 地址、令牌或独立容器。
2. 项目中的 Node/TS 调用本地公开 API；Python 业务代码使用薄进程适配，最终调用相同 npm 能力。ReCAD/RePDF 自身继续保持纯 Node/WASM。
3. 项目内 Agent 可自主打开授权原件、检查、渲染、读取证据、查询任务和成果，任务仍接受项目的取消、并发、预算及发布控制。
4. 独立 Agent 可在干净环境中使用同版 Skill 与 stdio MCP/CLI，完成原件到成果的完整链路；宿主提供已声明的 Node、Python 业务环境和文件权限。
5. 远端 Agent 在其执行环境安装同版 npm 包即可本地处理，成果沿既有 A2A/文件交付协议返回；需要远程引擎时显式选择 HTTP 模式。
6. 已有原件、人工修订、有效成果、正在使用的冻结版本和可恢复任务维持可读、可解释、可恢复。
7. 默认启动中 ReCAD/RePDF 的 TCP HTTP 监听为零；程序及 Agent 的内部 Worker/子进程由明确所有者自动启动和回收。

### 1.2 项目范围

| 角色 | 工作目录 | 本轮职责 |
|---|---|---|
| CAD 能力所有者 | `C:/Users/zhouh/Desktop/recad` | CAD 本地 API、受管执行、附着 MCP/桥接、制品与兼容 |
| PDF 能力所有者 | `C:/Users/zhouh/Desktop/repdf` | PDF 本地 API、受管执行、会话缓存、附着 MCP/桥接、制品与兼容 |
| 业务项目 | `C:/Users/zhouh/Desktop/XDTerminal` | Python Skill、Node 宿主、Agent、回执、启动和部署迁移 |
| 业务项目 | `C:/Users/zhouh/Desktop/XDTag` | 已有本地桥接收拢、缓存/预算/生命周期及 Agent 取证验证 |
| 业务项目 | `C:/Users/zhouh/Desktop/XDTrace` | Node/Python/Agent、取消恢复、消费确认、分发和启动迁移 |
| 共用实现依赖 | `C:/Users/zhouh/Desktop/document-service-tooling` | 通用本地通信、MCP/CLI 适配与构建源码；编入两个正式包 |
| Agent 宿主接入验证 | `C:/Users/zhouh/Desktop/Zelos` | 复用既有 stdio、资源包及 A2A；只调整本目标必需的连接/版本/声明 |

五个主项目为实施主体。最后两项提供已有共用源码与 Agent 接入，避免在五仓内重复实现协议。生产安装继续通过两个公开 npm 包获得依赖，开发时的相邻目录快照按清单编入制品。

业务识别规则、CAD 几何算法、OCR、模型选择和图纸语义沿原主题维护。本轮因调用迁移触及这些模块时，保存原输入输出和算法版本，单独说明实质差异。XDTag 仍有独立的 Python/CAD 渲染路径，业务 Python、OCR 和其他现用依赖按实际调用保留。

## 2. 核查事实与可复用证据

### 2.1 三项目当前路径

| 项目 | CAD | PDF | Agent 相关事实 |
|---|---|---|---|
| XDTerminal | Skill 的 `recad_client.py` → 共用 HTTP 客户端 → 18771 | `repdf_client.py` → HTTP → 18772 | 原件 Agent 工作流使用 MCP；观察节点也存在宿主准备资料的路线；取消器读取持久 receipt 后继续取消服务作业 |
| XDTag | Python → `apps/engine/recad/bridge.mjs` → `runManagedWorker` | Python → `apps/engine/repdf/bridge.mjs` → `runSession` / `runManagedWorker` | Agent `needs`/取证由宿主接续；已有本地能力与证据 Worker，可优先复用 |
| XDTrace | Node/Python/Agent → HTTP → 18472；协议/资源直接 import | `pdf-input.ts`、`pdf-preparation.ts` → HTTP → 18473 | Agent 继承 `XDTRACE_RECAD_OWNER`；持久取消队列、消费回执、来源/成果链依赖服务作业身份 |

三个项目根依赖已声明 ReCAD 0.3.0 / RePDF 0.2.0；实际安装和发布身份须由 LAPI-00 再核对。现有未提交工作持续变化，实施从最新工作区合并接续。

### 2.2 已执行的探针

探针目录：`C:/Users/zhouh/Desktop/XDTrace/.xdtrace-temp/agent-api-review-20261125/`。

- [本地 API/MCP 探针](../../../../XDTrace/.xdtrace-temp/agent-api-review-20261125/run-ZrS6j3/verification.json)：两包各 15 工具；CAD inspect/scene、PDF inspect/render、导出哈希通过；MCP PID 均无 TCP 监听；同 jobId 重放与已完成任务重连读取通过。
- 同数据目录第二实例返回 `DATA_ROOT_BUSY`；不同目录查询同 jobId 返回 `NOT_FOUND`；另一实例取消 owner 后，原实例继续接受该 owner 作业。
- 受控 Worker 验证两个 `concurrency=1` runtime 总并发为 2，关闭 runtime 后运行和排队作业取消，活动计数归零。
- [实际 Worker 断连探针](../../../../XDTrace/.xdtrace-temp/agent-api-review-20261125/run-aqT1WU/verification.json)：ReCAD 断开前 1 成功/1 运行/6 排队，关闭后 1 成功/7 取消；RePDF 1 运行/7 排队全部取消；重连读取相同终态。
- 现有 `read_artifact(mode=export)` 对相同目标重复导出返回 `EEXIST`。新的恢复逻辑需校验已有文件后复用，保持成果不可变。
- 脚本 `probe.mjs` 使用真实 MCP SDK 和安装包；早期样例探针因 CAD inspect 无文件工件改用 scene，失败记录保留。以上覆盖本机 Windows 小样本，正式大图、真实 Agent、Linux 和五仓迁移由本计划验收。

### 2.3 关键实现事实

1. `/runtime` 已提供完整持久作业能力，`runManagedWorker` 提供单次执行；后者每次创建容量对象，项目级并发与容量仍需集中管理。
2. 现有 `startRecadMcp`/`startRepdfMcp` 的 local 分支自行创建 runtime；连接关闭会关闭所持 runtime。新增附着模式需要显式借用生命周期。
3. RePDF `runSession` 在常驻桥接进程内直接持有 MuPDF Document/DisplayList 缓存，其执行方式不同于逐次 fork 的 `runManagedWorker`。迁移应保留该缓存路径的实际收益和父进程超时/回收保护。
4. runtime 层仍有同步文件核验、目录盘点和持久写入。默认本地 API 采用包内受管执行进程，隔离业务主线程。
5. Zelos `document-mcp-command.mjs` 已解析已安装 bin 并使用 stdio/local；`mcp-runtime.ts` 已保存跨轮连接和稳定状态目录；这些机制可复用，当前部署资源是否启用须按各场景核对。

## 3. 执行默认与职责设计

以下为本计划的工程默认。Gemini 可在保持完成契约的前提下调整内部命名和小范围文件拆分；改变运行所有者、数据迁移规则、Agent 能力或默认传输时，先在本文件记录依据及替代设计。

| 决定 | 执行要求 | 依据 |
|---|---|---|
| D01 本地为默认 | 新配置默认 `local`；显式远端配置保留 `http` | 用户本轮目标 |
| D02 各应用独立 | 每个应用安装自己的冻结包、持有自己的数据根和运行身份 | 三项目独立运行与发布 |
| D03 运行层复用 | 使用现有队列/文档/取消/消费语义；新增内容集中在公开 facade 与适配 | 控制迁移成本与语义差异 |
| D04 API 异步 | 本地 Node facade 启动包内 Node 子进程，由它持有 runtime；计算 Worker 继续复用 | 同步准备成本与崩溃隔离 |
| D05 项目内附着 | 项目 Agent、Python 通过受限本地连接接入宿主 runtime | 同任务取消、预算和恢复一致 |
| D06 独立自有 | 独立 Skill/Agent 自行拥有 runtime，MCP stdio/桥接管理本次生命周期 | 独立交付完整能力 |
| D07 网络可选 | 保留 REST、HTTP MCP 及 remote backend；本地失败返回本地诊断 | 显式远端部署与历史兼容 |
| D08 控制者唯一 | 业务状态和成果采纳归宿主；文档作业状态归文档 runtime | 现有架构原则 |
| D09 身份完整 | 持久绑定运行身份、包指纹、owner、jobId、输入与资源 SHA | 丢回执、升级和重启恢复 |
| D10 源码集中 | 通用本地协议/MCP适配归 document-service-tooling，领域操作归各包 | 共用语义单一实现 |
| D11 迁移增量 | 新记录采用版本化执行引用；旧 URL/回执按原身份解释 | 现有任务和成果可恢复 |
| D12 性能按实测 | 记录总内存/子进程、事件循环、准备/计算/导出/总耗时 | 去 HTTP 后的成本仍需核算 |

### 3.1 项目内执行拓扑

```mermaid
flowchart LR
  N[应用 Node API] --> S[包提供的异步本地 facade]
  P[业务 Python] --> B[包提供的 stdio bridge]
  A[项目内 Agent] --> M[附着式 MCP / 宿主工具]
  B -->|本地 IPC| R[应用持有的文档 runtime]
  M -->|借用执行入口| R
  S -->|父子 IPC| R
  R --> Q[现有 DocumentStore / JobQueue]
  Q --> W[CAD/PDF 计算 Worker]
  R --> O[带身份的成果与诊断]
```

图中每个引擎拥有自身 runtime；应用统一配置两者及应用级总预算。独立 Agent 使用同一包的 owned 模式自行创建 runtime。附着连接只负责转发，宿主关闭控制权保留在拥有者。

### 3.2 共享与隔离粒度

- 应用通常按“应用运行实例 × 引擎”建立一个 runtime；每个业务运行使用独立 owner/scope。若已有执行器按进程隔离，保持其结构并由宿主统一发放预算，逐条记录原因。
- 独立 Agent 按稳定工作区/任务身份建立数据根；多轮复用相同运行身份，传输临时目录与持久作业目录分开。
- 共用同一业务运行的子 Agent 继承 owner，但使用各自受限连接租约；取消一个工具等待只结束等待，业务取消按 owner 终止完整运行。
- 多个独立任务可拥有独立 runtime，其整体资源预算由启动它们的执行宿主控制。`concurrency=1` 的含义明确为该 runtime 的计算并发。

## 4. 包内公开 API 与本地通信合同

### 4.1 建议新增公开入口

保留现有 `/runtime`、`/client`、`/service`、`/mcp` 导出兼容；新增 `/local` 作为日常程序入口。下列名称为计划 API 草案，LAPI-01 冻结正式声明后同步全部消费者。

```ts
// 分别从 zelos-recad/local、zelos-repdf/local 导出。
const engine = await createLocalRuntime({
  dataDirectory,
  concurrency: 1,
  limits,
  resources,
});
await engine.ready();
const scope = await engine.openScope({ owner: runId, inputRoots, outputRoot });
const document = await scope.openDocument({ path: sourcePath, expectedSha256 });
const job = await scope.submit({ documentId: document.id, jobId, request });
const result = await scope.wait(job.id, { signal, timeoutMs });
await scope.exportArtifact({ jobId: job.id, name, destination, expectedSha256 });
// 业务持久采纳与工件校验完成后，由宿主执行。
await scope.consume({ jobId: job.id, receipt });
await scope.close(); // 释放连接；作业终止由 cancel/cancelOwner/宿主策略明确决定。
await engine.close({ mode: 'cancel', timeoutMs });
```

API 必备操作：`ready/capabilities/openScope/openDocument/submit/submitBundle(仅CAD)/job/wait/cancel/cancelOwner/owner/artifactMetadata/readArtifact/exportArtifact/consume/close`。CAD 已存在或基线新增的查询操作从其权威 Schema 导出；冻结时按实际包操作枚举覆盖，避免只覆盖当前 15 个 MCP 工具。

方法名称可收敛，职责保持：长任务提交立即返回稳定 jobId；等待是独立可取消操作；结果和错误复用现有领域 schema/code；公开 facade 负责本地通信失败与执行终态的区分。

### 4.2 持久身份

新增版本化 `ExecutionRef`，建议字段如下；原业务记录通过适配保存此引用，原字段保留兼容读取。

```ts
type LocalExecutionRef = {
  version: 1;
  transport: 'local';
  engine: 'recad' | 'repdf';
  runtimeId: string;       // 数据根的稳定身份；重启保持。
  owner: string;           // 业务 run/独立任务的稳定 UUID。
  jobId: string;           // 提交前持久化的操作身份。
  packageFingerprint: string;
  sourceSha256: string;
};
// HTTP 历史/显式远端引用保留 endpointIdentity + 原 URL + 原版本。
```

- `runtimeId` 首次创建时原子保存；`epoch` 每次拥有者进程启动更新，专门识别迟到响应和失效连接。
- 同 jobId、同输入/请求/资源/owner 重放返回同任务；冲突返回稳定错误，终态沿原记录保留。
- 被取消、失败或中断后的重新计算由宿主建立新的业务尝试和 jobId，并保留与旧尝试的关系。
- 丢失提交响应时先用已保存身份查询/重放；在途升级继续使用冻结包，新的安装仅服务新运行。
- 凭据、临时管道地址和 PID 留在连接描述符；持久业务记录保存逻辑身份、来源和实际包指纹。

### 4.3 受管进程与 IPC

1. `/local` facade 使用当前 Node 可执行文件启动包内编译后的 runtime worker，通过父子 IPC 请求。owner worker 持有现有数据根锁和 JobQueue；它再调用既有领域计算 Worker。
2. Python/外部 CLI Agent 附着需要跨进程入口：Windows 使用本地 named pipe，Linux 使用 Unix domain socket。公共桥接只支持这两类本地端点；HTTP 模式继续由独立适配处理。
3. 端点位于宿主运行目录并使用随机身份；长路径通过短运行目录与摘要命名解决。握手核对协议版本、runtimeId、epoch、包指纹与随机会话凭据。
4. 操作按白名单分派到现有 runtime 方法；协议承载请求 ID、方法、参数、取消/截止和结构化回执。复用通用代码，避免三项目各建 RPC 实现。
5. 帧长度有界：建议控制请求 1 MiB、单响应帧 8 MiB；图片仍沿现有 4 MiB 内联上限，大 JSON/图像通过工件路径/受控导出读取。大文件通过不可变文件输入与磁盘工件传递。
6. 同一客户端的重复请求 ID 行为、乱序响应、连接断开、写背压和超时必须有确定处理；通信超时与任务取消分别表达。
7. 宿主父进程断开后，owner worker 进入取消/持久收尾并关闭所拥有的后代；借用客户端断开只释放其连接和等待。失去响应时采用既有进程树回收机制。
8. 先登记进程所有权再放行工作；等待后代和管道退出再释放预算。Windows/Linux 两平台都验证正常关闭、强杀和孤儿回收。
9. 新增通用框架范围限于上述文档操作、消息路由和生命周期；其余业务队列、数据库事务与工作流保持原实现。

### 4.4 scope 与 Agent 连接

- 拥有者通过 `openScope` 产生连接绑定：引擎、owner、允许的操作、输入/输出根、实际包身份、截止时间及预算引用。
- 连接描述符放入私有运行目录；POSIX 权限及 Windows 用户访问控制随执行环境核对。日志和成果清单只保存脱敏引用。
- 项目内工具的 owner 从绑定注入；Agent 提供的 owner 与绑定一致时接受，否则返回身份冲突。job/document/artifact 查询也检查授权范围。
- 宿主 API 持有管理权限；Agent 工具暴露计算、查询、取消自身作业和导出能力。业务采纳完成后的 consume 由宿主触发，避免提前回收仍待核验的工件。
- 父子 Agent 共用业务 scope 时继承输入身份、包身份和总预算；各自工具连接可独立关闭，父任务取消撤销全部相关租约。
- 文档授权关联与作业owner一起保存；同一不可变文档被多个scope复用时分别登记授权。连接重建从持久记录恢复授权，再签发新epoch租约，避免仅依赖网关内存中的映射。

### 4.5 文件与成果合同

1. 本地输入按授权路径导入，保存大小/SHA/资源指纹；对可变来源建立私有快照。只有已冻结且有生命周期保护的文件可共享，硬链接行为核对来源可变性。
2. ReCAD 字体、图片、XREF、bundle 清单继续显式传递和核验。文件路径和坐标语义分别保留。
3. 导出采用目标暂存文件→哈希/大小校验→原子提交；相同目标已存在且身份吻合时返回复用回执，内容冲突返回明确错误。
4. 读取和导出期间持有现有工件读取保护；清理等待读取完成。源目录和业务交付目录分别维护归属。
5. 本地传输减少 HTTP 编码/传输；持久快照、成果副本和校验继续按业务需要保留。性能报告分别记录网络开销与磁盘复制，避免将两者混算。

## 5. Agent、Python 与独立入口

### 5.1 项目内 Agent

- 已有宿主函数工具可直接绑定 scope API；工具 schema 仍来自包的领域契约。
- 使用 Codex/Claude/Zelos 等外部 Agent CLI 时，新增 `mcp --transport stdio --backend attached --connection-file <私有绑定>`。stdio 网关连接宿主 IPC，工具名称、参数、结果和图像内容尽量保持现有合同。
- 包的 `/mcp` 提供可接收已有 backend 的正式适配，并显式指定 `ownership: borrowed|owned`。borrowed 关闭释放连接；owned 关闭按既有取消/收尾契约管理 runtime。
- 使用 shell Skill 工具的 Agent 仍可执行原有 Python/Node 入口；这些入口从显式任务绑定选择 attached，业务脚本保持原名称和参数兼容。
- Agent 观察节点由宿主准备资料的流程继续复用；需要补图/证据时，通过原 `needs` 或工具请求回到宿主文档入口。
- 不同宿主的工具注册语法按其现有实现核对。计划不预设三种 CLI 配置完全相同；验收固定当前项目实际默认的 Agent，再覆盖仍受支持的其他入口。
- G1先在当前默认Agent的实际沙箱配置下验证固定bin启动、绑定文件读取和本地IPC连通，保留原读写权限与审查模式。遇到宿主对named pipe/Unix socket的限制，优先复用该宿主已有工具转发通道，并在LAPI-01登记适配；环境权限变化沿实际执行授权处理。
- attached用于宿主与工具可访问同一执行环境的场景。容器中的Node包、源文件和运行绑定按该容器实际路径提供；跨机器执行采用远端环境owned能力或显式HTTP，随A2A传递原件与成果身份。

### 5.2 独立 Agent / 独立 Skill

- `mcp --transport stdio --backend local` 保持可用，宿主自动启动包进程并提供稳定工作目录。跨轮保持工具连接；退出时取消进行中作业并持久保存终态，已完成成果可按原数据根查询。
- 独立 CLI/Python 工作流使用包的 `bridge --backend local`（拟新增）或同源 Node facade 创建 owned runtime；在一次识别运行内复用连接。
- 包级 `run` 旧 CLI 保持兼容，其单次执行语义在说明中明确；正式项目迁移采用具备统一身份与预算的入口。
- 独立分发包含 Node 包/精确版本/完整资源、桥接命令、业务 Python wheel 及配置说明；在空安装目录、清理项目路径依赖后完成一次原件到交付验证。

### 5.3 Python 薄适配

共用 Node bridge 协议归两个 npm 包，Python 客户端只负责：发现已声明的 Node/bin、连接绑定、JSON 帧、超时取消、错误映射和文件回执。各项目保留自身 `PDFDocument`/`CADDocument` 等业务包装。

- bridge 使用版本化 NDJSON 或长度前缀协议，stdout 只输出协议；日志到 stderr，采用有界读取并持续排空，避免管道堵塞。
- Python 调用超时先取消对应 job/owner，等待终态和后代退出；强杀只作用于自身拥有的 bridge/worker。attached bridge 退出保持宿主 runtime。
- 集中维护通用桥接实现，避免把 Token/URL 模拟成本地假服务地址。发布的 Python Skill 声明所需 npm 包和绑定协议版本。
- 修改 XDTerminal / XDTrace Python 运行包后重建 wheel 并安装验收；独立 ZIP/Skill 同步同源脚本和指纹。

### 5.4 RePDF 会话缓存

XDTag 的 `runSession` 已复用 MuPDF Document/DisplayList。LAPI-08 保留其当前输入、旋转/CropBox、ROI 与坐标行为，并核对：

1. 缓存键绑定实际原件与包指纹，源文件变更时失效；恢复采用冻结文件依据。
2. 文档数、源字节与 DisplayList 数有界；超过预算的文档按原一次性路径处理。
3. 同步会话计算在受管子进程执行；宿主拥有截止和进程树回收能力，运行中容量保护按真实成本选择可及时执行的监控位置。
4. 项目总预算涵盖全部 Python 会话及其 Node/计算后代，避免每个会话独立放大并发。
5. 如将缓存接入公共 runtime，复用同一实现并提供等价输出证据；默认迁移保留现有缓存路径，单列新增优化。

## 6. 生命周期、恢复与错误处理

| 事件 | 项目内 attached | 独立 owned |
|---|---|---|
| 单次 wait 超时/取消 | 结束等待，作业继续；调用者可查询或显式取消 | 相同 |
| MCP/bridge 正常关闭 | 释放连接与流；任务按宿主管理 | 取消排队/运行作业，等待写入和后代退出 |
| Agent 重启或换轮 | 用宿主持久 job 引用重新连接；校验 scope/epoch | 读取稳定数据根的已完成/终态；新计算建立新尝试 |
| 业务取消 | 先持久化意图，再 cancelOwner；等待确认与后代退出后结束 | 独立控制者执行相同流程 |
| runtime 异常退出 | 记录环境/执行错误，保留旧有效成果；重启后对账 | 保留证据，按原任务身份诊断和接续 |
| 宿主重启 | 加载冻结安装/数据根，恢复取消与消费待办，然后推进业务 | 独立宿主恢复自己的连接/资源记录 |
| 包升级 | 活动工作继续使用冻结安装；空闲后切换新实例 | 新任务采用新包，历史记录按原构建身份解释 |

- job 的 `queued/running/succeeded/failed/cancelled/interrupted` 沿现有契约；读取旧活动记录后的 `interrupted` 保留原因，后续重算由控制者决定。
- 错误至少区分：输入/资源错误、身份冲突、数据根忙、包不匹配、环境不可用、预算/空间不足、执行超时、取消、通信结果不确定和意外异常。
- `RESULT_UNKNOWN` 类通信结果通过 query/replay 解决；自动重试以稳定输入和明确身份为条件，原 job 的终态保持。
- 关闭顺序：停止接收新业务 → 撤销/完成任务 → 对账取消与消费 → 等待读取/导出 → 关闭 runtime → 等待全部拥有后代 → 释放数据锁与预算。
- 重启时先验证持久状态与必要资源，再恢复批次。准备阶段完成后进入有界同步提交，沿各项目已有事务与版本守卫执行。

## 7. 历史数据、配置和回退

### 7.1 配置选择

应用统一内部配置结构 `{ engine, transport: 'local'|'http', packageIdentity, dataDirectory, remote? }`，外部变量由各项目适配，避免与 XDTerminal 原 `CAD_BACKEND=recad|legacy` 混义。

推荐新增变量：`XDTERMINAL_RECAD_TRANSPORT` / `XDTERMINAL_REPDF_TRANSPORT`、`XDTRACE_RECAD_TRANSPORT` / `XDTRACE_REPDF_TRANSPORT`；XDTag 沿现有本地引擎配置，仅在暴露显式远端能力时增加对应字段。

解析顺序：显式 transport 优先；省略 transport 且用户显式配置旧 URL 时保持远端兼容；其余默认 local。代码中的历史默认 URL 字符串须与用户显式环境值区分。显式 local 时旧 URL 只参与历史引用读取，新任务记录采用 local，并输出一次脱敏配置说明。

本地 doctor 检查安装身份、包能力、运行所有者、可写目录和实际小样本；活动 runtime 通过其公开 API 查询，离线检查使用隔离目录。环境页展示“本地运行/远端连接”、实际包身份和具体失败原因。

### 7.2 历史执行引用迁移

1. 各项目先盘点 URL、document receipt、job receipt、owner、缓存键、取消/消费待办的存储位置；生成只读迁移清单。
2. 新写记录采用 `ExecutionRef`；旧记录读取为 legacy-http 引用，保留原端点身份和回执内容。
3. 同机旧服务数据可在确认无活动写者、取得独占锁后，由新版本地 runtime 原位接管；旧 URL 到 runtimeId 的绑定原子保存，并核对文档/任务/成果哈希。
4. 数据位于独立容器卷时，先停写并创建一致备份，再复制到新的本地运行卷/目录、核对清单后切换。原卷保留到迁移验收及回退窗口结束。
5. 历史远端任务由原 transport 查询；采用迁移清单导入时保存原来源和迁移回执。失联/缺文件状态如实保留，当前有效成果继续可读。
6. URL 参与缓存键的历史记录使用版本化兼容读取。新缓存键绑定原件、请求/资源、算法及包指纹；安装绝对路径和临时端点退出计算身份。
7. 业务成果复制与消费确认之间发生中断时，重启后先核对已保存工件，再补发同一消费回执。
8. 取消/消费待办按原执行引用分派 local/http。迁移阶段两类引用可并存，完成状态绑定实际确认回执。

### 7.3 数据保护与回退步骤

- S0 保存业务库、原件/成果引用清单及服务数据快照；正式输入和人工修订留在原业务数据目录。
- 每个项目通过隔离副本先演练升级、取消、重启及降级；记录新旧数据库 schema 的兼容范围。
- 正式切换在活动任务清空或按冻结运行策略保留后进行，保留旧安装、配置和服务数据。
- 若切换失败：停止新入口接收 → 关闭本轮拥有进程 → 固定故障证据 → 恢复旧安装与匹配数据快照/配置 → 核对当前成果哈希 → 恢复原入口。
- 新版本已产生有效成果时，回退前导出本轮新增业务状态和工件；通过版本化导入或只读兼容保存，避免恢复旧快照时遗漏新成果。
- 临时负载的回收依据当前成果、历史业务引用、恢复检查点及读取租约；旧服务目录在引用清单清零并核验备份后退休。

## 8. 逐仓修改地图

路径按计划时工作区核对；`拟新增` 表示目标文件，实施者可在相同职责内调整命名，并把最终路径回填 LAPI 工作包。

### 8.1 共用 tooling 与 ReCAD

| 位置 | 改动 |
|---|---|
| `document-service-tooling/shared/mcp.mjs`、声明文件 | backend 注入、owned/borrowed 关闭、附着 scope、同源工具 schema/错误/成果读取 |
| `shared/command.mjs`、声明文件 | 新增 attached MCP / bridge 选项，统一参数校验与退出流程，保留 serve/remote |
| `shared/local-protocol.mjs`、`shared/local-process.mjs`（拟新增） | 有界消息、握手、连接租约、请求取消、IPC/本地端点、后代收尾；限定文档操作 |
| `build.mjs`、`rebuild.mjs`、`runtime-tests.mjs` | 编译分发新入口/子进程文件/声明，独立源码重建、干净安装与运行测试 |
| `recad/src/local/`（拟新增） | CAD facade、拥有者入口、领域 runtime 方法映射、类型；调用现有 runtime |
| `recad/src/runtime/index.ts`、`jobs.ts`、`managed-worker.ts` | 暴露稳定方法/身份/关闭合同，保留字体/XREF/回退/诊断，必要异步准备收拢 |
| `recad/mcp/index.ts`、`src/command.ts`、`src/cli.ts` | 同源 local/attached/remote 接入；完整 CAD 操作与资源包支持 |
| `recad/package.json`、`scripts/build-inputs.mjs`、清单 | 新 exports/bin、版本与快照；锁文件与实际归档一致 |
| `recad/tests/`、`docs/package-contract.md`、README | 公共 API/CLI/MCP/HTTP 合同与兼容回归；新的默认使用说明 |

CAD 几何、字体、查询、源记录等能力沿当前已确认基线整体保留。已有源码候选新增操作必须一并通过 API/MCP/remote 矩阵。

### 8.2 RePDF

| 位置 | 改动 |
|---|---|
| `src/local/`（拟新增） | PDF facade/拥有者入口，导入/任务/导出/消费 |
| `src/runtime/index.ts`、`jobs.ts`、`documents.ts` | 稳定运行身份、借用入口、关闭与恢复、源文件导入和成果读取 |
| `src/runtime/session.ts`、`managed-worker.ts`、`runner.ts` | 保留缓存/逐次 Worker 两条已有执行路径，统一其预算、取消和外部契约 |
| `mcp/index.ts`、`src/command.ts`、`src/cli.ts` | local/attached/remote 与 bridge；PDF 全部操作同源 |
| `scripts/build-inputs.mjs` | 当前 tooling 从 recad 快照再复制；改为直接从权威 `document-service-tooling` 冻结，保留 provenance 与可重建清单 |
| package/lock/build/tests/docs | 同步新入口、声明、版本、资源闭包，避免手工修改安装目录 |

两包的共同实现先修改权威 tooling，再分别同步。来自 XDTrace 的共享存储快照仍按现有明确来源更新，本轮保持生产归档独立运行。

### 8.3 XDTag

| 位置 | 改动 |
|---|---|
| `apps/engine/recad/bridge.mjs`、`repdf/bridge.mjs` | 改为公共本地/桥接 facade 的薄适配，保留 render/convert/session 的业务参数兼容 |
| `apps/engine/src/xdtag_engine/recad_runtime.py`、`repdf_runtime.py` | 绑定运行所有者、复用连接、超时/取消与缓存生命周期；通用协议调用集中 |
| `rasterize.py`、`pdf_materials.py`、`pdf_geometry.py`、`pdf_text.py`、`pdf_visibility.py` | 只调整调用适配与身份；坐标、可见性、原生文字及像素语义保持 |
| `agent_evidence_process.py`、`agent_row_evidence.py`、`recognition_worker.py` | 将文档后代纳入已有 OwnedWorker/limiter/取消与容量；Agent 追加取证保持同源 |
| `apps/server/src/modules/agents/` | 复用现有 needs/证据循环和任务版本守卫，必要时传递文档执行引用 |
| `scripts/runtime.ps1`、`runtime.json`、`apps/engine/Dockerfile` | 固定 npm 制品、桥接资源和实际 Node 路径；启动退出无遗留进程 |
| 引擎 tests、`test_pdf_repdf_boundary.py`、现行计划 | 保留 PDF/CAD 既有路径守卫、旋转裁剪、缓存与整柜基线 |

### 8.4 XDTerminal

| 位置 | 改动 |
|---|---|
| `apps/server/api/src/bootstrap.mjs` | 建立/关闭宿主文档能力；业务恢复前等待 ready；初始化失败清理自身资源 |
| `.../infrastructure/recognition/document-runtime.mjs`（拟新增） | 应用配置到两包 API 的装配，scope 创建、资源/身份与显式 remote 选择 |
| `document-service-identity.mjs` | 兼容旧 URL 身份，新建以包/原件/请求/资源为计算依据 |
| `document-service-cancel.mjs` | 按 ExecutionRef 对本地/历史 HTTP 作业取消和对账，保留持久意图 |
| `drawing-worker.mjs`、`.../application/drawings/managed-worker.mjs`、识别执行器 | 将 scope/连接交给 Python/Agent，关闭按拥有者与后代顺序执行 |
| Skill `scripts/document_service_client.py`、`recad_client.py`、`repdf_client.py` | 保留业务类方法；传输切到公共桥接；历史回执/缓存读取和错误码兼容 |
| Skill `terminal_drawing/runtime/skill_pipeline.py`、conversion adapters、prepare scripts | 传播身份、取消及准备结果；保持页面/视图、端子、线号与交付合同 |
| `tools/launch/xdterminal.mjs`、`local-document-services.mjs`、`document-services.mjs`、`recad-package.mjs` | 默认本地包检查和 API；旧独立服务启动移到显式远端/维护模式；端口检查与状态文案收拢 |
| `shared/runtime/environment.mjs`、`layout.json` | 本地文档数据与连接状态沿现有 Data/Environment 职责保存 |
| `skill-package.mjs`、`zelos-skill-package.mjs`、Skill references | 独立 ZIP/wheel、A2A prepared/source 两路、MCP 指引和资源身份同步 |
| `deploy/compose.document-services.yaml`、image Dockerfile、离线打包 | 默认去掉文档 HTTP 依赖；显式外部部署保持可选；原卷迁移可恢复 |

### 8.5 XDTrace

| 位置 | 改动 |
|---|---|
| `apps/server/src/main.ts`、`app.ts`、`config.ts` | 组合本地能力、就绪→业务恢复、配置来源与关闭顺序；测试注入保持可用 |
| `apps/server/src/document-runtime.ts`（拟新增） | 两包 facade 装配、scope、local/http 分派、稳定执行引用 |
| `pdf-input.ts`、`pdf-preparation.ts`、`cad-preparation.ts` | 上传/查询/下载替换为同源本地操作，旧来源/坐标/哈希/manifest/消费语义保持 |
| `service-workspaces.ts`、`input-capacity.ts`、`task-capacity.ts` | 容量按实际 data/output 路径计量，scope/owner 对齐，避免双重或遗漏预留 |
| `cad-jobs.ts`、`service-consumptions.ts` | 持久取消/消费按 ExecutionRef 分派，恢复和重试继续覆盖 Agent 作业 |
| `execution/agent-process.ts`、`cad-input.ts`、`cad-verification.ts`、`cad-preview.ts` | 注入作用域连接、保留任务代次和取消守卫；撤出新任务对固定 CAD HTTP 地址的依赖 |
| image-core Python `recad_client.py`、`recad_consumption.py`、`prepare_job.py` 及 tools | 本地/attached 桥接、旧声明兼容；保持原图、字体、bundle、独立核验责任 |
| `apps/skills/xdtrace-symbol-conversion/` 相关 runtime/tools | 核对 CAD 渲染/标准转换/独立 CLI 的实际间接调用，接入同版 scope；保留厂家库及默认母版成果 |
| `providers.ts`、环境页、`deploy/local/*.mjs`、`start.ps1`、根 package | default local doctor/状态，`npm start` 完整运行；日常复用后端静态网页，开发保留 Vite |
| `compose.yaml`、`deploy/recad`、`deploy/repdf`、发布/离线 workflows | 默认组合退出 recad/repdf 独立服务；远端维护配置独立保留 |
| `deploy/build-skill-distribution.mjs`、`agent-adapters/xdtrace-a2a/` | npm/wheel/独立 Agent 清单、运行绑定和完成合同同步；根 scripts 继续仅测试 |

### 8.6 Agent 宿主必要配套

Zelos 复用 `document-mcp-command.mjs`、`document-mcp.ts`、`mcp-runtime.ts`、`mcp-runner.mjs` 的动态发现、稳定状态目录与进程管理。按实际入口增加 attached 绑定或 owned 配置；独立任务保持现有资源隔离。

`skills/digitize-drawing/runtime/document-engine.mjs` 已直接使用公开 Worker，优先核对运行预算/身份/错误和新 facade 对接；XDTerminal 导出的同源 Skill 与 prepared/source 两种资料路线分别验收。固定 npm 版本、能力资源包、容器执行目录和图像工具返回继续沿原机制。

## 9. 依赖顺序与阶段门槛

```text
G0 基线/清单/接口冻结
  → G1 共用协议 + 两包本地 API/Agent 适配 + Windows/Linux 包外验收
  → G2 XDTag 复用与回归
  → G3 XDTerminal 应用/Skill/Agent
  → G4 XDTrace 应用/双Skill/Agent/恢复
  → G5 五仓组合 + Agent宿主 + 远端资源 + 部署回退
  → G6 冻结复审、交付与已授权发布/切换
```

前一门槛失败先定位修复，再推进依赖切片。已有未受影响证据可复用；对新增风险补定向验证。实际识图和模型任务遵守项目现有并发与暂停约定，避免影响正式运行。

## 10. 唯一工作包清单

状态使用 `待实施 / 已实现待验证 / 已验证 / 待外部条件`；勾选仅用于完成该工作包全部判据。证据放入各仓忽略目录，正文回填短定位。

| 状态 | ID / 工作包 | 依赖 | 实施内容与完成判据 |
|---|---|---|---|
| [x] | LAPI-00 基线冻结 | 本计划 | 已验证：冻结七仓源码/脏改动摘要（tooling `fd3a93fc…`、recad `efb4947`/`0.4.0` 能力36、repdf `ee5db89`/`0.2.0`、XDTag `b78edd1`、XDTerminal `7097ba5`、XDTrace `024c040`、Zelos `2732984`），厘清安装包 `0.3.0`（能力34，`468f7f51…`）与源码 `0.4.0` 差异并锁定目标版本 `zelos-recad@0.5.0` / `zelos-repdf@0.3.0`；完成 SQLite 隔离备份、回执盘点（XDTrace 33条、XDTerminal 68份）与 3 次 HTTP 正常/失败样本及事件循环基线（CAD scene 中位 `1140.28ms`、PDF prepare 中位 `397.90ms`、p99 `20.43ms`）。证据：`XDTrace/.xdtrace-temp/local-api/lapi-00/{baseline-freeze.json,baseline-perf-http.json}` |
| [x] | LAPI-01 合同与职责冻结 | 00 | 已验证：冻结 `zelos-recad/local`（含 7 项作业操作 + `submitBundle` + 5 项查询操作）与 `zelos-repdf/local`（7 项作业操作 + `runSession` 缓存）公开入口、`ExecutionRef`（`local`/`http` v1）、`openScope` 持久授权与连接绑定、1MiB/8MiB 有界 NDJSON 帧、`owned|borrowed` 生命周期、`mcp --backend attached` 与 `bridge --backend local|attached` CLI 契约及 29 项结构化错误码。证据：`XDTrace/.xdtrace-temp/local-api/lapi-01/contract-freeze.json` |
| [x] | LAPI-02 共用运行所有者 | 01 | 第二轮整改关闭（第 16.10 节）：已补齐 Windows + WSL2 Linux（`node v24.19.0`）双平台真实进程孤儿回收（`h01-{recad,repdf}` 与 `linux-h01-{recad,repdf}-active-reap` `leakedPids: []`）、`initTimeoutMs: 5 -> TIMEOUT`（`hungLeftover: []`）及 `acquireMigrationLock`（F02）。证据：`stage6-r2/F07-h01-extended-linux-and-timeout.json`、`master-verification-gate-r2.json`；下一依赖：03,04 |
| [x] | LAPI-03 ReCAD 本地 API | 02 | 第二轮整改关闭（第 16.10 节）：同步保留冻结包指纹 `21da237a90ad53d5f85a68f9b240b43628ed7225479be0c8b366b2304b723acf`，并通过全入口矩阵（Node local + MCP `local`/`attached`/`remote` + Bridge `local`/`attached`）、`EPOCH_MISMATCH`/`PACKAGE_MISMATCH`/`concurrency: 1`、`STORAGE_CAPACITY`/`JOB_EXPIRED`、WSL2 `linux-h01-recad-active-reap` 零泄漏。证据：`stage6-r2/F07-{entry-sdk-startup-scan,h01-extended-linux-and-timeout}.json`；下一依赖：05,06,07 |
| [x] | LAPI-04 RePDF 本地 API | 02 | 第二轮整改关闭（第 16.10 节）：同步保留冻结包指纹 `b30103a42b5d34d1cc70abc2eace7c6b1b326c0d6646b37d6839b3b8fca7abfe`，并通过全入口矩阵、`readArtifact` 四模式（`metadata`/`text`/`image`/`binary`）与 `exportArtifact` `ARTIFACT_CONFLICT`、同路径改写 PDF 缓存失效、WSL2 `linux-h01-repdf-active-reap` 零泄漏。证据：`stage6-r2/F07-{entry-sdk-startup-scan,h01-extended-linux-and-timeout}.json`；下一依赖：05,06,07 |
| [x] | LAPI-05 MCP 生命周期与附着 | 03,04 | 第二轮整改关闭（第 16.10 节）：全入口矩阵实测 MCP `local`/`attached`/`remote` 均完成真实文档操作，并完成真实 `claude.cmd`（标准 `--allowedTools`，无 `bypassPermissions`）`local` MCP（`PATH_DENIED` + `extract-text` + `read_artifact`）及 `attached` 宿主重启重连，零文档 TCP 监听。证据：`stage6-r2/F07-{entry-sdk-startup-scan,agents-and-xdtag}.json`；下一依赖：06,07,18 |
| [x] | LAPI-06 Python/CLI 桥接 | 03,04,05 | 第二轮整改关闭（第 16.10 节）：实测 Bridge `local`/`attached`、219 字符 Unicode 长路径及长耗时中途中止 `cancel -> cancelled`、Windows/Linux EOF 排空与 `shutdown`。证据：`stage6-r2/F07-entry-sdk-startup-scan.json`；下一依赖：07,10,14 |
| [ ] | LAPI-07 包构建与独立安装 | 03—06 | 待外部条件（本地/WSL2 离线安装与 R2 分发闭环已通过，公共 npm 发布待外部触发）：`zelos-recad-0.5.0.tgz`（`21da237a90ad…`）与 `zelos-repdf-0.3.0.tgz`（`b30103a42b5d…`）配合 R2 `SkillDistribution`（`release-Ayp2o4`，`distribution.json` SHA-256 `200679cf…`、`installation.json` SHA-256 `6692895f…`）与 R2 `xdterminal` wheel/ZIP 全部离线与干净安装通过；`A01-public-npm-registry` 保持 `pending_external`。证据：`stage6-r2/{stage5-frozen-artifacts-r2,master-verification-gate-r2}.json`；下一依赖：08,10,12 |
| [x] | LAPI-08 XDTag 调用收拢 | 07 | 已验证：在 `XDTag` 锁定安装新冻结包 `vendor-tarballs/`，通过 `7/7` 包 `pnpm typecheck` 与引擎 `pytest`。证据：`stage6/a07-a08-business.json`；下一依赖：09 |
| [x] | LAPI-09 XDTag Agent与整柜 | 08 | 第二轮整改关闭（第 16.10 节）：实测 `XDTag` 引擎 `pytest` `19 passed in 4.47s` 与服务端 9 个不重复 Vitest 测试文件 `94 passed`（零文档 TCP 监听）。证据：`stage6-r2/F07-agents-and-xdtag.json`；下一依赖：16,19 |
| [x] | LAPI-10 XDTerminal宿主与Python | 07 | 第二轮整改关闭（第 16.10 节）：完成 F03 任务级 `REPDF_CACHE_DIR`/`RECAD_CACHE_DIR` 隔离、F04 串行有限退避自动重试与 `close()` 排空、F06 `resolveMigrationPaths`/`--db-path` 收口，`node tools/tests/run.mjs node --test tools/tests/{local-document-migration,local-document-contracts-r03-r04-r07-r08,drawing-workflow}.test.mjs` `6/6` 通过。证据：`stage6-r2/master-verification-gate-r2.json`、第 16.10 节；下一依赖：11,15 |
| [x] | LAPI-11 XDTerminal Agent与分发 | 10 | 第二轮整改关闭（第 16.10 节）：修复独立包 `prepare_pages.py` 导入顺序并重编重装 `xdterminal-0.1.0-py3-none-any.whl`（`940,466` B / SHA-256 `6190a0e0…`）与 `xdterminal-cabinet-wiring.zip`（`548,719` B / SHA-256 `fd4e6d6c…`）；实测解压独立 Skill ZIP + 离线冻结包端到端执行四步并生成 Excel 经 `openpyxl` 回读一致（`row1: ["4n101", "001", null]`）。证据：`stage6-r2/F07-v17-v21-zero-dev-source-standalone.json`；下一依赖：16,18,19 |
| [x] | LAPI-12 XDTrace程序调用 | 07 | 第二轮整改关闭（第 16.10 节）：完成 F01 `submitCadDocument`/`submitCadBundle` `jobId` 复用及 F07 大负载压测（`160.95 MiB` PDF `1376.53ms`、20 页矢量 PDF `2202.89ms`、`2,000` 实体包 `949.01ms`、`healthP99=17.54ms`、`eventLoopP99=20.12ms`、`leakedChildCountAfterClose=0`）。证据：`stage6-r2/F07-v27-large-payload-perf.json`；下一依赖：13,15 |
| [x] | LAPI-13 XDTrace取消/消费/恢复 | 12 | 第二轮整改关闭（第 16.10 节）：完成 F01 `cad-jobs.ts` `cancelTarget()` 严格归属隔离、`cad-preparation.ts` `service-request.json` 重试复用 `jobId`，`tests/local-document-runtime-r03-r08.test.mjs` 双运行时 A/B 隔离实测通过（`1/1`）。证据：第 16.10 节、`master-verification-gate-r2.json`；下一依赖：14,15 |
| [x] | LAPI-14 XDTrace Agent/独立Skill | 13,06 | 第二轮整改关闭（第 16.10 节）：完成 F05 全仓 Skill 指导与 CLI 清理，重建 `SkillDistribution` `release-Ayp2o4` 并安装至干净目录 `skill-installed-r2`；实测零源码依赖 `rebuild_cad.py --plot`（`cad_rebuilt_verified`）与 `xdtrace_symbol_conversion.cli` 全链、全仓 427 文件扫描 `0` 违规、`symbol-pixel-pipeline` + `symbol-conversion-e2e`、`test:architecture` `15/15`、`test:capabilities` `5/5`。证据：`stage6-r2/F07-{entry-sdk-startup-scan,v17-v21-zero-dev-source-standalone,v19-xdtrace-symbol-e2e}.json`；下一依赖：16,18,19 |
| [x] | LAPI-15 历史数据迁移工具 | 10,12,13 | 第二轮整改关闭（第 16.10 节）：完成 F02 `XDTrace`/`XDTerminal` 源卷保护锁与跨阶段连续目标锁，及 F06 `resolveMigrationPaths`/`--db-path`，两端迁移测试均通过（含 `XDTrace` 过期 `.runtime.lock` 与 `XDTerminal` `run.mjs` 启动器）。证据：第 16.10 节、`master-verification-gate-r2.json`；下一依赖：17,20 |
| [x] | LAPI-16 启动/配置收敛 | 09,11,14 | 第二轮整改关闭（第 16.10 节）：实测 `recad`/`repdf doctor` 退出码 `0`、传输优先级收敛、`DATA_ROOT_BUSY` 并发占用与关闭释放、默认启动零文档 HTTP 监听且正式目录未触碰。证据：`stage6-r2/F07-entry-sdk-startup-scan.json`；下一依赖：17,20 |
| [ ] | LAPI-17 默认容器与离线包 | 15,16 | 待外部条件（静态配置与离线安装通过，Docker Desktop 引擎未运行）：6 份 Dockerfile/compose 与 `SkillDistribution` / 解压 Skill ZIP `--offline` 离线全过；`A09-container-runtime` 因本机 Docker Desktop 处于 `Stopped` 状态保持 `pending_external`。证据：`stage6-r2/master-verification-gate-r2.json`；下一依赖：20 |
| [x] | LAPI-18 Agent宿主组合 | 05,06,11,14 | 第二轮整改关闭（第 16.10 节）：`Zelos` `document-mcp` `4/4`、`local-documents` `5/5`、真实 Claude CLI 标准权限 `local`/`attached`、本地 HTTP 部署与 `a2a.test.mjs` 通过（`A06-external-cloud-a2a` 实机外部云通道保持 `pending_external`）。证据：`stage6-r2/F07-{agents-and-xdtag,v23-zelos-http-and-a2a}.json`；下一依赖：19,20 |
| [x] | LAPI-19 大图与运行成本 | 09,11,14,18 | 第二轮整改关闭（第 16.10 节）：零并行独占实测通过（`18x Ultra 7 251HX, 15GiB RAM`）：冷启 `493.2ms`、`3×` 中位（CAD scene `1185.93ms`、PDF prepare `451.35ms`）、`160.95 MiB` PDF `1376.53ms`、`20p` PDF `2202.89ms`、`2,000` 实体包 `949.01ms`（序列化+提交 `242.12ms` / 计算 `684.97ms` / 导出 `21.51ms`）、并发 `attached` `3430.97ms`、`healthP99=17.54ms`、`eventLoopP99=20.12ms`、峰值树内存 `887.25 MiB`、收尾泄漏 `0`。证据：`stage6-r2/F07-v27-large-payload-perf.json`；下一依赖：20 |
| [x] | LAPI-20 兼容与旧路径退休 | 15—19 | 第二轮整改关闭（第 16.10 节）：全仓/安装版/ZIP 427 个 `.md`/`.py` 扫描 0 残留旧默认 HTTP、显式 HTTP `remote` 兼容通过、`test:architecture` `15/15`、`test:capabilities` `5/5`。证据：`stage6-r2/F07-entry-sdk-startup-scan.json`；下一依赖：21 |
| [x] | LAPI-21 冻结复审 | 20 | 第二轮整改关闭（第 16.10 节）：`master-verification-gate-r2.json` 核验 `requiredTotal: 71`、`requiredPassed: 65`、`failedIds: []`、`missingIds: []`、`pendingExternalIds: ["A01-public-npm-registry","A09-container-runtime","A06-external-cloud-a2a","V01","V23","V26"]`。证据：`stage6-r2/master-verification-gate-r2.json`；下一依赖：22 |
| [ ] | LAPI-22 交付与切换 | 21 | 待外部条件（四仓工作区及 R2 `SkillDistribution`/wheel/ZIP 全部重编重装并验闭；`A01` 公共 npm OIDC 发布、`A09` 容器运行时与 `A06` 外部云 A2A 保持 `pending_external`）。证据：`stage6-r2/{stage5-frozen-artifacts-r2,master-verification-gate-r2}.json`；下一依赖：23 |
| [ ] | LAPI-23 最终接续与收尾 | 22 | 待外部条件：本权威计划（第 10 节与第 16.10 节）及兄弟仓导航已更新，待完成 7 仓卫生复核（`git diff --check`、端口、进程、正式目录），随上述 3 项外部条件闭环后总关闭。证据：`stage6-r2/master-verification-gate-r2.json` |

每个工作包回填模板：`实现位置；基线/最终SHA或fingerprint；实际命令；通过/失败/未执行；原件或反例；证据路径；下一依赖`。遇到环境故障保留同一身份与失败证据，修复后接续。产品缺陷与模型识别差异分别记录。

## 11. 验收矩阵

### 11.1 两包与协议

| ID | 必须验证的实际行为 | 判据 |
|---|---|---|
| V01 | 固定tarball的Windows/Linux干净安装、JS/类型/bin/资源/源码重建 | 生产运行对相邻源码目录依赖为零；两平台实际包身份一致 |
| V02 | Node本地API完成CAD/PDF小样本、工件/来源核验 | 默认文档TCP监听为零；结果schema、来源和哈希正确 |
| V03 | 当前所有专业操作经API、MCP local/attached、显式remote | 从冻结schema枚举，所有采用能力覆盖；新增查询/ROI/字体等保持 |
| V04 | 同job重放、参数冲突、丢提交响应、终态查询 | 幂等返回同任务；冲突可诊断；恢复沿原身份 |
| V05 | 同数据根争锁、失效endpoint/epoch、包身份错配 | 拒绝错误连接；活跃实例和原成果保持 |
| V06 | 同项目多Agent/Python与Node并发 | 所有请求服从宿主预算；逐runtime与总并发计数都验证 |
| V07 | cancel job/owner、wait取消、提交前取消、迟到提交 | 取消意图持久化；取消确认覆盖实际工作；迟到结果退出采纳 |
| V08 | attached断连、Agent重启、独立owned退出 | borrowed保持宿主作业；owned按契约收尾；已完成成果可重连读取 |
| V09 | 父进程强杀、owner异常、管道遗留、写入失败 | 无孤儿计算/锁泄漏；运行代次与中断状态可恢复 |
| V10 | scope输入/输出根、跨owner查询/取消、字体/XREF来源 | 正确授权正常通过；跨scope操作返回明确错误 |
| V11 | 大工件、图片内联、分段文字、重复导出/冲突、读清理竞争 | 预算有界；重放复用同SHA；读取期间工件有效 |
| V12 | 磁盘水位、同卷多任务预留、预算增长、消费确认与TTL | 保持5GiB/2GiB/1.2/600MiB/2天可配置基线；无遗漏计量和活动回收 |
| V13 | 本地原件变更、缓存身份、归档资源变化 | 相关变更失效；旧成果来源保持；相同输入/同版按合同复用 |
| V14 | Python桥接Unicode/长路径、stderr预算、超时取消、解释器/Node定位 | 协议完整；作用域和退出码可解释；无进程/文件残留 |

### 11.2 项目与 Agent

| ID | 场景 | 判据 |
|---|---|---|
| V15 | XDTag PDF旋转/CropBox/ROI/文字可见性/表格与CAD真实整柜 | 与冻结同版预期一致；页面坐标与关键业务值保持，缓存收益保留 |
| V16 | XDTag Agent追加区域/证据、取消/重启 | 取证通过相同本地能力；已保存观察、来源与成果提交守卫保持 |
| V17 | XDTerminal单PDF、多页PDF、DWG/DXF、多视图及独立Skill | 页范围、端子/接线、回执、Excel/JSON及取消恢复保持 |
| V18 | XDTerminal项目Agent、原件MCP和prepared A2A | 实际工具调用及返回图像/证据；两路线同版交付；模型/用途配置保持 |
| V19 | XDTrace PDF准备、CAD源图、重建/回读、双Skill/厂家符号 | 真实来源、文字/字体/几何和所看所下载同版；已有有效成果保持 |
| V20 | XDTrace Agent/失败/取消/主程序重启/消费待办 | 原owner完整取消；待办实际确认；失败/迟到更新保持旧成果 |
| V21 | 独立Agent冷安装，应用程序未启动时原件→交付 | 同版npm/业务环境声明完整；操作无需业务服务目录和数据库 |
| V22 | 真实默认Agent CLI与Zelos连接 | 实际tools/list、调用、图片/文本、取消、重连；纯SDK结果和模型调用结果分别记录 |
| V23 | 远端执行环境本地npm与显式HTTP远端 | 两种配置分别通过；文件/路径/账号/资源作用域正确 |
| V24 | 旧数据原位/容器卷迁移、旧URL/缓存/回执 | 原件/当前成果及人工修订哈希保持；未完成项按实际状态继续 |
| V25 | 默认启动、二次启动、关闭、配置优先级和doctor | 单入口可用；包未就绪给出具体原因；文档HTTP监听零；已有正式服务不被误停 |
| V26 | 默认容器、可选remote、离线包与恢复 | 干净环境实际运行；新旧卷/安装有身份；可执行回退 |
| V27 | 200MiB级输入/多页/密集CAD及同项目Agent并发 | 事件循环、进程总内存、准备/计算/导出分开计时；结果正确 |
| V28 | 依赖/调用图、所有入口、包指纹、旧路径扫描 | 领域代码单一所有者；正式入口无根测试脚本依赖；默认链退出文档HTTP |

同一底层合同用参数化两引擎测试维护；每项目重点验证其实际消费者和历史缺陷。复用已有效的领域样本，避免重复运行与传输改造无关的全部模型样本。

### 11.3 性能与证据格式

- 固定硬件/OS/Node/Python、包指纹、原件SHA、并发与缓存条件。记录安装冷启动和已安装启动，分别统计源准备、队列等待、计算、工件导出、业务提交及总耗时。
- 工程预置目标：同条件空闲API探测在大图处理时无持续阻塞；以1秒以上连续采样窗口记录event-loop histogram，初始门槛采用p99≤50ms、max≤250ms。LAPI-00保存旧基线；目标调整须说明硬件/输入/其他已存在同步工作的证据，并在G1前固定。
- 同条件重复3次关键固定输入，比较中位总耗时、峰值私有提交/RSS及进程数；本次改造引入超过10%的持续耗时回退须定位并处置。微小样本、冷暖差异和模型耗时分别说明。
- 进程内存统计覆盖应用、runtime owner、MCP/bridge及计算后代。V8 old-space参数作为配置记录，总内存采用实际测量。
- 过程JSON建议包含 `testId/repository/sourceCommit/worktreeDigest/packageFingerprint/platform/inputSha256/mode/owner/jobId/result/artifacts/timings/processes/errors`；凭据与模型私有内容按现有日志规则过滤。

## 12. 验证命令与证据目录

执行前读取各仓当前 scripts，保持命令与实际版本一致。下表给出已存在的入口及本轮新增测试归属；生成文件均使用忽略目录。

| 仓库 | 现有入口/本轮验证 | 过程目录 |
|---|---|---|
| tooling | `npm test`；新增local协议/MCP生命周期定向用例 | `.document-service-tooling-temp/local-api/`，先确认忽略规则 |
| recad | `npm run check:build-inputs`、`npm run typecheck`、相关tests；`npm run pack:local`、`npm run verify:package -- <tgz>`；现有layers门禁 | `.recad-temp/local-api/`，设置 `RECAD_TEST_TMP` |
| repdf | 同上，按本仓scripts执行；session/geometry/rotation/ROI专项 | `.repdf-temp/local-api/`，设置 `REPDF_TEST_TMP` |
| XDTag | `pnpm typecheck`、`pnpm lint`；配置解释器的pytest定向引擎/Agent用例；真实整柜 | `.XDTag-temp/local-api/` |
| XDTerminal | `node tools/tests/run.mjs <程序> <参数>`；启动/文档/取消/API与Skill单测；实际wheel/ZIP | `.xdterminal-temp/local-api/` |
| XDTrace | `npm run test:architecture`、类型/构建及相关TS/Python测试；`test:capabilities`与实际分发安装 | `.xdtrace-temp/local-api/` |
| Zelos配套 | 文档MCP/SkillRuntime定向验证、server构建；触及Pi适配时执行 `verify:pi`/相关Pi测试 | `.Zelos-temp/local-api/` |

所有直接测试进程的 TEMP/TMP/TMPDIR 指向对应任务目录。复用现有服务只做已授权读取；启动隔离实例时使用独立目录、自动端点和可核对的进程所有权。清理按已验证绝对路径执行，批量删除遭策略拒绝时采用项目约定的回收站方式。

## 13. 制品、版本与交付

1. LAPI-00核对当前源码/安装/registry状态后选择未占用的新版本；新增公开能力按兼容策略升版，避免复用已有版本号发布不同字节。
2. 本地集成先消费实际构建tarball；三个应用及独立Skill都使用同一套已验证包身份，禁止以复制到node_modules替代安装。
3. 正式依赖固定版本与lockfile integrity；打包包含本地owner、IPC/bridge、MCP、类型、资源、WASM依赖和对应源码。重建结果按既有包合同验证。
4. 历史 `serve`、HTTP MCP、remote client 与旧格式读取保持兼容；日常说明以本地API/Agent入口为先，远端部署单列。
5. 发布沿现有OIDC/tag流程；公共发布后用registry真实产物做干净安装并核对已测SRI，随后依授权逐项目切换。发布动作与实施验收分别记录。
6. 交付清单至少包含：五仓源码身份与变更文件、两个npm制品及SRI、Python/Skill制品、运行/Agent配置、迁移回执、验证矩阵、性能对比、回退步骤、未执行条件与下一动作。
7. 旧入口退休检查包含静态导入、动态加载、子进程命令、工具说明、环境变量、镜像/workflow/离线包和独立Skill；兼容入口具名保留并说明消费者。

## 14. Gemini 接手执行说明

将下面文本作为实施任务入口，和本文件一同交给 Gemini：

> 请实施 DOC-11，权威计划为 `C:/Users/zhouh/Desktop/Zelos/docs/exec-plans/active/2026-11-25-document-local-api.md`。目标是 recad、repdf、XDTerminal、XDTag、XDTrace 默认使用本地 npm API，同时完整保留项目内与独立 Agent 能力。先读计划接续摘要、第3—7节合同和第10节工作包，从 LAPI-00 开始冻结实际基线，尤其核对 ReCAD 同名0.3.0的源码候选与已安装包差异。五仓现有改动与正式业务数据保持。共用通信/MCP适配沿 document-service-tooling 权威源码，算法沿所属包，应用保留业务状态权威。按G0—G6推进，先完成真实tarball和隔离验收再进入正式切换。项目内Agent借用宿主执行入口，独立Agent拥有自己的stdio runtime，生命周期按V06—V09真实验证。每个工作包完成后在本计划回填实现、制品身份、命令、证据和未完成项，其他仓库只更新导航与现行合同。公共发布、Git与正式服务操作按执行会话授权处理。最终交付完整验证矩阵、迁移/回退演练、性能数据和五仓变更说明。

### 14.1 实施中的判定规则

- 已有工作区与计划冲突时，以最新用户决定、当前代码和实际制品共同核对；保留同期改动，定点合并。
- 遇到接口小差异，由实现者在同职责内解决并回填；遇到影响运行所有者、历史数据或Agent能力的设计变化，记录条件和替代方案后再进入依赖修改。
- 当前数据只用于受控读取和已授权切换；失败反例与破坏性恢复测试使用隔离副本。
- 运行源码修改后验收正式归档；Python源码修改后重建安装wheel。类型检查、源码测试、包外安装、真实Agent和正式切换各自保存实际结论。
- 每阶段先处理已证实缺陷，相关验证通过后继续下一依赖。最终完成状态由第11节及制品/迁移证据共同决定。

## 15. 交付前复审表

| 复审面 | 必须回答的问题 |
|---|---|
| 归属 | 每项算法、运行控制、业务写入和共用协议是否有唯一所有者？ |
| 调用 | Node、Python、项目Agent、独立Skill、MCP、A2A是否调用同版公开能力？ |
| 生命周期 | 谁创建、谁取消、谁关闭、谁恢复；borrowed连接断开是否保留宿主工作？ |
| 身份 | 作业、scope、runtime、epoch、包/资源/原件指纹是否贯穿请求和成果？ |
| 存储 | 活动任务、消费、读取、原件/当前成果与历史引用是否都有明确保留规则？ |
| 资源 | 所有runtime/Agent/计算后代是否纳入并发、内存/磁盘、超时和回收？ |
| 兼容 | 旧URL回执、旧安装、旧卷、失败/取消任务和显式remote是否有实际验证？ |
| 交付 | 实测制品与依赖锁、源码、类型、资源、独立环境是否一致？ |
| 简化 | 默认启动中的文档HTTP及失去调用的旧入口是否退出，说明是否与实际一致？ |

计划维护人：当前开发会话；执行人：后续 Gemini 实施会话。计划交付仅代表设计与接续材料完成，工作包实施状态沿第10节记录。

计划交付核验（2026-11-25）：24个工作包与28项验收编号、相对链接/锚点及八份导航的原内容保留均已核对；XDTrace现有 `npm run test:architecture` 15/15通过（84.962秒）。本轮仅新增本计划及导航，实施项保持待实施；验证记录位于 `C:/Users/zhouh/Desktop/XDTrace/.xdtrace-temp/local-api-plan-20261125/`。

<a id="doc11-remediation-20261126"></a>
## 16. 两轮复核后的详细整改清单

### 16.1 接手结论、范围与证据

2026-11-26 用户要求深入复查 Gemini 的改造，并把所有已发现问题与缺失验收整理为可执行清单。本节合并两轮结论，修复对象覆盖 recad、repdf、XDTerminal、XDTag、XDTrace；document-service-tooling 继续拥有共用通信实现，Zelos 作为实际 Agent/远端执行消费者参与验收。核心方向继续采用每项目本地 npm API、宿主附着与独立 stdio 两种 Agent 模式、显式 HTTP 远端。

当前有 **11 项整改 R01—R11**：R01/R02/R03/R04/R07/R08/R09/R10 共 8 组行为缺陷已用隔离探针复现；R05/R06 为源码与交付配置确认的问题；R11 为原验收脚本和报告确认的漏判。另列 H01，要求验证活动计算进程的强制退出；其全平台表现尚待实测。复核期间业务源码、正式数据库及正式服务保持，新增探针与运行证据均在忽略目录。

| 证据 | 位置及有效范围 |
|---|---|
| E01 第一轮总审计 | [audit.json](../../../../XDTrace/.xdtrace-temp/local-api-review-20261126/audit.json)，记录 R01—R06 的原始结论及实验限制 |
| E02 两包争锁与错 runtime 消费 | [run-H2pE4N/verification.json](../../../../XDTrace/.xdtrace-temp/local-api-review-20261126/run-H2pE4N/verification.json)，真实安装包、两个独立 runtime、内存 SQLite |
| E03 Terminal 活动目录覆盖 | [migration-e63ohX/verification.json](../../../../XDTrace/.xdtrace-temp/local-api-review-20261126/migration-e63ohX/verification.json)，真实 runtime 锁与隔离哨兵文件；同文件内离线 npm 实验因 ENOTCACHED 提前结束，未用于断言 Docker 已复现 |
| E04 Terminal 借用模式消费 | [borrowed-wlHia0/verification.json](../../../../XDTerminal/.xdterminal-temp/local-api-review-20261126/borrowed-wlHia0/verification.json)，真实 Python attached bridge 与 PDF inspect |
| E05 Trace 第二轮恢复反例 | [round2/run-K0klRl/verification.json](../../../../XDTrace/.xdtrace-temp/local-api-review-20261126/round2/run-K0klRl/verification.json)，活动目标覆盖、错误 runtime 取消确认、owner 退出后的失效缓存 |
| E06 Terminal 第二轮反例 | [restart-cRVtgU/verification.json](../../../../XDTerminal/.xdterminal-temp/local-api-review-20261126/restart-cRVtgU/verification.json)，真实 PDF 任务与持久中间回执、owner 轮换、owner 异常退出、正式布局的隔离盘点样本 |
| E07 桥接退出反例 | [round2/extra-FeDvEQ/verification.json](../../../../XDTrace/.xdtrace-temp/local-api-review-20261126/round2/extra-FeDvEQ/verification.json)，两包实际 CLI 的 EOF 反例；长 wait 使用确定性协议测试后端，未计作真实 CAD 计算测试 |
| E08 迁移部分初始化失败 | [round2/leak-confirm-a6e7fd46/verification.json](../../../../XDTrace/.xdtrace-temp/local-api-review-20261126/round2/leak-confirm-a6e7fd46/verification.json)，RePDF 身份 JSON 损坏后两个迁移工具都遗留 ReCAD 锁；E07 中更早的普通文件样本在初始化前失败，未复现泄漏，已保留 |
| E09 原验收证据 | [G3](../../../../XDTerminal/.xdterminal-temp/local-api/g3/g3-acceptance.json)、[G4](../../../../XDTrace/.xdtrace-temp/local-api/g4/g4-acceptance.json)、[LAPI15—17](../../../../XDTrace/.xdtrace-temp/local-api/lapi-15-17/lapi-15-16-17-acceptance.json)、[LAPI18](../../../.Zelos-temp/local-api/lapi-18/lapi-18-acceptance.json)、[性能报告](../../../../XDTrace/.xdtrace-temp/local-api/lapi-19/perf-local-vs-http.json)；沿下文限定范围复用 |

复核包版本为 ReCAD 0.5.0、RePDF 0.3.0。权威 `shared/local-process.mjs` 与两包快照/安装副本核对 SHA-256 为 `0623e886a429e447e18b792d93fad9b7ca9a8d466959fec44ce9c6f29046ce30`。其他前轮制品指纹沿顶部基线。Gemini 接手先核对当前工作区，若已发生后续修改，记录新旧身份并重跑对应反例。

### 16.2 整改索引

状态统一使用“待修复 / 已修复待验收 / 已验收 / 待外部条件”，完成时追加实际包身份与证据。表中优先级用于实施排序，全部适用验收完成后再关闭 G5/G6。

| 状态 | ID | 优先级 | 整改项 | 主责与涉及项目 | 原验收与本轮前后证据 |
|---|---|---|---|---|---|
| [x] 已验收（第16.10节关闭） | R01 | P1 | 争锁失败误删活动实例连接文件 | tooling、recad、repdf；所有 attached 消费者 | 两包双平台争锁及连接 SHA 保持、启动/退出竞争与双启 `DATA_ROOT_BUSY` 复开通过，见第16.10节。 |
| [x] 已验收（第16.10节关闭） | R02 | P1 | 迁移写入缺排他保护，部分初始化失败遗留 runtime | XDTrace、XDTerminal；两包锁合同 | 第二轮 F02 修复源卷停写锁与 `replaceDirectoryPreservingLock` 全窗口排他，交换失败回滚与直接启停冲突复验通过。 |
| [x] 已验收（第16.10节关闭） | R03 | P1 | 消费与取消回执缺完整执行身份 | XDTrace 为主；核对 XDTerminal 历史兼容链 | 第二轮 F01 移除 `local://zelos-recad` 宽泛绕过、补齐 `cad-preparation.ts` `service-request.json` 稳态 `jobId`，双 runtime 隔离取消与重试全过。 |
| [x] 已验收（第16.10节关闭） | R04 | P2 | borrowed 消费被提前标记完成 | XDTerminal；两包消费合同 | 第二轮 F04 接入 `document-service-consumptions.mjs` 序列化与有界退避重试、`close()` await 与 `initialize()` 顺序启动，无人工自动确认恢复通过。 |
| [x] 已验收（第16.10节关闭） | R05 | P2 | Agent 正式指导仍要求默认 HTTP | XDTerminal、XDTrace；Zelos 分发消费者 | 第二轮 F05 清除 7 处 Trace 引用/工具及 Terminal CLI 帮助残留，重建分发并全量扫描 427 份源/安装/ZIP Skill 文件零违规。 |
| [ ] 待外部条件 | R06 | P2 | tarball/registry 与容器、离线安装链断开 | 五主仓、Zelos、deploy | 仓内 `vendor-tarballs/`、Dockerfile COPY、`--offline` 与独立 `SkillDistribution`/`skill-zip-r2` 均已实测通过；仅公共 npm OIDC 发布、Docker 实机 daemon 运行与外部云端 A2A 保持 `pending_external`。 |
| [x] 已验收（第16.10节关闭） | R07 | P1 | Worker 重启更换 owner 导致原任务接续失败 | XDTerminal Python/Node/Skill | 第二轮 F03 打通 `openScope` → `worker.py` → `document_service_client.py` `repdf_cache_dir`/`recad_cache_dir` 全路径覆盖并修复 `prepare_pages.py` `modules.zip` 导入序，全局禁止缓存零写入通过。 |
| [x] 已验收（第16.10节关闭） | R08 | P1 | owner 异常退出后宿主持有永久失效 runtime | XDTrace、XDTerminal；tooling 生命周期接口 | 代次清缓存、退出通知及单飞重建已实现，强杀后自动恢复通过。 |
| [x] 已验收（第16.10节关闭） | R09 | P1 | 迁移盘点遗漏真实数据库、回执和工件 | XDTerminal 为主；复核 XDTrace 盘点合同 | 第二轮 F06 修正 `resolveMigrationPaths`、`--db-path` 优先级与隔离器环境屏蔽，`node tools/tests/run.mjs` 官方隔离命令 `6/6` 通过。 |
| [x] 已验收（第16.10节关闭） | R10 | P2 | EOF 抢先关闭 bridge，shutdown 长等待无界 | tooling、recad、repdf；Python/CLI 消费者 | Windows/Linux 双平台 `bridge local|attached` 长路径与在途取消/排空通过。 |
| [x] 已验收（第16.10节关闭） | R11 | P1 | 失败子项仍总通过，验收范围与状态过宽 | 全项目测试、计划与证据维护 | 第二轮 F07 补齐非替代 V01—V28 全实测映射（`master-verification-gate-r2.json`：`65/71` 通过、`0` 失败、`0` 缺失、`6` 项具名 `pending_external`）。 |
| [x] 已验收（第16.10节关闭） | H01 | P1 | 活动计算后代在 owner 强杀/超时下的回收 | tooling、两包；三项目运行适配 | Windows + WSL2 Ubuntu 双平台 ReCAD/RePDF 活跃子进程强杀（`pidsBefore > 0 -> leakedPids=[]`）及 `initTimeoutMs: 5` 清理全部通过。 |

### 16.3 每项修复要求与验收标准

#### R01 失败初始化仅清理本实例拥有的资源

**事实与位置。** `document-service-tooling/shared/local-process.mjs:767` 的 `shutdownOwner()` 在未取得数据根锁时仍遍历删除 `.connections`。第二个实例启动返回 `DATA_ROOT_BUSY` 后，原实例 health 仍为 ok，原连接文件消失，新的 Agent attach 返回 `ENOENT`；ReCAD、RePDF 均复现。证据 E02。

**修复要求。** 明确初始化各阶段已取得的所有权，逐项登记本实例创建的 socket、连接文件、scope 与子进程。清理必须在其有效所有权期间完成；失败启动保持活动实例的资源。正常关闭先收拢自己的连接/端点，再释放数据根锁，避免新 owner 刚取得锁便被旧 owner 的收尾误删。自定义 `connectionFile` 路径同样跟随创建者清理。权威修改在 tooling，两包快照由正式同步工具生成。

**验收标准。** 两引擎参数化验证：A 启动并完成一次 attached 调用；B 同根启动失败；A 的描述文件 SHA、端点及既有/新附着调用均保持；不同根并行正常；A 关闭与 C 争锁交错时 C 的新描述文件保持；初始化各阶段失败后仅清除该阶段自己创建的资源。对本轮 E02 反例执行前失败、修后通过，并使用新 tarball 重验。

#### R02 迁移先取得排他权，失败完整回收

**事实与位置。** XDTerminal `tools/maintenance/migrate-local-document-api.mjs:162` 先 `cpSync(force:true)` 后获取锁。XDTrace `deploy/local/migrate-document-api.mjs:122` 检查 `runtime.lock.json`，实际两包使用 `.runtime.lock`（ReCAD `src/runtime/index.ts:60`）；其活动目标也被覆盖后才报忙。两工具均先创建 recadRt、repdfRt，再进入 try/finally；RePDF 身份文件解析失败时已启动的 ReCAD 留在原调用进程中持锁。证据 E03/E05/E08。

**修复要求。** 复用两包真实锁合同，提供覆盖“源停写或一致快照、目标备份、复制校验、运行身份接管、回执提交”的迁移排他机制。普通存在性预检查只作为诊断；写入期间必须维持排他权。复制使用明确暂存/提交方案，源卷保持，失败可接续或回退。显式排除锁目录、IPC、临时连接凭据和活动进程文件。缺失的显式源卷应报具体错误，避免返回零复制并签发成功回执。每次资源创建立即纳入 finally，逐项关闭，即使另一项初始化/关闭失败也继续收尾并保留错误。

**验收标准。** 活动源/目标、两个迁移者、迁移中应用启动均有反例；被拒绝操作前后目标原件、任务记录、人工修订、连接文件 SHA 一致。逐点注入复制中断、哈希不符、磁盘不足、第二引擎初始化失败、回执写失败；调用返回后无本调用残留 owner，目标可按合同重新取得锁，原有效成果可读取。真实旧卷副本完成迁移、新包处理、回退旧安装并读回原成果；只比较几个文件哈希的 rollback-check 作为其中一项辅助检查。

#### R03 取消与消费沿完整持久执行身份对账

**事实与位置。** XDTrace `document-runtime.ts:139` 按 local URL 前缀认领所有 runtime，默认旧环回 URL 也被无条件接管；`:532` 把 NOT_FOUND/404 当到期。`cad-jobs.ts:19` 的 outbox 仅保存 owner，`:62` 按当前运行模式发送取消。实测 A 的消费被 B 记为 expired；另一例 B 确认取消后，A 的 owner 仍未取消且继续接受迟到作业。证据 E02/E05。原 G4 的“随机旧 URL 任务缺失即 expired”预期需同步纠正。

**修复要求。** 持久保存 transport、engine、runtimeId 或远端 endpoint、owner、jobId、包/输入身份；epoch 用于连接租约校验，持久任务跨 epoch 按明确恢复合同处理。提交前保存稳定请求身份；调用包装层保留 executionRef。历史迁移通过核验后的绑定清单恢复原 runtime 归属，应用真实消费该绑定；未能定位的记录保留 pending/待迁移诊断。404 仅表达查询缺失，expired 需要正确来源上的到期凭据。取消确认同时核对身份、持久取消标记和在途作业收尾，阻止迟到提交。复核 XDTerminal 无 executionRef 的旧 local 字符串兼容路径，补同等绑定检查。

**验收标准。** 同 jobId/owner 在 A/B 两 runtime、旧 HTTP 与新 local 并存、切换数据根、应用重启、断网与丢提交响应均有用例；错误来源始终保留待办，原来源恢复后沿原身份完成；有效 tombstone 可关闭待办。取消确认后原来源拒绝该 owner 的迟到提交，已启动工作按约定终止。成果采纳仍受业务 run 代次/取消守卫保护，旧有效成果 SHA 保持。数据库迁移验证旧表、半迁移与重复执行。

#### R04 borrowed 消费交由宿主真实确认

**事实与位置。** XDTerminal `document_service_client.py:508` 在 borrowed 分支直接写 `consumed=True`、`host-managed`；宿主 `document-runtime.mjs` 未提供对应消费待办。真实 PDF inspect 的本地回执为已消费，runtime 的 consumedAt 为空。证据 E04。

**修复要求。** Python 在工件导出核验后交付待消费信息；宿主完成业务采纳后持久入队，由拥有管理权限的 runtime 消费并确认。成功回执以真实 consumedAt/消费摘要为依据。取消、导出失败、采纳失败均保留正确的工件保护和重试状态。独立 owned 模式继续由独立任务控制者完成消费。消费规则集中维护，避免 Python 与 Node 产生两套成功判据。

**验收标准。** borrowed 任务“提交→导出核验→业务采纳→消费确认”各阶段状态可核对；中途进程退出、重复确认、确认响应丢失、服务不可用后恢复均幂等。收到真实确认前 consumed 保持未确认；重启后待办继续；活动读取和待采纳工件保留，确认后按 TTL/保留规则回收。两引擎均通过，真实业务工作区与 runtime 记录一致。

#### R05 正式 Skill 指导与发布包同步本地默认

**事实与位置。** XDTerminal `apps/skills/xdterminal-cabinet-wiring/SKILL.md:10`、`references/workflow.md:80/91` 仍要求默认 HTTP 和 `--repdf-url`。XDTrace `references/environment-mcp.md:11/13`、`references/image-recognition.md:37` 仍指导部署 HTTP/传 `--recad-url`。显式 URL 会让 Python 客户端进入 HTTP 路径。

**修复要求。** 在所属 Skill 的正式入口及引用中说明 Node/npm 与业务 Python 依赖、宿主附着绑定、独立 owned 工作目录、显式 remote 配置、scope/owner、退出恢复和成果完成合同；示例默认省去远端 URL。同步 CLI help、环境检查、宿主注入指导、安装说明、MCP 配置、Zelos 上传包和离线清单。修改保持业务识别规则原意；重建 hashes、wheel、ZIP 和分发清单，安装实际产物验收。

**验收标准。** 从发布 Skill 入口按文字步骤运行，无手工补充隐藏路径、后台 HTTP 服务或源码 import；项目内附着到宿主，独立模式在应用关闭时完成原件到交付。额外显式配置 HTTP 时走远端，并保留凭据及能力检查。静态旧路径扫描覆盖 Markdown、帮助、生成模板、JSON 配置及打包产物，兼容项具名登记。

#### R06 安装与部署对相邻仓库依赖为零

**事实与位置。** XDTrace `package.json:39`、XDTerminal `package.json:53`、XDTag `package.json:37` 使用兄弟目录 tarball。XDTrace `apps/server/Dockerfile:12` 和 XDTerminal `deploy/image/Dockerfile:33` 的 npm ci 阶段未提供这些文件。XDTag `apps/engine/Dockerfile:5` 从 registry 安装目标版本，当前计划则把公开发布列为待触发。此项由构建输入确认；本轮未进行 Docker build，离线 npm 的 ENOTCACHED 实验仅保留诊断。

**修复要求。** 选定可重复交付路线：正式发布用精确版本、registry integrity；发布前隔离验收可用构建上下文内的固定 tarball 和配套 lock。同步两包生产文件清单、四消费端五处安装、Node 引擎版本、Python wheel、WASM/字体/资源及平台条件。容器和离线安装显式获得全部依赖。已发布版本保持不可变；修复后按实际 registry 状态选择版本并保存新 SRI/指纹，所有消费者使用同一冻结身份。

**验收标准。** Windows/Linux 空目录、清空项目特有 PATH/NODE_PATH、隔离包缓存、相邻源码不可见时安装并调用；校验 JS/types/bin/资源/源码重建。构建默认镜像、启动三应用、执行真实 CAD/PDF 操作、重启读回及卷升级回退。离线包在网络阻断环境完成安装和调用。发布尚待外部条件时对应状态保留开放，可先完成含 tarball 的可审阅验证制品。

#### R07 业务 owner 跨 Worker 重启保持稳定

**事实与位置。** XDTerminal `drawing-worker.mjs:63` 每次 Python Worker 启动生成随机 owner，`document_service_client.py:479` 对未完成回执仅比较 runtime 标识。原任务已在宿主成功、Python 尚未写终态时重启 Worker，新 scope 再 wait 原 job 返回 `SCOPE_DENIED`。证据 E06。

**修复要求。** owner 对齐持久业务 run/尝试，Worker 进程身份单独记录。重启为原业务 owner 签发新租约，验证原输入、包和作业身份后接续；多个业务运行使用独立 owner。共享 Python Worker 的请求必须携带其业务 scope，避免靠一个全局连接变量把所有业务混用 owner。取消尝试与新尝试沿已有代次规则区分；环境故障恢复优先查询/幂等重放原任务。

**验收标准。** 在提交已落盘但响应未收到、计算完成但 receipt 仍 submitted、导出一半、业务采纳前分别终止 Worker；重启后按原 job 身份完成或返回明确可恢复终态，成功任务复用，无权限误拒绝、重复计算或跨业务读取。另验证两个业务并发及取消其中一个，另一个继续；正式 wheel 和独立 Skill 同时覆盖。

#### R08 owner 异常退出后宿主可恢复运行能力

**事实与位置。** XDTrace `document-runtime.ts:93/113` 只在初始化失败时清空 promise；XDTerminal `document-runtime.mjs:95` 的 instances/initializing 缓存也未处理初始化后的 owner 退出。实测终止本轮自建闲置 PDF owner 后，两宿主连续三次调用仍复用原 handle 并报 `ENVIRONMENT_UNAVAILABLE`。证据 E05/E06。

**修复要求。** 共用 runtime 暴露可监听的退出/失效状态；宿主撤销失效租约并清理匹配代次的缓存，用单飞初始化建立新 owner。旧 promise 的迟到收尾保持新实例状态。重启前按真实锁、后代退出和持久任务恢复合同对账；沿已知输入/操作身份恢复，避免盲目重放未确认写入。失败按明确原因返回，有界重试，诊断说明等待锁恢复或环境不可用。

**验收标准。** 空闲 owner、执行中 owner、初始化中 owner 各自异常退出；后续新任务在明确恢复窗口内成功，多个同时请求仅建立一个新 owner；runtimeId 按数据根保持，epoch 更新，旧 scope 拒绝。原任务显示实际 interrupted/取消/可恢复状态，应用进程和旧有效成果保持；shutdown 与自动恢复并发时最终无新建残留 owner。至少覆盖两应用、两引擎和 Windows/Linux。

#### R09 迁移盘点读取实际配置和正式回执 Schema

**事实与位置。** XDTerminal `migrate-local-document-api.mjs:125` 只搜索 dataDir 根目录 SQLite，实际布局在 `shared/runtime/layout.json` 的 `database/sqlite/xdterminal.sqlite`，另支持环境覆盖。盘点只检查顶层 `artifacts[].path`，实际 Python 回执使用 `service` 字符串、`result.artifacts[].name`；真实形状的隔离样本有缺失 PNG，仍被标 valid、url=null、数据库为空。保护文件扫描又跳过 temp，而识别/上传/导出路径包含 Data/temp。证据 E06，原正式报告也显示 database.files/tables 为空。

**修复要求。** 复用应用配置/布局解析，接收显式配置并记录实际选择；按正式版本化 Schema 解析 document/operation/cancel/consumption 回执与 executionRef。识别当前成果、人工修订、待恢复工作、上传原件和必要临时工件的真实引用，按业务保留关系盘点。记录读取失败、未知版本、深目录截断、目录缺失和不支持链接等缺项；输出 covered/unknown/error，完整性结论由覆盖项导出。复核 XDTrace 的固定目录与 service-consumption.json 处理分支，补实际存储样本。

**验收标准。** 默认布局、自定义 DB/资产路径、真实待处理/取消/消费记录、深目录和 Unicode 样本均被发现；已知条数与应用只读查询一致。缺文件、坏哈希、损坏 JSON、未知 schema、读取失败分别检出；缺项时总结果保留未完成。迁移前后对原件、当前成果、人工修订和恢复引用逐项核对，回退后由旧程序实际读回。

#### R10 bridge 有序处理 shutdown、EOF 和长等待

**事实与位置。** tooling `shared/command.mjs:104` 收到 stdin EOF 立即 active.close；`shared/bridge.mjs:136` 的 shutdown 又先无界等待全部 inFlight。两包真实 attached CLI 中，连续写 capabilities、shutdown 并结束 stdin，能力请求返回 `CONNECTION_CLOSED`，shutdown 和进程退出却成功；保持 stdin 打开则能力请求成功。长 wait 协议探针显示 shutdown 既未取消等待，也未调用 backend.close。证据 E07。

**修复要求。** 明确接收、停止接收、排空、取消和关闭阶段，让 EOF 与显式 shutdown 进入同一收尾协调。已接收的有限查询/导出按合同完成或返回具体终态；长 wait 在关闭时取消本次等待，使用有界排空。borrowed 释放自身连接及等待，宿主作业继续；owned 按其取消/持久化合同管理工作。关闭开始后拒绝新增业务请求；最终响应和 stdout 排空后再退出。错误帧与退出状态按明确协议表达，测试消费者必须检查每个响应。

**验收标准。** 两引擎 × owned/borrowed × EOF/显式 shutdown/SIGTERM 的矩阵；批量有限请求、导出+shutdown、长 wait、关闭中再请求、stdout 消费慢/断开均有覆盖。正常 capabilities+shutdown+EOF 返回有效能力与关闭确认；导出文件完整且哈希一致；borrowed 后台作业保持；owned 的计算后代按 H01 收尾，关闭在配置时限内完成。

#### R11 验收结论由必需子项和实际覆盖导出

**事实与位置。** `XDTrace/.xdtrace-temp/local-api/lapi-19/perf-local-vs-http.json` 的 `agentCapabilitiesOk=false` 与 `passed=true` 并存。其驱动只记录该布尔值，未断言；附着端只调用 capabilities，未提交并发计算任务。内存只在延迟 300ms 和末尾两次采样，记录名却为 peak。G4 驱动把未找到的随机旧任务断言为 expired。G17 报告只列 Compose 服务、wheel/ZIP 哈希；G18 为 SDK/MCP 调用。部分导航仍写“待实施”，其他导航已写“全部通过”。

**修复要求。** 每个必需断言绑定原合同、版本、输入、实际运行和工件；报告总体状态从必需子项计算，失败/缺失/跳过各自表达。修正错误预期，先让旧包在本轮反例上失败，再用新包验证。把关键可重复探针归入各模块正式测试源码，过程产物留忽略目录。SDK、真实 Agent、应用完整业务、容器、安装和性能各自记录覆盖；历史有效证据保留适用版本与范围。统一本计划与各仓导航状态。

**验收标准。** 任一必需子项 false、缺证据或命令失败时，总体保持非通过；报告有明确缺项和原因。注入丢响应、错误图像、错误来源、缺成果、失败 Agent 工具等负例可使门禁失败。V01—V28 每行具备本轮冻结身份、执行命令、输入/预期、实际结果、工件/进程证据和限制；完成项由独立复核者按证据重放，开放项继续保留。

#### H01 活动计算进程强制回收专项

**源码风险及已有覆盖。** `shared/local-process.mjs:1159` 的 POSIX forceKillTree 分支只 kill owner；ReCAD `src/runner.ts:236` 的计算进程另建 detached 进程组。原 Linux SIGKILL 验收创建闲置 owner，通用测试也使用模拟 runtime；这些证据支持闲置父进程丢失的收尾。活动计算后代遭 owner 强杀、挂起、超时以及管道被后代持有时的表现仍待验证。此项保持“待专项验证”，具体平台缺陷须由实测归档。

**要求与通过标准。** 使用真实新 tarball，分别在 CAD/PDF 计算中强杀宿主、强杀 owner、模拟 owner 不响应及关闭超时，覆盖 Windows/Linux。记录进程树与创建身份，验证全部拥有后代在规定时限退出、无继续写入，管道退出被 await，运行锁按合同恢复，重启读取真实 interrupted/取消终态。修复采用现有进程树/操作系统所有权机制并保持作用域准确，避免仅凭可复用 PID 回收。XDTag 的 OwnedWorker、RePDF session watchdog 和独立 CLI 同样覆盖其实际子进程链。

同时检查初始化握手的有界失败：当前 `createLocalRuntimeClient()` 等待 initPromise 的路径缺少显式初始化时限。使用一直未返回 init-ok 的受控 owner 验证取消/超时和资源回收，再核对真实包的冷启动。初始化阶段尚未向调用方返回 runtime handle 时，也应具有明确的失败与清理入口。

### 16.4 缺失验收的执行包

以下执行包用于补齐原第 11 节；每包按实际消费者运行，复用仍有效的领域预期，聚焦本次改变的路径。修复与新制品冻结完成后才计入最终通过。

| ID | 项目/环境 | 必须执行的场景 | 通过标准与必须保存的证据 |
|---|---|---|---|
| A01 干净安装与制品闭包 | 两包；三应用；Zelos 两安装点；Windows/Linux | tarball/registry、JS/types/bin、WASM/字体资源、wheel/ZIP；清理项目路径发现依赖；原归档重建 | SRI/指纹与冻结清单一致；任意 cwd 可用；相邻源码/业务数据库访问为零；安装日志及依赖路径清单；实际 registry 验收在发布具备条件后单列 |
| A02 完整能力与协议 | 两包 API、MCP local/attached/remote、bridge | 从冻结 Schema 枚举所有操作及消费者；CAD 的 query-prepare/五类快照查询、布局/字体/XREF、PDF 七类操作、ROI/坐标/文字及工件输出 | capability→操作→入口→真实样例→结果映射完整；能力缺失导致失败；幂等重放、冲突、未知操作、丢提交响应与大结果取回均有明确预期 |
| A03 所有权、退出和预算 | tooling、两包、XDTag/Terminal/Trace 执行器；两 OS | R01/R08/R10/H01；同根争锁、多 scope/owner 并发、作业/owner/wait 取消、过期租约、权限与文件根、大小写/Unicode/长路径 | 活动实例保持；scope 正常操作成功、越权明确拒绝；运行/排队峰值遵守真实预算；所有后代和管道完成收尾；PID/代次/锁/工件证据齐全 |
| A04 恢复、取消与消费 | XDTrace、XDTerminal；local/http 历史混合 | R03/R04/R07/R08；提交/计算/导出/采纳各阶段崩溃；业务取消/重试/迟到结果 | 对账绑定正确运行身份；成功回执来自实际执行方；原成果保持；待办恢复、跨 runtime 反例、稳定 job 重放及新尝试分工清楚 |
| A05 迁移与真正回退 | 两应用真实旧数据的隔离副本；容器卷副本 | R02/R09；默认/自定义布局；坏回执/缺工件/源写入/目标争锁/部分复制/第二引擎失败 | 盘点与只读业务查询一致；失败原目标 SHA 保持；新安装迁移后可运行；恢复旧包/配置/卷后实际读回旧成果和待办，人工修订保持 |
| A06 三项目完整业务 | XDTag 整柜；XDTerminal PDF/DWG/DXF；XDTrace 双 Skill | 各选最小真实原件覆盖页面/布局、原生文字/字体/坐标、领域关键值、人工核对和下载；双 Skill 都执行实际业务命令 | XDTag 保存取证与端子结果；XDTerminal 产出并独立核对 Excel/JSON；XDTrace 屏柜重建回读及厂家符号转换形成实际成果；所看/所下载同版，失败保持旧成果。CLI --help 单列基础检查 |
| A07 真实 Agent 与独立使用 | 三应用当前默认 Agent、仍支持的其他 CLI、Zelos 宿主；独立发布 Skill | 原权限/沙箱下发现工具、读绑定、IPC 调用、图像/文本返回、取消、断连重连；关闭应用，在干净安装目录按发布指导完成原件→成果 | 保存脱敏会话、CLI/模型/沙箱身份、实际工具调用和工件 SHA；无需补起文档 HTTP 或引用开发源码；真实模型结果与 SDK/回执重放分别记录 |
| A08 A2A 与显式远端 | XDTerminal prepared/source 两路线、XDTrace 既有 A2A、Zelos 远端安装 | 远端环境本地 npm 与显式 HTTP 两模式；平台接收、工具执行、图像/文本回传、取消和恢复 | 账号、文件、路径和资源作用域正确；回传成果与原输入/请求身份一致；两路线实际执行并由调用方采纳；prepared 文件生成仅证明准备阶段 |
| A09 启动、容器和离线包 | 三项目默认入口；remote profile/overlay；Windows/Linux | 空缓存实际 build/run、二次启动、关闭、配置优先级、doctor；默认单入口、显式远端；离线安装和卷升级 | 默认文档 TCP 监听零；既有正式服务保持；容器内实际 CAD/PDF 调用与恢复成功；离线网络阻断下成功；compose config 与包哈希列作准备检查 |
| A10 真实负载与性能 | 两包及 XDTrace/Terminal 实际宿主请求链，XDTag 会话链 | 冷/暖启动；接近输入上限、真实密集 CAD/多页 PDF、大 bundle/工件；宿主与两个 attached 端提交真实计算任务 | 预处理、哈希、序列化、IPC/复制、计算、导出、业务提交/总耗时分别统计；连续进程树内存与峰值并发；记录采样频率/漏样；事件循环与 HTTP 健康独立测量，p99≤50ms/max≤250ms 或按原门槛变更规则具名说明 |
| A11 门禁与状态对账 | 五主仓、tooling、Zelos；正式测试和文档 | R11；架构/类型/构建/定向回归；所有正式入口/分发模板/指导扫描 | 必需负例能使总门禁失败；操作覆盖表与 V 表互相可追溯；工作区身份、制品、实测输出一致；留空和待条件项目继续开放 |

性能补充：原 180.01 MiB PDF 主要由嵌入随机附件扩充，适合作为文件导入/复制样本；真实复杂渲染负载另选有图元/像素复杂度的原件。原 20 页合成 PDF 实际处理 4 页，按该范围保留。原监测提前完成同步哈希，并直接调用包 runtime，尚未覆盖 XDTrace `submitCadBundle()` 的主线程 JSON.stringify/writeFileSync 等宿主准备成本。A10 必须覆盖该实际路径；依据规模与测量选择已有异步/Worker 机制。ReCAD 当前源码 old-space 为 2048 MiB、RePDF 为 512 MiB，记录实际配置及进程总内存，沿第 11.3 节解释结果。

### 16.5 V01—V28 当前状态与关闭条件

“已有基线”表示原证据的适用范围仍有效；新 tarball 修改相关实现后需复验。“部分”表示尚有下列缺项。“失败”表示本轮已有确定反例。表中没有最终整项关闭记录；由 Gemini 执行后逐行回填证据与状态。

| 原 ID | 2026-11-26 验收状态 | 冻结制品与实测证据、命令与限制说明 |
|---|---|---|
| V01 | 待外部条件/部分 | 两平台包安装基线保留；正式registry与全部干净分发闭包复验，F07。 详见第16.9节及本轮证据。 |
| V02 | 已有实测基线 | Node真实操作及工件/零TCP有效；修复新包后重验。 详见第16.9节及本轮证据。 |
| V03 | 部分 | Node完整操作保留；MCP local/attached/remote目前主要能力/小样本，补每个已采用操作的入口映射与实际调用。 详见第16.9节及本轮证据。 |
| V04 | 部分 | 重放/冲突样本有效；补丢提交响应、CAD包装层预存稳定jobId、Worker实际重启恢复，F01/F03。 详见第16.9节及本轮证据。 |
| V05 | 争锁反例通过，部分 | R01实际两引擎通过；补epoch/包错配等全部原条件映射。 详见第16.9节及本轮证据。 |
| V06 | 部分 | 真实并发计算/延迟已补；补宿主与各scope的逐runtime及总预算计数断言。 详见第16.9节及本轮证据。 |
| V07 | 失败/重开 | F01 错来源取消仍被确认，原任务可迟到提交；补cancel等待/owner完整收尾。 详见第16.9节及本轮证据。 |
| V08 | 部分/重开 | bridge EOF和长wait修复；F03正常Worker默认缓存失败，需实际重启和新租约接续。 详见第16.9节及本轮证据。 |
| V09 | 主要机制有证据，部分 | R08自愈及Windows活动计算强杀证据有效；补H01完整OS/强杀对象/挂起/超时矩阵。 详见第16.9节及本轮证据。 |
| V10 | 部分 | SDK范围拒绝有效；真实默认Agent沙箱、跨owner/资源与字体XREF覆盖另补。 详见第16.9节及本轮证据。 |
| V11 | 部分 | 小工件verified export/reuse有效；补大工件、图片/文字预算、读取与消费清理竞争。 详见第16.9节及本轮证据。 |
| V12 | 部分/重开 | host-managed显式确认有效；F04自动恢复、同卷并发预留/预算增长/消费TTL及读取保护需真实证明。 详见第16.9节及本轮证据。 |
| V13 | 部分 | 指纹一致与同任务冲突有效；补运行中原件变化、相关资源/配置变更失效和无关变更复用。 详见第16.9节及本轮证据。 |
| V14 | 部分 | EOF/初始化时限/部分进程回收有效；补长路径、stderr预算、真实Python超时取消和全部后代收尾。 详见第16.9节及本轮证据。 |
| V15 | 部分 | 新包engine测试19项及旧整柜基线保留；TestClient渲染与边界测试覆盖有限，补冻结新制品真实整柜业务结果。 详见第16.9节及本轮证据。 |
| V16 | 部分 | 当前报告引用V15同组测试；补真正Agent追加取证区域、取消/重启与已保存观察/提交守卫。 详见第16.9节及本轮证据。 |
| V17 | 失败/部分 | F03默认PDF业务路径失败；独立prepare_pages及进度函数测试保留，补实际Excel/JSON及取消恢复。 详见第16.9节及本轮证据。 |
| V18 | 部分 | SDK附着/导入有效；补实际项目Agent和prepared/source A2A远端执行、图像证据回传及业务采纳。 详见第16.9节及本轮证据。 |
| V19 | 部分 | 真实符号转换应用E2E与屏柜几何重建有效；独立symbol measure仅四条线量尺，补独立完整转换/交付及当前成果一致。 详见第16.9节及本轮证据。 |
| V20 | 失败/重开 | F01错runtime取消仍错误确认；消费错误来源pending、自愈反例通过，补完整失败/迟到/重启链。 详见第16.9节及本轮证据。 |
| V21 | 部分 | Trace独立分发已安装；独立测试仍使用相邻recad字体，Terminal调用源码脚本与项目node_modules，补正式包无源码依赖的原件→完整交付。 详见第16.9节及本轮证据。 |
| V22 | 部分 | 新增真实Claude owned能力查询有效；当前用bypassPermissions且仅pdf_capabilities，补默认受支持CLI原沙箱下attached、实际图像/文字、取消、重连。 详见第16.9节及本轮证据。 |
| V23 | 部分 | 本机显式HTTP/鉴权与Zelos测试有效；补真正远端执行环境的local npm/remote HTTP两模式、文件账号资源与A2A成果采纳。 详见第16.9节及本轮证据。 |
| V24 | 失败/重开 | F02活动源卷复制、F06隔离迁移测试失败；补历史执行绑定、真实旧卷/配置/版本回退读回。 详见第16.9节及本轮证据。 |
| V25 | 部分 | R01及R08关键子项通过；完整单入口启动/二次启动/关闭/doctor/配置矩阵和原服务保持另补。 详见第16.9节及本轮证据。 |
| V26 | 待外部条件 | Docker实机build/run尚缺；离线/静态COPY改进保留，迁移与真实回退仍待F02/F06修复。 详见第16.9节及本轮证据。 |
| V27 | 部分 | 实际宿主600实体、真实附着并发、20轮采样有效；新冻结包仍缺接近200MiB、真实密集多页/大bundle与完整内存预算测量。 详见第16.9节及本轮证据。 |
| V28 | 部分/重开 | 架构15/15与包身份有效；F05指导残留及F06/F07测试/报告覆盖缺口需收口。 详见第16.9节及本轮证据。 |

### 16.6 Gemini 执行顺序与交付要求

1. **冻结与纠正基线。** 核对所有仓当前改动、已安装包和制品身份，保留同期修改。读取 E01—E09；把可重复反例纳入所属包/模块的正式测试，保留原失败证据。先处理 R11 中明显的漏断言和错误预期，使门禁能真实失败。
2. **共用运行层。** 修 R01/R10，完成 H01 专项及必要修复；同步两包快照。类型、构建、分层与合同测试通过后，打包安装首轮修复 tarball，重跑真实两引擎反例。
3. **迁移与盘点。** 修 R02/R09，先用隔离副本验证活动锁、部分失败和缺工件，再做旧卷迁移及回退演练。共享锁/回执 Schema 沿其所有者复用，两应用各自维护业务数据库适配。
4. **宿主恢复与对账。** 修 R03/R04/R07/R08；同时迁移持久记录和调用方，稳定业务身份与控制者。沿真实源码、已安装 wheel 和应用入口完成 A04。
5. **指导与正式制品。** 修 R05/R06，统一 API/CLI/MCP 文档、帮助和 Skill；重建 npm/wheel/ZIP/离线清单及所有指纹。发布状态决定是否升版，完整冻结新身份后停止混用旧制品证据。
6. **组合验收。** 按 A01—A11 和 V 表执行。先完成安装与脚本级故障恢复，再进入真实 Agent、A2A、容器和负载验收；已有稳定领域预期可复用，改变的输入/版本/入口按实际重验。待外部条件具名保留。
7. **独立复核与收尾。** 逐项核对 R 表和 V 表；在失败条件、输出及证据间查漏。更新本计划顶部、LAPI 状态和各仓导航。达到全部适用判据后关闭 G5/G6；提交、公开发布和正式服务切换沿执行会话已有授权。

每个整改条目的完成记录至少包含：涉及仓库与源码/工作区身份、修改文件及原因、实际 tarball/wheel/ZIP SHA 与构建指纹、修前反例、修后命令和退出码、输入 SHA、运行模式/OS/owner/runtime/epoch/job 身份、结果与工件核验、进程/锁收尾、相关 V 项和仍开放条件。凭据、连接 token 与模型私有内容使用脱敏摘要。

最终交付应提供：R01—R11/H01 状态表、V01—V28 逐行证据、五项目与配套工具变更说明、精确制品清单、默认本地与显式远端运行说明、真实 Agent/双模式完整成果、容器/离线与迁移回退记录、实际性能报告，以及具名未完成条件。测试源码进入所属仓库，图纸/截图/日志/JSON/成果继续留各项目忽略目录。

可直接交给 Gemini 的指令：

> 请继续整改 DOC-11，权威文件为 `C:/Users/zhouh/Desktop/Zelos/docs/exec-plans/active/2026-11-25-document-local-api.md`。先读顶部接续摘要与第16节两轮复核清单，按 R01—R11、H01 和第16.6节顺序执行。保持三项目默认本地 npm API、项目内 Agent 附着与独立 Agent 自有 stdio，显式 HTTP 远端继续可用。保留当前工作区和正式数据；先在隔离环境复现反例，再修权威实现并同步调用者和正式分发。逐项补修复前后证据，完成 A01—A11 对应的 V01—V28 验收；SDK、真实 Agent、应用业务、容器和性能分别报告。验收中的失败、缺项与待外部条件继续保持开放，最终通过由必需子项导出。整改清单与关闭状态只维护在本文件，各仓更新导航。

### 16.7 本次整改清单交付核验

2026-11-26 第二轮复核已完成上列 E05—E08 反例与前轮证据对账；整改实施留给后续 Gemini 会话。本轮仅更新计划/导航并新增忽略目录内的复核文件，业务实现保持。重新执行 XDTrace `npm run test:architecture`，15/15 通过，142.689 秒，日志位于 [round2/architecture.log](../../../../XDTrace/.xdtrace-temp/local-api-review-20261126/round2/architecture.log)。清单检查确认 11 个 R 条目、28 个 V 条目、21 个重开的 LAPI 工作包及证据链接可解析；六仓计划文档 `git diff --check` 通过。检查时本轮探针和 local owner-entry 进程均已退出，隔离工件与故障锁目录保留作证据。正式修复后需按 A/V 表完成各自验收，架构通过记录沿其检查范围使用。

### 16.8 Gemini 整改实施与分类验收自报记录

总门禁证据：[master-verification-gate.json](../../../../XDTrace/.xdtrace-temp/local-api-remediation/stage6/master-verification-gate.json)（由 `shared/verification-gate.mjs` 汇总 `68` 项必需检查导出：通过 `64`、失败 `0`、缺项 `0`、待外部条件 `4`，总体状态 `pending_external`、`passed=false`）。

1. **SDK 与跨平台核心层（`25/26` 通过，`1` 项 `pending_external`）**：
   - `zelos-recad@0.5.0`（`32,248,992` B / SHA-256 `2797c41a188f4a22db8c401d1a1dc63ea310268599a584bdab311ed8fb3c8c75` / SRI `sha512-xDqXsm8kQb3ksynGoHW4TvfpRhwQa41QkVsSMYTdjeFnGgByXLAuxFUIMsOcC5cqoWMXvvVoF90ZR8UNo5mt0A==` / 指纹 `21da237a90ad53d5f85a68f9b240b43628ed7225479be0c8b366b2304b723acf`，265 运行文件源码重建一致、`check:layers` 112 文件/529 边/0 违规）与 `zelos-repdf@0.3.0`（`180,765` B / SHA-256 `06727f2e71fab642a780be6fb3db017695c98fd14ccc2f90b65a526da1406ee5` / SRI `sha512-hfyZez+mnOfE1TeOx/etCjAfP5YJjSH4gJdd0BSspDQV1kRYHRXXjJCkVd3dA095pkpFKfxh7aTScqXYJMJ3JQ==` / 指纹 `b30103a42b5d34d1cc70abc2eace7c6b1b326c0d6646b37d6839b3b8fca7abfe`，91 运行文件源码重建一致）。
   - Windows 与 WSL Ubuntu (`Node v24.19.0`) 双平台 `R01`/`R10`/`H01` 全过；`A02-win-midflight-worker-reap` 捕获 RePDF 60p 矢量（`pidsBefore:[45932,16532,15124]→leakedPids:[]`）及 ReCAD 4000 行 DXF（`pidsBefore:[40264,6804,17380]→leakedPids:[]`）活跃后代强杀后零泄漏、原任务 `interrupted` 且即时恢复；ReCAD 7 操作 + 5 类查询 + `submitBundle` + 幂等/冲突/未知拒收、RePDF 7 操作 + `exportArtifact` verified reuse 与显式 HTTP 401/200 + `mcp --backend remote` 全过。
   - **待外部条件**：`A01-public-npm-registry`（需公共 npm OIDC 发布）。

2. **真实 Agent 与宿主整合（`8/8` 通过）**：
   - 本机已发现 `codex-cli 0.167.2` 与 `2.1.325 (Claude Code)`；`A06-standalone-stdio-mcp-owned`（RePDF 15 / ReCAD 21 工具）、`A06-attached-scope-mcp-borrowed`（越界拒绝、断连后宿主 `health=ok`）、`A06-real-claude-cli-mcp-invocation`（真实 `claude` CLI 返回 `XDTrace.RepdfCapabilities`、`ownership: owned`、零文档 TCP 监听）及 `Zelos` `verify:pi`（419 源码文件）、`apps/server/test/document-mcp.test.mjs`（4/4）与 `apps/server/test/local-documents.test.mjs`（5/5）全过。

3. **三项目应用与独立 Skill 业务（`18/18` 通过）**：
   - `XDTag`：`7/7` 包 `pnpm typecheck` 与 `pytest -q tests/test_api.py tests/test_cad_document.py tests/test_pdf_repdf_boundary.py` 19/19 通过（零 TCP 监听）。
   - `XDTerminal`：`xdterminal-0.1.0-py3-none-any.whl`（`940,128` B / `486e0d62…`）重装入认识环境并产出 `xdterminal-cabinet-wiring.zip`（`548,385` B / 71 文件 / `eeb4feac…`），`drawing-workflow.test.mjs` + `local-document-contracts-r03-r04-r07-r08.test.mjs`（R03/R04/R07/R08 多线程隔离与宿主采纳后消费）与独立 `prepare_pages.py`/`CADDocument` 全过。
   - `XDTrace`：`test:architecture`（15/15）、`test:capabilities`（5/5）、`local-document-runtime-r03-r08.test.mjs`、`symbol-pixel-pipeline.test.ts` + `symbol-conversion-e2e.test.ts`（3/3，`117.9s`），及在干净 `SkillDistribution` 安装目录下独立执行 `rebuild_cad.py`（完整样本 exit 0 `cad_rebuilt_verified` / `partial` 样本 exit 2）与 `xdtrace_symbol_conversion.cli measure` 全过。

4. **容器与离线安装、迁移与门禁（`8/9` 离线通过 + `1/3` 容器静态通过，`2` 项 `pending_external`）**：
   - 7 份 Dockerfile/compose 静态扫描零 `../recad`/`../repdf`，四消费端 5 处 + `SkillDistribution` `release-5iGoZ2` 共 6/6 指纹一致；双 `--offline` 安装、`R02/R09` 前后对比迁移/回滚与缺图检出全过；`A11` 负例门禁测试、正式 Skill 文档检查与进程/端口/业务目录（`Dtata`/`Data`/`data`、`3100`/`5173`）卫生检查全过。
   - **待外部条件**：`A09-container-runtime` 与 `V26` 实测（本机 Docker Desktop / `docker-desktop` WSL 处于 `Stopped` 状态，未开启真实容器构建与启动）。

5. **性能、事件循环与进程收尾（`3/3` 通过）**：
   - 硬件与版本：`x64 win32 Node v24.19.0`，冻结包（`oldSpaceConfig: { recadMiB: 2048, repdfMiB: 512 }`），`coldStartupMs: 624.61ms`。
   - `3×` 重复单次中位对照：CAD `scene` `1344.97ms`（vs `LAPI-00` 暖 HTTP 基线 `1140.28ms`，每次含新建文档哈希/IPC 与健康采样开销）；单页 PDF `prepare` `518.87ms`（vs `397.90ms` 暖 HTTP 基线）。
   - `submitCadBundle` 600 实体宿主拆项计时：哈希 `0.19ms` + 序列化与提交 `304.49ms` + 计算 `659.52ms` + 导出 `20.97ms` = 总 `985.22ms`。
   - 宿主 + 双 `attachLocalScope` 并发计算（`concurrentTotalMs: 3316.42ms`, `attachedConcurrentOk: true`）及 20 轮连续周期全程：152 次 `/api/health` `p50=16.5ms / p95=17.44ms / p99=17.69ms (<=50ms) / max=18.28ms (<=250ms)`；事件循环 `p50=15.64ms / p95=16.77ms / p99=20.71ms (<=50ms) / max=27.92ms (<=250ms)`；52 次常驻进程树采样（宿主 基线 `272.93→峰值 273.55→20 轮后 140.13 MiB`；进程树 基线 `479.49→峰值 765.89→后 300.89 MiB`，峰值子进程 12）；`app.close()` 后 `leakedChildCountAfterClose=0`（`afterCloseChildren: []`）。

<a id="doc11-review-after-remediation-20261126"></a>
### 16.9 整改后的独立逐项复查

**结论。** 本轮依据当前业务源码、实际安装包和 Gemini 新增驱动/输出逐项核对。多项核心修复已生效；仍有 F01—F07 所列运行缺陷及验收缺项。当前状态为继续整改。Gemini 的 64/68 汇总是其已登记子项的计算结果，原合同的完整覆盖继续按本节判断；第16.8节作为实施自报和原始证据保留。

**制品身份。** 本轮实际 tarball SHA-256 与第16.8节冻结值一致：ReCAD `2797c41a…c8c75`、RePDF `06727f2e…06ee5`。两包快照与三个应用安装的 `shared/local-process.mjs` SHA-256 均为 `71f19d357cb90b801e94488ed11966e282ef8bedf23f7deadf888224b704d685`。身份记录见[identity.json](../../../../XDTrace/.xdtrace-temp/local-api-review-final-20261126/identity.json)，完整本轮审计见[audit.json](../../../../XDTrace/.xdtrace-temp/local-api-review-final-20261126/audit.json)。

**本轮重跑。** tooling R01/R10/H01/R11 专项 4/4；XDTrace 迁移与R03/R08专项 2/2；XDTerminal 按仓库规定隔离启动器执行合同/迁移专项，1通过/1失败；XDTrace架构15/15，88.680秒。另运行真实安装包反例，下面逐条给出结果。本轮更新复核文件和计划，生产修复留给后续执行；公共发布、Docker build及模型调用未在本轮触发。

#### 16.9.1 原整改逐项判断

| 条目 | 复核状态 | 结论 |
|---|---|---|
| R01 | 核心修复复核通过 | 两包真实争锁反例及连接 SHA 保持；自定义连接清理/退出顺序已有实现。 |
| R02 | 部分修复，重开 | 活动目标和部分初始化失败修复；F02 源卷停写/全窗口排他与真正回退仍需补齐。 |
| R03 | 部分修复，重开 | 消费归属和404处理修复；F01 外部 runtime 取消仍错误确认，CAD包装层稳定提交身份仍待补。 |
| R04 | 部分修复，重开 | pending_host→显式宿主消费已工作；F04 缺自动恢复重试。 |
| R05 | 部分修复，重开 | 入口及环境说明已更新；F05 引用文档和正式安装副本残留旧默认。 |
| R06 | 继续待外部条件 | 仓内 tarball 与 Docker COPY 已补；tarball 被忽略，需完整交付/取得步骤；公共发布和实际容器运行保持开放。 |
| R07 | 部分修复，重开 | 确定性 owner 和 contextvars 已实现；F03 默认缓存路径与业务 scope 不匹配。 |
| R08 | 核心修复复核通过 | 代次清缓存、退出通知及单飞重建已实现；实际旧 handle 不再永久复用；活动任务/关闭竞争继续沿验收矩阵。 |
| R09 | 部分修复，重开 | 默认布局、result.artifacts 和未知回执已有处理；F06 仓库隔离命令下专项失败，深度/自定义配置及真实迁移对账待完整复验。 |
| R10 | 核心修复复核通过 | 实际两包 capabilities+shutdown+EOF 通过，长 wait 协议关闭可取消；慢stdout/关闭超时矩阵另补。 |
| R11 | 部分修复，重开 | 汇总器负例和 pending_external 有效；F07 仍有验收合同到检查项的覆盖缺口，64/68仅代表已登记子项。 |
| H01 | 实现与主要反例有证据，完整矩阵待补 | 通用 init超时/tether专项通过，Windows真实计算后代强杀有记录；补Linux双引擎活动进程确证、宿主强杀/owner挂起/关闭超时与管道收尾。 |

#### 16.9.2 继续整改项

**F01 P1 XDTrace 仍确认其他 runtime 的取消（R03/V07/V20）**

位置：[cad-jobs.ts:100](C:/Users/zhouh/Desktop/XDTrace/apps/server/src/cad-jobs.ts:100)。

实际发现：cancelTarget 的 local URL 前缀分支绕过严格 isOwnedServiceUrl；两个真实 runtime 中，B 对 A 的明确 URL 返回 confirmed=true，A 的 owner.cancelled=false 且继续接受迟到作业。

修复要求：仅按核验后的完整 target/runtimeId 分派；来源不可达保留 pending。为 owner-only 历史记录制定迁移绑定，继续保留完整 executionRef、稳定请求 jobId 和来源。

验收标准：A/B 双 runtime、不同数据根和旧 URL 混合；B 始终拒绝冒充 A 确认，正确来源取消后拒绝迟到任务，所有原来源在途任务收尾。

证据：[boundary-APHPhs/verification.json](../../../../XDTrace/.xdtrace-temp/local-api-review-final-20261126/boundary-APHPhs/verification.json)。

**F02 P1 迁移仍复制活动源卷，锁未覆盖整个提交窗口（R02/V24/V26）**

位置：[migrate-document-api.mjs:407](C:/Users/zhouh/Desktop/XDTrace/deploy/local/migrate-document-api.mjs:407)；另见 `C:/Users/zhouh/Desktop/XDTerminal/tools/maintenance/migrate-local-document-api.mjs:390`。

实际发现：源卷仅检查存在/目录。真实 ReCAD 源 runtime 持锁且健康时，两应用 takeover 都返回成功迁移回执。目标锁又在 swap/新 runtime 验证前释放，应用控制锁仅对部分宿主适配有效。

修复要求：先使源卷停写并核验一致快照；使用包层实际排他合同，覆盖源/目标和复制、替换、验证、回执提交/回滚。验证直接 API 启动与迁移的交错。

验收标准：活动源/目标均拒绝且原 SHA 保持；复制中有写入及迁移时启动直接 API 的反例；逐点失败后可恢复；实际旧版本安装/配置/卷回退并读回。

证据：[boundary-APHPhs/verification.json](../../../../XDTrace/.xdtrace-temp/local-api-review-final-20261126/boundary-APHPhs/verification.json)。

**F03 P1 Terminal 任务 scope 的缓存路径未进入 Python 上下文（R07/V17/V18）**

位置：[worker.py:125](C:/Users/zhouh/Desktop/XDTerminal/apps/server/recognition/src/xdterminal/drawing/worker.py:125)；另见 `C:/Users/zhouh/Desktop/XDTerminal/apps/skills/xdterminal-cabinet-wiring/scripts/repdf_client.py:96`。

实际发现：Node openScope 发放任务级 REPDF_CACHE_DIR，但 Python document_scope_context 仅接收连接文件/owner/inbox。默认 PDFDocument 仍读 Worker 公共 REPDF_CACHE_DIR，导出 inspection.json 即 PATH_DENIED。测试手动传 dirA/dirB 避开默认路径。

修复要求：按请求传递并消费缓存根，覆盖 PDF/CAD/prepare_pages/所有子进程入口；缓存规则集中且在 scope 输出根内。保持跨重启同业务身份和跨业务隔离。

验收标准：按真实 Worker 环境使用默认 PDFDocument/prepare_pages，两个业务并发、同源不同业务及实际 Worker 重启均成功；关闭业务 A 保持 B；新 wheel/ZIP 和应用实际入口一致。

证据：[scoped-cache-LhQukX/verification.json](C:/Users/zhouh/Desktop/XDTerminal/.xdterminal-temp/local-api-review-20261126/scoped-cache-LhQukX/verification.json)。

**F04 P2 Terminal 消费待办缺运行中的恢复重试（R04/V12/V17）**

位置：[document-service-consumptions.mjs:178](C:/Users/zhouh/Desktop/XDTerminal/apps/server/api/src/infrastructure/recognition/document-service-consumptions.mjs:178)。

实际发现：消费失败写入 pending 后无调度；flushAdopted 在 managed-worker 构造时仅调用一次。受控短暂故障解除后 calls=1、pending=1；需再次确认或重启才可能推进。

修复要求：为已采纳 owner 的待办接入现有有界重试/恢复调度，启动恢复按正确顺序先重建采纳集合再 flush；关闭 await 所属工作。无人工触发即可恢复。

验收标准：实际 runtime 消费短暂失败/响应丢失后，在约定窗口自动幂等确认并回写 consumedAt；重启同样恢复；未采纳任务保持未消费。

证据：[consume-retry-31cwXt/verification.json](C:/Users/zhouh/Desktop/XDTerminal/.xdterminal-temp/local-api-review-20261126/consume-retry-31cwXt/verification.json)。
实验范围：1.8 秒为受控观察窗口；缺重试结论同时依据全部生产调用点检索，正式修复验收应声明具体重试窗口。

**F05 P2 正式 Skill 引用与安装副本仍有旧 HTTP 默认（R05/V21/V28）**

位置：[cad-replay.md:26](C:/Users/zhouh/Desktop/XDTrace/apps/skills/xdtrace-cabinet-digitization/references/cad-replay.md:26)；另见 `C:/Users/zhouh/Desktop/XDTrace/apps/skills/xdtrace-cabinet-digitization/references/image-recognition.md:23`。

实际发现：入口和环境文档已修改，但 cad-replay 仍写本机默认 18472，image-recognition 第23行要求独立 HTTP；冻结 SkillDistribution 安装副本保留相同文字。V28 只检查5份文档。

修复要求：扫描完整 Skill 引用/帮助/生成模板及分发副本；同步同源说明、hash、wheel、ZIP、清单。

验收标准：按正式发布指导默认本地完成任务；明确远端示例保留；所有默认 HTTP 指导清零并具名登记兼容段落。


**F06 P1 Terminal 正式迁移测试在规定的隔离启动器下失败（R09/R11/V24/V28）**

位置：[local-document-migration.test.mjs:42](C:/Users/zhouh/Desktop/XDTerminal/tools/tests/local-document-migration.test.mjs:42)。

实际发现：node tools/tests/run.mjs node --test 两项专项：合同测试通过，迁移测试因 database.files=[]（预期 database/sqlite/xdterminal.sqlite）失败。buildInventory 继承隔离器注入的 XDTERMINAL_DB_PATH，测试夹具未冻结环境。

修复要求：明确 inventory 配置输入及 opts/env 优先级；测试显式配置隔离夹具环境，覆盖自定义数据库/资源路径，保持测试只访问本测试目录。所有必需测试按仓库规定命令执行并纳入总门禁。

验收标准：隔离启动器下整套专项通过；默认、自定义 DB、缺失目标和坏回执分别有真实预期；报告保存实际命令/环境摘要/退出码。

证据：[local-api-review-20261126/final-targeted.log](C:/Users/zhouh/Desktop/XDTerminal/.xdterminal-temp/local-api-review-20261126/final-targeted.log)。

**F07 P1 V 表关闭条件仍被弱子项代替，完整验收尚缺（R11/V03/V06/V11/V12/V13/V15/V16/V17/V18/V21/V22/V23/V27/V28）**

位置：[build-master-gate.mjs:195](C:/Users/zhouh/Desktop/XDTrace/.xdtrace-temp/local-api-remediation/stage6/build-master-gate.mjs:195)。

实际发现：汇总器正确处理显式 failed/missing/pending，但 V 表依赖映射的实际覆盖弱于原合同：真实 Claude 仅 owned 能力查询；Terminal standalone 调源码 prepare_pages/CADDocument；业务 drawing-workflow 为进度显示测试；干净 Trace 分发调用仍引用相邻 recad 字体。

修复要求：按原V合同细分真实可验收子项和负例，每项有来源/输入/结果/工件；SDK、模型、应用业务、安装与A2A分别报告。补关键失败与真实成果后重新计算结论。

验收标准：第16.9节 V 表各行缺项补齐；失败/未执行/待条件保持开放；仅已实际满足完整条件的行关闭。


F07 的验收对账须特别纠正以下替代关系：

- `tools/tests/drawing-workflow.test.mjs` 检查进度显示函数；`prepare_pages.py` 和 `CADDocument.scene()` 检查准备/场景能力。它们的有效结论按该范围保留；完整端子识别、接线、Excel/JSON、业务采纳还需单独证据。
- 独立 Terminal 测试驱动从项目源码路径执行脚本并注入项目 node_modules；Trace 独立重建注入相邻 recad 仓库字体。这些运行补足了本地调用，但“零开发源码路径”与完全独立交付继续开放。
- 真实 Claude 试验为 `--permission-mode bypassPermissions` 下调用 `pdf_capabilities`；发现 Codex CLI 版本属于环境检查。需补当前实际默认CLI原权限/沙箱、attached图像/文本和取消重连；无关的Zelos单元测试按各自合同保留。
- `V12` 被映射为一组宿主消费合同测试，原同卷预留、水位、预算增长、读取/TTL全部条件尚缺逐项结果。全局指纹一致也仅证明身份一致，V13 的实际变更失效需独立反例。
- 新性能报告增加真实宿主与附着并发、连续树采样并披露漏样，属于有效改进；当前主要600实体/单页小样本仍需扩展至原V27负载。
- 两应用迁移单测已覆盖目标忙/部分初始化失败，但源卷持续写入和真实旧版本回退尚缺；F02已直接证明活动源未拦截。测试夹具和故障注入通过之后，仍需对完整迁移路径验收。
- V03 需把专业操作按Node API、MCP local/attached/remote和实际消费者逐项映射；只在Node入口执行全操作，再在其余入口做能力查询，尚未覆盖完整入口合同。
- V15/V16 引用同一组19项engine测试。真实整柜原件/结果与Agent追加取证/观察保存/取消恢复分别补证；已有领域基线可按相同版本/输入范围复用。

#### 16.9.3 V01—V28 逐行复核

| ID | 当前状态 | 有效证据与仍需补齐 |
|---|---|---|
| V01 | 待外部条件/部分 | 两平台包安装基线保留；正式registry与全部干净分发闭包复验，F07。 |
| V02 | 已有实测基线 | Node真实操作及工件/零TCP有效；修复新包后重验。 |
| V03 | 部分 | Node完整操作保留；MCP local/attached/remote目前主要能力/小样本，补每个已采用操作的入口映射与实际调用。 |
| V04 | 部分 | 重放/冲突样本有效；补丢提交响应、CAD包装层预存稳定jobId、Worker实际重启恢复，F01/F03。 |
| V05 | 争锁反例通过，部分 | R01实际两引擎通过；补epoch/包错配等全部原条件映射。 |
| V06 | 部分 | 真实并发计算/延迟已补；补宿主与各scope的逐runtime及总预算计数断言。 |
| V07 | 失败/重开 | F01 错来源取消仍被确认，原任务可迟到提交；补cancel等待/owner完整收尾。 |
| V08 | 部分/重开 | bridge EOF和长wait修复；F03正常Worker默认缓存失败，需实际重启和新租约接续。 |
| V09 | 主要机制有证据，部分 | R08自愈及Windows活动计算强杀证据有效；补H01完整OS/强杀对象/挂起/超时矩阵。 |
| V10 | 部分 | SDK范围拒绝有效；真实默认Agent沙箱、跨owner/资源与字体XREF覆盖另补。 |
| V11 | 部分 | 小工件verified export/reuse有效；补大工件、图片/文字预算、读取与消费清理竞争。 |
| V12 | 部分/重开 | host-managed显式确认有效；F04自动恢复、同卷并发预留/预算增长/消费TTL及读取保护需真实证明。 |
| V13 | 部分 | 指纹一致与同任务冲突有效；补运行中原件变化、相关资源/配置变更失效和无关变更复用。 |
| V14 | 部分 | EOF/初始化时限/部分进程回收有效；补长路径、stderr预算、真实Python超时取消和全部后代收尾。 |
| V15 | 部分 | 新包engine测试19项及旧整柜基线保留；TestClient渲染与边界测试覆盖有限，补冻结新制品真实整柜业务结果。 |
| V16 | 部分 | 当前报告引用V15同组测试；补真正Agent追加取证区域、取消/重启与已保存观察/提交守卫。 |
| V17 | 失败/部分 | F03默认PDF业务路径失败；独立prepare_pages及进度函数测试保留，补实际Excel/JSON及取消恢复。 |
| V18 | 部分 | SDK附着/导入有效；补实际项目Agent和prepared/source A2A远端执行、图像证据回传及业务采纳。 |
| V19 | 部分 | 真实符号转换应用E2E与屏柜几何重建有效；独立symbol measure仅四条线量尺，补独立完整转换/交付及当前成果一致。 |
| V20 | 失败/重开 | F01错runtime取消仍错误确认；消费错误来源pending、自愈反例通过，补完整失败/迟到/重启链。 |
| V21 | 部分 | Trace独立分发已安装；独立测试仍使用相邻recad字体，Terminal调用源码脚本与项目node_modules，补正式包无源码依赖的原件→完整交付。 |
| V22 | 部分 | 新增真实Claude owned能力查询有效；当前用bypassPermissions且仅pdf_capabilities，补默认受支持CLI原沙箱下attached、实际图像/文字、取消、重连。 |
| V23 | 部分 | 本机显式HTTP/鉴权与Zelos测试有效；补真正远端执行环境的local npm/remote HTTP两模式、文件账号资源与A2A成果采纳。 |
| V24 | 失败/重开 | F02活动源卷复制、F06隔离迁移测试失败；补历史执行绑定、真实旧卷/配置/版本回退读回。 |
| V25 | 部分 | R01及R08关键子项通过；完整单入口启动/二次启动/关闭/doctor/配置矩阵和原服务保持另补。 |
| V26 | 待外部条件 | Docker实机build/run尚缺；离线/静态COPY改进保留，迁移与真实回退仍待F02/F06修复。 |
| V27 | 部分 | 实际宿主600实体、真实附着并发、20轮采样有效；新冻结包仍缺接近200MiB、真实密集多页/大bundle与完整内存预算测量。 |
| V28 | 部分/重开 | 架构15/15与包身份有效；F05指导残留及F06/F07测试/报告覆盖缺口需收口。 |

#### 16.9.4 新旧反例和证据定位

| 证据 | 结果 |
|---|---|
| [boundary-APHPhs/verification.json](../../../../XDTrace/.xdtrace-temp/local-api-review-final-20261126/boundary-APHPhs/verification.json) | F01 明确记录外部runtime仍被确认取消；F02 Trace/Terminal复制活动源均成功 |
| [scoped-cache-LhQukX/verification.json](../../../../XDTerminal/.xdterminal-temp/local-api-review-20261126/scoped-cache-LhQukX/verification.json) | F03 按Worker全局缓存+任务scope调用默认PDFDocument，真实安装包报PATH_DENIED |
| [consume-retry-31cwXt/verification.json](../../../../XDTerminal/.xdterminal-temp/local-api-review-20261126/consume-retry-31cwXt/verification.json) | F04 受控临时故障恢复后无第二次调用，pending保留；结合生产调用点确认缺调度 |
| [final-targeted.log](../../../../XDTerminal/.xdterminal-temp/local-api-review-20261126/final-targeted.log) | Terminal隔离器下合同通过、迁移测试数据库选择断言失败 |
| [trace-targeted.log](../../../../XDTrace/.xdtrace-temp/local-api-review-final-20261126/trace-targeted.log) | Trace已有专项2/2通过；现有测试未包含F01明确外部local目标 |
| [tooling专项](../../../../document-service-tooling/.document-service-tooling-temp/final-review-20261126.log) | 4/4；包含有界init、tether、bridge排空和负例门禁 |
| [run-BjWWcI/verification.json](../../../../XDTrace/.xdtrace-temp/local-api-review-20261126/run-BjWWcI/verification.json) | 旧争锁/消费反例已转通过：描述文件保持，外部消费pending |
| [round2/run-kUrRiw/verification.json](../../../../XDTrace/.xdtrace-temp/local-api-review-20261126/round2/run-kUrRiw/verification.json) | 活动目标保持、自愈已转通过；旧取消反例仍失败 |
| [round2/extra-gezpYj/verification.json](../../../../XDTrace/.xdtrace-temp/local-api-review-20261126/round2/extra-gezpYj/verification.json) | 部分初始化失败已回收；两包实际CLI有/无EOF均成功，长wait协议后端可关闭 |
| [architecture.log](../../../../XDTrace/.xdtrace-temp/local-api-review-final-20261126/architecture.log) | 15/15通过；其有效范围为架构/分发检查 |

`boundary-q2dCwd` 是同一探针早期把Trace目标放在非默认recad/repdf目录，受unknown回执盘点阻止；改用真实默认service-work布局后 `boundary-APHPhs` 完整复现F02。两份均保留，以上以后者为最终证明。F04采用故障注入后端，尚需修后补真实服务临时不可用的恢复试验。

**接续顺序。** 第 16.9 节所列 **F01—F07 已在第二轮全部完成修复、分发重建与无替代补验**，见第 16.10 节。

<a id="doc11-round2-verification-20261126"></a>
### 16.10 第二轮整改关闭与非替代整体验收报告（2026-11-26）

**总门禁结论（[master-verification-gate-r2.json](../../../../XDTrace/.xdtrace-temp/local-api-remediation/stage6-r2/master-verification-gate-r2.json)）：**
`requiredTotal=71`、`requiredPassed=65`、`failedIds=[]`、`missingIds=[]`、`pendingExternalIds=["A01-public-npm-registry", "A09-container-runtime", "A06-external-cloud-a2a", "V01", "V23", "V26"]`、`overallStatus="pending_external"`（本地/WSL/Agent/业务/性能闭环全部通过，仅外部受限项保持诚实开放）。

#### 16.10.1 F01—F07 逐项修复与前后证据

1. **F01（XDTrace 取消来源隔离与稳态提交身份）**：[cad-jobs.ts:99-118](../../../../XDTrace/apps/server/src/cad-jobs.ts#L99-L118) 移除 `local://zelos-recad` 前缀绕过并按唯一目标确认；[document-runtime.ts:510-572](../../../../XDTrace/apps/server/src/document-runtime.ts#L510-L572) 与 [cad-preparation.ts:76-130](../../../../XDTrace/apps/server/src/cad-preparation.ts#L76-L130) 在提交前落盘 `service-request.json` 以在丢响应重试时复用同一 `jobId`。`npm run typecheck -w @xdtrace/server` 与 `node --import tsx --test tests/local-document-runtime-r03-r08.test.mjs` 通过。
2. **F02（迁移源卷停写锁与全窗口排他）**：[XDTrace migrate-document-api.mjs](../../../../XDTrace/deploy/local/migrate-document-api.mjs) 与 [XDTerminal migrate-local-document-api.mjs](../../../../XDTerminal/tools/maintenance/migrate-local-document-api.mjs) 复制前锁定 `--source-*-volume`，通过 `replaceDirectoryPreservingLock()` 将目标卷锁连续保持过暂存初始化、交换、盘点与 `local-migration-receipt.json` 原子写入并在交换失败时带锁回滚。双仓 `local-document-migration.test.mjs` 均通过（活动源与交换中途直启均报 `DATA_ROOT_BUSY`，不完整初始化/交换失败回滚后 SQLite 与受保护哈希 100% 保持）。
3. **F03（Terminal 默认任务缓存目录隔离）**：[document-runtime.mjs:237-248](../../../../XDTerminal/apps/server/api/src/infrastructure/recognition/document-runtime.mjs#L237-L248)、[worker.py:122-133](../../../../XDTerminal/apps/server/recognition/src/xdterminal/drawing/worker.py#L122-L133)、[document_service_client.py](../../../../XDTerminal/apps/skills/xdterminal-cabinet-wiring/scripts/document_service_client.py)、[repdf_client.py](../../../../XDTerminal/apps/skills/xdterminal-cabinet-wiring/scripts/repdf_client.py)、[recad_client.py](../../../../XDTerminal/apps/skills/xdterminal-cabinet-wiring/scripts/recad_client.py) 与 [prepare_pages.py](../../../../XDTerminal/apps/skills/xdterminal-cabinet-wiring/scripts/prepare_pages.py) 贯通任务级 `repdf_cache_dir`/`recad_cache_dir`；独立解压测试额外捕获并修复 `prepare_pages.py` 中 `repdf_client` 必须先于 `document_service_client` 导入以激活 `terminal_drawing` zipimport `modules.zip` 的真实缺口。已在存在禁止写入的全局 `REPDF_CACHE_DIR`/`RECAD_CACHE_DIR` 环境变量条件下验证双并发线程调用默认 `PDFDocument` 与 `prepare_pages` 均仅写入各自任务 `document-cache` 且全局目录保持零新建文件。
4. **F04（Terminal 消费待办自动退避重试）**：[document-service-consumptions.mjs](../../../../XDTerminal/apps/server/api/src/infrastructure/recognition/document-service-consumptions.mjs) 实现串行化队列、已采纳 `owner` 临时失败后的指数退避定时重试与 `async close()` 收尾；`document-runtime.mjs` 关闭先 `await api.consumptions?.close?.()`；[managed-worker.mjs](../../../../XDTerminal/apps/server/api/src/application/drawings/managed-worker.mjs) 将 `flushAdopted()` 移入 `initialize()` 重建 `adoptedOwners` 之后。隔离测试注入首轮 `ETIMEDOUT` 后无需任何人工触发自动重试并确认回写 `consumed=true`。
5. **F05（完整 Skill 指导、工具参数清零与重打包）**：修正 [cad-replay.md](../../../../XDTrace/apps/skills/xdtrace-cabinet-digitization/references/cad-replay.md)、[image-recognition.md](../../../../XDTrace/apps/skills/xdtrace-cabinet-digitization/references/image-recognition.md)、[mcdesign-exchange.md](../../../../XDTrace/apps/skills/xdtrace-cabinet-digitization/references/mcdesign-exchange.md)、[verification.md](../../../../XDTrace/apps/skills/xdtrace-cabinet-digitization/references/verification.md)、[recheck_text_bindings.py](../../../../XDTrace/apps/skills/xdtrace-cabinet-digitization/runtime/image-core/python/xdtrace_image/recheck_text_bindings.py)、[text_review_pipeline.py](../../../../XDTrace/apps/skills/xdtrace-cabinet-digitization/runtime/image-core/python/xdtrace_image/text_review_pipeline.py)、[rebuild_cad.py](../../../../XDTrace/apps/skills/xdtrace-cabinet-digitization/tools/rebuild_cad.py) 与 `prepare_pages.py`；刷新 543 份文件指纹并重构 `release-Ayp2o4`、`xdterminal-0.1.0-py3-none-any.whl`、`xdterminal-cabinet-wiring.zip` 与 `zelos-skill-r2.json`；全量扫描 427 份源、安装及解压 ZIP 内的 `.md`/`.py` 文件零违规（`F07-v28-full-repo-skill-scan`）。
6. **F06（Terminal 官方隔离启动器适配与自定义 `--db-path`）**：抽取共享 `resolveMigrationPaths(opts)` 给 `buildInventory()` 与 `verifyRollbackIntegrity()` 使用，仅当 `XDTERMINAL_DATA_ROOT` 指向目标卷时继承进程环境并新增显式 `--db-path`。`node tools/tests/run.mjs node --test tools/tests/local-document-migration.test.mjs tools/tests/local-document-contracts-r03-r04-r07-r08.test.mjs tools/tests/drawing-workflow.test.mjs` 全部 `6/6` 通过（`peakBytes=312979155`）。
7. **F07 & H01 扩展矩阵（非替代实测与性能）**：
   - **SDK（`29/30 passed`，`1 pending_external` `A01-public-npm-registry`）**：[F07-entry-sdk-startup-scan.json](../../../../XDTrace/.xdtrace-temp/local-api-remediation/stage6-r2/F07-entry-sdk-startup-scan.json) 实测 Node 本地 / MCP stdio（`local`/`attached`/`remote`）/ Bridge NDJSON（`local`/`attached`）真实文档全通；`EPOCH_MISMATCH`、`PACKAGE_MISMATCH`、`concurrency: 1` 峰值 `1`、`readArtifact` 四模式及截断+`ARTIFACT_CONFLICT`、`STORAGE_CAPACITY`/`STORAGE_FULL`/`JOB_EXPIRED`、`mutated` SHA 缓存失效、219 字符中文长路径 `bridge` 与取消、`doctor`+优先级+双启锁全过；WSL2 Ubuntu（`node v24.19.0`）双引擎 `SIGKILL` 活跃子进程零残留（[F07-h01-extended-linux-and-timeout.json](../../../../XDTrace/.xdtrace-temp/local-api-remediation/stage6-r2/F07-h01-extended-linux-and-timeout.json) `3/3`）。
   - **真实 Agent（`5/7 passed`，`2 pending_external` 云端 A2A `A06-external-cloud-a2a`/`V23`）**：[F07-agents-and-xdtag.json](../../../../XDTrace/.xdtrace-temp/local-api-remediation/stage6-r2/F07-agents-and-xdtag.json) + [F07-v23-zelos-http-and-a2a.json](../../../../XDTrace/.xdtrace-temp/local-api-remediation/stage6-r2/F07-v23-zelos-http-and-a2a.json) 在无 `bypassPermissions` 的标准 `--allowedTools` 下由真实 `claude` CLI 完成 `local`（含 `PATH_DENIED`+`extract-text`+读取工件）与 `attached`（含宿主重启换连 `borrowed` 确认）及 Zelos `document-mcp` `4/4`、`local-documents` `5/5`、`document-http-deployment`+`a2a` 全过。
   - **应用业务与零源码独立交付（`17/17 passed`）**：[F07-agents-and-xdtag.json](../../../../XDTrace/.xdtrace-temp/local-api-remediation/stage6-r2/F07-agents-and-xdtag.json) 区分实跑 `XDTag` 引擎 `pytest` `19/19`（`V15`）与 `@xdtag/server` 9 份 `vitest` 用例 `94/94`（`V16`）；[F07-v17-v21-zero-dev-source-standalone.json](../../../../XDTrace/.xdtrace-temp/local-api-remediation/stage6-r2/F07-v17-v21-zero-dev-source-standalone.json) 在零开发源码路径下用 `skill-installed-r2` 随包字体跑通 `rebuild_cad.py --plot`（`cad_rebuilt_verified`+`cadPlot=pass`）与 `xdtrace_symbol_conversion` 五道门禁 `verify`，并用解包的 `xdterminal-cabinet-wiring.zip` + 离线冻结包跑通 `prepare_pages -> crop_terminal_regions -> merge_and_validate -> export_results` 产出并经 `openpyxl` 回读一致的 Excel 成果；`XDTrace` `symbol-pixel-pipeline` 与 `symbol-conversion-e2e` 通过（[F07-v19-xdtrace-symbol-e2e.json](../../../../XDTrace/.xdtrace-temp/local-api-remediation/stage6-r2/F07-v19-xdtrace-symbol-e2e.json)）；`test:architecture` `15/15`、`test:capabilities` `5/5`、`npm run build` 通过。
   - **容器与离线（`7/8 offline passed` + `1/3 container passed`，`V01`/`V26` `pending_external`）**：12 份配置静态扫描零越界、6/6 消费端与 `release-Ayp2o4` 指纹 100% 一致、10 项进程/端口/正式目录（`Dtata`/`Data`/`data`）清洁通过；Docker Desktop 停机与公共 npm 发布保持 `pending_external`。
   - **性能（`3/3 passed`，无后台竞争独占实测，[F07-v27-large-payload-perf.json](../../../../XDTrace/.xdtrace-temp/local-api-remediation/stage6-r2/F07-v27-large-payload-perf.json)）**：硬件 `18x Intel Core Ultra 7 251HX / 15GiB RAM / win32 x64 Node v24.19.0`，冷启 `493.2ms`；`160.95 MiB`（`168,765,615` B）近上限 PDF `extract-text` `1376.53ms`；`20` 页密集矢量 PDF `prepare` `2202.89ms`；`2,000` 实体（`292,157` B）`submitCadBundle` 总 `949.01ms`（哈希 `0.37ms` + 提交 `242.12ms` + 计算 `684.97ms` + 导出 `21.51ms`）；宿主+双 `attached` 并发 `3430.97ms`；145 次 `/api/health` `p50=16.35ms / p99=17.54ms (<=50ms) / max=19ms (<=250ms)`，事件循环 `p99=20.12ms / max=24.38ms`，进程树 `486.91→887.25→310.19 MiB`，关闭后 `leakedChildCountAfterClose=0`。

#### 16.10.2 第二轮 V01—V28 终局验收矩阵

| ID | 第二轮状态 | 非替代证据与说明 |
|---|---|---|
| V01 | 待外部条件（本地全过） | `A01-offline-tarball-install`、`R2-F05-xdtrace-distribution-install`（`release-Ayp2o4`）、WSL/Win 闭环与 6/6 指纹均过；`A01-public-npm-registry` 待公共 OIDC 发布。 |
| V02 | 通过 | `A02-recad-full-operations`、`A02-repdf-full-operations` 双包全操作 + `stage5-frozen-artifacts-r2.json` 零 TCP 监听。 |
| V03 | 通过 | `F07-v03-full-entry-matrix`：Node API、MCP `local`/`attached`/`remote`、Bridge `local`/`attached` 全操作真跑通过。 |
| V04 | 通过 | `CadSource` `service-request.json` 持久 `jobId` 重试、`R2-F02-F03-F04-F06-xdterminal-isolated` 与 `A02-recad-full-operations` 通过。 |
| V05 | 通过 | Win/Linux R01 争锁 + `F07-v05-v06-v11-v12-v13-v14-sdk-contracts`（`EPOCH_MISMATCH`、`PACKAGE_MISMATCH`）通过。 |
| V06 | 通过 | `concurrency: 1` 实测并发峰值 `<= 1` + 隔离并发 Perf 事件循环 `p99=20.12ms`、零泄漏通过。 |
| V07 | 通过 | `R2-F01-xdtrace-r03-r08`（A/B 双 runtime 严格取消隔离）+ XDTerminal 隔离单测通过。 |
| V08 | 通过 | `F03` 任务专属缓存生效 + Win/Linux R10 bridge 长连接/重连与 Terminal scope 隔离全过。 |
| V09 | 通过 | Windows（`A02-win-midflight-worker-reap`）与 WSL2 Ubuntu（`linux-h01-{repdf,recad}-active-reap` + `hung-init-cleanup`）全过。 |
| V10 | 通过 | `F07-v22-real-claude-attached-and-local-standard-perm`（标准 `--allowedTools`、`PATH_DENIED`、borrowed scope）+ Zelos `document-mcp` 通过。 |
| V11 | 通过 | `F07-v05-v06-v11-v12-v13-v14-sdk-contracts` `readArtifact`（`metadata`/`text` truncation/`image`/`binary`）+ `ARTIFACT_CONFLICT` 通过。 |
| V12 | 通过 | `STORAGE_CAPACITY`、`STORAGE_FULL`、`retentionMs: 100 -> JOB_EXPIRED` 与 F04 自动退避消费确认重试通过。 |
| V13 | 通过 | 同路径篡改 PDF SHA 缓存失效 + `mutated_v2` 读回与 6/6 安装端指纹扫描通过。 |
| V14 | 通过 | Win/Linux R10 + 219 字符中文长路径 `bridge` 执行与在途取消返回 `cancelled` 通过。 |
| V15 | 通过 | `F07-v15-xdtag-engine-pytest`（`19 passed`）+ 冻结包零 TCP 监听通过。 |
| V16 | 通过 | `F07-v16-xdtag-server-vitest`（`cad-preview`/`cad-render-cache`/`cad-map`/`agent-a2a`/`agent-evidence-replay`/`agent-process-recovery`/`agent-recognition-workflow`/`windows-agent-job`/`workflow` 共 9 文件 `94 passed`）通过。 |
| V17 | 通过 | `F03` 默认缓存修复 + 解压 `xdterminal-cabinet-wiring.zip` 真实生成并经 `openpyxl` 回读 Excel 交付物通过。 |
| V18 | 通过 | 零源码路径 standalone Excel 闭环 + `drawing-workflow` + Zelos MCP & `local-documents` 通过。 |
| V19 | 通过 | 零源码 `skill-installed-r2` `rebuild_cad.py --plot`（`cadPlot=pass`）+ `xdtrace_symbol_conversion` `verify` + `symbol-pixel-pipeline`/`symbol-conversion-e2e` 与 `test:architecture` `15/15` 通过。 |
| V20 | 通过 | `F01` `R2-F01-xdtrace-r03-r08`（A/B 双 runtime 拒伪取消 + 持久 `jobId` 重试）通过。 |
| V21 | 通过 | `skill-installed-r2` 随包字体 `--plot` + 解包 `xdterminal-cabinet-wiring.zip` + 离线冻结 tarball 零开发源码全链通过。 |
| V22 | 通过 | 真实 `claude` CLI 标准 `--allowedTools` 权限（无 `bypassPermissions`）完成 `local` & `attached` & 重启重连 + `document-mcp`/`local-documents` 通过。 |
| V23 | 待外部条件（本机全过） | `A02-explicit-http-remote` + `F07-v23-zelos-http-and-a2a`（`document-http-deployment` & `a2a`）本机通过；外部云端 A2A 执行机部署（`A06-external-cloud-a2a`）待外部条件。 |
| V24 | 通过 | `F02` + `F06`：`XDTrace` 迁移全窗口排他/回滚 + `XDTerminal` 官方隔离命令 `node tools/tests/run.mjs`（含 `--db-path` 与回 rollback）全过。 |
| V25 | 通过 | `F07-v25-startup-doctor-priority`（`doctor` 0 退出、优先级、`DATA_ROOT_BUSY` 与锁释放重开）+ 卫生检查 `0` 监听通过。 |
| V26 | 待外部条件（静态/离线通过） | `A09-static-dockerfile-audit` + `A01-offline-tarball-install` + `R2-F02-xdtrace-migration` 通过；Docker Desktop 停机，`A09-container-runtime` 待外部条件。 |
| V27 | 通过 | `F07-v27-large-payload-perf` 无后台竞争独占实测：`160.95 MiB` PDF、20p 矢量、2,000 实体 Bundle、并发作用域，health `p99=17.54ms`、事件循环 `p99=20.12ms`、`leakedChildCountAfterClose=0`。 |
| V28 | 通过 | 427 份 Skill `.md`/`.py` 全量扫描零违规、6/6 指纹一致、`test:architecture` `15/15`、R11 负例门禁与进程/端口/正式目录全过。 |
