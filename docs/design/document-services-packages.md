# ReCAD / RePDF 独立 npm 包与 MCP

## 现行决定

2026-11-05 用户确认两个公开包：`zelos-recad`、`zelos-repdf`。此决定替代此前protocol/core/mcp六包分发方案；每个模块内部保留协议、引擎、运行生命周期与适配层。用户授权全部实现并发布，随后确认AGPL-3.0-or-later开源许可。当前状态和证据集中于[平台DOC计划](../exec-plans/active/platform-roadmap.md#共享文档能力实施计划)。

目标是各项目安装对应npm包即可接入，Zelos可仅使用MCP。代码调用、独立REST服务、stdio MCP与Streamable HTTP MCP共用核心处理及成果合同。XDTerminal/XDTrace使用各自资源与业务Skill，Zelos复用固定Pi公开工具管线。

## 默认端口与当前接续

2026-11-05 用户要求两个服务使用较少占用的端口。当前源码 CLI 统一为 ReCAD REST 18771、RePDF REST 18772、ReCAD HTTP MCP 18773、RePDF HTTP MCP 18774；stdio 使用进程管道。命令行 --port 优先于 RECAD_PORT/REPDF_PORT，再回退默认值；0 为系统分配。嵌入式 MCP 工厂沿用显式 options 与动态端口默认。每个独立 local 实例使用独立数据根；MCP remote 可连接已有 REST。

XDTerminal 的启动器、Python/Skill/Node 客户端、现行部署模板与健康检查同步 REST 默认；显式 URL/端口继续优先。现存 8072 进程保留。npm 0.1.0 已发布内容保持，当前源码默认更新待下一补丁发布；已安装 0.1.0 可直接传 --port 使用新端口。当前核验为源码实际进程，完整 registry 发布验收沿后续补丁执行。

接续采用用户最新顺序：先按 [桌面一致性合同](xdterminal-service-deployment.md#桌面验证与-xdterminal-的一致性)对齐 XDTerminal 业务资源与旧修复验收，再优先替换 XDTerminal，XDTrace 后续。

用户随后确认将新 ReCAD/RePDF MCP 纳入统一场景基线：同步 XDTerminal 的工具指引、任务资源和提示词，桌面加载同版本；按调用与依赖清单移除旧 CAD/PDF MCP 及重复文档处理适配。业务识别、坐标合并、校验与成果脚本沿用调用方资源。新基线记录实际 MCP 文件/图片调用，再承接原图质量、主子协作及持续运行验收；实施状态集中在桌面计划 D0。

用户追加确认本次同步打包和容器。独立包/镜像管理各自引擎运行依赖；Zelos 基础安装器与镜像继续保持精简，插件按需准备或连接服务。迁移覆盖构建脚本、固定依赖、能力清单、Dockerfile/Compose、端口/鉴权/卷、升级清理及实际产物验证，详见[打包合同](packaging.md#新文档资源迁移的交付合同2026-11-05)；功能回归仍用本机进程，容器交付验收在资源切换稳定后执行。

## Zelos 的 MCP 工具发现

2026-11-05 核对后移除宿主预生成的文档工具 schema 和生成脚本。连接声明仅记录固定包版本、启动方式、说明及权限；工具名称、参数、输出 schema、annotations 与能力信息通过[固定版本 Pi](pi-integration.md#pi-110) 的公开 `McpClient` 和 MCP `tools/list` 获取。场景选中的账号连接复用项目 MCP 授权入口，完成协议发现后再交给 Pi 官方 MCP 扩展、Tool Search 与 Codemode。

数据库保存最近成功发现的清单供设置页展示，任务保存自身运行时快照。`notifications/tools/list_changed` 沿既有刷新流程处理，执行时核对实际工具摘要；服务资源的固定快照继续用于可复现配置和版本漂移检查。连接列表读取与计划模式只读取元数据，场景排除、停用和工具隐藏设置继续生效。首次连接前的工具列表为空，协议发现后填充。

旧文档连接迁移保留连接 ID、启用状态和用户曝光规则，清除原预置工具与检查时间。场景连接发现核对授权时的连接版本；配置变化时重新连接。真实包测试按 MCP 返回的 schema 和专业操作回执验收，宿主源码退出维护第二份工具定义。

数字化插件的固定业务脚本使用同版本包的公开 worker 与 bundle API，复用服务的专业引擎；输入快照、租约和回执沿现有 SkillRuntime。Agent 侧文档连接继续使用上述 Pi MCP 管线。数字化运行包及其验收范围见[数字化场景](xdtrace-digitization-scene.md#当前运行方式)。

## 源码与包入口

源码来自XDTrace工作区HEAD234ee53及当时未提交内容，独立目录为桌面recad、repdf，原来源保持。两者分别维护protocol/src、src专业引擎、src/runtime、service、mcp。相邻私有document-service-tooling集中维护构建、REST客户端基础、MCP注册/传输、CLI和验收；共享源码编入每个公开包，生产运行无需相邻目录。

| 入口 | 职责 |
| --- | --- |
| 包根 | 原专业引擎 |
| /protocol | 请求、结果、资源与坐标合同 |
| /client | 轻量导入的HTTP客户端，流式上传、任务查询及成果哈希核验 |
| /runtime | DocumentStore、JobQueue、隔离worker、取消与持久状态 |
| /service | 原REST服务工厂 |
| /mcp | 官方SDK双传输工厂 |
| zelos-recad / zelos-repdf命令 | serve、mcp、doctor、setup、run |

Node>=24.13.0；MCP SDK固定1.32.2，Zod4.6.7。发布产物提供ESM JS、声明、固定直接生产依赖与公开bin；worker执行JS。统一包包含引擎依赖，remote模式延迟加载引擎。原recad/repdf文件CLI与service别名保持。

## 双传输与双后端

stdio/Streamable HTTP与local/remote独立配置，共八种组合（双引擎各四种）。local直接使用runtime，remote使用固定REST后端和独立后端凭据。服务、MCP、客户端共享documentId/jobId，额外映射表由相同持久身份替代。

- stdio：显式input-root授权输入、output-root授权导出；realpath检查；stdout纯协议、stderr诊断。EOF、信号及父进程退出触发收尾。
- HTTP：/mcp使用SDK的初始化、协商、POST/GET/DELETE、SSE与会话；每次请求校验Bearer、Host、Origin。默认最多64会话、30分钟空闲过期，被动GET流参与资源回收。外部TLS由部署入口提供。
- HTTP文件：同身份POST /v1/documents?fileName=…接收原始字节；工具使用documentId。GET /v1/jobs/:id/artifacts/:name提供流式下载、长度和SHA256；CAD资源包可POST /v1/bundles。
- 本地CAD资源包：cad_submit_bundle读取授权根中的bundle JSON，复用现有资源校验；配置资源目录与字体策略沿runtime和REST共同入口。

可选部署入口为 `deploy/compose.documents.yml`，对应 `deploy/documents.env.example`，可独立运行或叠加 Zelos Compose。该配置直接消费已发布包支持的 `--allowed-host`/`--allowed-origin`，分别固定内部服务名、回环健康检查和显式外部 Host；Origin 留空适用于省略该头的服务间调用。ReCAD/RePDF 分别使用 18773/18774、独立 Token 和数据卷，基础镜像继续保持 core。当前源码 CLI 的新默认端口仍按后续补丁发布，Compose 始终显式传端口。配置和实例连接步骤见[部署说明](../../deploy/README.md#独立文档-mcp)。

一个实例配置一种服务身份，owner为调用方任务分组UUID。不同调用项目使用独立数据根/凭据，按需要部署独立实例；多个MCP入口可remote连接同一受控REST实例。进程间共享本地数据根由proper-lockfile保护。

## 工具与持久作业

Zelos 的 stdio 本机进程按任务会话标识与连接签名派生稳定状态目录，位于执行器状态根的 `mcp/document-services/<摘要>/zelos-*`；容器执行目录使用 `.zelos/document-services/<摘要>/zelos-*`。同一任务重启继续读取引擎自己的 DocumentStore/JobQueue，独立任务与变更连接拥有各自状态。无任务标识的连接探测使用临时目录。测试覆盖关闭整个 McpRuntime 后按原 jobId 查询、重放和读取同一图片。临时协议进程目录在关闭后回收，持久作业保留期沿服务配置管理。

专业工具直接从requestSchema派生：PDF inspect/render/extract_text/page_evidence/export_pages/prepare，CAD layouts/inspect/readback/scene/render。公共工具为capabilities、open_document、job_status/wait/cancel、owner_status/cancel、read_artifact。

调用方先生成并保存UUID jobId再提交。同ID同输入恢复回执，内容冲突沿原幂等错误合同处理。返回作业身份、状态、源SHA256和操作；终态查询沿原结果schema保留坐标、布局、字体与变换证据。大证据通过artifact读取，避免工具消息携带整份几何数据。

job_wait最长30秒，progress沿SDK通知；取消本次MCP等待结束等待，job_cancel显式取消后台任务。HTTP断连保留作业，新会话按jobId查询；stdio local退出关闭自有runtime，重启读取已有终态或interrupted。remote退出释放连接，后端作业继续持久管理。

read_artifact提供metadata、text、image；stdio额外提供export。文本最多256KiB，图片最多4MiB（Base64前）以适配Zelos/Pi消息预算；大成果使用流式下载或导出。远端下载核对大小和SHA256，输出根中排他创建文件。

## 安装、运行环境和许可

当前 ReCAD 和 RePDF 使用 Node/WASM。2026-12-15 服务端、执行环境和数字化 Skill 已统一锁定 npm 正式制品 `zelos-recad@0.5.0` 与 `zelos-repdf@0.3.0`。校验以仓库 pnpm 和 Skill 的 npm 锁文件为准。前期本地制品证据见 [DOC-11](../exec-plans/active/2026-11-25-document-local-api.md#接续摘要)。

数字化 Skill 的 Python 业务依赖仍由私有运行环境管理。原生准备在隔离目录按锁文件安装文档包，再将运行依赖装入目标目录。镜像构建使用相同的 npm 锁文件和安装步骤。使用独立能力资源且未声明镜像的 v2 Skill 沿用其资源加载入口。

数据根默认由env-paths提供，显式DATA_DIR/--data-dir优先；Windows为%LOCALAPPDATA%/recad/Data或repdf/Data。活跃上传、作业和成果流在关闭时收尾，随后释放目录锁。数据、准备环境与npm安装目录独立。

用户选择AGPL-3.0-or-later。包内LICENSE、THIRD_PARTY_NOTICES.md、source/提供本项目许可、依赖来源、可编辑源码及独立重建步骤。CAD保留UPSTREAM-LICENSE、字体许可证、LibreDWG对应源码/补丁/构建配方。MuPDF/PyMuPDF的AGPL与商业双许可、LibreDWG的GPL及各字体许可按各自来源保留。

运行配置与实际安装说明见[ReCAD包合同](../../../recad/docs/package-contract.md)、[RePDF包合同](../../../repdf/docs/package-contract.md)。架构分别见两模块docs/architecture.md。

## 验收与调用方迁移

实际tarball独立安装验收涵盖两包导出/bin、无TS loader运行、新Python环境、12项专业操作、HTTP成果和严格NodeNext类型消费者；随包源码可独立重建并通过doctor。MCP八组合使用官方SDK客户端执行44次操作，覆盖图片、哈希、幂等、授权、重连及取消。Zelos通过现有McpRuntime→Pi MCP客户端验收双引擎/双传输，保持Pi实现。Windows与Linux分别留证，当前结果见DOC计划。

先发布候选标签next，registry重新安装和核验后推进latest。记录版本、integrity、体积、平台及许可。业务项目随后逐个固定依赖和迁移入口，完成原件/几何/业务成果回归与回退后收拢重复源码；原业务Skill和调用方资产继续由项目维护。容器部署按后续明确部署任务安排。
