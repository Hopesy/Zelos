# Pi 接入与上游升级合同

更新：2026-12-15。当前固定 Pi 1.10.0，pi-code 1.10.3。继续采用“完整复用 AgentSession、优先公开 API、集中管理必要内部适配、按行为回归验收”的路线。最新源码对照、升级修复与技术判断见 [Pi 1.10 接入](#pi-110)。

<a id="native-thinking-levels"></a>
## 思考档位与原生能力

2026-11-24：模型设置、对话选择、CLI 与新配置发布复用 Pi 公开 `getSupportedThinkingLevels` 和原生 `thinkingLevelMap`。Zelos 从现有五档语法中提供模型支持且同名生效的选项；`model-capabilities.ts` 集中解析，`model-runtime.ts` 复用同一元数据构造请求。切换供应商模型时，支持的原选择继续保留，其余默认选用目标模型的最高可用档并在界面展示。显式无效档位在执行前返回支持列表。

DeepSeek flash 的原生选项为 `low / high / max`。其 Anthropic 协议通过 Pi 的 `forceAdaptiveThinking` 发送 `output_config.effort`，三个选项均按同名发送。DeepSeek 官方将 `medium` 与 `xhigh` 列作 `high` 的兼容别名；新配置使用原生名称，避免用户选择与实际生效值出现歧义。依据：[官方思考模式](https://api-docs.deepseek.com/zh-cn/guides/thinking_mode/)。

历史任务和已发布的固定 profile 保留原始载荷、摘要及恢复语义。界面显示旧值并提示选择当前模型支持的档位；新配置及新的显式选择执行校验。CLI 原生配置、供应商凭据及调用方用途引用继续使用各自原有格式。

## 1. 职责与依赖方向

2026-11-01 基础包精简核对：已检查 Pi 1.4.0 的 `DefaultPackageManager`、`DefaultResourceLoader`、`loadSkills` 和 MCP 公开入口。业务运行二进制的固定哈希归档、离线导入、平台匹配和宿主文档 worker 的 Node 依赖解析继续由既有能力资源适配提供。此次扩展 `documents`、`pdf-connector`、`legacy-storage`，复用原有准备、共享、取消、校验及缓存流程；Pi 的包管理、技能加载、会话和工具生命周期沿用现有 SDK 接口。

Pi `AgentSession` 持续承担模型会话主循环、原生会话投影、工具调用管线、扩展生命周期、上下文压缩及原生重试。Zelos 将任务、权限、持久消息、执行环境和交付合同接入这些能力。

```mermaid
flowchart TB
    UI[桌面 / Web / CLI / A2A] --> Host[Zelos：任务、权限、消息、交付]
    Host --> Public[Pi 公开 API：AgentSession / SessionManager / 扩展工厂]
    Host --> Compat[集中兼容层：版本、固定接口清单、行为适配]
    Compat --> Private[已登记的 Pi 内部接口]
    Public --> Pi[Pi 模型会话与工具管线]
    Private --> Pi
    Pi --> Transport[Zelos 执行传输与回执]
    Transport --> Local[本机 LocalExecutor]
    Transport --> Cloud[云端执行环境]
    Gate[构建门槛与行为回归] -.校验.-> Compat
    Gate -.校验.-> Public
```

| 能力 | 复用 Pi 的部分 | Zelos 的职责 |
| --- | --- | --- |
| Agent 会话 | `createAgentSession`、原生循环、事件、会话文件与投影 | 主子任务、租约、调度、持久 outbox、业务状态与恢复衔接 |
| MCP | 官方 MCP 扩展、工具发现、Tool Search、曝光规则、Codemode | 账号配置、凭据、云端/桌面传输、权限、超时、回执 |
| Skill 与项目资源 | 原生技能与提示模板语义、资源加载能力 | 项目和账号作用域、快照、资源传输、文件访问检查 |
| 插件 | 官方扩展加载器、生命周期、工具/模型/命令注册 | 插件进程、RPC、宿主能力代理、交互呈现、状态同步 |
| 工具执行 | 工具 schema、参数准备、原生调用管线、输出格式及截断 | 文件作用域、执行容量、批准、取消、执行记录和成果归属 |
| 上下文管理 | 原生投影、估算、压缩准备、压缩与恢复语义 | 操作事务、持久状态、版本冲突、审计、用量与业务事实 |
| 桌面与服务 | 共享同一套会话和工具合同 | 桌面连接与本机执行、服务 API、A2A、业务交付 |
| 桌面任务浏览器 | `ToolDefinition`、原生工具调用与扩展嵌套执行、会话权限/hooks | 复用 DeviceExecution/LocalExecutor 接通 Electron Main 页面、CDP 和统一侧栏；见 [浏览器合同](browser-workspace.md) |

业务代码直接使用 Pi 的公开类型和公开 API，保持原生能力可见。适配层集中处理上游实现细节；插件 JavaScript 仍在已配置的隔离执行进程运行。

2026-11-05 文档 MCP 迁移进一步统一工具定义来源：运行时通过 Pi `McpClient.listTools()` 发现，场景连接复用项目 MCP 授权入口，随后复用官方 MCP 扩展、Tool Search 与 Codemode；移除宿主静态工具 schema 和生成步骤。缓存、任务快照与定义摘要用于展示、授权和追溯，具体生命周期见[文档 MCP 工具发现](document-services-packages.md#zelos-的-mcp-工具发现)。

### 完成核验与原生接续

`AgentCheckpoint` 通过 Pi 公开 `agent_before_settle` 扩展检查宿主核验状态，返回 `continue:true` 和隐藏的 `zelos-verification` custom message，继续由原生会话推进。`AgentExecution` 维护每轮最多两次的核验请求及 `completion_review` 记录；计数跟随执行状态，资源扩展重建保留本轮计数，新一轮运行重新计数。已成功的写入和发布沿用原回执与文件版本。

2026-11-05 第七轮原件验收发现：第一次自动核验后再次执行命令或确认协作消息会使完成结论失效；旧的一次性 `verificationRequested` 标志使后续收尾缺少重新核验机会。现行实现允许第二次原生接续，次数耗尽后沿既有 `finish()` 判定保存待核验状态。明确 completed/blocked/waiting、工具主动终止、已处理输入、输出截断、压缩恢复失败及只读计划沿各自结束流程；在途子任务沿协调等待，不确定工具回执沿操作核对流程。用户取消继续使用 Pi 信号和宿主停止记录。

`finish_task` 继续检查文件、计划、子任务、项目交付及回执。自动接续只请求模型完成实际核验，调用与耗时沿现有模型观测统计。协议回归覆盖后续 Bash、晚到子任务交付/确认、重复遗漏、未知回执、取消、扩展重建和状态保存失败，并核对原成果 SHA256 与发布次数。版本和完整原件复测状态见 [持续实施记录](../histories/desktop-pi-evolution.md)。

### 未注册工具连续空转恢复

2026-11-06 原图实测出现模型连续调用 `codemodule_placeholder`。Pi 1.4 的原生参数准备先返回 `Tool … not found`，该分支早于 `tool_call` / `tool_result` 扩展；后续模型请求仍由原生循环推进。Zelos 使用公开 `turn_end`、`getToolDefinition()` 和 `getActiveToolNames()` 增加宿主恢复扩展，继续保留 Pi 原始错误、工具调用与会话记录。

仅当一整轮的全部工具调用均指向当前未注册名称，且每项结果精确匹配 Pi 的未找到工具错误时计数。连续第3轮追加隐藏 `zelos-tool-recovery` 消息，列出实际活动工具及已有 Tool Search/Codemode 发现入口；连续第6轮保存 `tool_recovery:exhausted` 并沿现有执行失败路径停止，主子任务接续沿既有协调与恢复机制处理。注册工具的尝试、混合批次或正常回答重置连续计数；取消、明确任务结论和工具终止沿原状态处理。每轮执行重新计数，资源扩展重建复用当前执行状态。

该扩展只提供恢复信息与停止条件；已有操作回执、文件和原生历史保持，调用名称与参数由模型按当前 schema 重新选择。实测版本、协议回归及安装复测分别记录在[桌面计划](../exec-plans/active/desktop-continuity.md)与[实施记录](../histories/desktop-pi-evolution.md)。

### Bash 执行目录与命令传输

Pi 的 `createBashToolDefinition(cwd, options)` 提供原生参数、结果结构与输出处理，宿主执行器提供实际工作目录。`WorkspacesService.shellWorkingDirectory(task)` 返回命令所在环境的目录，生产云端为 `/work`；本机验收夹具返回独立测试任务目录。系统提示、工具描述与执行传输共用该目录，命令文本原样传递，Shell 前缀沿既有设置处理。

2026-11-05 真实验收发现，文本替换 `/work` 会改动脚本字面量，例如 `base + "/work/file.json"`，并造成路径重复。因此本机夹具移除命令替换，通过 Pi 公开 `createLocalBashOperations` 复用进程、超时和取消能力。专项覆盖 heredoc、脚本字符串拼接、相对/绝对路径、超过50KiB的数据处理、Pi后续请求、持久回执及发布下载；所测版本和结果见 [持续实施记录](../histories/desktop-pi-evolution.md)。

### Codemode 图像输出

Pi 的公开 `ToolDefinition.outputSchema` 与结果 `structuredContent` 控制脚本工具的返回值。原生 `read` 对文本返回字符串，对图片返回 `{type:"image",data,mimeType,note}`；脚本用 `image(await tools.read({path}))` 将像素送入后续模型请求。宿主 `view_image` 沿相同图像块形式声明输出，并使用 `image(await tools.view_image({path}))`。MCP 工具仍按实际合同返回 content 列表，图像块逐个交给 image(part)。直接工具调用继续沿Pi原生content处理。

结构化数据声明与图像转交均复用SDK公开能力；脚本把图像对象交给text或return时会形成base64文本，因此提示要说明具体返回形状。回归检查实际provider收到的图片块与原始字节，同时核对文字部分保留文本内容。2026-11-05修复的构建/实测状态及原始失败证据见 [持续实施记录](../histories/desktop-pi-evolution.md#第二轮终态与来源合同修复)。

固定Pi的read公开参数为path/offset/limit，ReadToolOptions提供整图缩放与文件操作适配。2026-11-05在现有view_image增加可选region:{x,y,width,height}薄扩展：坐标采用解码后、已应用EXIF方向的原始图片像素，整数框通过范围校验后按原分辨率裁成PNG。结果source与持久visual_observation保留输入SHA256、发送图片SHA256、原始尺寸、region和imageToSource仿射矩阵；整图保留原字节，权限、取消、图片容量限制和Pi工具管线继续复用。codemode调用可用const v=await tools.view_image({path,region}); text(v.note); image(v)。

第七轮还观察到Agent自编旋转脚本的坐标错误，导致派生图为空白。固定Pi公开`resizeImage`提供尺寸与文件大小缩放，旋转及源坐标回映由既有`view_image`薄适配补充：可选`rotate:0|90|180|270`按顺时针执行，顺序为应用EXIF方向、按源图region裁剪、整数90度旋转；沿用既有canvas依赖和2500万源像素预算。source.rotation、输出SHA256与imageToSource同时进入Pi结果和持久观察；矩阵描述像素边界，像素中心采用(u+0.5,v+0.5)。调用示例为`const v=await tools.view_image({path,region,rotate:90}); text(v.note); image(v)`。像素逐点与provider实际图片回归记录在同一history。

XD输入的高清重叠视图已经保留原始渲染像素，局部取证在已提供的视图上进行。裁图坐标先按imageToSource回到该视图，再用views.json.page_bbox_norm映射回原页；图片摘要与PDF页摘要分别沿工具回执和冻结manifest追溯。调用方负责字段分列、完整短接组和业务证据记录，Zelos保持通用图像工具。

桌面与服务端共用 `image-view-tool.ts` 的 Pi `defineTool`、参数/输出 Schema 和图像结果构造。服务端提供 `workspacePath`，桌面通过 `DeviceExecution` 转交 `LocalExecutor`，沿授权目录、20 MB 图片预算、执行队列、取消及持久回执读取原件。返回前复查目录授权与信号；视觉模型配置控制目录曝光与执行。路径参数支持 Windows 深层目录，像素、旋转和源坐标算法统一复用 `visionImage`。2026-11-05 安装版实测发现桌面装配遗漏该工具，源码补齐后本机44项通过；b902b6fb9625完整安装21项确认provider实际图片字节与坐标回执，完整Pi结果及原图质量对照见同一实施记录。

裁剪新增16项像素/方向/范围/取消检查及最终Pi全量175/175通过，codemode集成含于其中。真实deepseek-flash局部图自主选择8个裁剪区域，三行字段及两组短接6成员通过，51.4秒、8次模型请求；核验器的整图上下文证据/JSON属性顺序误报在image-crop-live/{report,review}.json分别保留原始报告与只读复核。随后第五轮完整原件自主流程使用48次实际裁剪，两页XD接收及Excel回读通过；固定样本设备33/33、外线11/11、功能19/19、四组短接10/10成员，保护244/244编号。该轮19分48秒、245次请求；全图字段/拓扑与电缆出口继续验收，详细口径在logs/service-live-20261105/drawings-crop/acceptance-summary.json及同一history。

## 2. 接入层布局

- `apps/server/src/pi/contracts.mjs`：唯一内部模块清单，保存版本、模块路径、导出类型及使用原因，并定义四组内部成员合同。
- `apps/server/src/pi/compatibility.mjs`：按固定标识延迟导入、检查实际安装版本及导出、复用模块缓存；只返回清单中声明的符号。Codemode 文档仍取自同一已验证安装包。
- `apps/server/src/pi/session-compat.ts`：四处会话成员适配，包含调用前的合同检查。
- `apps/server/src/pi/tool-loadout.ts`：通过公开 `getCurrentTools` 为显式使用宿主工具的会话重放工具选择；主会话与异步 MCP 目录共用，覆盖压缩前的声明和移除记录。
- `apps/server/scripts/verify-pi.mjs`：复用同一清单验证依赖锁、实际依赖树、版本、公开导出、内部导出和原型方法。
- `apps/server/scripts/verify-pi-boundary.mjs`：解析源码 AST，检查分散的 Pi 深层导入、安装路径解析、内部成员访问和动态适配器名称；白名单限定到上述三个具体文件。
- `scripts/verify-pi-runtime.mjs`：核对服务与执行镜像版本及 worker 的相对模块依赖。

加载器自身保持轻量。导入加载器时只加载合同数据；调用方首次请求具体适配器时才导入相应 Pi 模块。独立 worker 沿用自己的进程状态和初始化顺序。

本轮切换到公开入口的接口包括 `VERSION`、`detectSupportedImageMimeTypeFromFile`、`getCurrentSystemMessage`、`getCurrentTools`，以及 `@earendil-works/pi-ai/utils/estimate` 的两个估算函数。`pi-ai` 已声明为服务运行依赖，并加入 CLI 运行依赖清单。AST 解析器只属于开发依赖。

## 3. 当前内部适配清单

这些模块共 18 项，固定名称见代码清单。升级评审应逐项检查上游是否已提供公开替代入口。

| 标识 | 保留原因 |
| --- | --- |
| `extensions`、`outputGuard` | 在插件 worker 中加载扩展并保留 stdout RPC 通道 |
| `promptTemplates`、`resourcePaths` | 保持原生模板展开和显式用户目录的路径语义 |
| `cacheStats` | 原生缓存命中、浪费及 TTL 诊断 |
| `mcpServers` | 原生 MCP 配置检查与有序曝光规则 |
| `compaction` | 手动维护预览复用原生压缩准备及投影估算 |
| `toolPaths`、`imageMime` | 执行系统路径解析和受控文件读取后的图片缓冲区类型检测 |
| `toolManager` | 定位 Windows fd；宿主保留静默进程、排除目录和候选条目预算，路径匹配与结果截断沿用 Pi 1.10 语义 |
| `modelScope`、`modelsStore` | 原生模型匹配及账号作用域模型目录存储 |
| `providerComposer`、`modelConfig`、`httpDispatcher` | worker 中的原生 provider 组合、显式配置及企业模型代理超时 |
| `llamaClient`、`huggingFace`、`llamaProvider` | 复用原生本地模型服务、下载目录及 provider |

四组成员适配具有具体用途：

| 合同 | 涉及成员 | 保持的行为 |
| --- | --- | --- |
| `pendingInputs` | `_pendingNextTurnMessages` | 租约释放时移除宿主持久 outbox 的临时副本，保留其他来源的 nextTurn 消息 |
| `maintenance` | `_refreshFinalizedContext`，会话和扩展 runner 的 manager 绑定 | 维护时让两个原生读取入口指向同一快照，并更新原生消息投影；调用方持有独占维护租约 |
| `nestedTools` | `_executeNestedToolCall` | 等待远程插件参数准备后进入原生验证和调用，重载时更新回调，保留取消信号 |
| `pluginEntries` | `_appendEntry`、`_buildIndex` | 先经公开 writer 验证，再保存 worker 返回的节点 ID、父节点关系与标签 |

构建检查覆盖已登记导出和原型方法；实例字段在适配器调用时检查，并使用真实 Pi 会话回归。形状检查之外，还需行为测试确认语义，例如异步准备与参数验证的顺序、压缩后的恢复、插件标签和消息归属。

## 4. 上游升级流程

1. 阅读 Pi 变更记录与公开导出，逐项核对会话、模型、工具、MCP、扩展和压缩行为。优先将已有内部适配迁移到新增公开接口，并删除对应清单项。
2. 统一修改服务、执行环境中的 Pi 固定版本与根锁文件；在完成兼容评审时更新 `PI_COMPATIBILITY_VERSION`。`pi-code`、`jiti` 沿用各自的固定版本和已有接口检查。
3. 从仓库根目录执行 `pnpm install --frozen-lockfile`、`pnpm run verify:pi`、`pnpm --filter @zelos/server run build`。
4. 从根目录运行 `pnpm run test:pi`：先构建，再运行脚本列出的固定回归集合，覆盖接口合同、原生一致性、输入、维护、Codemode、插件重载、MCP、持久消息、执行和恢复，以及 1.4 的摘要预算、split-turn 指令、OAuth、遥测完成时序、工具冷恢复、分类调度和能力目录。按升级涉及的能力补充专项测试。
5. 打包后检查桌面、CLI 和执行镜像中的实际版本与 worker 文件依赖。执行镜像显式复制 `pi/contracts.mjs`、`pi/compatibility.mjs`，CLI 与桌面随 `dist/pi/` 分发。
6. 完成安装和运行验证，按项目验收合同执行真实图纸任务，记录四路子任务推进、成果核验、恢复和 XDTerminal 接收情况。

常规后端构建会执行源码架构检查和 SDK 合同检查；桌面构建通过后端构建执行相同门槛。CLI 的标准打包命令也先执行 `verify:pi`。新增内部调用需要在清单中说明用途，并增加有实际行为意义的回归覆盖。

## 5. 实现与验证记录

<a id="pi-110"></a>
### Pi 1.10 接入

2026-12-15 按用户要求升级。服务端和执行环境使用同版 `@earendil-works/pi-*`。新增 `pi-schema` 单版本检查，工具参数转换继续通过 Pi 原生管线执行。普通 JSON Schema 的标量和数字字符串按声明转换，审批与执行共享校验后的参数。新版 `find` 多取一条以区分恰好达到上限和实际截断，Windows 搜索以指定根目录匹配相对路径。

Windows Git Bash 长命令改用公开 `createLocalBashOperations`，清理 `shell` 私有模块适配。工作区 Hook 保留事件标准输入，命令分开发送，详见 [Hooks](hooks.md)。新版 `SettingsManager.getNotices()` 提供分项开关，原 `showCacheMissNotices` 由 Pi 原生迁移，显式 `notices.cacheMisses` 优先。

Codemode 保留 SDK 的 `prepareLoadout`、`api()` 和待注册命名空间处理。宿主在基础工具说明中提供 `read_harness_docs`、工具发现、图像回传及审批等待约定。官方 MCP 扩展负责注册待连接命名空间，Zelos 仅在首次重放会话工具选择前等待本地授权目录登记，实际业务连接沿宿主既有传输加载。

隔离插件的 `prepareLoadout` 从 Pi 公开的 `getAllTools()` 快照获取工具说明。worker 在进程内重建 `getPromptGuidelines(name)`，查询缺少说明的工具时按 SDK 约定返回空数组。版本核对与回归见[本次升级记录](../histories/desktop-pi-evolution.md#pi-upgrade-20261215)。

### 1.10 行为回归与发布

- OpenRouter Images 走 Pi 的 `POST /images`，夹具返回 `data[].b64_json` 和 `media_type`，核对费用、实际归档字节与授权下载。grep 仅在发现额外匹配时显示截断提示。
- 隔离 worker 按 Pi 注册对象中的 `messageTypes` 选择 Markdown 转换器，保留原生流式状态和显示宽度，继续跳过已隐藏内容。
- 同步模型查询通过会话内的模型目录快照提供。支持分块的 worker 接收脱敏后的目录，按内容摘要判断变化，在会话首次同步和目录改变时传输。分块与历史条目共用有序通道，最后一块到达后才启用新目录。插件按调用解析独立对象。会话结束或重载时释放缓存。旧桌面 worker 保留原有快照协议。
- 上述四个文件纳入 `test:pi`。服务镜像按指定 main 提交运行服务端回归，正式版本按标签提交运行全量回归，详见[发布操作](service-deployment-runbook.md#windows-局域网在线更新)。

### Pi 1.4 升级

服务、执行环境、根 overrides 和锁文件已统一到 1.4.0。修复冷恢复工具停用状态、split-turn 分段摘要指令、新 telemetry 字段的进程传输，以及 SDK 摘要 OAuth 认证重入；具体复现和验证见 [本轮复审](../histories/desktop-pi-evolution.md#pi)。内部适配清单保持 19 项模块和四组成员，新增工具恢复使用公开 API。

最终冻结安装、版本/架构门槛和后端构建通过；`pnpm run test:pi` 的 24 个文件共 119 项通过，扩展验证去重后额外 56 项、依赖与打包合同 8 项通过，合计 183 项，0 失败、0 跳过。核心完整日志为 `.qa/pi-1.4-final-all-20261031.log`；证据和部署待办见 [验证记录](../histories/desktop-pi-evolution.md#pi)。

### Pi 1.3 接入层集中管理：历史基线

已完成公开 API 替换、19 项模块适配集中、四组会话成员适配集中、共享构建合同、源码检查、运行依赖声明和执行镜像 worker 路径同步。Pi 版本保持 1.3.0。

构建已通过；源码检查覆盖 315 个文件。回归使用真实 Pi SDK、实际插件/模型 worker、本机进程和临时服务数据，模型网络以受控测试端点验证协议和生命周期。

本轮同时修正了两份压缩测试使用旧存储目录的问题，统一通过 `storage.session()` 创建原生会话目录；协调测试的模拟会话补齐了新增合同检查需要的待处理队列字段。

最终验证结果：

- `pnpm install --frozen-lockfile` 通过，根锁文件及依赖策略检查通过。
- 后端完整构建、315 个源码文件的架构检查、Pi 版本与接口合同检查通过。
- 固化到 `pnpm run test:pi` 的 22 个测试文件共 **113 项通过，0 失败，0 跳过**，本轮汇总运行耗时约 209 秒。
- 工作区依赖与桌面打包合同另有 **8 项通过，0 失败，0 跳过**。
- `git diff --check` 通过。

日志位于 `.qa/pi-frozen-install-20261031.log`、`.qa/pi-integration-build-20261031.log`、`.qa/pi-upgrade-gate-20261031.log`、`.qa/pi-integration-final-20261031.log` 和 `.qa/pi-packaging-contracts-20261031.log`。

该历史基线交付为源码与构建检查，当时已安装桌面包为 `0.1.0-67890d707295`。后续桌面与 CLI 的重新打包、安装结果见 [全量修复记录](../histories/desktop-pi-evolution.md#pi)；执行镜像、离线包、真实图纸准确率、自主执行与 XDTerminal 联调的最新验收状态按 [TODO](../exec-plans/README.md) 和各实际运行记录维护。

## 6. 后续优化：先核对 SDK，再补充宿主能力

本节主线中的请求观测、原生压缩配置观测、分类公平调度与统一能力目录已完成源码接入，具体公开入口、生命周期与回归见 [全量修复实施](../histories/desktop-pi-evolution.md#pi)。固定升级门槛以test:pi所列集合为准，包含请求完成时序、分类公平队列、能力投影、附件恢复及项目生命周期组合验证。真实长任务的策略对照与部署验收继续按 TODO 记录。

2026-10-31 用户明确要求：后续持续优先复用 Pi SDK。该原则已写入根 `AGENTS.md`。每项实施前先检查当前固定版本的公开 API、原生配置和官方扩展，再决定需要添加的宿主逻辑。以下为后续工作，已有基础与新增目标分别列示。

已确定的主线依次为：请求开销与延迟观测 → 基于 Pi 设置及扩展的压缩策略验证 → 分类公平调度 → 统一能力目录。Pi 1.4 新增原生请求遥测；实测 `createModels` 产生 request span，`ModelRuntime` 当前路径尚未产生。本轮已用公开接口适配并接入宿主持久指标，保持原始调用、认证及取消链。结合 `AgentSession.subscribe`、provider 事件、原生 usage 和 SDK 估算记录每轮开销；首事件、首内容与首可见文本延迟分别标注。工具目录已复用原生注册、MCP 曝光规则、活动工具集合和 `prepareLoadout` 元数据。后续以真实长任务数据验证压缩参数，并跟踪上游 Tool Search 演进。

此外，补充以下优化方向：

| 优先级 | 方向与已有基础 | 优先复用的 Pi 能力 | Zelos 增量与验收目标 |
| --- | --- | --- | --- |
| 高 | 会话恢复、输入与分支：已有原生会话、持久 outbox 和维护事务 | `SessionManager`、原生投影、`steer` / `followUp`、`navigateTree`、`abort` / `waitForIdle` | 扩大组合故障测试：压缩中补充输入、分支后恢复、重启时未决工具与消息衔接；核对输入和副作用次数 |
| 高 | 取消与工具执行可靠性：已有执行队列、回执和取消链 | 原生工具管线、扩展工具事件、调用信号、会话取消接口 | 贯通模型、工具、插件与 MCP；核验撤销授权、断线、迟到结果和进程退出后的状态一致性，按回执恢复已生效操作 |
| 高 | 插件、Skill、配置热更新：已有原生资源加载与重载回滚 | `DefaultResourceLoader`、`SettingsManager`、`AgentSession.reload`、原生扩展生命周期 | 明确各类变更生效时机；组合验证新增、停用、加载失败和回滚，保持在途调用引用稳定 |
| 中 | 模型路由、认证与恢复：已有 `ModelRuntime` 和插件虚拟模型桥接 | `ModelRuntime` 的 provider、认证、虚拟模型注册及路由；`AgentSession` 原生重试事件与设置 | 在 SDK 路由入口补充角色和账号策略，验证候选模型能力、图像支持、窗口与费用；区分请求重试、模型切换和业务任务续跑的责任及预算 |
| 中 | MCP 生命周期与可选连接共享：已有原生 client、OAuth、目录变化通知及任务级 worker | `pi-mcp` client / transports / OAuth、官方 MCP 扩展与工具发现 | 按账号、配置版本、工作区和状态性定义连接归属；评估无状态服务共享，验证断线、认证过期、目录变更和任务结束回收 |
| 中 | 主子任务恢复与交付一致性：已有四路调度、独立会话、问题账本和成果索引 | 每个任务的完整 `AgentSession`、原生工具及事件接口 | 核验父任务重启、子任务晚到结果、重复派发、问题答复、部分成果和重试；主子任务账本及交付合同由宿主维护 |
| 后续 | Agent 进程故障隔离：已有工具、MCP 和插件进程 | 在独立 worker 中继续运行完整 `AgentSession`，复用其事件和取消接口 | 先验证运行时协议和故障恢复，再按内存、延迟及崩溃影响证据评估进程池；验证 API 存活和回执衔接 |
| 研究 | 新版 Durable / Env / Chord 与现有持久任务、执行协议的重叠 | 固定版本的 `pi-durable`、`pi-env` 和 Chord 公开接口；以其文档和一致性测试为依据 | 独立验证项目身份、账号隔离、工具幂等、故障恢复、A2A 与交付合同；记录可删除的重复代码及迁移/回退方式，当前主链继续使用 `AgentSession` |
| 持续 | 上游兼容与诊断：已有固定版本、集中适配及test:pi升级回归 | 公开导出、SDK 类型、原生事件与同版本原生会话对照 | 持续记录能力覆盖、差异和兼容层删除条件；统一桌面、CLI、A2A 的状态投影，使用同一故障夹具验证恢复 |

优先推进高优先级项目的现有能力复用和组合验证，再依据观测结果选择模型策略、连接共享与进程拆分。每项交付分别记录实现状态、自动化结果、实际运行结果和待验收内容。

### 真实会话压缩保留量实验（2026-11-06）

当前保留最近20k tokens的默认配置继续沿用。以b1d4ce完整原图轮的保护柜原生会话独立副本，调用真实Pi `session.compact`及现有`createModelRuntime`/`streamSummary`/请求观测器；原任务、成果和会话归档保持固定。源会话SHA256为`d10ca1ce993c0600b643fb0374482b4592c2251b81c653406678dfeab89ea065`。

| keepRecentTokens | 压缩前SDK上下文 | 压缩后SDK估算 | 缩减 | 摘要耗时 | 事实保留 |
| --- | ---: | ---: | ---: | ---: | --- |
| 20000 | 266863 | 37049 | 86.12% | 30.80秒 | 6/6 |
| 40000 | 266863 | 58155 | 78.21% | 35.69秒 | 6/6 |

事实检查覆盖完整源SHA、244行、1页、needs_review、caller-result路径和未解决项；检查时活动工具为空，工具执行0。第二组复用了供应商缓存，摘要cacheRead为94080，实验顺序影响计费用量；当前未配模型价格，金额继续留空。详细请求分类、usage及宿主计时见`logs/d6-native-compaction-20261106/report.json`，临时副本已回收。

下一对照使用固定完整任务，经现有`harness.compaction`配置比较更早触发与默认策略；记录继续执行后的质量、工具副作用、缓存重建及总延迟。当前百万上下文配置下，两原图完整轮压缩次数为0；Pi原生触发条件为`contextTokens > contextWindow - reserveTokens`，摘要输出预算沿1.4原生独立规则。该实验支持保留量选择，完整业务继续执行的验收另行留证。
