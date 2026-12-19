# 平台与跨系统后续路线

## 接续摘要

- **2026-12-19 Agent 演进调研已整理成文**。[Zelos Agent 进化路线](../../design/agent-evolution.md)供 P1–P5 取舍。建议先用 XDTerminal 已知差异验证从请求到导出的追溯，再按未见样本比较推理配置与并发策略。实验待验证，沿用既定接入顺序。

- **2026-12-16 泛化交接基线**。用户指定由 Antigravity 接续图纸泛化。完整工作区取 `baseline/antigravity-20261216`，现场服务源码取 `baseline/xd-office-wiring-20261216`。Zelos 0.1.2 的部署提交为 `f73848c`，现场验收与泛化分组见[基线说明](../../histories/desktop-pi-evolution.md#antigravity-handoff-1216)。后续在新的未见图纸上独立衡量质量、用量和耗时，原 19 柜保留为回归集。

- **2026-12-16 XD-OFFICE 端子短接与接地**。用户同意继续优化人工复核。[现场验收](../../histories/desktop-pi-evolution.md#office-solid-1216)通过，XDTerminal 1.0.38 构建 `a7323c`，共享 Skill `b0fa037565a9`，Zelos 0.1.2 未改动。复用已有模型账本，22 页完整导出，标准准入通过 21 页，18 柜全部图页通过。第 22 页原件重号留待设计核实，后续在新批次验证适用范围与实际用量。

- **2026-12-16 XD-OFFICE 宿主图纸复验完成**。用户授权直接上线。保持 Zelos 0.1.2、识别配置与其他服务，XDTerminal 1.0.38 达梦主程序切换共用 Skill `c74ed27d50e5`。全新识别与补读分开记录，详见[现场与复验证据](../../histories/desktop-pi-evolution.md#office-v27-20261216)。复验后 22 页成功，2,880 个标注位置全匹配，待核 3/960 行，20 页端子行零待核。整页准入 11/22。后续的 21 组短接及接地复验见本页最新记录。模型侧单独观察网关缓存计量与排队。

- **2026-12-16 新版 19 柜 22 页复跑完成**。用户同意沿用上一批原图、模型和并发参数。补充确认当前上游网关并发仅 6，网关容量造成的排队与限流单列，排除在 Zelos 缺陷评价之外。XDTerminal 1.0.38 图纸 6、模型池 20，Zelos 0.1.2 工作槽 20。独立测试目录 `.Zelos-temp/p0-1216-zelos012/`，原 54 批记录只读。按相同 960 行基准复核，端到端时间和实际用量包含重试，区分两端软件版本变化。22 页均完成，960 个端子号一致，非空接线标识 844/864 一致。7 柜 20 项已溯源，17 项为 XDTerminal 直接接线校核覆盖正确值，3 项双读未完成。按用户授权在 XDTerminal 共享 Skill 完成列归属检查、改写后复核、复读恢复和同类问题审核，两仓 AGENTS 均已更新。[固定回执回放](../../histories/desktop-pi-evolution.md#office-wire-cause-012-20261216)保留 17 项正确值，线号一致 861/864。另 3 项保留待核。按用户要求持续压缩人工复核，XDTerminal 复用原件及完整支路证据后，待核端子行由 147 降至 74，13 页端子行零待核。随后完成通栏表头和裁片复核，同批待核 74 → 19 行，端子行免复核 98.02%，18 页端子行零待核，3 处已知差异继续提示。后续新模型实测与切换见本页宿主图纸复验。

- **2026-12-16 XD-OFFICE 已升级 Zelos 0.1.2**。用户随后授权正式发布及空闲备份后仅升级 Zelos。按[三级 CI 流程](../../design/ci-release.md)发布已验收的 `f73848c`，[备份与现场验收](../../histories/desktop-pi-evolution.md#office-zelos-012-20261216)通过，三个账号、图纸 6、模型池 20、Zelos 全局 20、原配置与其他容器保持原状。下一轮实际图纸任务再核对模型用量、识别质量和吞吐。

- **2026-12-16 三级检查与服务端预演**。用户确认推送 main，公开 `zelos-core`、`zelos-graphics`、`zelos-drawing`，服务端仅预演，保留既有应用标签与现场部署。按用户要求将[三级 CI 与服务端镜像发布](../../design/ci-release.md)独立维护在设计目录，详见[运行记录](../../histories/desktop-pi-evolution.md#ci-tiers-20261216)。基础镜像 `d1cc750` 已公开且匿名核验成功，三级流程 `b5d58cb` 已推送，`ade711c` 修复 Ubuntu fd 链接。`f73848c` 同提交实测通过，快速检查 1 分 06 秒、服务端预演 6 分 19 秒、全量 21 分 18 秒。已复核 `zelos-app:main` 摘要保持原值，发布任务按配置跳过。后续正式发布见本页 0.1.2 升级记录。

- **2026-12-16 npm 首发与修复版自动发布完成**。用户选择公开包名 `zelos-cli`，保留 `zelos` 命令并授权推送发版相关源码、测试和工作流至 Hopesy/Zelos 的 main。`0.1.1` 完成首发。按用户确认，修复并发计量冲突的 `0.1.2` 从 `c0b46d0` 经 GitHub OIDC 发布，next 和 latest 均为 0.1.2。官方回装后 11 写入全部验收通过。`c4ae575` 增补标签延迟校验，下次真实发版验证更新后的提升作业。详见[发布合同](../../design/packaging.md)与[证据](../../histories/desktop-pi-evolution.md#npm-cli-011-20261216)。

- **2026-12-16 CLI 修复与本机验收完成**。按用户要求先[审核](../../histories/desktop-pi-evolution.md#cli-audit-20261216)，再完成 CLI-01 至 CLI-07 及 XDTrace 事件、用量和恢复适配。[修复记录与证据](../../histories/desktop-pi-evolution.md#cli-fixes-20261216)覆盖主子任务问答、回执、模型选择、终态、超时与锁、独立 npm 包及 11 进程联调。沿用统一配置和 XDTrace 外层调度。下一步按 agy 基准用同版 CLI、真实模型和 17 页原图复验识别与 CAD 交付，记录启动耗时、总时长和用量。现场部署与发布另行安排。

- **2026-12-16 统一 Agent 源码改造与本机验收完成**。用户确认所有调用系统共用配置，以 XDTrace 的 agy 调用方式为对照。基线 `24b05ab` 工作区完成[六步计划](#unified-agent-work)与[五项修复及实测](../../histories/desktop-pi-evolution.md#unified-agents-20261216)。关闭子任务创建时 12 个独立请求全部完成，实测 11 个并发。下一步沿调用方接入计划复验 17 页原图，现场部署另行安排。

- **2026-12-16 用户提出现在开发 ACP，基础入口已完成**。在 `24b05ab` 工作区提前实施原 P2 的 `zelos acp --stdio`、工具状态与交互授权。官方客户端及 XDTerminal 本机 Python 通道三轮联调通过，详见[接入方式](../../design/cli.md#acp-本机接入)和[验收记录](../../histories/desktop-pi-evolution.md#acp-stdio-20261216)。后续用 Zed 与真实模型验收，扩展 ACP 会话恢复和模型选择。远端业务沿用 A2A。

- **2026-12-16 XD-OFFICE 测试环境**。用户明确当前处于测试阶段。Zelos `24b05ab`、XDTerminal `aa2d25c2` 继续运行，实测并发 6/20。用户确认清理了两个备份目录的全部 18 份目录备份和 1 份单文件备份，卷及安装器回退记录保留。仅对 60 个争议字段做了两次独立真实复读，候选结果采纳 56 个，4 个待确认。接续 P0 核对两张 OD 排，结合网关超时、连接重试和低缓存读取量优化。详见[验收与统计口径](../../histories/desktop-pi-evolution.md#observation-20261215)。

- 2026-12-15 用户明确下一阶段顺序。P0 先做 XDTerminal 与 Zelos 最新版生产联调、图纸识别准确率、稳定性和成果完整性验证，实测缓存、Token、单柜耗时和吞吐。用户选择复跑原 19 柜 22 页，保持正式标准与成果。P1 为 XDTrace、XDTag 的 A2A 接入，按实测瓶颈改进本机常驻执行及模型调用。P2 先做 `zelos acp --stdio`，再补齐会话恢复、权限交互和工具展示。

- 2026-12-15 用户要求合并修复 19 柜实测后的运行与质量问题。已完成同图上下文、图片复用、宿主统一调度、旧适配器按需加载、A2A 订阅、账号配额及运行统计。基线 Zelos `9b2ba7c`、XDTerminal `fa437b4c`。[验收记录](../../histories/desktop-pi-evolution.md#observation-20261215)和[配置方式](../../design/xdterminal-service-deployment.md#账号配额与运行统计)。Pi 241 项、两端联调和隔离的 50 并发验证通过。已发布到 XD-OFFICE，真实批次验收接续上文，独立 Skill 云镜像另验。

- **2026-12-15 Pi 四处回归与 XD-OFFICE 更新已完成**。按用户要求，修复 OpenRouter 夹具、grep 上限提示、Markdown 注册、模型目录传输，并修复零冷却时磁盘预留恢复误判。原 1 MiB 检查保留，标准 Pi 套件 241/241 通过。`ec143b0` 通过完整业务 CI 和镜像验收，确认两端空闲并备份后，仅重建 Zelos 应用。现场使用独立 HTTP 连接及原有卷，16 条任务保留，14 个成果下载通过。后续发布沿用源码提交的业务检查门槛，接入工作按调用项目验证真实任务。见[合同](../../design/pi-integration.md#110-行为回归与发布)与[验收记录和镜像摘要](../../histories/desktop-pi-evolution.md#pi-four-20261215)。

- **2026-12-15 XD-OFFICE 首次 HTTP 切换已完成**。用户指定两个系统各自部署，XDTerminal 仅设置 Zelos 服务地址。切换版本为 `4d742fc`，Pi 1.10.0，访问地址为服务器内网 IPv4 的 HTTP 3100。已停止并移除旧 HTTPS 入口，保留原数据卷和服务账号。当时两端健康、14 条任务与 12 个文件链接、运行时及跨局域网复验通过。接续见 [部署操作](../../design/service-deployment-runbook.md#windows-局域网在线更新)和[验收记录](../../histories/desktop-pi-evolution.md#office-http-live)。

- **2026-12-15 XD-OFFICE 服务分组已统一**。用户指定 `xdterminal-server` 和 `zelos-server`，子容器使用 app、db、edge。正式主机已重建并复核四个容器、原卷、证书、模型与 A2A。后续更新沿用新项目名及原数据卷指向，详见[配置](../../design/service-deployment-runbook.md#windows-局域网在线更新)和[验收记录](../../histories/desktop-pi-evolution.md#office-server-names)。

- **2026-12-15 Zelos HTTP 服务与 Pi 镜像发布**。用户要求提交、推送并发布新镜像，发布前调整内部通信。服务网络采用 `http://zelos:3100`，新装默认 HTTP，支持管理端 HTTPS。保留既有部署模式与应用、数据库卷。详见[配置](../../design/service-deployment-runbook.md#内部-http-服务入口)和[本轮验收](../../histories/desktop-pi-evolution.md#http-entry-20261215)。XD-OFFICE 现场结果见本页最新摘要。

- **2026-12-15 XD-OFFICE 的 XDTerminal 已切换到 Zelos 试用**。用户指定配置同机正式容器。XDTerminal 1.0.36 的新图纸任务从本机 Codex 切换到云端 Zelos，沿用并行 4、现场 PaddleOCR 和服务账号默认模型。Caddy 默认 SNI、客户端信任链与专用账号的上游代理已验证。重建后读取实际保存的连接，X17 简图 3/3 正确。合成 PDF 的 10 个 A2A 节点及 Excel 导出完成，端子号 6/6、两侧线号 10/12；第 6 行列选择和复核漏报留待业务侧跟踪。见[操作入口](../../design/service-deployment-runbook.md#windows-局域网在线更新)、[验收记录](../../histories/desktop-pi-evolution.md#office-xdt-trial)。

- **2026-12-15 XD-OFFICE 在线部署与三账号模型配置完成**。用户指定经局域网 SSH 在 Windows Docker Desktop 部署，选择 GHCR 方案，明确仅用 GitHub main `2732984` 发布并允许公开新建的 zelos-app 包。本地改动保留。目标机直接拉取并校验摘要，同版本在线更新、三账号登录与 A2A、工具容器执行、重启持久性、局域网 HTTPS 检查通过。按用户追加要求，三个服务账号共用指定上游 Responses 连接，分别保存默认模型 `gpt-6.1-terra` 和 `low`，真实文本测试及独立回读 3/3 通过。见[操作入口](../../design/service-deployment-runbook.md#windows-局域网在线更新)和[验收记录](../../histories/desktop-pi-evolution.md#office-ghcr-20261215)。下一步按调用项目绑定资源并验证真实任务，首个新镜像版本发布后再验跨版本更新与回退。

- **2026-12-15 Pi 升级已在本机完成**。用户在架构审核后确认升级。基于 `2732984` 及现有 DOC-11 和审核工作区，服务与执行环境统一到 Pi 1.10.0，Hook 使用 pi-code 1.10.3。构建 `0.1.0-81e10a300eaa`、冻结安装和版本检查通过，Pi 231/231、CLI 21/21、A2A 与交付 43/43。桌面通道初次触及总时限，最终完整复验 17/17。两项 Office 转换待具备 LibreOffice 时复验。见 [Pi 接入合同](../../design/pi-integration.md#pi-110)与[升级记录](../../histories/desktop-pi-evolution.md#pi-upgrade-20261215)。本地升级与已发布的 XD-OFFICE 镜像分开记录，后续随发布安排核验镜像及调用方实际成果。

- **2026-12-15 架构和深层缺陷审核**。用户要求全面审核并修复。基于 `2732984` 及现场 DOC-11 工作区，完成 A2A 重启取消、状态查询、成果重试和链接恢复，修复执行器结算与 Windows 复制迁移，打通数字化运行包的本地依赖准备。构建、真实客户端和本地夹具结果见[审核与修复记录](../../histories/desktop-pi-evolution.md#audit-20261215)，约定见[架构总览](../../architecture.md#关键数据流)。后续结合压力回归继续观察摘要计量竞争及 Windows 进程测试耗时；Docker 和外部业务验收沿 DOC-11 接续。

- **2026-11-26 DOC-11 第二轮整改收口（核心修复与非替代验收通过；3 项外部条件保持 `pending_external`）**：F01—F07 全部修复、新分发重装与非替代验收已完成（总门禁 `65/71` 通过、`0` 失败、`0` 缺项）；`A01` 公共 npm 发布、`A09` 容器运行时与 `A06` 外部云 A2A 保持 `pending_external`。唯一状态与证据见 [DOC-11 第16.10节](2026-11-25-document-local-api.md#doc11-round2-verification-20261126)，各仓仅维护导航。

- **2026-11-25 `zelos-recad@0.3.0` 纯 Node/WASM 升级与 32 MiB Python 锁包清理（已发布并验收）**：配合 `zelos-recad@0.3.0`（提交 `e5a0a47`，`sha512-FlxmP5Hu…`，构建指纹 `468f7f51…`，官方 npm `latest`/`next` 均为 `0.3.0`）彻底移除全部外围 Python 脚本，`@zelos/server`、`@zelos/execution-runtime`、`skills/digitize-drawing/runtime` 及文档容器部署模板同步升至 `"0.3.0"`，删除 `scripts/recad-python.lock.json`（32.15 MiB 嵌入式 Python 3.12 + wheel 载荷）与 `scripts/prepare-recad-python.mjs`，移除 MCP `--python` 注入。`@zelos/server` 全套构建与 `digitize-drawing` 打包通过；独立离线能力包验证（`verify-document-capabilities.mjs`）确认 `cad` 包无任何 `python/` 文件并缩减至 `4,038` 文件 / `53.63 MiB`，在空 `PATH` 下通过 MCP 渲染、导出、重启恢复与损坏自愈；`12/12` 项 MCP/HTTP/数字化/本地文档回归单测全绿。同期 `XDTerminal`、`XDTrace`、`XDTag` 亦已完成 `0.3.0` 纯 Node 切换验收，详见 [XDTag 实施总报告](../../../../XDTag/.xdtag-temp/recad-030-implementation-20261125/report.md)。

- **2026-11-24 XDTerminal 架构治理容量配套（已发布并验收）**：技能导入/执行器/工作区快照集中为512文件、4 MiB，公开只读容量接口及8 MiB请求体生效，桌面目录选择复用合同。25项专项、服务构建及6个镜像模块核对通过；正式接收端`architecture-capacity-20261124`已备份发布，1.04MB完整包和2.72MB增长样本逐字节回读，测试包随后停用。账号profile保持，实际high/low为1.274/1.466秒。详见[交付记录](../../histories/desktop-pi-evolution.md#architecture-capacity-20261124)；调用方主程序/USB验收沿[XDTerminal AR2/AR8](../../../../XDTerminal/docs/exec-plans/active/project-roadmap.md#architecture-audit-20261124)，原桌面改动保留。

- **2026-11-24 通用配置七项修复（已修复、复核并验收）**：云端全量校验/事务固定发布、稳定账号身份、用途原生基底和CLI只读能力/来源查询已交付；调用方七项全部闭合，TD-22关闭。13项专项及最终发布复测通过，`agent-panel-fixes-20261124`镜像9模块一致、健康healthy，真实high/low为2.117/1.068秒，账号默认与全部profile保持。见[交付记录](../../histories/desktop-pi-evolution.md#agent-panel-fixes-20261124)和[XDTerminal验收报告](../../../../XDTerminal/.xdterminal-temp/agent-panel-fixes-20261124/验收报告.md)。

- **2026-11-24 通用模型配置管理（已完成）**：配合XDTerminal通用表单和启动开关，服务Token增加账号范围inspect/capabilities/publish/default/test；实际账号默认与默认命名profile分别处理，发布保持账号默认。CLI新增`credentials: native`复用同连接加密凭据。13项管理/能力/profile/CLI专项和实际调用方连续认证轮换通过；最终服务`agent-panel-final-20261124`四模块摘要一致，真实high/low测试4.589/3.017秒、默认low保持。详细实施与交付见[XDTerminal完成计划](../../../../XDTerminal/docs/exec-plans/completed/agent-configuration-panel-20261124.md)及[里程碑](../../histories/desktop-pi-evolution.md#agent-panel-20261124)。

- **2026-11-24 思考档位选择与生效一致性（已完成）**：新配置、UI及显式调用按Pi模型原生能力校验；DeepSeek使用low/high/max，旧快照保持绑定。服务`native-thinking-20261124`已部署，XDTerminal原生默认配置改high、远端revision5引用xdterminal-high，low用途保持。Pi231项、最终CLI5项、API/旧任务回归及真实浏览器通过；真实CLI high、A2A high/low的绑定与实际回执一致，8个服务模块和Web入口摘要核对通过。详见[交付记录](../../histories/desktop-pi-evolution.md#native-thinking-20261124)、[现行合同](../../design/pi-integration.md#native-thinking-levels)及[验收报告](../../../.Zelos-temp/thinking-level-20261124/验收报告.md)。同目录多CLI会话归属问题另入技术债。

- **2026-11-24 XDTerminal原生配置统一管理（已完成）**：CLI原生config/profile冻结、凭据引用、实际参数回执和观察入口，A2A账号内固定版本、提交/回执校验及同地址凭据轮换均已实施。native-config-20261124服务部署、三账号验证、6模块源码摘要核对、真实12行CLI/A2A与调用方三端244行验收完成。Zelos107个模型请求均完成、工具0；宿主中断后70个原taskId/messageId保持。Pi整套230通过，1项目录长度断言在项目短临时根复验通过。模型内容质量继续归XDTerminal TD-15/17，配置交付见[记录](../../histories/desktop-pi-evolution.md#native-configuration-20261124)和[完成计划](../../../../XDTerminal/docs/exec-plans/completed/agent-configuration-unification-20261124.md)。

- **2026-11-23 XDTerminal复杂图纸节点修复（实施中）**：沿用户重新分析、实施、审核后补修要求，处理观察模式的原生输出额度与结构化失败。A2A增加可选`maxOutputTokens`（`model`沿模型能力或显式数值），复用Pi公开模型配置；任务级覆盖保持配置Profile原快照。服务返回截断/Schema失败类型，调用方推进恢复。业务线号、复核与图纸规则继续归属XDTerminal共用Skill。当前代码修改与隔离协议测试进行中，容器更新及真实节点/整图验收待执行。XDTerminal主计划及过程`.xdterminal-temp/complex-agents-fix-20261123/`承载本轮整体进度；本项目过程`.Zelos-temp/complex-agents-fix-*`。

  接续：首次原生额度测试暴露DeepSeek经Anthropic协议时容量目录未匹配而回退16K；补齐精确ID的跨协议容量复用，保持协议独立。v2真实4C1D16行235.695秒、4Q1D首片39行312.264秒完整交付。审核进一步确认SDK的预算式thinking被DeepSeek忽略；复用公开forceAdaptiveThinking与目录档位映射后，真实SDK发包为output_config.effort=low、max_tokens=384000，7项能力测试通过。v3服务`zelos-app:complex-agents-fix-v3-20261123`已部署，补修镜像在已构建v1上追加经过编译测试的模块，模块摘要保存在`.Zelos-temp/complex-agents-fix-v2-image/`及`v3-image/`；真实复测和整图进行中。Docker/编译器曾因宿主内存不足失败，已恢复同一Docker数据盘；首次编译内存失败、第二次为释放测试资源中止均保留原记录；最终Pi回归由上方2026-11-24切片完成。

- **2026-11-23 XDTerminal整图耗时实测（完成）**：同一原件、全新隔离任务、关闭结果缓存，使用观察模式`deepseek-flash/default@3`、32K预算及4并发，总耗时1215.612秒（20分15.6秒）；上轮2并发诊断4195.98秒，本轮减少约71%。8排82行26边、行字段及排用途一致，硬校验与HTTP回读通过；JD短接端点侧别仍有差异。41个任务39成功/2次Schema失败后重试，48次模型请求、7次模型请求错误、工具0；宿主4次目录初始化重试也已计时。后续质量/Schema反馈与目录时序分别沿XDTerminal TD-17/18。见[记录](../../histories/desktop-pi-evolution.md#xdterminal-full-20261123)，证据在XDTerminal `.xdterminal-temp/zelos-full-20261123/`。

- **2026-11-23 观察节点执行约束（已部署，定点验收通过）**：用户授权直接修复Zelos。新增通用A2A `executionMode=observation`，复用Pi公开空工具配置、原生会话/重试/日志，由宿主校验与保存JSON。历史1QD medium节点421.820秒/26次请求→165.433秒/1次，13行字段一致；JD low节点290.426秒/22次→84.632秒/1次，工具均0。默认`deepseek-flash/default@3`显式输出预算32K，最终真实接续/取消及5项部署检查通过。服务镜像`zelos-app:observation-20261123`，工具镜像及三项目资源沿用。4项新模式、20项A2A、8项应用节点和独立交付通过；Pi大回归首次228/231，三项失败均已定点复验通过，通用会话摘要计量冲突沿技术债继续观察。见[交付](../../histories/desktop-pi-evolution.md#observation-node-20261123)；过程`.Zelos-temp/observation-node-20261123/`与XDTerminal同日目录。整图实测已由上方切片完成，剩余内容及节点反馈沿XDTerminal TD-17。

- **2026-11-22 XDTerminal 真实全流程验收（链路完成）**：用户授权替代此前后置。部署`zelos-app:service-20261122-verified`，工具镜像独立固定为原已验证版本以保留三项目资源；XDTerminal设置`deepseek-flash / default@2 / base@5`已保存并重启回读。真实全图82行26边、硬校验与HTTP成果回读通过，1小时等待上限后同批次接续，合计4195.98秒；54个远端任务、728次内部模型请求，5个连接失败任务保留。内容仍有71YD用途及JD短接侧别差异，沿XDTerminal TD-17处理；慢节点、工具范围与推理档位映射待定点优化。卷恢复、Windows解包、重试日志、工具打包修复及最终部署/三账号/恢复/取消均已验。见[交付记录](../../histories/desktop-pi-evolution.md#xdterminal-full-20261122)，过程`.Zelos-temp/xdterminal-full-20261122/`。

- 2026-11-20最新用户确认：独立后端由各项目提供业务服务与资源，在Zelos客户端执行时才加载对应服务的MCP。当前三个服务资源的 `mcp: []` 沿用；此前助手将服务端ReCAD/RePDF MCP绑定列为接入缺项的判断已被此决定替代。现行规则见[服务提供与MCP加载](../../design/xdterminal-service-deployment.md#服务提供与-mcp-加载)，继续沿CALL-01–03处理现有真实业务和页面待验事项。

- 2026-11-20 接续完成 CALL-02/03 的生产适配：XDTrace 已接入远端执行、持久恢复/取消/问题答复、Linux Python及CAD接收，`trace-cad@1`已发布；14项最终回归、实际CAD回读、HTTP/Pi/问题答复及同任务恢复通过。XDTag 已接入原生产分轮/检查点及远端收尾恢复，224项回归和真实HTTP/Pi生产检查点通过；`tag-vision@1`及正式连接设置revision17已保存。现行[运行入口](../../design/service-deployment-runbook.md#三项目服务连接)与[本轮证据](../../histories/desktop-pi-evolution.md#2026-11-20-xdtrace与xdtag生产接入)已同步。
- 当前约束与下一动作：XDTerminal真实全流程及观察节点已沿上方11月22—23日切片验收；XDTrace真实模型/完整图纸验收继续接续，正式服务保持人工暂停与原进程，后续启动加载私有连接。XDTag新增字段完整页面验收待续：生产构建通过，隔离Web启动被自动审批拒绝（blocked by policy），现有页面的地址/Token回读及正式Claude/shadow保持已验。2026-11-23跨项目状态核对确认：旧XDTrace Codex恢复API夹具已在MK01-K4补公司发布前提并复验通过，见[XDTrace最终记录](../../../../XDTrace/docs/histories/2026-11-22-mk01-architecture.md)及其`k4-recovery-api-recheck.log`。原图验收继续按各调用方实际剩余项接续。

- 最新切片（2026-11-19，用户明确“继续按计划接入搜索、Skill 和本地 stdio MCP，补齐 helper 资源登记与租约”）：三类入口已复用 PSEC/Job 和现有存储生命周期；helper固定版本导入受管缓存，按真实进程代次共享、恢复并回收。最终组合17项、源码三入口1项通过，旧消费者有效证据按版本复用；RePDF在策略重建后继续渲染原文档，正常关闭stdio后再确认Job退出修复目录锁遗留。首次MCP初始化取消夹具早于真实协议事件，已保持原总时限修正等待并通过完整MCP回归。[合同](../../design/sandbox.md#搜索skillstdio-mcp-与-helper-租约)、[证据](../../histories/evidence/2026-11-19-native-tools-leases.json)。

- 当前任务（2026-11-19 用户明确继续并追加 XDTag）：先在本机 Docker Desktop 部署最新工作区版本，完成 XDTerminal/XDTrace 双服务账号及新增 XDTag 账号验收，再按 XDTerminal → XDTrace → XDTag 接续 A2A 业务对接。使用独立 Compose 项目、端口及持久卷，过程文件统一在 `.Zelos-temp/service-deployment-20261119/`；现有 SDMS 与本机业务数据保持。目标与来源见[核心目标与优先级](../../design/xdterminal-service-deployment.md#核心目标与优先级)。
- 部署切片已验收：常驻 Compose 项目 `zelos-a2a`，地址 `http://127.0.0.1:3110`，接入修复后固定镜像 `zelos-app:service-20261119-24bd6371` / `sha256:adf3710c…bc177a`。三账号隔离、Token轮换与重启、完整加密备份/恢复沿前一部署版本通过；更新实例健康、隔离Shell和调用方Skill执行已补验。[本轮记录](../../histories/desktop-pi-evolution.md#2026-11-19-独立服务部署与三账号验收)。
- CALL-01 配置与运行环境完成：XDTerminal 固定Skill 64文件/683724字节，Linux镜像 `943f3b0ff63af753`；修复云端加载调用方运行包，HTTP→Pi→Docker实际组装/校验通过。实际连接已保存 `default` / `terminal-recognition@2` 并回读，三账号基础资源现为 `base@3`。用户已授权后续自行SDMS登录，凭据仍在受限用户目录。继续CALL-02远端执行器及CALL-03既有传输接入。
- 本轮基线：账号/模型/资源/A2A 27项、XDTerminal客户端与成果34项、最终Linux协议/业务2项通过。用户确认当前模型余额尚未处理，并要求继续其余接入工作；真实供应商最后返回 HTTP403 `INSUFFICIENT_BALANCE`，模型调用和真实图纸验收保留待办。日志位于各项目临时目录。

- 核心目标（2026-11-19 用户确认）：独立部署服务端，通过 A2A 为 XDTerminal、XDTrace 等项目提供执行服务。后续切片按服务接入、稳定执行和成果交付的价值排序；现行定位、桌面支撑关系及验收链路见[核心目标与优先级](../../design/xdterminal-service-deployment.md#核心目标与优先级)。下方各切片的已验证证据与待验事项继续沿原记录接续。

- 最新切片（2026-11-19，用户“下一步”）：SBX-03 已落地 Windows MXC/PSEC PowerShell 的文件/网络策略与实际探测，继续复用外层 Job、Pi operations、固定配置、合同回执和存储恢复。原生/设备组合17项、普通Shell兼容7项及对应清理通过；源码入口补验见[正式证据](../../histories/evidence/2026-11-19-windows-native-shell.json)。本机26200.9974实测目录外/junction/只读输入、宿主环境、网络/控制管道、子进程、取消及强杀恢复。Git Bash 命中上游MSYS命名对象问题，原生请求明确返回待适配状态。[现行合同](../../design/sandbox.md#windows-原生-shell-文件与网络策略)。

- 最新切片（2026-11-19继续）：SBX-01桌面/CLI合同v1已接入认证派发、执行前校验、持久回执、配置版本与重连核对；能力报告实际探测Windows Job API，服务端复用Broker v2角色/挂载适配及健康/配置投影。消费者45项、最终合同11项、服务协议2项、完整Pi设备17项和真实HTTP/独立设置页1项通过。首次设备末项夹具缺少新合同、首次界面登录导航时序均已修正复验；旧失败完整保留。[合同](../../design/sandbox.md#统一执行合同与能力报告)、[源码与证据](../../histories/evidence/2026-11-19-execution-contract.json)。

- 2026-11-19 用户指定从“磁盘治理验收收尾、现有功能沿用；沙箱演进逐项核实”接续。本轮关闭设备综合回归、完成 DISK-07 本机验收与 DISK-08 本机组合，逐项核实 SBX 现有基础及剩余工作；继续使用本机小型夹具、复用有效证据并保留工作区。
- 最新验证：累计指标、设备容量/结构化回执与只读CLI沿用11月13日实现，磁盘24项、设备完整17项、生命周期/并发35项、沙箱协议/权限29项、真实源码Electron1项均通过，四轮旧清理检查均通过。发现工作台JavaScript受父项目ESM配置影响，固定为CommonJS `.cjs`后同一副作用/回执恢复链通过。编译及`verify:pi`通过；峰值62.32MiB，受控run均回收。[分阶段证据](../../histories/evidence/2026-11-19-disk-sandbox-audit.json)、[存储合同](../../design/storage-layout.md#累计指标与执行设备容量)、[沙箱核对矩阵](../../design/sandbox.md#2026-11-19-能力核对与接续)。基线`dad5e5f`加保留工作区，安装器/容器和全量Pi沿对应变更安排。
- 下一动作：沿SBX-03处理插件其余原生入口、ConPTY/常驻预览，沿SBX-04补完整保护对象、授权作用域/有效期及网络恢复。helper网络分发描述符随交付任务，Git Bash跟随MXC/MSYS兼容条件复测。SBX-02生产隔离在目标Linux环境验收；真实双卷、硬配额、第二主机与Pi首次溢出writer接口沿专项条件。普通设置弹窗520px裁切单列技术债。

- 最新切片（2026-11-13，用户确认继续）：完成同源容量判断、卷告警/恢复差额、账号API/CLI与桌面展示，以及服务端queued任务的持久容量等待、10秒复查和32候选批次上限。真实HTTP双账号、CLI、源码Electron刷新/恢复/520px布局及小型写入→拒绝→回收→再准入闭环通过；最后24项专项及清理1项通过（31.81秒），桌面1项及清理通过（28.14秒）。原任务协调/真实Pi及管理恢复用例通过；首次既有junction夹具EBUSY已定向复验，初次失败保留。`verify:pi`发现并补齐执行镜像依赖清单，现已通过；未构建安装器/容器。基线`dad5e5f`加本轮工作区，原`.codex/`保留。[合同](../../design/storage-layout.md#容量状态恢复条件与排队准入)、[分阶段证据](../../histories/evidence/2026-11-13-storage-pressure-queue.json)。
- 11月13日当轮待办已由顶部11月19日验收承接；服务端排队、设备准入与运行中副作用各沿对应合同。真实双卷、Linux硬配额及部署专项沿原待验清单。

- 图形捕获修复已验收（2026-11-11，用户要求短测后提交push）：实现4d113e0及显示启动补充a807e3e已推送；捕获就绪重试、取消/关闭/截止、原生窗口身份与显示诊断已验证。旧实现2项失败；本机21项通过（70.92秒），真实Electron原生UnknownVizError恢复成功；[Linux图形短测12项](https://github.com/Hopesy/Zelos/actions/runs/43007340598)全过（32.15秒），[双平台打包2/2](https://github.com/Hopesy/Zelos/actions/runs/43007338704)通过。按用户短测范围完成验收；推送自动触发的[全量业务CI](https://github.com/Hopesy/Zelos/actions/runs/43007338679)在收尾时继续运行，后续接续先核对其最终状态。[正式证据](../../histories/evidence/2026-11-11-graphics-capture-recovery.json)及同一history保留首次Linux启动失败和修复过程。

- CI修复已验收（2026-11-11）：实现6e745dd的[业务CI](https://github.com/Hopesy/Zelos/actions/runs/42997385101)6/6成功：桌面101、Web203、服务端1386通过/67条件跳过，Python50项通过。第3分片首次两项图形捕获失败，同一提交仅重跑该分片后334项通过；首次失败和attempt2均留证。3445516的[双平台打包](https://github.com/Hopesy/Zelos/actions/runs/42990409921)2/2成功，后续浏览器回收、夹具与文档变更沿用未受影响的打包证据。已关闭本轮CI修复项，后续开发按下方原TODO继续；原生目录回收、13份执行器夹具及固定资源字节合同均已验证。[正式证据](../../histories/evidence/2026-11-11-github-ci-repair.json)、[完整记录](../../histories/desktop-pi-evolution.md#2026-11-11-github-ci-修复)。
- 最新接续（2026-11-11，用户“做整个 AgentHome 跨卷迁移、外部协调账本迁移和回收细目展示，测试不要耗时太久，完成后接着往下推进”）：整根/外部协调复制、共享账本冻结与恢复、Windows ACL/备用流、账号回收细目已实现并实测；随后补齐外部共享账本下整根迁移、原子冻结竞态和小文件显示。最终迁移10项及清理1项通过（26.91秒），协调/回收/实际CLI补验4项及清理1项通过（8.10秒），消费者33项及清理1项通过（47.36秒）；真实Electron刷新、回收记录展开、520px布局通过。[合同](../../design/storage-layout.md#整个-agenthome-迁移与桌面状态)、[分阶段证据](../../histories/evidence/2026-11-11-home-copy-coordinator-recovery.json)。
- 最新接续（2026-11-11，用户“按原 TODO 做整个 AgentHome 迁移和桌面状态展示，测试不要耗时太久，完成后接着往下推进”）：v3内置SQLite/协调账本的整根同卷迁移、启动保护、路径重绑定与强杀恢复已验；真实源码Electron展示账号状态、刷新和520px布局，通过退出→迁移→重新打开。继续补齐远程模式桌面归属、环境配置与能力准备路径。最终13项及清理1项通过（21.72秒），迁移/旧入口19项及清理1项通过（10.34秒）；[合同](../../design/storage-layout.md#整个-agenthome-迁移与桌面状态)、[分阶段证据](../../histories/evidence/2026-11-11-agent-home-desktop-storage.json)。
- 最新接续（2026-11-11，用户“按原 TODO 做持久对象任务引用、失效根移除及跨卷迁移，测试不要耗时太久，完成后接着往下推进”）：已完成不可变文件版本的任务引用、历史补录/备份恢复、失效根登记移除及受管根校验复制/中断恢复；随后推进认证账号状态API与文件引用计数。最终组合24项及清理1项通过（23.36秒），交付与恢复补验10项及清理1项通过（12.36秒）。Windows单C盘以`--copy`实测完整协议，真实双卷与NTFS元数据专项保留待验。[合同](../../design/storage-layout.md#持久对象任务引用与跨卷复制)、[分阶段证据](../../histories/evidence/2026-11-11-persistent-object-root-copy.json)。
- 最新接续（2026-11-11，用户“按原 TODO 做旧布局账号索引和受管目录迁移，测试不要耗时太久，完成后接着往下推进”）：local/旧布局账号归属索引、历史whole-home用量重绑定、同卷受管根搬迁和资源根合并已实现并实测；随后补齐宿主管理状态中的归属来源与待恢复迁移。真实强杀恢复、替换路径保护、依赖/引用/GC、accounts/local HTTP上传与逻辑恢复通过。组合27项及清理1项通过（26.94秒）；最终父根路径修正补验15项及清理1项通过（8.60秒），复用未受影响阶段证据。[合同](../../design/storage-layout.md#旧布局账号归属与目录迁移)、[分阶段证据](../../histories/evidence/2026-11-11-account-index-root-migration.json)。
- 最新接续（2026-11-11，用户“继续继续”）：已完成桌面更新暂存预算、取消/准备失败回收、跨Electron退出助手交接与终态恢复；Windows Skill/MCP能力依赖租约细化到随机Job代次，停止失败保留、强杀后跨协调目录恢复与共享闭包GC已验。并行补验发现共享scope登记使旧消费者误停，独立复现后修复为检查前刷新计量。最终核心26项及清理1项通过（25.87秒）；生产进程补验结果及分阶段范围见[紧凑证据](../../histories/evidence/2026-11-11-update-resource-lifetimes.json)。
- 本轮接续（2026-11-11，用户“按原 TODO 做插件附件和企业模型临时目录治理，测试不要耗时太久，完成后接着往下推进”）：Windows插件双向附件和企业模型TEMP/HOME预算、Job强杀恢复及中断附件预留结算已完成；随后完成codemode输出接管/恢复预算和数字化核验目录复用。最终17项及清理1项通过，共23.62秒；结算/消费者27项及清理1项通过，上一阶段37项及清理1项通过。[分阶段证据与源码指纹](../../histories/evidence/2026-11-11-plugin-temporary-budgets.json)。
- 本轮接续（2026-11-10，用户“先把浏览器强杀后的遗留下载恢复和完整浏览器资料预算做完……测试不要耗时太久”）：先完成浏览器进程退出证明、孤儿下载恢复及完整资料预算；使用小型真实Electron夹具集中覆盖强杀、超额、共享资料与重启保留，复用未受影响的验证证据，再沿本表TODO顺序推进。
- 持续目标（2026-11-10再次接续）：用户要求“继续，一次性完成磁盘治理和沙箱演进计划，但是不要耗时特别久”；完整范围继续为[DISK-01–08 → SBX-01–05](#磁盘治理与沙箱演进实施顺序)。磁盘预算与自动回收排在首位，优先复用固定Pi公开能力，按受影响范围组合验证并复用有效证据，避免反复重跑未受影响套件。暂停期间的本机测试账号更新已完成。
- 当前切片：整根校验复制、外部共享协调账本迁移、账号回收细目及真实桌面已验。基线`753f627814222ace583dadea0f9765d26e310637`加工作区变更，本轮开始保留236项脏路径；固定Pi公开管线保持。
- 最新验证（2026-11-11）：完整Pi首轮231项中227通过、3失败、1项打包fd/rg依赖跳过，耗时891.73秒；三处失败分别由后续Pi端到端、虚拟模型维护及参数准备定向复验关闭。实际企业IAM/Vertex/代理/取消、缓存WebSocket隔离、40MiB双向附件、空闲增长及强杀恢复均有分阶段证据；最终工作区补验17项、结算轮27项均通过。每轮128MiB/25000条目，最高采样43567864字节，受控run均回收。后续沿受影响用例验证，复用完整回归已通过部分。
- 最新验证（2026-11-10）：最终浏览器专项10项及清理1项通过（专项21.30秒）；桌面浏览器11项通过，真实HTTP→Pi→桌面worker→Electron/Vue链路1项及清理1项通过。跨阶段累计覆盖65个不同用例；初次组合发现的扫描重命名、并发关闭控制页竞争和两项夹具问题已修正并针对复验。各run均回收，最高采样73821611字节。[分阶段范围与源码指纹](../../histories/evidence/2026-11-10-browser-profile-recovery.json)。完整Pi230通过、1依赖跳过沿[原版本证据](../../histories/evidence/2026-11-10-external-process-budgets.json)保留；本轮Pi核心保持。
- 约束：源码、本机进程、独立小型夹具；测试过程文件/脚本统一`.Zelos-temp/`，当前受控入口使用短路径`st-*`以保留Windows原生路径回归；每轮预算128MiB/25000条目，结束及时回收。原图识别、安装器、容器与发布按对应任务安排。长期合同见[存储设计](../../design/storage-layout.md)和[参考吸收](../../design/sandbox.md#磁盘优先与参考设计吸收)。
- 接续状态由顶部2026-11-19核对承接。真实双卷、特殊NTFS组合、外部PostgreSQL/独立DATA_DIR及外部根协同移动继续按迁移TODO；Pi首次文本/图片公开接口、安装/回退GUI与Linux硬配额保持原项。
- 既有证据：[库存与预算](../../histories/evidence/2026-11-08-storage-inventory-budget.json)、[预留](../../histories/evidence/2026-11-08-storage-reservations.json)、[资源/GC](../../histories/evidence/2026-11-08-storage-resources-gc.json)、[能力消费者](../../histories/evidence/2026-11-08-storage-capability-lifecycle.json)、[自动维护](../../histories/evidence/2026-11-08-storage-automatic-maintenance.json)。历史回归数字分别保留对应版本范围，交付归并[同一history](../../histories/desktop-pi-evolution.md)。
- 本轮复制/回收切片清理例外：自动审批以`blocked by policy`拒绝删除`.Zelos-temp/transfer-ui/`下`jiti`、`tsx-zhouh`、`vite-cache`三处缓存；保留原目录并停止删除尝试，独立测试home及匹配进程已回收，大小沿本轮证据。
- 整根/桌面切片清理例外：自动审批以`blocked by policy`拒绝删除`.Zelos-temp/home-ui/vite-cache`。该缓存原样保留，停止删除尝试；测试home和匹配进程已回收，清单沿本轮证据保存。
- 清理例外：自动审批以`blocked by policy`拒绝删除`storage-milestone/record.mjs`（3890字节）、`storage-gc`、`storage-resources`、`storage-governance`父目录，以及失去句柄后遗留的`storage-governance/run-qgcklj`（0文件/0字节）；这些目标保留，未换方式重试。后续自建run目录由测试入口回收。
- 检查点切片清理例外：自动审批以`blocked by policy`拒绝删除`.Zelos-temp/storage-checkpoint-output-full.log`、`storage-checkpoint-output-final-focused.log`、`storage-checkpoint-output-final-full.log`及`record-storage-checkpoint-output.mjs`，共64344字节；四文件均在`.Zelos-temp/`下保留，未换方式重试。逐文件大小见[清理记录](../../histories/evidence/2026-11-09-storage-checkpoint-output.json)。
- 插件TEMP切片清理例外（2026-11-11）：自动审批以`blocked by policy`拒绝删除本轮`.Zelos-temp/.zelos-storage-control`、15份`plugin-temp-*.log`及`record-plugin-temporary.py`。该账本仅登记本轮6个已回收测试root，5个普通预留PID均已退出；目标原样保留，停止删除尝试。清单、大小及拒绝记录见[本轮证据](../../histories/evidence/2026-11-11-plugin-temporary-budgets.json)。

- 2026-11-07业务清理交接：实现已提交并推送 `9988697`，清理交接与紧凑评分基线已保存；用户清理测试产物后开启新的业务复测任务。原图业务恢复从[桌面计划清理后TODO](desktop-continuity.md#清理后-todo新任务按序接续)进入；ACC-02剩余短接/外线/电缆质量及从零复测继续待验。原始日志路径按历史证据理解，清理后使用原件和新隔离数据重新取证。

- 2026-11-06当前入口统一沿[桌面计划](desktop-continuity.md#接续摘要)：Windows新MCP/Hook/view_image安装及Linux独立容器已按各自版本实测；两原图质量与工具空转恢复继续推进。当前按普通任务执行，旧goal暂停及旧磁盘容量为历史现场。最新完整Pi230项零失败，空转恢复候选待安装复测；本表ACC-02/DOC-06沿桌面计划更新验收结论。

- 2026-11-05 D0 数字化插件已复用固定ReCAD/RePDF公开引擎，本机22项及独立能力包离线导入/共享缓存/完整PDF/重启通过；XDTerminal新资源已同步为58文件、摘要 `2ee8698d…0aa9f8fc`。实际安装/容器、首次环境与原图质量继续接续，旧数字化源目录删除被自动审批阻止。详细事实及后续统一在[桌面计划](desktop-continuity.md#接续摘要)，证据 `logs/d0-digitize-verification-20261105.json`。

- 2026-11-05 D0 接续完成旧默认核验/CAD bridge 退出和可选独立 HTTP MCP Compose；修复标准交付来源 document 字段与 CLI ServiceResources 注册遗漏。Pi226/226、真实HTTP双包、交付/CLI与发布回归通过；本切片详细版本、失败与复跑及后续数字化/安装/容器/原图验收集中于[桌面计划](desktop-continuity.md#接续摘要)，证据 `logs/d0-verifier-verification-20261105.json`。

- 最新交付要求（2026-11-05）：用户明确打包、容器随新资源与旧资源退出同步实施。D0/DOC-06 与 R1/R3 联动更新依赖/锁文件、能力目录、安装器、服务/执行镜像、独立新文档服务镜像及部署/升级流程；固定新 npm 依赖、文档启动适配及能力包依赖闭包已改，静态 schema 改为 Pi tools/list 动态发现并通过场景调用验证。旧桥接、业务资源及最终产物实测继续实施。合同见[打包设计](../../design/packaging.md#新文档资源迁移的交付合同2026-11-05)。
- 最新基线确认（2026-11-05）：用户明确场景 Skill/MCP/提示词/任务统一对齐 XDTerminal，使用新 ReCAD/RePDF MCP 并移除旧 CAD/PDF MCP 与重复处理入口，随后固定新基线完成遗留项。具体执行与退出清单集中在[桌面计划 D0](desktop-continuity.md#进度与剩余工作)，此处 DOC-06/ACC-02 沿用其结果；此前 mcp=[] 实测保留历史版本范围。
- 最新顺序（2026-11-05，替代上一轮发布后直接迁移安排）：XDTerminal 最新业务资源作为权威来源，先核对并对齐桌面测试配置，接续旧 ACC-02 质量修复/复测，再优先替换 XDTerminal；XDTrace 后续。审计确认核心共用、资源仍有差异，具体见[桌面一致性合同](../../design/xdterminal-service-deployment.md#桌面验证与-xdterminal-的一致性)与[桌面计划](desktop-continuity.md)。
- 当前现场更新：第十一轮临时运行目录已缺失，最后 report 无 finished，主/智能 running、保护 completed 属 09:15:19 快照；保留 logs 并整理现有成果后安排新数据复测。原 goal 保持 paused。此前“核对原数据库”接续以此现场更新为准。
- 端口调整已实现并验证：独立 ReCAD/RePDF REST 默认 18771/18772、HTTP MCP 18773/18774；XDTerminal 启动、客户端和部署默认已同步。双类型检查、12 次真实进程默认/CLI/env 覆盖、MCP 3 项、XD 配置 8 项通过，1 项启动回滚按原测试开关跳过；测试进程/目录已回收。npm 0.1.0 保留原已发布默认，本次源码端口更新待后续补丁发布；现有包可显式 --port 使用新端口。

- 目标与约束：按顺序完善独立服务接入；XDTerminal/XDTrace专用账号和Token，分别配置模型及调用方资源，沿HTTP传输。源码、本机进程、独立测试数据；固定Pi公开能力优先。SVC-01–05、INT-02本机闭环完成，当前接续ACC-02原图质量；桌面、SDMS实操与OPS沿下表。
- 最新用户约束（2026-11-05）：XDTerminal、XDTrace 各自已有 PDF/DWG 能力，服务接入复用调用方的解析/转换、资产、Skill 和按需提供的 MCP/环境入口。Zelos 负责通用 Agent 执行与资源接入；后续 INT/ACC/OPS 按调用方已有能力验收，桌面 PDF/CAD 插件归独立桌面需求。现行合同见 [能力归属](../../design/xdterminal-service-deployment.md#xdterminal--xdtrace-的-pdfdwg-能力归属)。
- 独立包切片已交付：统一代码/REST/MCP入口、双传输/双后端、Python准备、开源源码与npm分发完成。当前实施桌面 D0 资源对齐，接续 ACC-02 复测，再优先完成 DOC-06 的 XDTerminal 迁移；保留原模块逐项核验。用户已清除旧原生 goal，按普通任务继续。
- 当前切片（2026-11-05）：标准脚本接入已修复并验证。新增调用方Skill的run.mjs长路径启动器与prepare_project_input.py分包校验/整理；crop CLI开放strip-tile-size并接受已发布的layout 1.1，合并invalid返回非零退出码，像素佐证复用Pillow。A2A流程统一为观察→端子初合并→拓扑→最终合并→项目预检；Zelos/Pi源码、后端及依赖指纹保持。第十一轮drawings-pipeline已于本机08:43:36启动，session77772，主任务c9622c1f-ff82-489a-b9b7-2606e5a4befa；运行版本冻结，人工介入0。
- 当前运行接续（2026-11-05状态核对）：goal为paused，原session77772已返回Unknown process id，Windows进程查询也未发现drawings.mjs/drawings-pipeline验收进程。最后report观察时间为本机09:15:19：主任务c9622c1f-ff82-489a-b9b7-2606e5a4befa与智能9acf0b34-9e71-42a9-8a05-d432ab3f5736记录为running，保护70b740f5-092a-4632-ba14-faeff0605da7为completed；XD两页processing，finished与最终通过结论尚缺。此为最后快照，实际持久任务/attempt状态待查。两子已成功运行prepare_project_input（event1666/908），标准crop/merge仍待回执。本轮已确认该临时根目录缺失，接续改为核对 logs 保留的会话/成果与运行指纹，并以新隔离数据复测。最后报告磁盘剩余约4.81GiB。智能曾尝试创建C:/xdw联接并报错，收尾先核对实际链接及归属。
- 最新真实验收：第十轮drawings-dispatch于2026-11-05本机07:27:46–07:55:56完成，1689740ms，session37973退出0。主任务c0371f75-67ea-476b-ac60-61281315882c及两子均completed/full，5个attempt均finished；XD两页succeeded，Excel实际下载回读通过，interventions=[]。智能子任务沿原任务自主修订一次；主任务经Pi agent_before_settle触发一次completion_review后完成。final-review.json、terminal-state.json和excel-readback.json保存证据。
- 原图质量：保护244/244编号、38/40短接组/117个成员；4XD的17–19与20–21被合并。智能8个strip_name均拼入独立purpose，原严格身份评分0/226保留；按独立原图“代号+用途”对应后211/226编号、21/30组/50个成员，设备23/23、外线11/11、功能11/11。其余缺项含-X0(AC)的叉形标记混入编号、-X41重复13、-X61重复25及后续行错位。诊断单列intelligent-identity-diagnosis.json与intelligent-current-fields.json，原成果保持。
- 电缆质量：保护16/17出口、带位置标签8/13；智能16条电缆，编号15/18、编号+粗区域8/18、编号+自身出口线带1/18、去向2/18。独立18出口参考已查看原图与叠加图，横向±14原像素、沿线覆盖裁图；去向仅NFKC/空白/前导“至”规范化。第七/八轮线带1/18、1/18，去向7/18、5/18。模型建立参考，人工确认、精确箭头尖端、芯线和全图误检继续待验。
- 已修复：XD共用export_results.validate_result_semantics检查同排重复非空端子号，保留NFKC后的文字身份和各行原值；每个重复字段须有自身开放复核及相应状态。跨排同号、前导零和字母后缀按各自身份保留。补齐排代号与用途分列、叉标与编号分别取证。第十轮原稿回放检出4个重复字段，6份历次稿保持字节不变，identity-replay.json留证。
- 已验证版本：Zelos cb97e58、XD e1fe3b5加既有修改；Pi1.4.0/pi-code1.5.2。第十轮workspace-dispatch-live/finished全部运行指纹一致。运行结束后才修XD校验，Python76/76、交付/Skill/Pi19/19及增强独立包1/1通过（1项与19项重叠），identity-report.json；新Skill456435字节、checksum075d1bd62c9e5aaabdebe6a263911cfa927f5f634aab12687afd49c8c876c7aa，最终指纹workspace-identity-verified.json。Zelos运行代码保持，先前verify:pi、Pi221项、派发9项与生命周期26项继续保留版本范围。
- 开销与脚本：296次模型请求、172次本机命令；主/智能/保护缓存95.65%/97.07%/96.86%，平均首内容1.67/3.65/3.59秒，原生压缩0。Skill目录349、子任务末次Skill内容1766 Token为SDK估算，价格未配置。两子实际运行project_delivery组装/预检；merge_and_validate未见执行回执。Windows长路径、复制脚本路径与自建生成器仍有重复纠错，后续优先复用现有坐标合并能力。
- 下一动作：goal保持paused；先按 workspace-pipeline-live.json 整理第十一轮保留报告与成果，原临时目录已缺失；对齐桌面有效资源与任务合同后另建隔离数据复测。保持470编号、70组短接和35出口分母；检查新重复号门槛及标准crop/merge实际调用，复查-X41区域尾部、编号/短接和电缆坐标。当前本机Python136通过、1个旧本地样本缺失跳过，项目/恢复17通过、最终发布包/Pi3通过（重叠1）、HTTP合同v1–v4共4通过；新Skill471212字节，checksum b50996e36a17bc0388ca984c00605f3ec88ec7ae2b14d50ff6b35dcff8993b0d。真实保留输入21区域、25端子切片和23连接视图逐像素对照通过；这项为原图裁图诊断，新模型识别结果待复测。详见pipeline-report.json与[标准脚本接入修复](../../histories/desktop-pi-evolution.md#2026-11-05-acc-02-标准脚本接入修复)。随后接续调用方标准工具流程、芯线、四路排队/恢复及SDMS。
- 留证与磁盘：第十轮118次view_image及2次原生read、44份任务脚本、42份外部工作文件、90份必要输入、原生会话gzip已保存。更早8轮事件净回收1719100834字节，本轮6份事件379287358字节压缩为77723935字节后净回收301563423字节，均回解及SHA256复核；诊断工具支持同名gz。ALovrt递归清理被自动审批blocked by policy拒绝，838文件419087243字节保留，禁止换方式重试；C:/zdt/ae9b的10682722字节保留用于生成器诊断，旧受限目录同样保留。当前C盘约6.4GiB。未构建安装器/镜像，未提交/push。

<a id="unified-agent-work"></a>
## 统一 Agent 执行与多 Agent 调度实施顺序

依据 2026-12-16 用户确认的[统一配置](../../design/agent-architecture.md#unified-agent-limits)、[五个实测问题](../../histories/desktop-pi-evolution.md#multi-agent-audit-20261216)和 [XDTrace agy 基准](../../histories/desktop-pi-evolution.md#xdtrace-agy-20261216)。保留 Pi 1.10.0 会话与工具链。工作区已有 ACP、CLI、存储和联调记录，定点合并。

| 顺序 | 工作与兼容策略 | 完成判据 |
|---|---|---|
| UA-01 已完成 · 统一配置 | 沿用数据目录的 `agent-limits.json`，区分实例工作槽、每个主任务累计创建数与深度。全体调用系统共享同一策略。兼容旧文件的全局值，模型和资源绑定独立保留。 | 0 关闭创建工具且宿主拒绝新建，独立请求并行。16、20 生效，跨批派发累计，重放、原位恢复及启动替换正确计数。热更新、坏配置、缩容及移除有回归。 |
| UA-02 已完成 · 通用任务入口 | 普通请求按需开放委派与通信，兼容旧 `single/project` 请求及原始任务身份。模型观察仍按无工具入口执行。来源登记、原件约束与交付校验按业务合同启用。修复 MA-02。 | 省略模式、旧模式、隔离工作区和绑定工作区均可协作。问题查询、订阅、列表与答复按实际父子关系一致，观察节点维持原行为。 |
| UA-03 已完成 · 单一队列 | 同步工具沿用等待数组接口，移除自行执行子任务的工作池，统一经队列选择、存储准入、并发和停止检查。保留顺序委派、共享目录互斥、隔离目录并行与协调能力。修复 MA-05。 | 单槽父任务等待时子任务能推进，四槽并行第五项接续，队列取消和重启保留已有回执。主、子及独立工作遵守共享工作槽上限。 |
| UA-04 已完成 · 生命周期与配置 | 统一对外终态时的派发关闭、子任务停止、待答问题清理和资源释放。启动替换前保留原绑定，事务内迁移。修复 MA-01、MA-04。 | 模型截断后无悬挂子任务，同工作空间新任务可启动。替换后两类绑定及版本一致，失败回滚，旧调用重放指向新任务。 |
| UA-05 已完成 · 成果发布 | 自动发布能消除的阻塞在发布期间保持处理中，成功及失败统一落定，保留人工复核和原成果证据。修复 MA-03。 | 订阅、GetTask、ListTasks 在发布期间一致。自动发布成功只收到一次成功终态，发布失败保留错误与可恢复记录。 |
| UA-06 本机通过 · 联合验收 | 运行定向回归、原审核隔离探针、Pi 边界和完整 Pi 套件。用本地模型与独立数据验证并发、问答、取消、恢复和主子用量。更新设计、配置示例与历史证据。 | 区分已测运行时与待接入业务。后续按 agy 同一份 17 页屏柜复测模型耗时、用量、质量、交付与 8 路识别和复核重叠；真实接入沿 XDTrace 计划安排。 |

## 磁盘治理与沙箱演进实施顺序

2026-11-08 用户确认方向并调整优先级。本节承载唯一实施清单；长期合同见[沙箱设计](../../design/sandbox.md#磁盘优先与参考设计吸收)，已交付记录进入[同一 history](../../histories/desktop-pi-evolution.md)。桌面 D2/D8 的共享缓存回收、平台 S1 的孤立对象治理和 OPS-01/02 的磁盘配额通过本节衔接。

### 顺序、范围与阶段门槛

| 顺序 | ID | 状态 | 交付与完成门槛 |
| --- | --- | --- | --- |
| 1 / P0 | DISK-01–02 | 本机库存、分层预算及恢复阈值已验；平台/额外根专项保留 | 明确全部受管目录、数据类别、现有清理能力；形成可验证的预算/保留配置和迁移规则 |
| 2 / P0 | DISK-03–06 | 主要Windows生产链路已验；公开接口及平台项见各节 | 落地并发空间预留、运行中监测、资源租约、在线回收和共享缓存生命周期 |
| 3 / P0 | DISK-07–08 | 2026-11-19本机验收收尾完成；平台专项单列 | 提供可查询的状态与紧凑回收报告，完成小体积真实进程、取消/重启及回收后的空间核验 |
| 4 / P1 | SBX-01 | 本机合同v1及服务能力报告已实现并验收；系统后端沿SBX-03 | 统一权限合同，直接复用第一阶段的预算、租约和回执 |
| 5 / P1 | SBX-02 | 路径矩阵及本机Broker协议已核实；生产隔离待验 | 核对服务端每类工具的执行路径、输入/输出范围、进程回收和生产隔离验收 |
| 6 / P1 | SBX-03 | Windows Job进程归属已验，文件/网络系统策略待实现 | 桌面原生进程沙箱，Windows 优先；能力探测、文件/网络与进程树真实验收 |
| 7 / P2 | SBX-04–05 | 既有会话授权/网络通道及本机集成已验；作用域/有效期与新增后端集成待补 | 分级授权、撤销/到期、网络暂停恢复，以及桌面/CLI/服务端集成验收 |

先完成当前主机可执行的 DISK 阶段再进入 SBX。Linux 文件系统硬配额、rootless/gVisor 与跨主机验证在对应部署环境执行，保留独立待验标记和准入条件；本机预算与回收结论注明所测保障层。文档完成仅关闭规划项，实现和真实验收分别记录。

### 现有能力基线

- `apps/server/src/storage-cleanup.mjs`：已有 `dryRun`、独占锁、删除前复核；当前仅作用于本地 v3 SQLite，最后连接退出后按 24 小时间隔检查。三个预览缓存区域各 1024 MiB/7 天、日志 128 MiB/30 天，最近 24 小时内容保留。原生会话、工具安装、插件、对象和备份走持久保留规则。
- `apps/server/src/plugin-cleanup.ts`：已有持久设备清理队列、离线设备重试和错误记录，可作为资源卸载回收入口。
- `apps/server/src/workspaces.ts`：已有空闲 30 分钟执行容器回收；命令期间每 2 秒执行 `/work` 的 `du` 巡检，512 MiB 为现有固定门槛。容器回收与持久目录删除分别处理。
- `apps/server/src/sandbox-broker.mjs`、`managed-broker.mjs`：已有容量预留、tmpfs/单文件等局部限制、断线/取消清理确认及回收失败状态。后续在这些入口统一账目与预算。
- `apps/server/src/executor/runtime-storage.mjs`：本机运行数据按项目映射至执行器状态根；`native-runtime.mjs`、`capability-artifacts.mjs` 管理按需运行时/能力资源。先核对引用，再引入缓存淘汰。

### DISK-01 只读库存与数据分类

本机切片（2026-11-08）已交付：`storage-inventory.mjs`、CLI只读入口与分类/完整性/卷测量；AgentHome、release、logs与旧暂存根实测见[证据](../../histories/evidence/2026-11-08-storage-inventory-budget.json)。本机已发现根完成盘点，跨设备/额外根登记、数据引用与租约仍按后续清单核对。分类归属是目录线索，预估回收量来自现有清理器。

- [ ] 沿现有存储 inspect 能力，枚举本地 AgentHome、执行器 state、服务端数据根、工作区、能力下载/解包/运行时、插件副本、浏览器下载与配置、观察图片、日志、备份及开发产物。
- [ ] 每个根登记执行设备、卷/文件系统、真实路径、归属账号/工作区/任务、数据类别、逻辑字节、可获得的物理占用、文件数、更新时间、引用与租约来源、扫描完整性及错误。
- [ ] 区分项目外部原件、正式成果、活动恢复数据、终态中间产物、可再生缓存和归属待核目录；确认现有旧目录映射和用户清理后的现场。
- [x] 大目录采用有界、限时扫描，返回 `partial/error/missing` 及停止原因；预算另判断测量过期。链接、junction与硬链接计量注明语义，目录变化可见；Windows夹具与真实CLI通过，其他平台专项随对应环境验证。
- [x] 核对现有 `storage:inspect`、`storage:gc --dry-run` 的实际输出与扩展位置，形成首次库存基线及预计可回收量。2026-11-08本机3.31GiB、release约170MiB，现有规则候选约0.99MiB日志；实际删除量为0。

入口：`storage-layout.cjs`、`apps/server/src/cli/storage.ts`、`storage-cleanup.mjs`、`executor/runtime-storage.mjs`、`capability-artifacts.mjs`。验收：小型独立目录的字节/数量与手工清单一致；链接外的哨兵文件保持；扫描异常可见；只读库存前后文件摘要一致。

### DISK-02 分层预算与保留策略

首切片已实现并验收：`storage.budget` 的版本、部分字段默认继承、严格配置校验、卷余量/实例总量评估及滞回；默认安全余量/预警/恢复为2/4/6GiB。工作区/任务默认512MiB，账号/实例/文件数默认null。后续已接入协调账本、统一保留解析及常驻工作区监测；独立库存报告继续标记评估层，具体字段见[现行存储合同](../../design/storage-layout.md#有界库存与预算评估)。下列完整分层策略仍按原完成门槛继续。

第二切片：账号覆盖、各层文件数、共享键峰值计算、分类保留与旧cleanup统一解析已实现；资源写入已进入真实预留。常驻工作区原512MiB门槛已迁入统一配置；完整平台探测与其余数据类别生产接入仍按下方完成门槛验收，详见[协调账本合同](../../design/storage-layout.md#分层策略与宿主协调账本)。

- [ ] 设计卷级安全余量、实例级受管总量、账号/工作区/任务预算、缓存分类上限、日志/观察文件上限和文件数预算；共享物理资源计费一次，按使用关系归属。
- [ ] 设置预警、停止新增写入、恢复准入的分离阈值与滞回，预留数据库/WAL、原生会话检查点、回执及清理记录的应急空间。
- [ ] 下载预算同时计算压缩包、展开量、原版本及原子替换暂存；转换与导出计算中间图像/JSON/ZIP及最终副本；未知长度写入使用可追加的分块额度。
- [x] 定义数据类别的保留策略：活动租约、成果/检查点引用优先；终态中间文件、失败现场、日志与历史按配置保留；用户原件、外部工程和已发布成果按持久数据流程处理。纯候选判定与旧cleanup兼容已验，真实租约/在线删除在DISK-04–05接入。
- [x] 统一已有 `storage.cleanup` 参数和 512 MiB 工作区门槛的兼容/迁移，记录配置来源、生效值与保障层。2026-11-09常驻执行沿统一预算默认值与账号覆盖，旧命令期du退出；准入/采样保障层及真实部署验收范围见[合同](../../design/storage-layout.md#常驻执行环境的预算生命周期)。
- [ ] 为平台硬配额单列能力矩阵：Linux 挂载目录/文件系统的字节与 inode 配额，桌面普通目录的预算巡检，tmpfs/单文件限制；报告实际能力并定义严格部署模式的启动要求。

验收：配置校验覆盖非法值、继承、迁移、共享卷多根计量；小阈值触发/恢复行为确定；库存部分失败时采用保守准入并返回原因。策略字段及默认值在实现时写回现行存储合同。

### DISK-03 并发空间预留与在途控制

协调元数据有界保留已接入：schema 7、30天预留回执及增量计量投影，活动/超额待对账记录保留；租约历史4096、资源墓碑2000及注册根/区域/scope上限。源码、容量准入和迁移验证见[当前证据](../../histories/evidence/2026-11-08-storage-history-retention.json)。业务文件新增进展见[当前证据](../../histories/evidence/2026-11-08-storage-business-writes.json)和[文件发布合同](../../design/storage-layout.md#业务文件发布与账号准入)。其余执行写入及迁移根重绑定继续下列完整TODO。

已接入资源下载/导入/展开：宿主SQLite事务、同卷多实例预留、重复操作/结算、分块追加、每秒卷监测、失败清理后释放与宿主直接写入崩溃重建。小型本机四进程验收通过；临时根保持独立。下一步扩展任务派发/上传/交付入口，并补齐外部进程树回收证明、Worker线程所有权及显式迁移根重绑定；共享卷的多个实例使用同一 `ZELOS_STORAGE_CONTROL_DIR`。

- [x] 业务文件发布子项：HTTP上传、FilesService成果保存、项目旧工作记录及统一布局工具资产接入账号/实例预留；四真实进程、重复复用、HTTP507和恢复后写入已验。local/旧布局账号归属已由下项接续。
- [x] 旧布局账号索引与范围重绑定：数据库/可信工作区归属、账号前缀、共享及未知项目保守计量、70项目分批登记、活动写入新增目录、历史完整基线及其他来源保留已验；旧项目转换的事务内查询复用已修复，双布局真实HTTP读写/恢复通过。[合同](../../design/storage-layout.md#旧布局账号归属与目录迁移)、[证据](../../histories/evidence/2026-11-11-account-index-root-migration.json)。
- [x] 同卷受管根迁移与合并：持久迁移意图、空闲门槛、强杀恢复/路径替换保护、根/资源ID与引用/依赖/租约历史保留、合并后GC及父根下继续准入已验；CLI预演/执行与宿主状态输出已接入。
- [x] 失效根移除：存在/替换路径、离线卷、活动写入/租约、持久引用与跨根依赖保护；只读预演、幂等回执、旧路径重新登记及外键检查已验，保存最多1024条移除回执。
- [x] 受管根跨卷复制协议：实例峰值与目标卷余量、SHA256清单、分块续写、持久阶段、真实强杀/取消恢复、切换后源清理及稳定资源身份已验；Windows单卷`--copy`走完整协议，迁移后写入/能力登记继续复用原协调账本。[合同与实测范围](../../design/storage-layout.md#持久对象任务引用与跨卷复制)。
- [x] 整个AgentHome同卷迁移：v3 SQLite全部scope、本机文件/会话/配置路径、内置协调账本及原实例身份同步；旧/新入口保护、远程模式桌面占用、真实准备/移动后强杀恢复及最终重启已验。[合同](../../design/storage-layout.md#整个-agenthome-迁移与桌面状态)。
- [x] 整根跨卷复制与外部协调账本迁移协议：峰值预算、完整清单、Windows DACL/备用流、复制中强杀、发布/回收恢复、来源变化保护、已有句柄冻结及实际CLI已验；共享账本下整根搬迁保留其他实例。单C盘显式`--copy`走完整流程，真实双卷沿下项。
- [ ] 后续迁移：真实双卷、特殊NTFS组合、外部PostgreSQL/独立DATA_DIR与登记外部根协同移动。
- [x] 工作区导入子项：真实HTTP导入按账号/工作区预算准入；成功提交后结算，失败回收新建目录，既有工作区保持。可信任务scope入口已测，任务快照/执行生产接入继续下一项。
- [x] 服务端子任务输入快照子项：Agent生产准备入口接入任务/工作区/账号预留；并发准备、完整/部分恢复、补跑、原件变化、额度拒绝及发布失败结算已验；桌面私有预算沿下项完成。[证据](../../histories/evidence/2026-11-09-storage-subtask-snapshots.json)。
- [x] 服务端常驻执行子项：启动前代次预留、命令返回后后台监测、停止确认后结算、暂停交接与崩溃所有权恢复已接入。真实子进程写入/退出及生产编排的本机协议验收通过；实际容器暂停与系统硬配额沿部署门槛继续。[证据](../../histories/evidence/2026-11-09-storage-execution-lifecycle.json)。
- [x] 桌面输入快照与多目录子项：可信账号目录绑定、layout 3私有输入与layout 1/2旧运行命名空间、schema 10多目录合并计量、账号冲突、共享准备取消及关闭等待已验。真实桌面worker/CLI会话、最终完整205项通过；旧索引完整迁移和其他写入接续后项。[证据](../../histories/evidence/2026-11-09-storage-desktop-scopes.json)，[合同](../../design/storage-layout.md#桌面快照与多目录归属)。
- [x] 检查点与标准导出子项：缺失内容与临时副本预留、undo/恢复日志、部分失败实际结算、重复复用、版本发布锁及旧计量根兼容；服务API和真实桌面worker创建/恢复/配额拒绝、旧子任务与备份迁移已验。短测量有效期重复计量已复现修复，最终39项专项与完整241项通过。[证据](../../histories/evidence/2026-11-09-storage-checkpoint-output.json)、[合同](../../design/storage-layout.md#检查点成果导出与跨目录准入)。
- [x] Windows 桌面 Shell 进程归属子项：Pi公开operations、Job挂起准入、分离后代生命周期、输出背压、取消/撤权/关闭与宿主退出回收已实现并经专项验证；堵塞控制管道5秒收尾保留待确认结果。[合同](../../design/sandbox.md#windows-shell-进程归属)、[278项存储/消费者、Pi及最后40项专项证据](../../histories/evidence/2026-11-09-windows-shell-ownership.json)。持续预算及持久重启对账接续下项。
- [x] 桌面恢复接口与组合验收子项：外部根预留发现、可信reserve/context/窗口、Windows持久Job名及原SessionId核验；真实宿主强杀、存活宿主保护、停止失败保留、确认后结算与旧式目录完整计量通过。[33项专项证据](../../histories/evidence/2026-11-09-desktop-execution-recovery.json)。生产执行器预算接线沿下项继续。
- [x] 桌面执行代次与释放子项：同task/run/workspace/root复用Job/Pi worker；终态、等待取消、父失败、删除与服务重启原事务持久释放、离线重连、准确run标记及日志结束等待已验。SQLite迁移与备份同步；[320项组合及Pi回归/复跑证据](../../histories/evidence/2026-11-10-task-execution-release.json)。
- [x] 桌面 Shell 持续预算与启动恢复子项：共享目录观察与宿主写入协调计量，工程/日志/temp三目录预留，启动前持久登记Job、运行中观测、OS确认退出及日志完成后结算、初始化恢复后连接设备。真实三类超额、强杀宿主、共享目录/多任务、目录替换、旧目录保护及结算确认丢失重试已通过；[最终组合、定向复跑与指纹](../../histories/evidence/2026-11-10-desktop-shell-budgets.json)。
- [x] 原设备释放与服务端队列容量子项：派发前保存run/原设备并原子预留清理位置，每设备1024、每账号4096项；移交/撤权事务衔接、旧回执可能所有者、取消竞争、满载释放、迁移/备份及丢弃撤权通知后的真实Job停止已验。ENOSPC标记写入失败仍停止Job并保留重试。[最终25项与阶段Shell/Pi证据](../../histories/evidence/2026-11-10-execution-dispatch-ownership.json)。
- [x] 桌面释放标记治理子项：每任务持久释放run、每次Shell新随机核验请求、连接失效与取消处理；新版桌面/CLI新增标记为零，旧标记每批128项核对归属/确认/文件版本后回收。1100次释放、重启迟到拒绝、真实源码桌面自动迁移及共享CLI历史保护已验。[本轮组合与最终补验证据](../../histories/evidence/2026-11-10-run-authority-retention.json)。
- [x] 工具宿主写入准入子项：Pi文件operations、文档最终输出、浏览器下载、附件导入、MCP图片、gzip对象和文档Worker输入接入共用预留/原子发布。并发空间争用、拒绝时原稿保留、旧路径、对象复用、真实文档线程取消及双端MCP发布归属通过；[当前合同](../../design/storage-layout.md#工具输出压缩对象与文档输入准入)、[最终40项及Pi分阶段证据](../../histories/evidence/2026-11-10-tool-output-admission.json)。
- [x] 控制空间与最小回执子项：同位置共享1MiB预留、满盘释放、冷却/余量恢复、原始数据库错误与自动回滚事务保护、桌面started/紧凑回执/返回失败链、备份排除及重建已接入；小型SQLite容量上限、真实rename注入、四进程和重启重放见[证据](../../histories/evidence/2026-11-10-storage-emergency.json)。远端PostgreSQL数据卷及真实满盘由部署专项继续。
- [x] Windows本机Office/MCP/Skill持续预算子项：统一Job身份、私有TEMP、稳定scope目录、工程/环境/文档目录观察、OS退出后结算与崩溃恢复；MCP跨run复用和释放等待、Skill cleanup-pending恢复已实测，真实Office三类转换/渲染通过。[合同](../../design/storage-layout.md#外部进程持续预算)及[分阶段证据](../../histories/evidence/2026-11-10-external-process-budgets.json)。
- [x] 浏览器原始下载准入与正常生命周期：逐项并发预留、未知长度滚动预算、完成文件身份核验、下载终态及页面退出确认后清理结算；HTTP缓存关闭、HTTP/code cache回收和cookie/localStorage重启保留已实测。[合同](../../design/storage-layout.md#浏览器下载与缓存预算)及[分阶段证据](../../histories/evidence/2026-11-10-browser-download-budgets.json)。
- [x] Windows浏览器强杀恢复与完整资料预算：页面/下载代次持久登记、主进程创建时间和匹配Chromium进程句柄退出证明、目录身份核对、孤儿下载回收及profile保留结算已实测；完整资料按账号共享计量，体积/文件数/账号预算、ServiceWorker停止、短路径及旧资料回读通过。[现行合同](../../design/storage-layout.md#浏览器强杀恢复与完整资料预算)与[分阶段证据](../../histories/evidence/2026-11-10-browser-profile-recovery.json)。
- [ ] 浏览器历史归属与跨平台补齐：旧版缺少生产者身份和未登记目录沿可信账号/任务路径计量，补录原宿主与目录来源后接续主动回收；Linux原生退出证明和profile持续预算随对应平台验收。
- [x] 其余TEMP入口源码盘点：插件wire附件、企业模型私有进程、Pi codemode大输出、独立数字化核验和桌面更新暂存已定位；优先处理`plugin-wire.mjs`/`private-temporary.ts`与`model-enterprise.ts`的生命周期及预算，再处理`codemode-outputs.ts`、`digitization-verifier.ts`与`apps/desktop/main/updates.cjs`。复用现有Pi管线、ProcessStorage及资源租约，业务原图与发布验收沿既定安排。
- [x] Windows插件wire/企业模型私有目录：双向附件声明准入、同句柄校验、可信scope、TEMP/HOME持续预算、缓存会话隔离、Job强杀恢复及中断附件预留归零已验。[合同](../../design/storage-layout.md#插件附件与企业模型私有目录)及[证据](../../histories/evidence/2026-11-11-plugin-temporary-budgets.json)。
- [x] Codemode完整文本接管：恢复记录和流式副本使用任务/工作区/账号准入；超额保留源文件，身份/哈希变化保留现场，恢复附件沿原偏移执行且保持脚本副作用一次。
- [x] 独立数字化核验：复用已有SkillRuntime、可信任务scope与私有进程TEMP；源码真实Python核验及终态预留清理通过。
- [ ] Pi Codemode 首次文本和图片溢出写入。已[复核 1.10.0 的公开选项](../../design/storage-layout.md)，继续跟进目录或写入器注入，接管段按上项保持。
- [x] 更新暂存：`stageUpdate`迁入AgentHome预算，复制长度/摘要复验、取消/准备失败回收；助手跨Electron退出交接，安装/回退终态匹配且PID退出后回收，未知状态保留。真实PowerShell助手及强杀/目录替换/额度竞争已验，完整安装与GUI按交付任务安排。[合同与证据](../../design/storage-layout.md#桌面更新暂存与助手恢复)。
- [ ] 桌面执行剩余治理：其余系统TEMP消费者与Linux本机进程预算继续接入；归属待核旧标记保留并按原数据库/设备恢复核对。Windows Skill/MCP代次租约已完成，其他外部消费者继续由DISK-04/05细化。
- [ ] 在任务派发、文件上传/下载、能力获取/解包、转换和成果导出前接入同一预算入口，以卷 + 资源归属 + attempt/操作 ID 原子预留。
- [ ] 多任务、多进程及多个 Zelos 实例共享同一卷时正确结算；重试复用操作身份，避免重复预留。未知大小操作按块追加，超过预算按明确错误停止扩张。
- [ ] 完成后按实际用量结算；失败、取消和超时解除未使用预留。崩溃遗留预留结合租约、进程存活与恢复状态重新对账。
- [ ] 运行中以有界频率检查剩余空间与增长，考虑其他软件写入造成的变化；磁盘紧张时回收空闲候选、限制新增高占用任务，并保留协调/取消/查询能力。
- [ ] 捕获 ENOSPC、EDQUOT、文件数耗尽及写入/原子替换失败，返回结构化原因与恢复动作；任务停止前保留最小回执/检查点，成果发布维持完整性门槛。
- [ ] 对 Shell 等外部写入进程注明监测与硬配额层；严格限额场景接入可用的系统机制，按单独部署安排验证 Linux 配额。

入口：`execution-scheduler.ts`、`workspace-lifecycle.ts`、`workspaces.ts`、`managed-broker.mjs`、`storage.ts`、能力下载及交付写入路径。验收：四任务并发争用小预算时成功预留总量受控；取消/重复回执/崩溃恢复后账目一致；磁盘失败后保留可恢复状态，已发布成果哈希保持。

### DISK-04 资源登记、引用与活动租约

生产接入进展：能力下载/归档/runtime/prepared已经登记，准备锁与schema 5 mutation防止并发修复/GC，新消费者绑定依赖闭包；文档Worker及Windows MCP/Skill按实际消费者退出释放已验，后者通过持久Job与跨协调目录日志恢复。其他平台沿进程级external保护接续。原完整84项及源码见[能力生命周期证据](../../histories/evidence/2026-11-08-storage-capability-lifecycle.json)，本轮见[代次租约证据](../../histories/evidence/2026-11-11-update-resource-lifetimes.json)。

协调协议已实现并经真实进程验证：受管区域/版本/物理键/依赖、独立消费者token、到期重获取、主线程直接宿主退出核对及与GC的事务互斥；默认能力版本保留2个。当前5项资源回归与10项GC/CLI组合回归均已纳入完整61项入口。下列生产生命周期绑定继续保持待完成，具体协议见[资源登记与在线回收](../../design/storage-layout.md#资源登记租约与在线回收)。

- [x] Windows Skill/MCP代次租约子项：依赖闭包、Job身份、写前协调目录日志、续租取消、确认退出释放、强杀恢复、并行保护与最终GC；真实MCP跨run保留/释放和Skill退出已验。Linux与其他外部消费者继续后项。
- [x] 持久对象任务引用子项：应用数据库按不可变fileId关联输入、历史附件、子任务/分支、项目来源/交付和成果；与业务事务同提交，旧记录补录与逻辑备份恢复已验。文件记录在最后任务引用释放后可删除，任务完成继续保留；文件实体与跨表GC沿S1。[证据](../../histories/evidence/2026-11-11-persistent-object-root-copy.json)。
- [ ] 在现有插件/能力清单与数据库上登记资源身份、版本、路径、物理存储键、所有者、最后使用、持久引用、活动租约及生命周期状态。
- [ ] 为任务、原生 Pi 会话恢复、MCP/插件进程、浏览器下载、预览、转换和成果打包申请/续租/释放租约；同一共享能力的四个消费者分别持有引用。
- [ ] 租约到期后核对进程/设备/任务状态；设备离线、未知进程状态和待恢复 attempt 分别处理。清理与新租约建立使用同一事务/锁或等价并发保护。
- [ ] 固定版本更新保留当前活动引用和配置规定的回退版本；卸载、任务完成、撤销与失败重试更新引用，沿现有持久清理队列衔接离线设备。

验收：四个消费者退出三个时资源仍可用，最后一个释放且满足保留规则后才成为候选；重复释放、过期续租、并发获取/清理和重启重建均有断言。新登记先覆盖缓存和暂存，业务对象全量 GC 另按 S1 的引用完整性门槛推进。

### DISK-05 在线回收与失败恢复

登记资源的实际在线删除与CLI已通过；清单先落盘、原子隔离、逐文件unlink/空目录rmdir，取消与强制退出可继续。Windows真实独占句柄、源目录junction、同大小改写、回收后重建原路径、未知新增文件和跨进程租约竞争均有断言。2026-11-08自动触发及旧维护协调已接入，完整91项回归见[自动维护证据](../../histories/evidence/2026-11-08-storage-automatic-maintenance.json)；其他生产类别登记与专项故障继续下面完成门槛。

- [x] 清理器复用统一候选计算，提供 dry-run 与执行两条路径；增加启动恢复、周期、任务结束、资源卸载与空间压力触发，合并重复扫描和清理请求。2026-11-08服务/桌面生命周期、四进程持久冷却与关闭等待通过；独立执行器及配置的外置缓存已按固定入口发现，自定义根继续跟随DISK-01/06。
- [x] 按过期下载/解包暂存 → 已过保留期的终态临时产物 → 闲置预览/观察缓存 → 无引用旧能力版本 → 符合规则的轮转日志形成候选，结合实际回收收益排序。登记候选采用类别优先与同类逻辑大小排序，每次claim重新评估引用与类别用量。
- [x] 在线回收使用细粒度租约与事务；保留数据库独占锁下的退出维护入口，维护期间持续允许无冲突任务和状态查询。根维护锁覆盖两入口，旧维护跳过已登记区域，注册事务与旧维护互斥；真实SQLite长连接在线回收通过。
- [x] 删除前重新校验登记根、资源身份、真实路径、各级链接/重解析点、引用和文件变化；使用单一平台文件 API 执行操作。本机Node路径核验与Windows junction/内容替换通过，逐项清单删除保留未知新增项；系统层恶意并发路径替换保障继续沿SBX实现。
- [ ] Windows 文件占用、权限不足、设备掉线和部分删除写入持久重试队列，采用退避和重试上限；删除成功后再结算物理回收，失败保持可追踪账目。
- [ ] 取消/进程崩溃/应用强制退出后扫描自身命名空间并对账；未知归属目录只报告。清理报告自身轮转并设容量上限。

入口：`storage-cleanup.mjs`、`plugin-cleanup.ts`、数据库维护入口和 Broker 回收确认。验收：常驻服务保持连接时闲置缓存仍可回收；正在使用的文件和哨兵文件保持；清理中断、二次执行、文件被替换及并发任务覆盖真实进程验证。

### DISK-06 共享缓存与开发产物生命周期

能力压缩包/展开目录/准备记录的登记、四消费者复用、受控修复、离线保护及分批GC已落地；插件配置、版本卸载、预览和浏览器下载接续下面完整清单。现行合同见[能力发布与消费者生命周期](../../design/storage-layout.md#能力发布与消费者生命周期)。

- [ ] 能力压缩包、展开目录、Python/Node 运行时、插件版本、预览与下载缓存统一接入登记/租约；缓存键复用平台、版本、依赖锁和摘要，保持资源准备逻辑单一。
- [ ] 成功发布后回收已确认可再生的暂存，安装失败回收本次部分下载/展开，按回退策略保留必要旧版本；断网/离线包的保留策略独立配置。
- [ ] 开发和验收过程文件/脚本统一放 `.Zelos-temp/<切片>/<运行ID>/`，写入归属清单；启动前设预算，结束或异常退出回收本轮临时内容，保留紧凑报告和必要小型回归夹具。
- [ ] 构建产物在明确构建任务中登记及回收，执行串行空间检查；Docker 仅管理 Zelos 登记的资源，容器/卷内释放和宿主 VHDX 空间变化分开记录。
- [ ] 旧未登记目录先导入只读清单；按已确认归属和当前清理任务处理。整机依赖、其他项目镜像/卷、用户外部目录保持各自管理流程。

验收：资源首次准备、复用、更新、卸载、失败重试均有磁盘增量/回收量记录；并发使用共享资源保持可用；一次小型测试结束后本轮暂存与进程清单归零，保留项逐项列明。

### DISK-07 状态、CLI 与可观测回执

- [x] 账号状态与迁移回执子项：认证`GET /api/storage/status`返回本账号额度、持久计量/预留、任务文件引用数；文件列表引用数按账号过滤，真实HTTP双账号及未认证请求已验。CLI增加复制阶段/进度与缺失根移除回执。
- [x] 桌面账号状态展示：通用设置显示用量、预留、额度、任务引用及快照时效，账号切换取消旧请求；真实源码Electron登录/刷新、本机存储并列、520px布局及迁移后重开通过。设备/卷告警继续下项。
- [x] 账号回收细目：可回收/保留/待恢复统计、逐项原因和最近实际unlink回执；服务端按账号过滤资源与持久回执，桌面展开记录/刷新/窄屏已实测。
- [x] 本机容量状态切片：事务准入与只读status共用判断，API/CLI/桌面显示卷阈值、共享剩余预留、账号缺口及刷新条件；真实双账号HTTP、CLI和源码Electron已验。服务queued任务持久等待、10秒复查、32候选上限、重启/取消及原任务恢复通过；[证据](../../histories/evidence/2026-11-13-storage-pressure-queue.json)。
- [x] inspect/gc/dry-run及设备汇总：inspect增加governance，管理员status/在线gc含压力、预留、引用、租约、累计指标和回收回执；账号API按归属过滤，设备查询为授权工作区只读查询。2026-11-19真实CLI、双账号HTTP与设备重连通过。
- [x] 桌面与服务API复用状态，显示预警、排队原因、回收量、恢复条件与设备测量时效；预算与不确定副作用的结构化回执贯通。真实Electron刷新恢复、设备查询及520px布局通过。
- [x] 固定14字段累计指标随原事务更新，记录预算拒绝、回收成功/失败、跳过、预留恢复、扫描时延、在途超限和采样峰值；每根一行，安全整数饱和，明细沿既有限额轮转。schema13升级、重启、回滚和只读保持已验。
- [x] 逻辑unlink字节、statfs共享卷变化和宿主VHDX回收分别输出；前两者注明来源与时间，宿主回收量保留null并转独立维护实测。[完整证据](../../histories/evidence/2026-11-19-disk-sandbox-audit.json)。

验收：CLI 与 API 对同一小型数据集给出一致统计；两个服务账号可见范围正确；回收后实际复测卷剩余，部分失败保持可见。涉及桌面状态显示时执行真实界面操作验收。

### DISK-08 小体积端到端验收与阶段交付

2026-11-19本机阶段已验收：设备完整17项、磁盘24项、释放/并发/资源35项及真实Electron1项通过，受控运行峰值62.32MiB且全部回收；原件、成果与回执重放保持。当前源码还修复了工作台JavaScript继承父项目ESM模式导致失败的问题，固定`.cjs`后实际重试只产生一次副作用。源码指纹、故障注入与真实系统行为分别保存在[本轮证据](../../histories/evidence/2026-11-19-disk-sandbox-audit.json)。后续平台项按本节最后一项独立验收。

2026-11-13首个闭环切片：真实文件写入/保留原件→配额拒绝→在线GC→空间回读→再准入→成果与零预留检查通过；另复用本轮四真实上传进程、真实Pi主子协调及双布局HTTP验收。队列压力由小阈值模拟，原SQLite FULL和执行回执不确定性专项复验通过；所有受控run回收，最高采样66257876字节。真实桌面使用独立服务与源码窗口，首次夹具输入时序/任务标题假设已修正。完整跨入口组合、设备离线/重连和平台专项按下列门槛继续。[分阶段证据](../../histories/evidence/2026-11-13-storage-pressure-queue.json)。

- [x] 固定`dad5e5f`加本轮源码指纹、128MiB/25000条目预算及隔离路径；小阈值与故障注入覆盖超限，记录实际峰值。
- [x] 本机真实进程覆盖任务/预留/写入与文档转换/发布/终态回收；四进程预算竞争、共享能力、Worker退出、取消、重启、设备离线队列/重连及迟到执行均通过。此前强杀/超时专项沿对应版本有效证据。
- [x] 本轮复验预算拒绝、磁盘写入故障注入、junction/硬链接、不可变发布和设备重连；未知长度下载、解包、Windows占用与重复清理复用既有分阶段证据，故障类型分别记录。
- [x] 原件、不可变成果、重复回执及租约/预留断言通过；活动会话/检查点沿未受影响的原证据。各run在finally回收，本轮过程文件保留在`.Zelos-temp/disk-sbx-audit-20261119/`。
- [x] 复用现有存储/设备/能力生命周期/权限与Broker本机夹具；通过编译及`verify:pi`。本轮Pi公开管线保持，生产隔离与安装器/容器沿对应交付任务。
- [ ] 真实 Linux 字节/inode 硬配额、rootless/gVisor、多服务实例/第二主机恢复和 VHDX 宿主空间回收登记后续环境验收条件与证据；当前主机验收结论保留准确范围。

阶段完成条件：当前主机库存与预算可查询、并发预留准确、在线清理生效、活动数据受保护、取消/重启可恢复、临时产物已回收；剩余平台专项逐项标明。验收报告、待验条件和下一动作回填本节及 history。

### SBX-01 统一执行权限合同

- [x] 固定Pi公开`create*ToolDefinition`和operations、工作区hooks、取消/回执复用入口已核对；本机真实Pi权限继续、拒绝、取消与策略版本通过。[能力矩阵](../../design/sandbox.md#2026-11-19-能力核对与接续)。
- [x] 合同v1统一认证owner/device、workspace/task/run/call、原identity、授权与settingsVersion、路径/只读输入/环境/网络策略引用，以及预算/消费者租约和截止/取消/回执；task-attempt继续复用数据库fence，服务执行复用既有Broker v2角色/挂载适配。
- [x] 服务端重建合同、执行端在状态与文件操作前校验，回执持久保存合同摘要；Windows Job实际探测、服务健康/配置报告经认证API返回。旧连接、旧回执和已协商连接的降级分别处理；回执缺失时保留待核对且同ID安全恢复。
- [x] 最终合同11项覆盖字段篡改、hookPolicy-only配置固定与未知版本拒绝、旧回执来源和缺失确认恢复；消费者45项及真实Pi设备17项覆盖Unicode、路径/junction、配置与授权撤销、重连和原轮次拒绝。能力报告分别列出应用守卫、采样预算、原生Shell当前权限与系统后端状态。[完整证据](../../histories/evidence/2026-11-19-execution-contract.json)。

依赖 DISK 阶段；入口：`execution-protocol.mjs`、`agent-permissions.ts`、`tool-permissions.ts`、`device-execution.ts`、`executor/local.ts`、`managed-execution.mjs`。验收：本机/服务执行请求合同一致，跨账号/工作区错误请求在执行前返回明确错误，兼容与取消回执通过。

### SBX-02 服务端执行路径与隔离核验

- [x] Shell、文件/Pi搜索、MCP/Skill/插件、文档、浏览器及HTTP MCP的执行位置与权限/回收责任已逐项核对，见[执行位置矩阵](../../design/sandbox.md#执行位置与回收责任)；本机协议测试与目标平台实际隔离分别留证。
- [ ] 普通工作区复用与隔离子任务分别验收；共享输入只读、子任务写入范围独立、成果由宿主按现有合同发布，共享写入由租约/协调控制。
- [ ] Broker 校验策略与资源身份，覆盖取消/断线/超时/服务重启和回收失败；模型密钥、数据库和执行控制入口保持在授权宿主侧。
- [ ] 用本机协议夹具核对所有调用链；真实 rootless Docker/gVisor、文件系统配额和解析器隔离在部署任务中验证。HTTP MCP 服务端的数据权限由相应服务合同验证。

验收：入口矩阵全部有代码与测试证据；两个服务账号及同账号两个工作区的目录/凭据访问符合合同；每种执行状态都有明确进程和文件归属。

### SBX-03 桌面原生沙箱

Windows Shell、搜索、Skill、本地stdio MCP及helper资源生命周期已接入并实测；其余执行入口按下列门槛继续推进。[现行合同](../../design/sandbox.md#windows-原生-shell-文件与网络策略)。

- [x] 核对受限令牌与 MXC 的系统条件、分发体积、许可证和维护成本；选择固定MXC独立helper，真实探测PSEC/Job，启用时校验完整请求和worker就绪。
- [x] PowerShell沿Pi operations接入原生策略，固定配置/回执与只读能力报告闭环；文件、环境、子进程、网络/控制管道、取消、后台进程及强杀恢复已验。
- [x] helper固定版本导入受管缓存，复用预算/锁/资源登记、实际Job租约、跨协调目录恢复及现有GC；纳入发现/统计/维护路径，已验离线缓存复用、双消费者、停止失败保留与末代次回收。
- [x] 搜索在PSEC worker复用Pi工具与Windows glob；Skill运行包/依赖只读、私有结果目录与控制日志分离；stdio MCP按策略版本复用/更换代次。真实源码三入口和RePDF原文档接续通过。
- [ ] helper网络获取/能力包分发描述符及发布，随对应交付任务执行；当前通过宿主导入源按需缓存。
- [ ] Bash/MSYS：本机已复现MXC #1061；保持明确状态，待上游运行条件满足后补真实命令与后代进程验收。
- [ ] 将插件其余原生入口接入同一受限启动器，核对其自带运行包和文件工具执行位置。
- [x] 已接入入口共用环境过滤、已有项目配置保护、只读输入、链接检查与PSEC路径/网络策略；完整宿主配置/授权/凭据保护集合沿SBX-04。
- [x] 已接入入口保持明确Job所有者，后台Shell/MCP会话、取消、关闭与强杀恢复分别实测；正常stdio关闭先于最终Job退出证明。
- [ ] ConPTY、常驻预览和剩余插件生命周期集成与真实桌面验收。
- [ ] 后续接 Linux bubblewrap/seccomp 与 macOS Seatbelt，复用策略合同和能力报告；严格隔离请求在后端不可用时返回明确状态。

验收：支持平台实机验证正常读写、越界拒绝、子进程继承、网络和取消/重启；状态显示与实际后端一致，暂存/进程按 DISK 合同回收。当前平台外项目保留待验条件。

### SBX-04 分级授权与网络恢复

- [ ] 复用现有权限/Hook交互，增加调用、会话、工作区及账号受控默认授权，保存来源、有效期和撤销记录；服务账号在任务提交时绑定预配置策略。
- [ ] 配置/Hook/Skill/插件安装和凭据路径建立宿主保护规则；授权集合以受保护策略为底线，敏感资源变更走既有管理入口。
- [ ] 网络系统限制与代理策略配套，按调用关联目标域名/端口、凭据和状态；等待授权有并发上限、超时、取消、断线与回收。
- [ ] 网络获准后恢复原连接；文件受阻后的重跑检查副作用/幂等性、作业 ID 和回执，使用有界恢复，复用 Pi 原生工具与重试生命周期。
- [ ] 到期/撤销分别规定后续调用、在途连接和进程的处理方式；审计记录有磁盘上限，避免重复建设提示或授权通道。

验收：授权准确路由至所属会话；到期/撤销生效范围可验证；错误目标、过期调用、跨账号凭据复用受到控制；涉及副作用的命令保持明确恢复状态。

### SBX-05 集成验收与运行文档

- [ ] 用固定小型输入、资源版本和任务合同对照桌面/CLI/服务端，分别核对 Pi 行为、权限、执行位置、过程记录、成果与清理。
- [ ] 测试四路执行、资源压力、设备离线、服务重启、部分成果、撤权和晚到回执的组合；真实业务原件测试继续由桌面 D3/D5/ACC-02承接。
- [ ] 更新 API/CLI、状态界面、部署能力矩阵、默认策略、升级/回退和排障文档；交付为精简基础程序与独立资源。
- [ ] 按实测版本归并 history，清理本轮过程产物；逐项区分实现通过、本机验证、平台待验和正式部署待验。

## 独立服务接入实施顺序

### 本轮本机部署与三项目接入

- [x] DEP-01：最新工作区 core 镜像构建、独立容器运行、服务健康与执行工具验收；接入修复后镜像 `adf3710c…bc177a`，生产源码指纹 `24bd6371…a2f3c2`，833818759 字节。
- [x] DEP-02：三个专用账号已初始化，双账号原合同及第三账号隔离、模型/资源绑定、Token 轮换/撤销、真实 Pi 协议夹具文件交付、重启保留通过；实际供应商连接仍返回余额不足，真实业务验收接续 CALL-01。
- [x] DEP-03：本机独立服务已常驻 `127.0.0.1:3110`；配置/凭据保存在用户目录 `.zelos-services/local-a2a/`，原生容器执行、PostgreSQL 及完整加密备份/恢复通过。
- [ ] CALL-01：实际账号连接已保存；`default` / `terminal-recognition@2`，Linux Skill `943f3b0f…0410424`。源码 HTTP→Pi→云端 Skill 及部署实例调度通过，模型余额未处理（用户2026-11-19确认），真实图纸、问题/恢复和成果接收继续沿 ACC-02。
- [ ] CALL-02：生产远端执行/恢复/取消/问题答复与CAD资源已接入，正式资源固定 `default/trace-cad@1`、初始Linux镜像 `122ad696455b52c5`；14项初始回归、实际CAD回读、真实HTTP/Pi/答复/同任务恢复/本机候选核验及隔离设置页保存刷新通过。2026-11-23核对：XDTrace MK01/MK02/MK02-R已完成最新分发与隔离HTTP/Pi/Linux验收，旧Codex恢复API夹具发布前提修复及复验通过，详见[三日核对](../../../../XDTrace/docs/histories/2026-11-23-task-range-audit.md)。正式启动加载私有配置与真实供应商模型完整图纸验收继续开放，正式人工暂停保持。
- [ ] CALL-03：XDTag生产分轮/检查点和持久收尾恢复已实现，224项回归、真实HTTP/Pi检查点、类型及Web生产构建通过。`default/tag-vision@1`已保存正式设置revision17；账号鉴权及现有页面地址/Token回读通过，Claude/shadow保持。补新增配置字段页面验收（隔离启动自动审批拒绝），余额恢复后验证真实图像模型与业务采纳。

目标：一个独立 Zelos 服务供 XDTerminal、XDTrace、XDTag 分别调用，账号、模型和资源归属清晰，过程可查询、状态可恢复，继续复用 Pi 原生能力。设计正文见 [服务接入方案](../../design/xdterminal-service-deployment.md)；本表统一管理实现与验收状态。

优先级及依赖：SVC-01 → SVC-02 → SVC-03 → SVC-04 → SVC-05；随后 INT-01/INT-02 接通完整原件项目，再完成 ACC-02。OPS-01/02 在部署任务中接续。文件分析、HTTP 上传/下载、fileIds 与哈希校验为已确认基线。

| ID / 优先级 / 状态 | 当前基础与具体交付 | 依赖、代码入口与验收条件 |
|---|---|---|
| SVC-00 / P0 / [x] 文档完成 | 统一记录两账号方案、登录与 Token、模型文件/API、持久记录、工具位置、文件传输及实现差距；同步计划与导航 | 已回读现行文档并检查引用；当前能力和待设计字段分别标注 |
| SVC-01 / P0 / [x] 实现及本机验证 | `service:accounts ensure/list/issue/revoke`，稳定服务身份、密码哈希复用、凭证排他导出、事务失败回滚、旧数据和备份兼容 | CLI、HTTP 登录及模型保存、A2A 任务/文件隔离、轮换撤销和重启通过；部署账号在部署任务初始化。证据见上述实施记录 |
| SVC-02 / P0 / [x] 实现及本机验证 | 账号内命名配置快照、CAS 版本、默认选择、A2A `modelProfile`、任务加密配置绑定与子任务继承；保留现有文件/API 配置入口 | 两账号三配置经真实 Pi HTTP 夹具验证；覆盖文件/API 更新、父子选择、在途绑定、OAuth 刷新/撤权、重启与备份。源码、模型凭据及原生循环继续复用 Pi；真实供应商与图纸质量归 ACC |
| SVC-03 / P0 / [x] 实现及本机验证 | `/api/service-resources` 发布账号资源版本，A2A `resources:{name,revision}` 原子绑定；固定 Skill 文件、MCP 连接/schema、上下文与环境设置，沿 Pi 加载、权限、hooks、回执及取消机制执行 | 两账号隔离、旧版本及子任务、默认权限、入口失效/schema 漂移、撤权/重启/备份及真实 OAuth 夹具通过；执行入口为 cloud 独立目录/已登记工作空间和调用方 HTTP/stdio MCP。具体资源范围见服务方案第 5 节；真实环境及容器执行归 ACC/OPS |
| SVC-04 / P1 / [x] 实现及本机验证 | Bearer `/api/a2a/tasks/:id/activity`、持久发现顺序与字符串身份；主子任务工具摘要/耗时/错误/回执、模型分项与压缩指标；XD 原时间线接入和检查点恢复 | 最终服务端 38/38、XD 活动 11/11、跨服务交付 3/3；覆盖晚到小编号、分页/重复游标、撤销/跨账号、重启/备份；当前 Vue 组件展开与刷新 7 条无重复。真实供应商、SDMS 业务流程及多连接 PostgreSQL 故障验收接续 ACC/OPS |
| SVC-05 / P1 / [x] 实现及本机验证 | 活动故障时问题/答复继续，终态补取晚到回执，并发/元数据刷新复用观察；强制终止验证账号、配置快照、文件、消息、Pi JSONL 与在途回执；复用现有备份及关联新任务合同 | Zelos 36/36、XD 与两端 HTTP 21/21，当前 Vue 恢复/卸载实测；single 中断保持状态和待确认回执，等待问题沿原会话恢复；跨主机 PostgreSQL/容器卷与真实供应商由 OPS/ACC 验收，见上述 history |
| INT-01 / P1 / [ ] 三入口实现及本机闭环完成，SDMS实操待验收 | library/imports/直接PDF统一完整原件project；页接收、证据、屏柜、共享活动、取消/重试、旧20+1、失败清理与可迁移项目均有回归；执行租约保护终态日志和归档 | 依赖SVC-03；最终HTTP/Pi/RePDF、重启/新场站/复制及归档时序通过，详细结果见接续摘要；SDMS场站实操待连接恢复，真实供应商另归ACC |
| INT-02 / P1 / [x] 实现及本机闭环验证 | 持久答复、verified原件接收、rerunProject、版本/审核/选择历史、完整原件候选接收与复制来源留存；图纸界面选择/回退、重放/409和多问题/取消/补跑已实操 | 候选专项20/20、最终HTTP/Pi/RePDF项目1/1、Web构建及新候选界面通过；准备回滚、证据失败、取消/重启、独立审核、复制均有断言。真实供应商、真实原图质量和宿主接入接续ACC/INT-01 |
| ACC-02 / P1 / [ ] 第十轮自主执行与接收通过，质量修复继续 | 权限/引用修复真实验证；同任务返工、Pi原生完成核验、两页接收和Excel通过。新重复编号校验76项Python、19项服务/Skill及增强包通过 | 固定470编号、70组短接及35出口原图评分保留，补确定性合并与编号/连接质量后再真实复测；四路与部署沿后续计划 |

每个实施切片先核对 Pi 公开能力和当前源码，更新本表证据后再进入下一项。涉及 Pi 改造时运行 `pnpm run verify:pi`、`pnpm run test:pi`；其余使用受影响的本机协议与业务测试。完成判据包含实现、所测版本、命令/样本、结果和待复测项。

INT/ACC/OPS 的资源接入验收继续确认调用方 PDF/DWG 资产、Skill 及工具入口的归属、版本、可达性和授权；覆盖“调用方已准备资产、mcp为空”与实际需要工具时“调用方提供MCP入口”的流程。2026-11-05 已核对前者的现行代码与实测配置；XDTrace 实际入口及后者的专业工具联调随相应项目接入验收。

ACC-02 收尾切片已沿Pi公开agent_before_settle落地；正常完成、初次遗漏、成功核验后再执行命令、晚到子任务消息、明确blocked、未知回执、取消、输出截断、计划模式、在途子任务、扩展重建及持久化失败均有回归。字段切片继续沿同一原图分母，对照原始观察、逐字段来源位置、生成映射与主任务复核，保存全部失败轮次；新版本完整原件质量继续以实际运行验收。

大型文件按需加载、签名 URL、上传缓存失效恢复、数据保留周期与清理联动作为容量/生命周期增强，依据实际数据量、失败或磁盘指标排期；现阶段沿用已确认传输方案。开发中间文件使用隔离临时目录并回收。

## 共享文档能力实施计划

目标：独立发布 `zelos-recad`、`zelos-repdf`，各项目安装同一包即可使用代码调用、REST或MCP；Zelos可仅通过MCP接入。2026-11-05用户确认两个公开包和AGPL-3.0-or-later许可，替代此前六包布局。内部保持protocol、引擎、runtime与适配层分离，共用私有开发源码编入产物。设计见[共享文档能力](../../design/document-services-packages.md)。

| ID | 状态 | 当前交付与下一动作 |
| --- | --- | --- |
| DOC-00 | [x] 方案审核 | 两个包、双传输/双后端、统一服务、安装与许可合同已确定 |
| DOC-01-F | [x] 独立基础整理 | 从XDTrace工作区复制402/24文件，保留原改动；来源SHA256及原模块回归留证 |
| DOC-01 | [x] 包与工具合同 | zelos-recad/zelos-repdf 0.1.0；Node>=24.13.0，MCP SDK1.32.2、Zod4.6.7；schema复用与jobId幂等 |
| DOC-02 | [x] RePDF统一产物 | 编译JS、类型、WASM依赖、protocol/client/runtime/service/mcp子入口及统一CLI |
| DOC-03 | [x] 运行生命周期 | 共用DocumentStore/JobQueue、隔离worker、proper-lockfile目录独占、等待关闭及包外数据 |
| DOC-04 | [x] RePDF MCP及Windows验收 | 四种组合、六种专业操作、上传/下载/图片、取消及会话重建；Zelos/Pi真实客户端通过 |
| DOC-05 | [x] ReCAD MCP及Windows验收 | 四种组合、五种DXF操作、通用HTTP客户端；setup/doctor共用Python准备，原几何/字体/XREF回归94通过 |
| DOC-06 | [~] Zelos新连接器及动态发现已验，场景/交付迁移进行中 | 实际McpRuntime→pi-mcp完成双引擎×双传输渲染/图片；新默认连接采用协议发现，场景→Pi模型请求→HTTP调用及19项MCP专项通过。接续D0业务资源/任务合同/交付与XDTerminal优先替换 |
| DOC-07 | [x] 候选包验收 | Windows/Linux实际tarball、各八组合44操作、12项直接引擎/CLI/HTTP、严格类型消费者、随包源码重建及Zelos/Pi客户端通过 |
| DOC-08 | [x] npm发布与registry验收 | zelos-recad/zelos-repdf 0.1.0公开可安装；latest/next均为0.1.0，registry integrity与已测包一致，全新安装/运行/源码重建通过 |
| DOC-09 | [x] S0～S6完成（2026-11-25） | Recad0.2.0已发布next/latest；三端正式统一精确包及SHA512，完整CAD柜、旧新数据回退、正常启动/重启和受影响独立入口通过；RePDF npm后续单独推进 |
| DOC-10 | [x] S0～S6及Zelos内部0.2.0升级全部完成（2026-11-25） | RePDF0.2.0已通过OIDC发布next并晋升latest（`sha512-sTqUJPr8…`）；Terminal/Trace/Tag/Zelos四端统一精确锁定 `zelos-recad@0.2.0` 与 `zelos-repdf@0.2.0` 及同一构建指纹，真实整柜PDF、SkillRuntime全PDF与连续重启全部通过 |
| DOC-11 | [ ] 第二轮整改收口（3 项外部条件待触发） | 2026-11-26 第二轮整改收口：F01—F07 全部代码修复、重打包与非替代整体验收通过（总门禁 `65/71` 通过、`0` 失败、`0` 缺项）；`A01` 公共 npm 发布、`A09` 容器运行时与 `A06` 外部云 A2A 保持 `pending_external`。唯一状态见 [DOC-11 第16.10节](2026-11-25-document-local-api.md#doc11-round2-verification-20261126) |

<a id="document-local-api-20261125"></a>
### DOC-11：五项目本地 API 与 Agent 完整接入（2026-11-25）

2026-11-26 第二轮整改已完成 F01—F07 全部修复、包与 Skill 重装及非替代整体验收：SDK/Bridge/MCP、真实 Claude CLI 标准权限 `local`/`attached`、WSL2 Linux 孤儿回收、`XDTag`、`XDTerminal` 解压 Skill ZIP 交付、`XDTrace` 零源码独立执行与 `160.95 MiB` / `2,000` 实体孤立性能实测均已通过，总门禁 `65/71` 通过、`0` 失败、`0` 缺项；`A01-public-npm-registry`、`A09-container-runtime` 与 `A06-external-cloud-a2a` 保持 `pending_external`。唯一修复细节、证据与逐行 V 表统一维护在 [DOC-11 第16.10节](2026-11-25-document-local-api.md#doc11-round2-verification-20261126)，各仓仅维护导航。

<a id="repdf-three-project-switch-20261125"></a>
### DOC-10：四端ReCAD/RePDF 0.2.0统一接入（2026-11-25）

- **交付结论：** 独立仓 `Hopesy/repdf` 提交 `ee5db89` 已通过 GitHub OIDC（Actions `45548725007`）自动发布 `zelos-repdf@0.2.0` 并经 `latest-v0.2.0` 晋升 `latest`，官方 registry `dist-tags` 为 `{"latest":"0.2.0","next":"0.2.0"}`（tarball `131,015` 字节，运行文件 `77`，构建指纹 `d39ef9e8bbe11b4971b164368de1f9f2eac2dc32857eb4000b34b933bafbc980`）。
- **三业务端正式验收：** `XDTerminal`（`:18771/:18772` 正式启动、`19/19` 启动清理单测、`15/15` Python 集成回归）、`XDTrace`（合并保留同期 `xdtrace-symbol-conversion` 改动、`15/15` 架构门禁、`56/56` RePDF/存储回归、`:18473` 真实 PDF 渲染与同目录连续重启）、`XDTag`（`bridge.mjs`＋`repdf_runtime.py` 常驻有界会话、静态 AST 守卫 PDF 零 `fitz` 导入、`8/8` 类型、`0` lint 错误、`200` 项引擎单测与 `22/22` 整柜不变量）均已验收通过。
- **Zelos 内部同步升级至 `0.2.0`：** 按用户补充要求，已将 `apps/server`、`packages/execution-runtime`、`skills/digitize-drawing/runtime`、`document-service-packages.mjs`、`recad-python.lock.json` 及 `deploy/compose.documents.yml` 中的 `zelos-recad` 与 `zelos-repdf` 全部从 `0.1.0` 升级至精确 `0.2.0`（构建指纹分别与三端一致：`f8c6fe72…` / `d39ef9e8…`），刷新 `digitize-drawing/runtime.json` 校验和并通过 `@zelos/server` 构建、`verify-pi-runtime`、MCP 动态发现、本地文档能力及原生 `digitization-documents.verify.mjs` 全量 `19/19` 项验收，回执见 [zelos-020-acceptance.json](../../../../XDTag/.xdtag-temp/repdf-npm-implementation-20261125/zelos/zelos-020-acceptance.json)。
- **证据与方案：** 详见[三项目RePDF切换方案](../../../../XDTag/docs/design/three-project-repdf-npm-migration.md)与[实施总报告](../../../../XDTag/.xdtag-temp/repdf-npm-implementation-20261125/report.md)。

<a id="recad-three-project-switch-20261124"></a>
### DOC-09：三项目Recad npm接入（2026-11-24）

**接续摘要（2026-11-25已交付）：** 三项目已统一公开0.2.0，next/latest晋升及自动发布均成功。用户要求再次深入分析XDTag、XDTerminal、XDTrace并制定详细切换方案；随后强调项目接入改动范围与Recad自身代码变化分别判断。无需独立DWG导出的约束保持。方案已按A项目适配/B已有功能归并/C公开入口与制品/D运行层分开列项，集中维护于[独立Recad详细方案](../../../../recad/docs/design/three-project-npm-migration.md)。本节为唯一实施勾选入口，各项目原识别目标仍在各自计划推进。

**第二轮审核及最新约束：** 用户明确Recad完成后才考虑RePDF npm接入。已核实Terminal owner式与Trace status式消费回执存在格式差异，纯函数探针复现400并验证归一化方向；拟在Recad入口兼容，共用客户端/RePDF保持。Trace存储默认5 GiB/2 GiB水位、600 MiB预算与2天TTL需显式配置。方案已改为原目录兼容升级、按各项目旧运行制品回退，区分缓存和jobId幂等；构建及验收沿实际入口，latest在三端正常验收后推进。见[五项审核及证据](../../../../recad/docs/design/three-project-npm-migration.md#review-20261124)。

**后续存储澄清：** 用户指出其余项目也需要水位和保留能力。现行方案统一三个项目的Recad存储保护，建议5 GiB安全余量/2天临时任务保留作为可配置默认；替代前述按旧默认保持的处理。XDTag直接worker需接入公共受管执行，并与已有整项目预算衔接；业务原件/人工结果/正式成果沿原规则。此项已合入R7及S1/S3验收。

**已核对：** npm0.1.0能力30；三份副本能力23/30/33，实际合同探针确认auto、singleScene、字形/字体与source-records有差异；发布runtime已有runWorker导出。启动、字体、Python、缓存、共享存储/消费回执与独立Skill闭包已核对。独立工程HEAD1920435；三个项目HEAD及当前未提交内容作为来源基线。S0已完整下载并核验原tgz，恢复document-service-tooling；0.2.0候选能力34归并差异。用户随后授权清理临时产物及容器空间，6个完成验证的目录移入回收站、回收闲置Docker缓存/镜像，C盘约38.64 GiB空闲时存储9项复验通过。原11月5日发布验收保持其版本语境。

- [x] **S0 冻结与构建恢复：** 四套源码/接入已按SHA冻结；原发布tgz完整性通过，恢复共享源码及构建入口。typecheck/build/pack、包外HTTP scene/render/鉴权/哈希、DWG CLI、严格类型与source重建通过，运行文件重建差异0。94项原套件在修复临时路径后由全量92通过＋原失败文件3项补验覆盖；初始失败保留。[实施回执](../../../../XDTag/.XDTag-temp/recad-npm-implementation-20261124/report.md)。
- [x] **S1 独立包归并：** 0.2.0候选汇合auto/single/字形字体/source-records与原生修复，复用公共存储、owner/status回执、受管worker、资产/转换入口及稳定build identity。类型/构建通过；全量108/109，剩余XREF用例沿已支持空字典修正独立预期，并增加未知扩展反例，原生参考生成器保持原哈希，该文件2/2补验通过。首次导出条件失败和补验记录保留。
- [x] **S2 制品验收：** 13ee0e7的Actions45392528086已通过Windows/Linux源码回归和同一tarball的双系统安装、REST、受管读取/转换、MCP四组合×6操作、严格类型及225文件重建。Ubuntu日志110/110；本机关闭修复后的包外验收也全部通过。实际npm发布沿S4，前次制品证据保留版本语境。
- [x] **S3 三项目隔离适配：** 三端完整CAD柜、正常宿主/网页/文件交付通过。Terminal正常7排66行Excel含28项待核对；Tag25页498端子、247端口/251行/29短接参考一致、10份DXF读回；Trace完整GIS预处理、HTTP恢复/失败/停止、独立安装与A2A61文件/3分片SHA通过。Terminal/Trace各旧→新→旧→新数据演练通过，纸空间VIEWPORT_ROLE与旧实现一致；保留同期业务改动。
- [x] **S4 发布复验：** npm Trusted Publisher Hopesy/recad→publish.yml已通过首次OIDC发布；0.2.0公开registry SHA512与已验tarball相同。发布提交aec9932，延迟处理后的双系统全新registry安装由Actions45422482738验证成功（含REST/MCP/225文件重建）；198a559补30分钟可见性等待及重验入口。首次路径错误和npm处理延迟均留证，详见[发布说明](../../../../recad/docs/releasing.md)。
- [x] **S5 正式逐项目切换：** Terminal→Tag→Trace完成排空/备份/依赖切换与正常重启。三端精确0.2.0及同一registry制品，正式完整CAD像素和原生证据保持；Tag六类业务表逐字节SHA保持，Trace任务/当前结果及业务表保持（缓存巡检时间按正常计划更新）。Terminal原Docker SQL依赖恢复后正常运行。恢复源码/服务数据/配置与当前Python包清单已留存。
- [x] **S6 收拢与交付：** latest-v0.2.0固定已发布aec9932提交，Actions45436057124通过OIDC晋升；registry latest/next均0.2.0。旧私有源码移入各项目忽略的恢复目录，Trace原生夹具保持；活跃workspace/导入/字体/容器与部署说明均指向公共包，独立Recad维护发布规则。三应用本轮接入已推送main：Tag cfb207d、Terminal 7e2e347、Trace前置0f58d41及Recad1231b40；用户已授权前置单独提交，其他工作区改动保持。详见[交付记录](../../../../recad/docs/histories/three-project-npm-migration.md)。

本轮Recad S0～S6已完成；三应用正式服务、registry通道和自动发布均已验收。完整证据与原始失败尝试保留在[实施回执](../../../../XDTag/.XDTag-temp/recad-npm-implementation-20261124/report.md)。RePDF npm沿其后续专项计划推进。

### 当前实现与验证

- 每包提供统一命令serve/mcp/doctor/setup/run，保留原文件CLI和service别名。HTTP/stdio共享工具注册；local直接调用runtime，remote调用同一/client。服务、MCP与代码使用相同文档/任务/成果身份，无需额外维护ID映射。
- 专业工具由requestSchema派生，调用方在提交前生成并保存jobId；同ID同输入复用，冲突明确报错。MCP等待取消保留后台任务，job_cancel显式取消；状态和成果通过持久ID恢复。
- HTTP MCP每请求验证凭据、Host/Origin，同身份上传/下载。SDK管理POST/GET/DELETE及会话，最多64会话、默认30分钟空闲过期；专项发现被动GET流阻碍过期，已修复并回归。
- stdio使用显式input-root/output-root，realpath授权，stdout纯协议；工具错误用结构化回执。图片上限4MiB（Base64前）以兼容Zelos/Pi消息预算；大成果下载/导出。
- ReCAD本地启动复用或准备固定Python依赖；包外版本化环境带准备锁、失败清理和真实PDF/PNG探针。Python3.10+为系统前提，显式RECAD_PYTHON优先。新环境安装及二次复用实测通过。
- 许可由用户确认AGPL-3.0-or-later；主许可证、第三方清单、可编辑TypeScript/共享源码与重建入口随包提供。CAD保留字体许可证和LibreDWG源码、补丁、哈希及构建配方。

### 证据

- 独立来源与基础：[ReCAD](../../../../recad/tests/evidence/standalone-foundation/README.md)、[RePDF](../../../../repdf/tests/evidence/standalone-foundation/README.md)。原四包候选为历史阶段，见各自package-foundation证据。
- 当前：[ReCAD MCP验收](../../../../recad/tests/evidence/mcp/README.md)、[RePDF MCP验收](../../../../repdf/tests/evidence/mcp/README.md)。记录源码回归、八组合、Zelos/Pi、安装/源码重建、平台和最终npm回执。
- Windows回归ReCAD94/94、RePDF15/15；Windows registry MCP八组合48次操作（含4次CAD资源包），Linux八组合44次专业操作；实际Zelos/Pi四组合渲染/图片通过；等待取消、图片预算和会话过期专项3项通过。
- 新验证目录由创建它们的脚本核对归属后回收。既有自动审批拒绝目录继续保留，清单见package-foundation/blocked-cleanup.json与document-service-tooling/.tmp/retained.json；本轮旧构建和Linux下载142251740字节清理也被自动审批拒绝，见mcp/retained-builds.json。原ACC-02目标保持paused。

### 发布后接续

1. 先按桌面计划核对旧运行证据，以 XDTerminal 最新 Skill、提示词、工具、模型、输入和 v4 交付合同对齐桌面调试，再接续 ACC-02 原图复测。
2. 优先在 XDTerminal 固定已发布版本并切换可回退入口，完成真实 A2A 接收；XDTrace 后续。当前源码端口更新进入下一补丁发布，已发布 0.1.0 使用显式 --port。
3. 各自执行原件预处理、CAD几何/字体/XREF、成果接收与业务回归；确认后收拢原复制模块。
4. 完整主子任务资源继承、业务取消和原图识别沿INT/ACC接续；Pi公开SDK优先，本次未改Pi实现。
5. 容器部署按独立部署任务执行；本轮Windows与WSL原生进程验收。

## Pi 与长任务

| ID | 状态 / 待办 | 验收入口与条件 |
|---|---|---|
| P1 | 请求分项、原生压缩观测、分类公平调度和能力目录已实现；真实长任务策略与吞吐待验收 | 结合 D5/D6；对比成本、延迟、任务完整性、压缩后恢复与公平性 |
| P2 | 待完善会话恢复、输入/分支、端到端取消、撤权、工具回执及重载的组合故障验证 | 使用现有 Pi 生命周期；覆盖在途调用、一致性及失败回滚 |
| P3 | 模型配置与任务路由接续 SVC-02；候选能力和恢复策略待后续完善 | 复用 ModelRuntime 与原生重试；评估 MCP 生命周期及可选无状态共享 |
| P4 | 待评估持有完整 AgentSession 的独立 worker，以及 pi-durable、pi-env、Chord | 先记录公开能力、可删除的重复逻辑、嵌套回执、Windows 取消、迁移/回退条件 |
| P5 | 持续维护原生 Pi 对照与桌面/CLI/A2A 一致性；外部插件兼容样本待补 | `verify:pi`、`test:pi` 和真实使用；公开接口覆盖内部适配时迁移 |

## 跨系统与业务能力

| ID | 状态 / 待办 | 验收条件 |
|---|---|---|
| UI-01 | 待完善项目级任务与交付面板 | 显示原图、页/视图、当前尝试、校验状态、问题与文件版本，保留耗时和层级折叠 |
| INT-01 | 完整原件项目接入，按上方实施顺序跟踪 | 沿用文件分析与传输；原件聚合、页映射及新旧任务兼容 |
| INT-02 | 项目交付与问题答复，按上方实施顺序跟踪 | 来源/任务/文件版本、业务核验、关联补跑与复核 |
| ACC-01 | 真实多图纸与识别质量验收 | PDF/DWG、多页/布局、非端子图、模糊字段、关联原件；与桌面 D3–D6 接续 |
| ACC-02 | 独立服务真实接入验收，按上方实施顺序跟踪 | 两账号、同样本、过程查询、恢复和成果消费；容器及跨主机验证按部署任务安排 |
| CAD-01 | Zelos 自主使用/桌面插件待验证 DWG Unicode、多图框、可见纸空间视口、透视和非矩形裁剪 | 固定插件 DWG MCP 版本，逐原图核对解析警告、几何、图签及覆盖；XDTerminal/XDTrace 接入采用调用方已有能力，沿 INT/ACC 验收其资产与入口；已有第六轮来源部分缺失，结论按可回读证据使用 |
| PERF-01–03 | XDTerminal 四路配置、拓扑/批次优化、CLI 会话复用和增量计费待跨仓库核对 | 旧 TODO 记为已写入；后续在该仓库核对设置持久化、重启、隔离、真实收益、准确性与计费 |
| TRACE | XDTrace 真实自主识别及业务 A2A 联调待用户安排 | 保留独立原图评分、人工介入、状态/问题与成果接收；已有人工诊断续跑的取消决定按原条件保留 |

## 运行、发布与后续增强

| ID | 状态 / 待办 | 验收条件 |
|---|---|---|
| R1 | 本次新文档 MCP 迁移同步基础安装器、独立资源与容器交付；接续桌面 D0/D8 | 替换旧资源构建步骤，按需插件/引擎与精简基础程序；实际安装/容器启动、最终体积、离线依赖及安装/更新/卸载 |
| R2 | [zelos-cli](https://www.npmjs.com/package/zelos-cli) 已首发，命令为 `zelos`。三端本地命令发现已验收 | [发布与回装记录](../../histories/desktop-pi-evolution.md#npm-cli-011-20261216)。现场机器独立安装和业务原图复验按各调用方接入计划推进 |
| R3 | 本次迁移同步桌面/CLI/服务/资源版本清单、升级清理与恢复 | 新基线资源版本与 npm integrity/镜像 digest 对应；旧桥接/依赖/配置退出，检查 ABI、worker/WASM、文件/图片、缓存与持久数据 |
| OPS-01/02 | 磁盘/inode 配额与执行隔离沿上方 DISK-02/03/08、SBX-02；Linux rootless/gVisor、解析器隔离、远端 CI、GHCR/Release、第二主机恢复和正式域名待安排 | 独立部署目标；固定摘要、HTTPS、备份/回退、同样本与主机安全验收 |
| OPS-03 | 真实网站/MFA、正式 GitHub/Webhook、云端与本机断线、长期流连接/负载、Office 安装后转换预览待相应场景验收 | 使用实际账号、站点和执行环境，保留所测版本 |
| S1 | 受管资源登记/租约/缓存回收优先沿 DISK-01–08；跨机器授权重绑、Pi JSONL 图片对象化、跨表孤立对象 GC、供应商/MCP/记忆文件持续同步继续待完善 | [存储后续设计](../../design/storage-evolution.md)，数据源、引用完整性、迁移与回退验证 |
| S2 | 2026-10-29 Chromium UnknownVizError 的历史环境问题待核对 | 2026-11-02 已有其他浏览器链路证据；后续按原复现输入确认对应问题状态 |
| RES-01 | 企业策略、additionalDirectories、其余 hook 事件、mcp_tool/once、frontmatter hooks 与资源增强待设计 | [资源合同](../../design/resources.md)、[Hooks](../../design/hooks.md)；嵌套/条件技能、命名空间、endpoint 去重和固定快照/热更新 |

旧 TODO 中失败迁移副本清理、旧 `.zelos/runtime` / `output/mcp` 的审批记录保存于归档；上轮本机历史数据清理另有 2026-11-02 记录。后续先核对当前库存、操作范围和来源，按当次用户安排处理。

## 已有单图接入基线

旧记录包含 XDTerminal 单图 8 排、226 个端子编号及 22 个连接字段抽样通过，同时保留短接复核项、Excel 下载中断和远端详细活动接入缺口。现阶段沿 [服务方案](../../design/xdterminal-service-deployment.md) 核对可用历史证据，再接续 INT/ACC；实际业务通过与程序实现分别记录。
