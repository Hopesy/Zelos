# Zelos 独立服务与 XDTerminal / XDTrace / XDTag 接入方案

更新日期：2026-11-20（XDTrace/XDTag生产适配）。本文集中维护独立服务的账号、认证、模型配置、会话记录、工具执行和业务文件接入合同；实施状态与 TODO 统一见 [平台路线](../exec-plans/active/platform-roadmap.md#独立服务接入实施顺序)。保留现有文件路径，供跨仓库引用继续使用。

源码核对范围：四项目当前工作区，Zelos部署基线 `dad5e5f` 加工作区，镜像与文件指纹见[部署记录](../histories/desktop-pi-evolution.md#2026-11-19-独立服务部署与三账号验收)。XDTerminal已保存实际连接并通过固定Linux Skill调用；XDTrace生产执行/恢复/问题答复及CAD接收、XDTag生产分轮/检查点及远端收尾已接入，真实HTTP/Pi协议夹具通过，原图业务验收待模型余额恢复。[运行入口](service-deployment-runbook.md#三项目服务连接)维护三项目配置与当前实际状态。接口示例中的占位身份需替换为实际值。

## 核心目标与优先级

status: accepted

来源：2026-11-19 用户明确确认：“独立服务端部署后通过 A2A 为 XDTerminal、XDTrace 等项目提供执行服务。这是我们的核心目标”。本节确立项目的核心目标及各项工作的优先级，替代此前将独立服务交付仅列为后续事项的定位。

Zelos 的核心目标是独立部署服务端，通过 A2A 为 XDTerminal、XDTrace、XDTag 等项目提供通用 Agent 执行服务。后续开发围绕服务接入、稳定执行和成果交付推进；账号与权限、模型与资源绑定、主子任务调度、状态持久化、恢复、存储和沙箱治理共同支撑这条主线。

2026-11-19 用户进一步指定实施顺序并追加 XDTag，随后确认部署目标为本机 Docker Desktop：先完成最新版本独立部署和 XDTerminal/XDTrace 双服务账号验收，再完成 XDTerminal A2A 对接，随后接续 XDTrace、XDTag。本轮同时初始化 `xdtag-service` 并补第三账号隔离检查。桌面端承担交互、调试与同源业务验证；下方桌面一致性要求继续用于业务配置和质量核对，当前部署顺序以本段为准。日常开发使用源码、本机进程和独立测试数据，本轮按用户授权执行容器部署验收。

核心验收链路为：调用项目通过 A2A 提交真实任务和资源 → 独立服务完成执行与协调 → 状态、问题答复、取消及恢复贯通 → 调用项目接收、校验并使用成果。各调用项目分别保存真实接入与业务验收证据。

## 服务提供与 MCP 加载

status: accepted

来源：2026-11-20用户确认：“作为独立后端的时候服务由各自项目提供，在我们的客户端执行的时候才加载对应服务的mcp”。

| 执行方式 | 服务与资源提供 | Zelos加载与执行 |
| --- | --- | --- |
| 独立后端，通过A2A调用 | XDTerminal、XDTrace、XDTag各自提供业务服务、输入准备、Skill/Python运行包或业务提示，以及成果接收 | 按账号绑定项目提供的资源，完成通用Agent执行、状态、恢复和交付；当前三个服务资源沿用 `mcp: []` |
| Zelos客户端执行 | 按客户端任务需要选择对应专业服务 | 加载对应服务的MCP，包括所需的ReCAD/RePDF，沿现有Pi工具发现与调用链执行 |

业务规则、Skill来源和成果合同继续同源，服务加载方式随执行方式选择。独立后端验收以调用方提供能力的实际执行和成果接收为依据；客户端验收包含对应MCP加载及真实调用。

本决定替代助手此前将“独立服务中的ReCAD/RePDF MCP绑定与调用验收”列为当前接入缺项的判断。当前 `terminal-recognition@2`、`trace-cad@1`、`tag-vision@1` 按已验收配置接续；模型余额、真实图纸质量及既有页面待验事项继续沿平台计划。

## 1. 已确认的方向

status: accepted

来源：2026-11-04 用户接受每个调用系统使用专用账号，并明确认可现有文件分析与传输方式，要求将讨论落入 Markdown、完善 TODO。

2026-11-05 用户补充确认：XDTerminal、XDTrace 项目各自已有 PDF/DWG 能力，接入 Zelos 时沿用调用方提供的实现与入口。专业解析、转换和相应 MCP 的提供、部署及维护归属调用方；Zelos 继续维护通用 Agent 服务。

| 调用系统 | Zelos 专用账号 | 服务凭证 | 默认模型与资源 |
| --- | --- | --- | --- |
| XDTerminal | `xdterminal-service` | Token A | `default` / `terminal-recognition@2` |
| XDTrace | `xdtrace-service` | Token B | `default` / `trace-cad@1` |
| XDTag | `xdtag-service` | Token C | `default` / `tag-vision@1` |

三个账号已在本机独立部署初始化，Token A/B/C 为逻辑标识，秘密保存在受限用户目录。各账号基础资源为 `base@3`；上表为当前调用方专用资源。用户确认模型余额尚未处理，真实模型任务待验。XDTag生产分轮复用现有 `zelos-a2a.ts` 传输；XDTrace复用原Python/CAD业务资源，三个项目分别管理成果接收和业务质量。

- 单个 Zelos 服务实例承载多个调用系统，各账号分别管理模型、资源、任务与文件。
- XDTerminal 与 Zelos 通过 HTTP(S) 传递文件内容、任务和成果，分别维护业务存储与 Agent 数据；支持同机独立容器及跨服务器部署。
- 当前 PDF 分析、图像/文字准备、上传、`fileIds` 引用和成果下载沿用已核对流程。大型文件按需读取、签名 URL、上传缓存恢复与两侧清理联动按实际需求另行评估。
- A2A 的业务服务、Skill、执行环境及入口由调用方提供；Zelos负责绑定、权限、调度、执行状态、会话与交付记录，服务加载遵循上方[服务分工](#服务提供与-mcp-加载)。
- 优先复用固定版本 Pi 的公开 API、原生配置、扩展、hooks 与资源加载。Zelos 补充账号归属、外部合同和宿主执行适配，内部兼容集中在 `apps/server/src/pi/`。
- 开发与回归使用源码、本机进程、独立测试数据和本地协议夹具；容器构建、部署及外部发布在对应部署任务中安排。交付保持精简基础程序与独立插件。
- 当前按 SVC-01 起顺序实施独立服务能力；桌面业务待办保留在 [桌面计划](../exec-plans/active/desktop-continuity.md)。

## 桌面验证与 XDTerminal 的一致性

status: accepted

来源：2026-11-05 用户要求优先在桌面验证，以 XDTerminal 最新源码中的 Skill、提示词、MCP 和业务合同为权威来源，随后优先替换 XDTerminal；本节替代发布后立即迁移两个业务项目的实施顺序。XDTrace 接续后续迁移。

用户随后明确统一客户端新基线：场景的Skill、提示词、任务组织和交付合同对齐XDTerminal业务来源；客户端文档处理接入 `zelos-recad`、`zelos-repdf` MCP，按迁移清单移除旧CAD/PDF MCP注册、配置、工具指引及失去调用的重复适配和依赖。XDTerminal业务资源中的工具说明同步更新，再由客户端消费同一固定版本。2026-11-20进一步确认[服务分工](#服务提供与-mcp-加载)：独立后端沿调用方提供服务和准备资产的方式执行，当前 `mcp: []` 为已确认配置；客户端新基线包含真实ReCAD/RePDF MCP调用验收。

职责按现有分层收拢：独立文档服务承担解析、转换、渲染和文档证据；业务 Skill 保留识别规则、裁图坐标映射、结果合并、拓扑校验和 Excel 交付。HTTP/stdio 使用同一工具合同，连接地址、凭据与文件授权按各自宿主配置。新旧入口切换及清理完成后，保存包版本、Skill 校验值、提示词、工具 schema、模型参数、原件摘要、任务/交付合同和运行环境指纹，作为后续遗留修复的统一测试基线。

桌面后端通过 `apps/server/desktop-entry.mjs` 调用同一个 `createApp`。桌面 `/api/tasks` 与 A2A `submit` 都进入 `TasksService.create`，最终由 `AgentService.run` 使用 Pi 的会话、工具、压缩和重试能力。桌面可作为该业务执行链的主要调试与验收界面。

2026-11-05 已实现以下资源对齐，实际安装桌面的有效快照与原图质量接续 D0/D3 验收：

| 项目 | 桌面完整识别场景 | XDTerminal A2A 项目 |
| --- | --- | --- |
| Skill | `skills/extract-terminal-strip-drawings`，由 XDTerminal 导出器同步并记录逐文件 SHA256 | 同一权威资源目录，发布同名固定资源包 |
| 提示词 | 场景指向同源 `zelos-project-source.md` 与 canonical prompts | 同一 remoteProjectDrawingContract 生成 `zelos-project-prepared.md`；共用业务规则，输入准备说明按模式选择 |
| 输入 | 当前工作空间或上传的图纸、场景预检 | 完整原件、全部页/视图、原生文字与坐标、SHA256、inputBundles、source-index |
| 工具 | 新 RePDF/ReCAD MCP 动态发现，原件导出进入共用页面准备/坐标流程 | 调用方资源快照；HTTP 预处理与 MCP 导出共用引擎及业务页面准备代码 |
| 交付 | drawings/recognize 声明同一 v4 Schema，复用 caller-result.json 和宿主标准交付 | xdterminal.drawing-project-result.v4、caller-result.json、完整 connection_network 和语义预检 |
| 环境与模型 | 桌面账号、模型设置、工作空间与权限 | 服务账号、modelProfile 和资源 execution 快照；父子任务继承 |

`scripts/sync-xdterminal-resources.mjs` 调用 XDTerminal 的 `buildZelosSkillPackage`，同时同步 Skill 和场景交付 Schema；`--check` 对比真实导出字节与场景声明。来源记录位于 `packages/scene-library/recognition-source.json`，包含来源提交及实际工作区每个文件的摘要。同步前检查目的文件是否有独立修改，退出时要求先合并上游；清理只处理上次记录拥有的文件。原始差异审计保留在 `logs/service-live-20261105/desktop-parity-audit.json`。

场景插件可声明 `projectDelivery` 和适用的 `deliveryTemplates`。完整识别模板固定合同快照，原件登记增加 `document:{kind,pageCount}`，派发后页范围随来源身份冻结。A2A 继续使用请求中固定的 fileId 合同；桌面与本机目录通过授权路径绑定同一 verifier。宿主校验原件字节、封装范围、业务 Schema 与附件摘要，报告中分别记录 `caller-declared` 或 `scene-preflight-declared`。业务语义、视图覆盖和人工质量仍沿同源 Skill 与调用方接收流程验收。

MCP 原件路线保存原件转换回执及逐页 prepare 回执，校验原件→单页 PDF→图像/文字/几何的摘要和页身份。`import_mcp_pages.py`、HTTP `remote_input.py` 共用页面 manifest、重叠视图和原生文字生成器；已有 `prepare_connection_views.py` 可读取导出的原生证据，继续同一几何适配。导入过程使用独立暂存，校验完成后发布新工作目录，失败清理本次暂存。

桌面 Python 使用同一包内的 `run_skill/prepare` 和 `scripts/run.mjs --runtime`，首次按固定清单获取解释器与基础业务依赖；A2A 沿用调用方 `--python` / `XDTERMINAL_PYTHON`。业务脚本、提示词与交付 Schema 共用同一来源。环境声明、锁文件导出、缓存、构建和离线包合同见[图纸 Skill Python](scenario-plugins.md#同源图纸-skill-的-python-环境)。

一致性验收先固定：同版本后端/Pi、同模型与主子参数、同 Skill/资源版本、同有效业务提示词、同工具名称/schema、同原件与证据摘要、同权限/执行能力及同 v4 交付合同。优先复用现有 A2A 任务构造和资源绑定，让桌面观察、问答及检查同一合同创建的任务；桌面调试入口具体实现按原计划补齐。模型成果按共同原图分母和质量指标评估。

桌面完成上述识别、裁图/合并、主子协调和成果验证后，再走一次 XDTerminal 实际 A2A 提交、文件传输、状态/问题同步、取消/恢复、成果接收与 Excel 回读，完成替换验收。复用 Pi SDK 的规则保持。

## 2. 账号与调用认证

### 当前实现

| 操作 | 认证与行为 |
| --- | --- |
| 账号初始化、保存模型、签发/撤销服务凭证 | 账号登录会话；页面和管理 API 共用账号归属 |
| `GET /.well-known/agent-card.json` | 公开能力发现 |
| `POST /api/a2a` | Bearer A2A Token，携带 `A2A-Version: 1.0` |
| `POST /api/a2a/files`、成果下载与项目输出 | Bearer A2A Token，按账号及 A2A 任务关系校验 |
| 业务终端用户发起识别 | 由 XDTerminal / XDTrace 后端持有服务凭证并调用 |

服务凭证格式为 `zelos_a2a_...`，创建时返回明文，数据库保存 SHA256。当前凭证持续有效至撤销，权限模式为 `default/full`；实际工具调用仍经过宿主权限与策略检查，业务澄清通过 A2A 问题流程返回。

隔离单位是 `owner_id`。同账号多个 Token 共享该账号的模型配置和 A2A 数据访问范围，凭证可分别撤销；两个专用账号分别管理各自配置与数据。

现有账号注册支持首个账号初始化，后续生产注册受注册开关和邮件配置控制。SVC-01 已提供本机管理命令 `service:accounts`，使用独立 `service_accounts` 表将稳定服务名绑定到账号，邮箱为 `<服务名>@service.zelos.invalid`。普通注册规则继续由原认证入口管理；日常业务执行使用 Token。

### SVC-01 操作方式

先构建后端，在服务维护窗口运行管理命令，明确指定目标数据目录。PostgreSQL 部署同时提供原有 `DATABASE_URL` 与 `ENCRYPTION_KEY`；实例写锁沿用数据库现有机制。命令只初始化数据库及身份，调用结束即释放连接。

```powershell
pnpm --filter @zelos/server run build
$env:DATA_DIR = 'D:\ZelosService\data'
pnpm service:accounts ensure xdterminal-service --out 'D:\ZelosSecrets\xdterminal-initial.json'
pnpm service:accounts ensure xdtrace-service --out 'D:\ZelosSecrets\xdtrace-initial.json'
pnpm service:accounts ensure xdtag-service --out 'D:\ZelosSecrets\xdtag-initial.json'
pnpm service:accounts list
pnpm service:accounts list xdterminal-service
```

凭证父目录由操作员预先创建并限制访问；输出位于 DATA_DIR 外，使用排他创建和 0600 权限，Windows 沿用父目录 ACL。文件包含首次随机登录密码、账号 ID 和初始 Token，终端只输出元数据。重复 `ensure` 保留原账号、密码、模型与凭证；已有普通账号占用保留邮箱时返回冲突。首次初始化还会创建账号默认工作区。默认 Token 权限为 `default`，需要完整工具权限时显式添加 `--permission full`。

通过凭证文件中的邮箱和密码调用 `POST /api/auth/login`，携带返回的账号 Cookie 管理 `/api/models`、`/api/model-accounts` 等配置。调用系统的业务后端保存 A2A Token。推荐轮换顺序：

1. `pnpm service:accounts issue xdterminal-service --name rotation-2026-11 --out 'D:\ZelosSecrets\xdterminal-next.json'`。
2. 启动服务，更新调用方 Token，验证已有任务查询、文件访问和新任务提交。
3. 在后续维护窗口执行 `pnpm service:accounts revoke xdterminal-service --credential <旧凭证ID>`；已登录的账号管理 API 也支持在线撤销。

新旧 Token 在切换期间共存，重复撤销幂等。管理命令按服务身份限定凭证归属。凭证落盘失败时账号/工作区/Token 一并回滚；若凭证已持久写入而数据库提交结果出现错误，文件保留，命令输出待核对说明，通过 `list` 和实际认证确认后再使用或撤销。备份恢复保留服务身份和账号关联，沿用现有恢复策略撤销全部 A2A Token，恢复后用 `issue` 重新签发。

本机测试使用独立临时目录，已验证两账号初始化、模型保存、HTTP 任务/文件隔离、轮换、撤销、重启与备份；实际部署账号在部署任务中创建。实现见 [服务身份](../../apps/server/src/service-accounts.ts)、[管理命令](../../apps/server/src/service-accounts-cli.ts)，证据见 [实施记录](../histories/desktop-pi-evolution.md#2026-11-04-svc-01-服务账号管理)。

依据：[凭证](../../apps/server/src/a2a-auth.ts)、[A2A 接口](../../apps/server/src/a2a-api.ts)、[账号初始化](../../apps/server/src/auth.ts)。

## 3. 单实例模型配置与切换

### 当前实现

| 层级 | 范围与选择规则 |
| --- | --- |
| 实例默认 | `AGENT_PROVIDER/MODEL/BASE_URL/API_KEY/HEADERS_JSON` 提供账号尚未配置时的默认连接 |
| 账号模型 | 保存协议、服务地址、凭证、启用模型列表和默认模型；每个专用账号独立 |
| A2A 主任务 | 可传 `modelProfile`、`model` 与 `thinkingLevel`；从账号内命名配置的启用列表选择模型；省略配置名使用命名默认配置，再回退账号文件/数据库/实例默认 |
| 子 Agent | 模型与 provider 分别按派发参数 → Agent 定义 → 账号子任务默认 → 父任务解析；`inherit` 继承父任务 |

一个服务进程可同时运行不同账号、不同模型的任务。账号自定义连接中的 `provider` 表示 API 协议，供应商目录身份和模型 ID 按各自字段管理。

管理入口：

- `GET /api/models` 查看，`POST /api/models` 保存，`POST /api/models/test` 测试。
- `PATCH /api/models/thinking` 设置账号默认思考配置。
- `PATCH /api/settings` 设置 `subtaskModel` 等账号选项。
- `/api/model-accounts` 管理已有供应商凭据、目录与默认选择。

这些管理 API 使用账号登录会话。保存操作更新数据库并同步账号配置文件。新初始化的云端统一布局为：

```text
/app/data/accounts/<ownerId>/models.json
/app/data/accounts/<ownerId>/state/auth/credentials.json
```

`models.json` 使用 `defaultProvider/providers` 与 `credentialRef`；云端凭证由 `ENCRYPTION_KEY` 加密保护。有效账号文件配置优先于账号数据库配置，后者优先于实例环境变量。手动修改已有参数在下次解析时读取；管理 API 再次保存时同步文件，替换文件需要保持凭证引用一致。Compose 需显式把所需 `AGENT_*` 传给应用容器。

SVC-02 当前实现为 A2A 任务保存加密的连接参数、模型选项及子任务默认值，同时记录配置名和版本。现有文件/API 配置在提交时解析，后续修改用于新提交任务。已绑定任务的重启、继续、压缩、子任务和项目补跑沿用提交时配置。供应商认证继续使用 Pi CredentialStore，由原机制刷新 OAuth、处理退出登录及撤权。

### SVC-02 命名配置与版本（已实现并完成本机验证）

[固定版本 Pi](pi-integration.md#pi-110) 的公开 `ModelRuntime.create` 支持 CredentialStore、模型目录缓存、provider 注册及原生认证。账号范围的命名业务配置和任务版本由 Zelos 的 `model_profiles` / `task_model_bindings` 补充；模型调用、目录解析、OAuth 刷新和重试继续走现有 Pi 链路。

命名配置从当前账号的有效 `models.json` / 模型管理 API 设置生成，使用现有配置入口编辑和验证连接，再调用以下账号 Cookie 管理接口：

| 接口 | 行为 |
| --- | --- |
| `POST /api/model-profiles`，`{name:"fast",expectedRevision:0}` | 首次保存当前有效模型及账号子任务默认值为 `fast` 第 1 版；更新时传已读版本号，版本冲突返回 409 |
| `GET /api/model-profiles` | 查看账号内配置名、当前版本、模型、协议、思考配置、子任务默认和默认标记；凭据保持加密存储 |
| `PATCH /api/model-profiles/default`，`{name:"fast"}` | 后续新任务默认使用指定命名配置 |
| 同接口 `{name:null}` | 后续新任务回到账号文件/API 的实时默认配置 |
| `POST /api/a2a/model-configurations/pin`，`{profile:"fast"}` | A2A Token 认证后，在当前账号内发布固定版本；返回不可变名称、revision、effectiveDigest 和安全模型摘要；省略 profile 选择已有命名默认配置 |

业务请求在 `zelos.task.v1` 中传 `modelProfile:"fast"`。`model/thinkingLevel` 可覆盖所选配置的默认模型及思考档位；显式无效配置、停用模型均返回错误。任务结果的 `metadata.modelConfiguration` 返回配置名称/版本、快照身份及实际 model/provider/thinkingLevel。相同 messageId 的幂等回执继续关联原任务。

需要整批冻结配置的调用方先 pin，再提交返回的 modelProfile 和 `modelConfiguration:{revision,digest}`。服务在执行前核对版本，回执保留相同身份；固定 profile 的内容保持不可变，新配置发布新版本。XDTerminal 的用途映射引用这些原生 profile，模型、输出和推理参数继续由 Zelos 原生配置管理。账号供应商认证使用原凭据仓储；自定义原生 profile 在协议、地址保持时更新密钥/认证请求头，固定任务读取新凭据并保持原模型参数。切换到其他地址的 profile 保留原任务已有的加密凭据。

每次保存命名配置递增版本；编辑工作配置文件或 `/api/models` 后，再次保存指定命名配置以发布新版本。该显式步骤让文件导入与 API 编辑共用同一解析和校验入口。新任务选最新已保存版本，旧任务/子任务保留绑定的加密快照；备份同时保存配置与绑定。子模型优先级沿用派发参数 → Agent 定义 → 已绑定子任务默认 → 父任务，`inherit` 继承父任务选择。会话历史、导出与分享使用对应任务凭据进行脱敏。

验收覆盖两个账号并发使用不同模型、同账号不同配置、父子模型优先级、在途修改与重启后的版本解释，记录 Pi 本地协议夹具与真实供应商验收的各自范围。请求级任意 provider 选择继续按插件会话模型目录与既有授权检查处理。

依据：[ModelsService](../../apps/server/src/models.ts)、[配置文件](../../apps/server/model-configuration.cjs)、[供应商管理](../../apps/server/src/model-accounts-api.ts)、[子任务模型](../../apps/server/src/subtask-model.ts)。

### 账号配额与运行统计

每个 Zelos 进程按 `AGENT_CONCURRENCY` 设置普通工作槽，默认 4，允许 1～64。协调槽继续独立保留，同一项目的子任务限制见[多 Agent 调度](multi-agent.md)。执行环境和供应商配额仍会影响吞吐量。XDTerminal 的模型请求额度覆盖上传、排队、执行和接收过程。

在服务端数据目录放置 `agent-limits.json` 可热更新。下例的两个账号分别最多占用 8 和 4 个普通工作槽，其他账号沿用全局上限。键使用对应的真实 `ownerId`，可以从账号的运行接口获取。

```json
{
  "global": 16,
  "accounts": {
    "<XDTerminal ownerId>": 8,
    "<XDTrace ownerId>": 4
  }
}
```

调度器约每 3 秒检查一次文件。建议写入临时文件后原子替换，格式错误时保留最近有效值并告警。移除文件后恢复环境初值。缩容时已在执行的工作继续完成，队列优先选择仍有可用额度的账号。配额是上限，空位可由其他账号使用。

- 用服务账号凭据访问 `GET /api/a2a/runtime`，或在已登录网页展开“服务任务”。网页调用会话接口 `GET /api/service/runtime`。两个入口只展示当前账号。
- `running`、`queued`、`waiting` 是当前 A2A 任务数。`model.inFlight` 是当前模型调用数。模型请求总数、重试、耗时均值与缓存读取量从进程启动时累计。缓存读取取自供应商用量回执，长期逐任务核对使用活动记录。
- 观察调用先通过 `SendMessage` 获得独立任务。客户端可将同一张图的后续节点关联到首个任务返回的 `contextId`。服务端只接受本账号已有上下文，按账号、上下文及模型配置生成 Responses 缓存标识。Pi 会话与结果仍按任务分开。模型上下文只包含本次证据，实际缓存收益由上游决定。
- 支持 A2A 1.0 的 `SubscribeToTask`。已有订阅接收任务状态和成果更新，服务进程按任务事件唤醒，约 5 秒兜底重查快照与凭据。断线后使用原任务编号恢复查询，最终依据 `GetTask` 所返回的已验证成果。

## 4. 会话、工具记录与持久化

| 内容 | 当前存放位置 / 用途 |
| --- | --- |
| 账号、模型、任务、展示消息、主子关系、事件与工具回执 | PostgreSQL，支持任务查询、业务展示与恢复核对 |
| A2A 身份与幂等 | `a2a_credentials/tasks/messages/uploads`，保存 owner、凭证归属、请求及最终快照 |
| Pi 原生历史 | `/app/data/accounts/<ownerId>/projects/<范围ID>/sessions/<taskId>/` 中的 JSONL，保留消息、工具交互及压缩记录 |
| 任务工作文件 | 对应范围下的 `workspace/` |
| 上传附件与归档内容 | 账号 `objects/sha256/` |
| 模型配置与凭证 | 账号 `models.json`、`state/auth/credentials.json`，以及供应商凭据状态 |

项目范围由工作空间、项目或任务归属计算；已有布局通过存储模块和显式迁移处理。详细目录合同见 [存储设计](storage-layout.md)。

云端 Compose 使用 `cloud-data:/app/data` 和 `cloud-postgres:/var/lib/postgresql/data`。备份覆盖 PostgreSQL、数据卷及匹配的加密密钥。重建应用沿用这些数据；使用备份导入流程恢复时按其凭证撤销规则重新签发 A2A Token。

A2A 对外提供状态、消息窗口、最近一项工具进度、子任务摘要、成果和详细活动分页。历史返回窗口最多 100 条消息，详细记录在服务端持续保存。活动合同如下。

### SVC-04 详细活动与续传

`GET /api/a2a/tasks/<taskId>/activity?limit=100&after=<nextCursor>` 使用 Bearer A2A Token；首次读取省略 `after`，`limit` 范围为 1–200。响应固定为 `schemaVersion: "zelos.task-activity.v1"`，包含 `taskId`、`items`、`nextCursor`、`hasMore`。A2A Task 的 `metadata.activity` 提供相对 URL 和 schemaVersion，已结束的旧任务也可发现该接口。查询每次重新检查凭证及账号归属，响应设置 `private, no-store`。

| 字段/事件 | 内容与来源 |
| --- | --- |
| `eventId`、`sequence` | 十进制字符串；前者是原事件身份，后者是该 A2A 根任务的发现顺序，用于去重和续传 |
| `taskId`、`parentTaskId`、`runId`、`callId`、`parentCallId` | 原任务、同协调组子任务、执行轮次、Pi 工具及嵌套调用身份；含已有被替代子任务的过程历史 |
| `tool_prepare/start/end` | 工具名、执行位置、输入输出摘要、耗时、错误；摘要最多 2000 字并标注截断 |
| `tool_receipt`、`receipt_resolution` | started/completed/resolved 及人工核对结果，沿用现有工具回执语义 |
| `model_request` | 系统提示、工具 schema、Skill 目录/内容、历史和图片估算；供应商输入/输出/缓存用量、命中比例及 SDK 定价；字段保留各自 source |
| `agent_compaction` | 压缩前 tokensBefore、压缩后 estimatedTokensAfter、成功/中断、原因、调用次数和耗时；文本摘要保留在原生会话中 |
| `execution/state/question/service_resources/resources_ready` | 阶段、状态、问题与资源版本摘要 |

`firstContentMs` 为宿主测得的首个文本、思考或工具内容耗时，`firstTextMs` 为首个文本耗时；具体分项由 Pi 请求观测器提供。数值缺失时保持缺失，供应商用量与 SDK 估算分别保留。消息正文、完整提示、思考内容、图片和二进制载荷沿原存储与文件接口管理。

持久表 `a2a_activity(root_task_id, sequence, event_id)` 只保存索引。查询在根任务行锁下，将已提交且尚未发现的事件分批登记，然后读取分页；原事件序号较小但提交较晚的记录会获得新的活动序号。页内按 `sequence` 排序，`eventId` 保留原身份；业务显示可同时使用 `at`。`hasMore=false` 表示本次已取完，后续轮询仍可出现新活动，包括结束任务的晚到回执。客户端保存最后一页 `nextCursor`，同一游标可重放；游标绑定根任务，账号授权在每次查询执行。

活动投影使用字段白名单、限长摘要、敏感键过滤及已有诊断脱敏；额外使用任务模型快照、资源快照、环境变量和当前 MCP/OAuth 密钥做文本清理。模型指标与稳定事件身份保留原值。源 events、Pi JSONL 和工具结果继续按原流程持久化，新增索引随备份保存；SQLite 已登记旧版本增量迁移。

XDTerminal 的 `zelos-client.mjs` 使用同 Origin 认证查询；worker 将活动映射到本识别尝试的 `logs/agent-events.jsonl`，复用现有 `/process/activity` 和“执行情况”时间线。`zelos-execution.json` 原子保存远端游标与已提交日志字节位置；先写日志并 fsync，再保存检查点。重启先回收未提交尾部，再从旧游标重放，覆盖完整行、半行和检查点写入失败。服务端最终状态到达后，worker 先补齐当前活动页，再发布业务完成。旧服务继续使用已有状态/进度显示。

活动实现入口：[投影与索引](../../apps/server/src/a2a-activity.ts)、[A2A API](../../apps/server/src/a2a-api.ts)。该阶段测试与所测版本集中在 [SVC-04 history](../histories/desktop-pi-evolution.md#2026-11-04-svc-04-详细活动与-xdterminal-时间线)。

### SVC-05 持久化与故障恢复

活动通道暂时故障时，运行中的任务继续展示问题、发送已保存答复并同步原任务状态；时间线返回已持久记录和 `syncError`。业务终态后的 `/process/activity` 请求会按原 taskId 补取晚到回执。项目权限、识别 run/attempt 先行校验，历史向前分页读取本地日志。同步期间持有存储租约，同一次识别的并发观察合并，业务元数据刷新保留该观察与检查点写入链；重试、删除及关闭等待在途观察结束。

组件显示期间，运行中每秒刷新、终态每 10 秒补取、连接错误每 5 秒重试；有待取分页时继续分页，卸载时取消请求并释放计时器。该轮询范围由用户打开的时间线控制。

| 恢复情形 | 现行行为与本机验证 |
| --- | --- |
| 提交响应丢失 / XDTerminal 重启 | 精确提交内容和 messageId 先持久化；重试返回原 taskId；上传引用、问题答复及活动游标沿原尝试继续 |
| Zelos 进程强制终止 | 账号与 Token、模型/资源快照、消息、文件和 Pi JSONL 保留；普通 single 任务按中断状态对外呈现，已完成/待确认回执各自保留 |
| 等待问题时重启 | 原 questionId 与 task/context 身份保留；重复发送同 messageId 的答复只记录一次，随后沿 Pi 原会话继续完成 |
| 远端工具已产生效果、响应尚未回到 Zelos | `started` 回执保留用于核对；恢复队列保持该 single 任务中断，原生历史和待确认效果可供人工核对 |
| 已结束任务的关联后续工作 | `referenceTaskIds` 与原 contextId 建立新的任务身份，承接原输入/成果文件；原任务的终态快照保留 |
| 取消与完成竞争 | XDTerminal 重新读取服务端权威终态；已完成成果沿原任务下载并校验 |
| 下载中途断线 | 保留已发布版本，清理本次临时文件；完整重下、大小与 SHA256 校验通过后原子替换 |
| 备份导入 | 任务与协议映射、配置快照和文件按现有备份合同恢复；服务 Token 重签、MCP 授权重新核对后启用 |

组合验证采用本机独立 Zelos 子进程与真实 Pi AgentSession/HTTP MCP，模型输出使用协议夹具；实际强制终止发生在一个工具完成、另一个远端工具已处理且响应挂起之后。SQLite 本机持久化、普通重启和备份回归已有证据；跨主机 PostgreSQL、容器卷和真实供应商识别分别接续 OPS/ACC。测试入口与版本见 [SVC-05 history](../histories/desktop-pi-evolution.md#2026-11-04-svc-05-持久化与故障恢复组合)。

`contextId` 表示任务关联，`referenceTaskIds` 显式引用已完成成果；新任务的上下文承接按此合同处理。客户端断线后用原任务 ID 查询；服务进程中断的任务保留实际状态与回执，再按已定义的恢复或关联新运行流程继续。重启后的记录可读与业务自动续跑分别验收。

终态快照固定成果文件 ID、版本、摘要和校验结果。服务重启或切换公开地址后，查询按当前 `A2A_PUBLIC_URL` 生成文件、项目清单与 ZIP 地址。已登记结构化成果遇到临时读取错误时，本次查询返回错误，后续用同一任务 ID 重新查询。缺交、超限、JSON 解析或 Schema 校验失败按交付失败保存。

`ListTasks` 与 `GetTask` 按同一规则展示有效问题。子任务被替换、主任务或问题所属任务已请求停止时，相关问题从待答复列表退出。服务重启后，仍有自身或当前子任务待答问题的中断任务支持取消，先关闭派发，再完成子任务和主任务的取消回执。按完成或失败筛选时，服务在指定账号、上下文和时间范围内先核验待确认的交付结果，再计算分页总数。

依据：[存储路径](../../apps/server/storage-layout.cjs)、[Pi 会话](../../apps/server/src/agent.ts)、[A2A 快照](../../apps/server/src/a2a-service.ts)、[云部署卷](../../deploy/compose.cloud.yml)。

## 5. 工具执行与调用方资源

当前链路：A2A 认证 → 持久任务与资源准备 → Pi 模型会话/工具 schema → 模型 tool call → Zelos 权限、hooks、调度和回执 → 执行器/MCP → 结果回到 Pi 并持续执行。

| 能力 | 当前执行位置 |
| --- | --- |
| read/write/edit/find/grep 等文件工具 | Pi 工具定义与 Zelos 受限文件操作，绑定任务工作目录 |
| Shell / 脚本 | 云端执行环境，任务工作目录挂为 `/work`，输入目录只读挂到 `/work/input` |
| HTTP MCP | Zelos MCP 客户端连接已配置远端服务 |
| 云端 stdio MCP | 在隔离环境启动进程，通过标准输入输出通信 |
| 主子任务协调、状态与交付核验 | Zelos 宿主服务及其已配置核验执行链 |

Skill 提供操作指令、约束和脚本资源；Agent 通过已注册工具执行动作。模型会话、原生历史、压缩、重试及工具管线继续复用 Pi。

### 调用方观察节点

A2A `zelos.task.v1`支持`executionMode: observation`，用于宿主已准备好输入证据、需要结构化模型观察的节点。调用方提供提示词、显式图片`fileIds`、文字`input`、`resultSchema`及`resultFile`；资源引用选择独立环境。模型会话、原生历史、重试、取消和过程事件继续复用Pi及已有Zelos宿主适配。

此模式使用Pi公开`noTools: all`和空`tools`配置，独立观察提示取代通用编码任务提示，直接发送图片；会话按空工具、空插件/Skill/MCP/工作空间规则运行。模型直接返回JSON，宿主复用既有Schema校验和FilesService保存、核验并登记成果；按任务、文件名和内容摘要复用已保存版本。无效响应保留原生会话证据并返回失败，由调用方决定修订或重试。需要进一步取证时，模型通过调用方Schema声明的字段返回请求，调用方执行算法并提交后续节点。`single/project`继续使用各自通用任务与项目交付合同。

### XDTerminal / XDTrace 的 PDF、DWG 能力归属

| 职责 | 提供方与接入方式 |
| --- | --- |
| PDF/DWG 解析、转换、渲染及专业工具运行环境 | XDTerminal、XDTrace 各自维护已有实现，按项目能力准备原件、文字、图片、转换证据或工具服务 |
| 业务 Skill、标准处理脚本和校验规则 | 调用方维护并发布固定资源版本，说明所需依赖及执行入口 |
| 按需调用已有 MCP | 调用方提供可访问的服务入口与授权配置，Zelos 按任务资源快照连接、调用并记录回执 |
| Agent 会话、资源绑定、调度与持久记录 | Zelos 沿 Pi 公开能力及现有宿主适配执行，保存版本、权限、过程及成果关联 |

调用方可直接提供已经准备好的原件和转换资产；这一流程允许资源快照的 `mcp: []`。需要继续解析或裁取时，优先接入调用方已有能力，并核对该执行入口的网络可达性、文件引用及授权。Zelos 服务部署以通用执行底座和调用方声明的资源接入为验收对象；Zelos 桌面自主使用的 PDF/CAD 插件按独立插件需求安排。

2026-11-05 源码核对：`McpService.available` 对已绑定资源的任务直接返回快照中的 MCP 清单，`AgentResources.snapshot/prepare` 使用固定调用方资源与 Skill。XDTerminal 的 `zelos-project-input.mjs` 打包已有原件及转换资产，`zelos-input.mjs` 明确专业转换和 Excel 导出由 XDTerminal 承担；本机真实验收脚本 `logs/service-live-20261105/drawings.mjs` 发布调用方 Skill 并使用 `mcp: []`。XDTrace 的具体资源入口随其实际接入核对，能力归属沿本节约定。

2026-11-05 后续规划：按用户要求审核 ReCAD/RePDF 独立 npm 包及 MCP，首版同时支持 Streamable HTTP 与本地 stdio，同一工具实现支持本机或已部署的远端引擎。调用方通过固定版本包管理共享能力，继续提供业务 Skill、资源与入口；具体包结构、文件/作业合同及迁移验收见[共享文档能力设计](document-services-packages.md)，TODO统一在[平台DOC-00–08](../exec-plans/active/platform-roadmap.md#共享文档能力实施计划)。当前源码审核与方案完成，包发布及双传输实际运行待实施。

### SVC-03 版本化资源配置

Pi 公开的 `loadSkills/loadSkillsFromDir`、`ResourceLoader` 和 MCP 扩展继续负责 Skill 解析、会话资源与工具注册。Zelos 新增 `service_resource_profiles` / `task_resource_bindings`，保存账号授权及任务快照；MCP 的协议客户端、工具执行、取消和连接回收沿用现有实现。

资源按“调用方登记 → 账号管理员发布 → A2A 引用”使用。管理员持专用账号 Cookie，通过现有 `/api/skill-packages` 上传调用方 Skill 文件包，通过 `/api/mcp` 登记调用方的 HTTP URL 或 stdio 命令，检查连接并启用后取得版本号。业务调用仍使用 A2A Token。

| 资源配置管理接口（账号 Cookie） | 行为 |
| --- | --- |
| `GET /api/service-resources` | 当前账号配置名、版本、摘要、资源清单、执行入口及授权状态；返回内容含元数据，连接密钥保持加密 |
| `POST /api/service-resources` | 发布资源快照；`expectedRevision=0` 首次创建，后续传已读版本，冲突返回 409 |
| `PATCH /api/service-resources/:name` | `{revision,enabled}` 启用或撤销整份资源配置；撤销会中止该配置的在途运行 |

发布请求示例（ID 和摘要替换为前序管理接口的实际回执）：

```json
{
  "name": "terminal-recognition",
  "expectedRevision": 0,
  "execution": { "kind": "isolated" },
  "skills": [{ "id": "<Skill UUID>", "checksum": "<64位SHA256>" }],
  "mcp": [{ "id": "<MCP ID>", "version": 3 }]
}
```

发布前校验账号归属、资源启用状态、Skill 摘要、MCP 版本和已检查工具目录；原子提交前再次校验。保存 Skill 全部文件、MCP 连接和工具目录、原生上下文资源及环境设置的加密快照。每份配置最多 30 个 Skill、32 个 MCP，Skill 总量最多 16 MiB，单包继续使用已有上传限制。

A2A 的 `zelos.task.v1` 增加以下字段：

```json
{
  "type": "zelos.task.v1",
  "executionMode": "project",
  "modelProfile": "fast",
  "resources": { "name": "terminal-recognition", "revision": 1 },
  "fileIds": ["<已上传文件UUID>"]
}
```

任务引用当前已发布版本，提交时将快照与任务在同一事务中保存。后续发布新版本用于新提交；已有任务、子任务、补跑及会话分支保留原快照。`metadata.resourceConfiguration` 返回名称、版本、内容摘要、Skill 校验和、MCP 版本和环境入口；项目运行的 `task_attempts.snapshot` 同时记录该配置。原 messageId 重试仍返回原任务。

使用显式资源配置时，Skill 和 MCP 按清单装载；已有账号的其他 Skill、场景内置 Skill、动态插件包及文件 MCP 由普通会话原路径管理。场景的必需 Skill 应包含在调用方清单中。省略 `resources` 的旧 A2A 请求继续沿用已有资源行为。

### 执行入口与版本范围

当前 A2A 的本地工具执行继续采用 `cloud` 路由。调用方环境的外部工具通过其已登记 MCP URL/命令调用；Zelos 的基础文件和 Shell 工具使用以下入口：

| `execution` | 目录与资源来源 |
| --- | --- |
| `{kind:"isolated"}` | 每任务独立可写目录，继承发布时的账号上下文、env、hooks 和权限设置；适合并行识别 |
| `{kind:"workspace",workspaceId,version}` | 调用方已登记、同账号且处于可用状态的云端工作空间；发布时校验工作空间版本，并固定其上下文和执行设置；调度和文件锁沿用现有工作空间规则 |

工作空间中的业务数据、外部 MCP 服务进程和远端文件由相应环境持有；配置版本覆盖资源声明、Skill 文件、连接及目录 schema、env/hooks/权限等执行设置。Shell 基础运行时记录当前 `SANDBOX_IMAGE` 标识；该标识变化时，旧任务提示核对环境并发布新配置。镜像摘要固定、跨主机发布和实际容器运行在 OPS 验收。服务 stdio MCP 跟随绑定任务目录和子任务隔离目录；HTTP MCP 使用调用方登记的实际 URL。桌面执行器继续由桌面合同管理。

### 授权、取消及恢复

- 任务准备和每次工具执行检查整份配置及其 Skill/MCP/环境的当前授权。修改内容保留旧任务快照；停用、删除资源或撤销配置后，相关调用返回明确状态。
- 整份配置撤销通过运行订阅触发取消，沿原 Pi/MCP 中止链释放连接。单个 MCP 的禁用及更新继续走原连接失效机制，工具入口再次核对授权。
- MCP 准备时重新读取真实目录，与已发布 schema 比较；发现变化时提示核对并重新发布。连接失败和准备取消释放本轮进程；后续显式启动可重新准备原快照。
- 静态 MCP 请求头/凭据随任务加密固定。已登录 OAuth 的任务保留现有授权身份和刷新机制，校验 URL/OAuth 配置身份；授权端点变更需核对后发布新配置。工具 exposure 的发布版本随任务保存。
- `service_resources` 准备/释放事件和 `resources_ready` 记录资源版本及运行身份，并进入 SVC-04 详细活动分页。异常工具调用继续保留原不确定回执语义。
- 普通服务重启从数据库恢复配置、任务快照和历史，按现有任务恢复规则继续；新的运行重新准备资源。备份恢复保留快照，沿原策略撤销 A2A Token 并停用 MCP，操作员重新签发 Token、检查连接和启用后恢复执行。

本机验收覆盖两账号同名配置、实际 Pi 会话与 HTTP MCP、版本继承、配置更新、取消/撤权、工具目录变化、入口失效、重启和加密备份。调用方真实环境、真实供应商及业务图纸质量接续 ACC/OPS。实现见 [资源配置](../../apps/server/src/service-resources.ts)、[管理 API](../../apps/server/src/service-resources-api.ts)；证据集中在 [实施记录](../histories/desktop-pi-evolution.md#2026-11-04-svc-03-调用方资源配置与任务绑定)。

2026-11-05 XDTerminal 已接通 `modelProfile`、固定 `resources` 的设置、部署变量、single/project 提交与 journal 恢复。调用方从现有业务 Skill 导出脚本包，连同当前 A2A Schema 经上述 API 发布。Pi 读取 Skill 后使用调用方 Python/MCP 执行生成与预检，复用业务脚本中的坐标和语义校验。配置、包导出、Windows 长路径入口和完整原件 prepared-input 说明见 [XD 接入专题](../../../XDTerminal/docs/design/运行部署与外部服务.md#远程执行-账号模型与调用方-skill2026-11-05)，验证结果见[本轮记录](../histories/desktop-pi-evolution.md#2026-11-05-acc-02-调用方-skill-接入与预检)。

依据：[Agent](../../apps/server/src/agent.ts)、[资源准备](../../apps/server/src/agent-resources.ts)、[MCP](../../apps/server/src/mcp.ts)、[执行容器](../../apps/server/src/workspaces.ts)、[A2A 字段](../../apps/server/src/a2a-contract.ts)。

## 6. 专用账号与跨服务文件传递

当前方式已获用户认可，作为后续兼容基线保留。

```mermaid
flowchart LR
  ASSET[XDTerminal 业务资产] --> PREP[业务侧调用 RePDF<br/>准备图像与文字]
  PREP -->|HTTP multipart| UP[Zelos 账号文件存储]
  UP -->|fileIds| TASK[A2A 任务]
  TASK --> INPUT[任务 input 目录]
  INPUT --> AGENT[Pi 与文件工具]
  INPUT --> WORK[Zelos 执行容器 /work/input]
  AGENT --> RESULT[草稿与布局成果]
  WORK --> RESULT
  RESULT -->|HTTP 下载和哈希校验| XD[XDTerminal 业务核验与 Excel]
```

1. `managed-worker.mjs` 通过 `assets.resolve(descriptor.input)` 取得业务输入 PDF。SDMS 对象资产先下载到本地缓存，核对字节数和 SHA256。
2. `zelos-input.mjs` 调用 `remote_input.py`，生成总览 PNG、约 1500 像素网格并带边缘重叠的高清视图、`manifest.json`、`views.json` 和 `native-text.json`。默认 RePDF 使用 HTTP 文档上传；完整页图保留在 XDTerminal 供核验。
3. `zelos-client.mjs` 用 FormData/openAsBlob 向 `POST /api/a2a/files` 上传实际字节，核对返回 SHA256。图纸库、目录预检和直接PDF的新远端项目上传完整原件与证据包，保存 `fileIds/inputBundles/projectDelivery`；历史 single 沿已保存的 `xdterminal.drawing-input.v2`。
4. Zelos 按账号把文件登记到 `files/a2a_uploads` 并写入对象存储；当前独立 A2A 任务将输入复制到 `accounts/<owner>/projects/<taskId>/workspace/input/<短ID>-<文件名>`。Pi 收到实际路径、完整文件 ID 与原名，视觉模型且图片输入开启时还收到图片内容。
5. 文件工具按任务目录读取；命令工具在 Zelos 的执行容器内访问 `/work/input`。卷挂载发生于 Zelos 应用与自己的执行环境之间。
6. XDTerminal 项目接收器按 manifest 的 `sourceId/taskId/fileId/version` 下载对应原件 `caller-result.json`，将全部页中的 draft/layout 映射到业务页 Job，再执行来源、页码、坐标、证据、JSON→Excel及回读校验。single 路径继续下载独立的 `terminal-result.draft.json` 和 `layout.json`。

图纸库的新远端批次使用 `executionMode=project`。业务页仍使用 `page.input_ref`；调度按原件 SHA256 归组，20 页作为分组参考容量，单份大原件完整保留。图纸库提交和业务批次支持至多 1000 个选中页，自动处理与单原件重新识别均一次提交完整转换范围。同字节别名共享来源任务，历史已保存批次保持原身份和边界。

INT-01 输入基础保存 `xdterminal.project-input.v1`：选中一页时仍冻结该原件全部转换页与布局，记录原件/转换件 SHA256、libraryPageId、选择及分类；conversion 证明的实际字节摘要和源/页引用在提交前核对。批次绑定全部原件、页 PDF 与转换证明，服务重启时解析私有路径。提交响应丢失后重试沿首次保存的资产引用和名称，图纸库后续变更通过新提交进入。

目录预检首次提交保存入口合同、选页顺序、确认状态及完整转换证明摘要；旧已保存提交继续使用原single合同。直接PDF复用现有转换流水线，将每份上传原件展开为页Job，保存 upload_index 并继承原文件屏柜分配。这两个入口通过统一资产准备层接入project，完整原件范围合计上限1000页；multipart原件数量沿现有默认20份限制。全部必要资产发布后回收临时上传和转换目录，发布失败清理本次无持有关系的资产。详细入口实现见 [XD接入设计](../../../XDTerminal/docs/design/运行部署与外部服务.md#远程执行)。

新建场站沿识别后建档流程归档原件、全部页与尝试目录。场站包复制同时映射项目输入资产、图纸库身份、共享anchor和runId，保留远端交付身份与过程记录；导入检查完整页范围、资产摘要及业务映射，复制后支持恢复读取与再次导出。页级审核与原始来源证据仍沿各自业务版本保存。

XD远端执行从启动到最终日志及业务事件保存完毕持续持有场站/任务存储租约；页Job完成后，归档仍等待执行租约释放。活动同步前重新解析已归档的目录，更新共享anchor路径，避免新场站建档或更名与日志写入发生竞争。

上传回执按服务 Origin、凭证、内容哈希和文件名缓存；原始提交内容、messageId/taskId 持久保存，响应丢失时复用身份。当前 A2A 单任务最多 100 个文件，Zelos 单文件上传默认 128 MiB，XDTerminal 单成果下载限制 20 MiB，PDF 服务源文件上限 200 MiB。原件聚合时据实际样本核对容量；存储清理与传输优化根据量化需求排期。

A2A URL 附件当前接受本服务已上传文件的 URL。文件传递协议、两侧独立存储和 HTTP 成果校验均沿用现状。

### 完整原件证据输入包

2026-11-04 INT-01 增加通用输入包合同，用于多页原件及超过 100 份的转换证据。Pi 公开的 `createAgentSession`、`createReadToolDefinition` 和原生图片读取继续负责会话与工具；ZIP 的授权、传输校验和任务目录准备属于宿主输入职责。实现位于 `input-bundle-contract.ts`、`input-bundle-archive.mjs`、`input-bundles.ts`，没有新增 Agent 工具或 Pi 内部接口。

调用方先沿原 HTTP 接口上传完整原件和证据 ZIP，并在 `zelos.task.v1` 中显式声明：

```json
{
  "fileIds": ["原件 UUID", "证据 ZIP UUID"],
  "inputBundles": [{
    "fileId": "证据 ZIP UUID",
    "sha256": "ZIP 字节的 SHA256",
    "manifestSha256": "包内 bundle-manifest.json 字节的 SHA256"
  }]
}
```

ZIP 内固定 `bundle-manifest.json`：`{schemaVersion:"zelos.input-bundle.v1",files:[{path,sha256,bytes}]}`。文件路径保留相对目录结构；正文只携带清单路径和文件身份，图像由 Pi `read` 按需加载。每个包须在显式附件内，账号归属和摘要在任务创建前检查；完整原件继续单独上传并登记 process，证据包登记 reference。主任务派发时显式附带该原件及对应所有证据包，包内文件保持同一原件子任务归属。定向补跑沿用原 `inputBundles` 声明。

派发引用与登记方式一致：`references.fileId` 使用 `inputFileIds`，`references.path` 使用 `inputFiles`；附件物化后的 `input/` 路径用于实际读取。Skill、MCP 与模型配置随固定快照继承，子任务从自身资源目录使用。带成果文件合同的原图子任务需要可执行权限，采用 `workspace=isolated`、`readOnly=false`（或省略）；输入与环境检查先在主任务完成。2026-11-05 真实验收暴露只读误派后恢复保持原权限的问题，现于派发事务中检查权限与交付合同，一项冲突则整组回滚并保留原件可派发状态。普通只读分析和既有恢复权限规则继续沿用。

宿主从已上传对象流式展开到 `input/bundles/<完整 fileId>/`，逐文件核对大小和 SHA256，全部成功后原子发布目录。ZIP 保留在账号对象存储，任务工作目录只准备展开证据，减少重复 ZIP 副本。每次会话恢复重新核对清单及展开文件；缺失、多出或变化都会报告具体错误并保留已发布现场。取消与普通失败清理当前 `.partial`，进程中断遗留的同包暂存目录由下一次准备回收。

| 容量与路径规则 | 当前固定值 |
| --- | --- |
| 原件与包合计附件数 | 100；inputBundles 最多 99 个，fileId 唯一 |
| 单 ZIP / 单展开文件 | 128 MiB / 128 MiB；上传接口自身配置同时生效 |
| 单包展开内容 / 文件数 | 512 MiB / 10,000 |
| 整任务展开内容 / 文件数 | 1 GiB / 20,000 |
| 清单字节数 / 条目相对路径 | 4 MiB / 180 字符 |
| 路径与条目 | 校验穿越、绝对路径、重复、文件/目录冲突、大小写与 Unicode 别名、Windows 保留名、加密和特殊链接；清单覆盖全部文件 |

XDTerminal 的 `prepareZelosProjectInput` 先核对完整原件、全部转换页及证明字节，按原件 SHA256 归并同内容别名；转换范围冲突会要求使用同一版本。每个来源的 `source-index.json` 保留完整页范围、每页证据路径、别名/libraryPageId、选择与审核映射。Python 标准库 `input_bundle.py` 流式生成固定时间戳的 ZIP_STORED 包，按字节容量分包，生成清单与哈希并冻结本次输入；相同内容重复准备得到相同包。分包保持同一原件身份。现有 single 路径继续保留其附件上限检查，project 准备入口接受完整证据。

输入包、项目 worker、三类完整原件入口与页级接收已有本机验证。测试沿真实 HTTP、Pi 主子会话、原生工具、标准 manifest 下载、RePDF 和业务 Excel 回读；Windows 长目录通过命名空间路径传给 Python，公开包清单保持相对路径。当前版本、项目包验证与 SDMS 实际流程状态沿 [INT-01](../exec-plans/active/platform-roadmap.md) 维护，真实供应商图纸质量保留 ACC 验收。

## 7. 完整原件与版本化交付合同

既有业务目标：同一原始 PDF/DWG 的全部页、视图和转换证据归属同一个识别子任务；多个原件由主任务协调，默认四路工作并保留协调能力。该目标通过 INT-01/INT-02 接续，现有单图路径继续兼容。

- XDTerminal 按 source_id 聚合来源、转换件与 libraryPageId；提交 project 任务，保存稳定 messageId、taskId/contextId、来源哈希与配置/资源版本。
- 来源身份区分原 DWG/PDF 与转换件；页序、layout 和图幅映射可追溯，传输内容继续使用已准备证据。
- 版本化交付按 `sourceId/taskId/fileId/version` 或项目 manifest revision 接收，同名成果按来源区分。接收幂等身份可由 `(projectTaskId, sourceId, manifest revision)` 组成。
- 项目标准入口为 `deliverables/<主任务ID>/manifest.json`；JSON、逐文件与 ZIP 共享版本与哈希。完整合同见 [项目交付](project-output.md)。
- 主/子问题保存 questionId 与 taskId，答复路由到对应任务；取消与完成竞争时重新查询服务端结果。
- `rerunProject` 创建关联运行，保留原终态与来源清单，复用有核验证据的未补跑成果。来源尚未形成时的启动失败按独立新尝试设计。
- 业务侧分别保存执行、交付和人工复核状态。原图识别准确率按独立评分分母验收，保留模糊字段和复核项。

XDTerminal 的 single/project 适配共用 `zelos-execution-worker.mjs` 的持久提交、查询、答复、取消、活动恢复和同一并发容量。一个项目执行映射到多个页 Job；`remote.project` 保存 runId、anchorTaskId 与各成员尝试编号，共用 anchor 尝试目录的执行 journal 和活动日志。首个图页重试后，其他页仍绑定旧 anchor；读取前校验场站、batch、owner 与页尝试身份。

项目成果按 `xdterminal.drawing-project-result.v1` 携带全部页的 `{page,inputSha256,draft,layout}`。接收记录保留项目/子任务/fileId/version/sha256、manifest revision 与原件页序；下载和接收中断沿同一任务接续，已成功页保持原成果。单页业务校验或证据发布失败记录在本页，其他页继续接收。审核仍使用现有页级证据、结果哈希和历史。

业务覆盖包含可见端子号的备用行，以及图面已有的两侧连接、功能和短接。文字层缺项由高清图继续取证；主任务沿现有协作消息与再次核验处理主动缩减或尚待补写的区域。调用方共用成果校验器解析从内层 draft 根开始的复核 JSON Pointer，并核对页归属和声明排/行数。原件质量按固定原图样本单独评分，模型会话及工具执行持续复用 Pi。具体字段合同见 [XD 接入](../../../XDTerminal/docs/design/运行部署与外部服务.md#远程执行)。

“停止整个项目”传 `scope=project`，影响该远端执行的全部成员。项目接收结束后，“关联补跑”按下述合同建立新的业务尝试。新尝试与业务 descriptor 在同一事务发布；准备失败的预留尝试标记 INTERRUPTED，后续沿资产尝试编号接续。

### 部分成果接收与关联补跑

沿现有服务端固定版本合同，项目执行进入成功、失败、取消或中断终态后读取 `project-output` manifest。逐原件检查 `deliveryStatus=verified`、sourceId、子任务、fileId/version/SHA256、核验凭证和页范围；通过的原件继续各页JSON→Excel及证据校验，失败原件保留本页错误。项目级执行状态和页级接收状态分别保留，部分成功页可下载、人工审核及随项目导出。

已登记原图清单的项目使用现有 A2A `rerunProject`：向同一 contextId 发送新messageId和 `{executionMode:'project',rerunProject:{taskId,sourceIds}}`。sourceIds包括当前选择的失败原件，以及该远端项目清单内所有尚未核验的process/pending原件；服务端固定沿用其余已核验文件，继承模型、资源、输入包和交付合同。调用方为选中原件的全部业务页建立新尝试，失败页优先作为执行anchor。成功与已审核页先归档实际成果和证据、固定当前选择，再接收新候选；其余原件沿用原成果。

补跑先查询原任务终态与manifest，再原子发布本地尝试。`remote.project.rerun.previous` 仅保存原本地run/anchor身份；完整远端输入映射从原anchor journal读取，并与原task/context/服务地址核对后保存在新journal中。精确补跑消息发送前落盘，响应丢失后复用同messageId；原件和证据包沿原fileId引用。项目包复制同时重映射新旧本地anchor，外部Zelos任务和文件身份保留。旧anchor的目录租约、归档及活动恢复继续沿现有存储机制。

在登记原图清单前结束的项目，使用已有完整原件新提交恢复入口。成果版本目录、显式选择/回退和审核历史已接入；完整原件补跑的新候选已覆盖证据发布失败、取消、重启、准备回滚与项目复制，见下方调用方版本合同。

### 多个子任务问题与持久答复

A2A `Task.metadata.questions` 返回当前主任务和同协调组有效直系子任务的全部问题，主任务优先，子任务沿创建/派发顺序。每项包含 `id`（questionId）、`taskId`、`taskTitle`、`title`、`options` 与可用的 `kind/sourceId`；sourceId 取自子任务派发合同。`status.message.metadata.question` 保留第一项，供既有单问题客户端使用。已替换、停止中及已结束子任务的问题从当前列表移除。

调用方继续向根 A2A taskId/contextId 发送 `{type:'zelos.task.v1',questionId}` 和文本，可选择列表中的任一问题。宿主调用原有 `Tasks.answer`，在同一账号事务锁内再次校验当前协调关系、替代关系及停止状态，并原子保存 A2A messageId 与 question_answer 回执。相同 messageId 的重放读取原回执；新的 messageId 携带已答问题时，现有答复内容保持一致。Pi 原会话承担后续历史和工具运行，传输层维护问题投影及持久回执。

XDTerminal 的 `zelos-execution.json` 按问题保存 `answers` 消息数组与 `answerErrors`。每条答复持有独立、固定的 messageId；旧版 `answer` 在读取时原样迁入队列。全部待发送字节先落盘，再逐条发送；单条传输故障保留该条并继续处理其他条目。任务进入 WORKING 或终态后，尚待确认的答复仍使用原 messageId 补取回执，避免把状态变化当作已确认答复。明确拒绝按 questionId 保存错误并允许修正；项目取消后停止发送，终态清空待处理控件。

各页 Job 共享项目 anchor 的 `remote_questions` 和 `remote_answers`（questionId/pending/error），兼容字段 `remote_question/remote_answer_pending` 继续保留。界面按来源任务选择问题，每个问题独立保存草稿、发送状态和错误；通过任一项目页答复同一问题使用同一 journal。相关测试和实际操作范围在平台路线 INT-02 统一记录。

字段与正式请求例子沿 [A2A 合同](agent-architecture.md#7-a2a-外部接口)；`modelProfile` 和 `resources` 合同见上方模型配置、调用方资源说明。业务实现入口见 [XDTerminal 接入设计](../../../XDTerminal/docs/design/运行部署与外部服务.md#远程执行)。

服务端现支持固定 `projectDelivery` 调用方合同，以 `zelos.caller-output.v1` 封装业务 JSON。宿主核对原件实际字节、调用方声明的完整页范围、业务 Schema 和附件摘要，沿现有 project manifest 发布；XDTerminal 接收后继续核对图页、证据并生成/回读 Excel。该选择保持精简服务与调用方资源配置路线；具体字段、核验依据和容量见 [调用方项目交付](project-output.md#调用方项目交付)。模型主循环、压缩、历史及工具执行继续复用固定 Pi。

### 调用方成果版本留存

XDTerminal 已增加成功尝试的持久版本目录和历史 Excel/复核证据/页图读取接口。目录复用资产与尝试身份，固定本地输入/输出引用、摘要、远端交付文件版本及 manifest 身份；人工审核绑定该尝试与 Excel 摘要。后续重试失败仍可读取此前成功成果。项目复制保留远端来源，映射本地文件和任务，将源审核保存为来源历史，新项目沿自身流程审核。

2026-11-05已接入显式选择/回退与图纸界面。选择历史保存版本、操作者、依据及幂等请求身份；并发切换按修订号检查。最新执行继续持有原taskId与尝试，结果表、下载、复核与标准保存读取所选成果；选择后既有已发布标准保留，重新核对保存时更新内容。完整原件补跑固定成功页的当前选择，新成果通过证据归档后登记候选，人工审核按候选自己的版本保存；旧选择在失败、取消和重启后继续可读。复制项目保留全部版本文件与来源选择、审核历史。接口、持久结构和前端重试合同见 [XD 成果版本目录](../../../XDTerminal/docs/design/运行部署与外部服务.md#远程执行-成果版本目录与审核留存)。模型执行、历史和工具管线继续使用当前Pi集成。

## 8. 部署、切换与恢复

| 部署形态 | 当前使用方式 |
| --- | --- |
| 同机进程与容器 | 调用方使用宿主可达的 Zelos 地址 |
| 同机独立容器 | 可共用业务网络，如 `http://zelos:3100`；数据库和数据卷分别维护 |
| 跨服务器 | 调用方使用可达的 Zelos HTTPS Origin，文件和成果经 HTTP 传输 |
| Zelos 内部工具环境 | 当前需要同一执行侧可解析的持久卷；跨主机执行器需补文件分发合同 |

`A2A_PUBLIC_URL`、Agent Card、成果 URL 与调用方保存的 Origin 保持一致。容器中的 localhost 指向本容器。网络切换在原地址在途任务完成或取消后安排，客户端对成果地址执行同源校验。

部署入口复用 `deploy/compose.yaml`、`compose.cloud.yml` 和可选 `compose.cloud.isolated.yml`。生产模板使用固定镜像摘要、PostgreSQL、Caddy 和持久卷；执行能力按独立插件/运行环境准备。具体命令与 rootless/gVisor、broker 配置见 [部署文档](../../deploy/README.md) 与 [部署操作](service-deployment-runbook.md)。旧完整镜像与离线包的实测作为历史证据保留。

配置检查覆盖服务健康、两个专用账号、模型连接、工具可用性、工作卷、上传下载和执行环境回收。开发测试持续采用本机夹具；容器验证在部署切片执行，并遵循仓库 Docker 数据盘约定。

XDTerminal 新批次使用当前设置，历史批次及重试沿用已保存执行器。在途任务保留服务 Origin 和任务身份；更改凭证时核对仍能查询这些任务。服务切换保存配置与一致备份，新任务切换后继续保留原业务成果和审核记录；退回原执行入口时也按任务已保存归属处理。

当前连接探测调用 ListTasks 验证地址和凭证；模型、Skill/MCP/工具环境与业务交付通过实际任务单独验证。生产恢复覆盖数据库、文件/原生会话和匹配密钥，并按备份恢复行为重签服务凭证。

## 9. 验证证据与后续验收

### 逐页来源元数据

2026-11-05真实复测发现模型将整份原件摘要抄入内层页PDF的document.source，XD来源校验准确拒收。调用方业务合同 `xdterminal.drawing-project-result.v2` 引入由XD从冻结页manifest确定性组装document，第三轮真实接收及Excel回读已通过。后续新项目采用v3，沿用来源组装，并要求每行显式提供独立function_text（未标注时合法null），将功能字段遗漏反馈到现有Agent交付核验；连接/功能分列与短接成员继续以原图验收。Zelos复用已有调用方JSON Schema核验、原件来源登记、Pi工具与交付文件版本；Schema保持64KiB约束及1000页容量。旧v1/v2及关联补跑继承原版本；原始候选、规范草稿和来源回执分别留存。详细字段及证据位置见 [XD逐页交付合同](../../../XDTerminal/docs/design/运行部署与外部服务.md#远程执行)。

2026-11-04 已执行：

```text
# 在 XDTerminal 仓库根目录
node --test --test-concurrency=1 apps/server/api/tests/unit/zelos-client.test.mjs apps/server/api/tests/unit/zelos-worker.test.mjs
```

8 项通过：成果地址与哈希、下载中断清理、提交响应丢失、重启、问题答复、取消及上传缓存。此次为客户端/worker 单元回归与两端源码核对。后续 SVC-01/02 已增加真实 CLI、本机 HTTP、Pi ModelRuntime、多账号配置、OAuth 刷新/撤权、SQLite 升级和备份验证，证据集中在 [实施记录](../histories/desktop-pi-evolution.md#2026-11-04-svc-02-模型配置与任务版本)。真实供应商、业务图纸及跨服务器容器联调按 ACC/OPS 验收。

历史证据：[服务联调](../histories/desktop-pi-evolution.md#service) 保留早期独立服务、HTTPS、重建持久化及真实单图记录。当时单图 8 排、226 行、端子编号 226/226、连接抽样 22/22，另有业务复核项和 Excel 下载待复测记录；这些结论沿其当时版本与样本范围使用。早期协议与交付回归日志为 `logs/service-research-zelos-tests.log`、`logs/service-research-xdterminal-tests.log`、`logs/service-research-project-delivery-tests.log`，2026-10-27 的原研究版本为 Zelos `1bcf1ca`、XDTerminal `0115ead`。

当前 XD 集成测试的 `ZELOS_SOURCE` 指向 Zelos 仓库根目录，测试拼接 `apps/server/dist`；重新执行时核对源码构建和 Python/RePDF 依赖。协议夹具与真实识别分别记录。

验收任务和通过条件集中在 [平台路线](../exec-plans/active/platform-roadmap.md#独立服务接入实施顺序)，覆盖两账号并发、配置隔离、资源绑定、详细活动、完整原件、断线/重启、问题答复、取消、关联补跑、版本接收和业务评分。

## 10. 调用方通用模型配置

服务Token可调用`POST /api/a2a/model-configurations/:action`，操作包括`identity`、`inspect`、`capabilities`、`publish`、`default`和`test`，所有访问限定在Token所属账号。`identity`返回稳定accountId供调用方按Origin与账号管理草稿；`inspect`返回安全表单和实际默认摘要；`capabilities`与执行校验复用ModelsService/Pi原生能力。`publish`先校验默认及全部用途，再在单次事务中创建固定profile，内容身份包含表单凭据，相同内容重复发布复用引用。`basePurposeProfiles`为各用途指定原生基底，保留上下文等表单外参数。发布失败保留全部旧版本、旧凭据及账号默认选择。

`default`捕获账号正常任务创建时的实际模型选择，默认命名profile独立维护。调用方关闭自定义开关后捕获该默认绑定，并继续按整图版本核验。`test`对指定来源发起最小模型请求，返回模型、请求档位和耗时。输出策略保持native/auto/custom，显式额度沿原生256–65536约束；DeepSeek新选择使用low/high/max。密钥在服务端加密保存，公开回执只返回引用与摘要。

XDTerminal通过同一通用表单控制本机三CLI与云端入口；草稿自动保存，应用后新任务使用新绑定。现行调用方合同见[配置来源与任务身份](../../../XDTerminal/docs/design/agent参与流程.md#8-当前配置来源与任务身份)。

本机CLI提供只读`configuration --model <ID> --provider <协议>`能力查询和`configuration --show`原生配置摘要。查询复用Pi模型元数据及共享`.env`/models解析，保留原目录内容，回执排除认证值；宿主可使用这些入口转换通用表单。

## 11. 跨仓库依据

- [XDTerminal 接入记录](../../../XDTerminal/docs/design/运行部署与外部服务.md#远程执行)、[连接与执行器路由](../../../XDTerminal/apps/server/api/src/application/drawings/configured-worker.mjs)。
- [远端执行与恢复](../../../XDTerminal/apps/server/api/src/infrastructure/recognition/zelos-drawing-worker.mjs)、[HTTP 上传下载](../../../XDTerminal/apps/server/api/src/infrastructure/recognition/zelos-client.mjs)、[业务输入准备](../../../XDTerminal/apps/server/recognition/src/xdterminal/drawing/remote_input.py)。
- [业务资产读取](../../../XDTerminal/apps/server/api/src/application/assets/service.mjs)、[逐页提交现状](../../../XDTerminal/apps/server/api/src/application/drawings/library-submissions.mjs)、[成果接收](../../../XDTerminal/apps/server/api/src/infrastructure/recognition/zelos-delivery.mjs)。
- [A2A 官方协议](https://github.com/a2aproject/A2A/blob/main/docs/specification.md)、[Pi 接入合同](pi-integration.md)、[资源合同](resources.md)。
