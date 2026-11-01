# Pi 1.4 请求观测、分类调度与能力目录实施

本轮承接 `pi-sdk-audit-2026-10-31.md`，保留固定 Pi 1.4.0、前轮四项行为修复与正式发布签名门槛。新增内容使用公开 SDK 接口，内部兼容合同保持 19 项模块、四组成员。

## 复用核对与实施入口

| 事项 | 固定版本已有能力 | 本轮复用与宿主补充 |
| --- | --- | --- |
| 请求遥测 | `createModels` 自动产生 `pi.ai.request`、首事件、内容块数、usage、cost；`ModelRuntime` 缺少该 observer | 用公开 `createModels`、`lazyStream` 包装单次原始调用；保持原始模型、上下文和 options 对象进入现有 ModelRuntime。宿主只保存数字、标识和耗时 |
| 输入开销 | `getCurrentSystemMessage`、`getCurrentTools` 和公开 estimate 函数 | 重放当前提示与工具集合，分开记录系统、schema、技能目录、已加载技能、历史、图片；包含技能读取回执与内联 `<skill>` 内容 |
| 压缩 | SettingsManager 原生设置、按模型覆盖、原生重试和 compaction 事件 | 记录实际生效配置、前后 token、摘要请求、耗时与结果，配置仍经原生设置解析；保留用户自动压缩开关 |
| 调度 | Pi 工具顺序、执行模式和嵌套工具管线 | 宿主负责跨任务共享执行容量；将两层占槽队列改为一个有读写约束的公平 admission 队列 |
| 统一目录 | 原生工具注册、active/callable、exposure、prepareLoadout、Skill loader | 直接投影原生信息并捕获最近请求实际声明；合并 MCP 路由、宿主权限模式、资源版本与 schema 估算 |

`model-observation.ts` 的公开 Models facade 使用空认证适配并透传原始调用闭包。facade 生成的认证、headers 和规范化结果只服务于 observer；实际请求继续由原来的 ModelRuntime 处理。真实 SDK/HTTP/worker 回归验证请求次数、认证、headers callback 和原始 options 身份。上游 ModelRuntime 公开支持同样 observer 后，可以删除 facade，保留宿主数据投影。

## 请求与压缩记录

普通对话、自动压缩、手动压缩、分支摘要进入同一观测器。每个逻辑请求保存 `model_request` 事件：requestId、runId、purpose、请求模型、输入分项、首事件/首内容/首段正文、总耗时、完成状态、供应商 usage、缓存占比和 SDK 价格计算。企业 worker 的遥测句柄继续留在所属进程，宿主在回传事件上完成观测。

来源分别标注为 `pi-sdk-estimate`、`provider-reported`、`pi-sdk-pricing`、`host-monotonic`。分项按当前原生提示投影估算；供应商的额外协议、图片处理与 tokenizer 差异由实际 usage 反映。持久记录只含计数和安全元数据。现有 usage ledger 独立维护计费幂等。

原生流的 `result()` 会在终态事件推送时解析，observer 与源迭代器的清理可能稍后完成。适配器分别等待原生观测与源流完成，使 `result()` 消费及终态迭代都先记录指标再结束。认证失败、取消和抛错仍保留状态；全零 usage 省略供应商测量字段。原生 `<available_skills>` 目录和带 name/location 的已加载 `<skill>` 正文分别归类，覆盖 section 提示与展开后的完整系统提示。

上下文面板显示最近 20 次请求，可切换对话与摘要记录；账号范围内的诊断导出包含最近 100 条，并保留总事件计数。每条记录完整保存在任务事件库。自动压缩事件增加耗时、配置、摘要 usage 次数；手动操作保存 measurement 与原生压缩结果。保留当前默认压缩参数，后续用真实长任务记录对照原生 `compaction.reserveTokens`、`keepRecentTokens` 和 `modelOverrides`。

## 分类公平调度

`ExecutionScheduler` 只负责宿主 admission，采用类别 → 项目 → 任务轮转。项目标识从服务端任务记录派生。读写冲突按工作空间和隔离子任务判断；同任务的等待顺序、公共工作空间写入屏障和已有权限检查继续生效。

普通执行默认 8 槽、128 等待位。长计算与 MCP 合计最多使用 7 槽，保留一个槽给交互/文件类；只有一个槽的配置正常串行运行。上下文读取、插件 RPC、插件回复/关闭沿用独立容量，确保阻塞中的插件仍能收到控制消息。

修复前，全局槽先被占用，再等待子任务读写锁；单个子任务的连续写入会占住多个全局槽。新队列直接挑选满足读写约束的调用，未获准调用保留在等待队列。回归以一个子任务 8 次写入积压加 3 个独立子任务验证，四个子任务同时启动，积压写入保持顺序。

本地终态回执记录排队、执行、取消后清理耗时；worker 传回服务器并随执行回执持久保存。诊断读取仅投影有限数值字段。全局槽在 operation 与清理返回后释放，排队取消立即落终态回执。

## 统一能力目录

目录由 `getAllTools`、`getActiveToolNames`、`getCallableToolNames`、`getToolDefinition` 和 ResourceLoader 生成。记录注册工具、曝光方式、活动状态、可调用状态、prepareLoadout 存在性、声明 hash/估算 tokens、目标环境、权限检查位置以及 MCP 定义版本。Skill 记录来源、可由模型调用状态、内容 checksum 和目录开销。

最近请求的声明集合直接来自实际送入流函数的上下文。目录查询不执行 prepareLoadout。MCP 动态注销后，Pi 可能保留注册元数据；目录用最近请求声明及原生活动状态反映生效情况。缺失 sourceInfo 的宿主资源标记为 unknown，仍可正常执行。

目录变更以 `capability_catalog` 事件留档。运行中查询原生会话，释放会话后诊断读取最后快照。账号权限检查复用现有任务诊断入口。

## 验证与交付记录

源码验证完成：固定升级门槛为 28 个测试文件、138 项；最终使用同一已构建代码合并 10 个执行、项目、资源与 A2A 测试文件，合计 **38 个文件、202 项通过，0 失败、0 跳过、0 取消**。最终日志为 `.qa/pi-full-fix-final-regression-20261031.log`。版本与架构门槛覆盖 319 个源码文件，内部合同保持 19 项模块和四组成员。

前端 **191 项通过**，构建通过；发布合同 **30 项通过**；桌面回归最终 **39 项通过**。桌面升级助手的初次并发回归触及固定的短等待窗口，独立复验通过；测试改为等待完整完成标记、保留错误日志，并与实际启动等待预算对齐，整组复验通过。UI 实看通过 ego-browser 完成，验证窄上下文面板、六项开销、缓存和延迟，以及对话/取消摘要切换，记录保存在 `.qa/ego-pi-fixes-20261031/`。UI 演示使用固定测量夹具。

组合回归使用实际 Pi 会话、HTTP 模型夹具、MCP 和模型 worker、认证 WebSocket、独立桌面执行进程、Windows 进程树及真实文件。覆盖手动摘要计费幂等、取消清理、工具回执重放、四路子任务自动补位、项目交付冻结与下载、资源在途重载和重启恢复。修复旧存储路径夹具、补齐协调夹具的原生待投递队列；执行测试入口先准备声明的技能私有环境，交付测试复用本机固定版本 Python 缓存。

CLI 包 `release/zelos-cli-0.1.0.tgz` 已完成真实 npm 安装验收：17 项安装后功能测试及六组生命周期检查通过，涵盖中文/空格目录、固定 Pi 版本、离线搜索、Skill/MCP/hooks、会话恢复和配置共享；重新安装后会话接续，卸载后保留会话与配置。首次安装遇到 npm `ECONNRESET`，重试后的完整结果见 `.qa/pi-full-fix-cli-verification-final-20261031.log` 和 `release/npm-verification.json`。

桌面内部包 **`0.1.0-6e091cf1f9cf`** 已生成并安装至 `C:\Users\zhouh\AppData\Local\Programs\Zelos`，随包 Pi SDK 为 **1.4.0**。安装器 **485.43 MiB**，载荷 **1,194.80 MiB / 31,347 文件**，通过既有大小和文件数量预算；安装器 SHA256 为 `aafa5d37baded89d920cf85165c1e69f735ac24f621a8db0976317b7cc980801`。内部渠道使用未签名包，正式发布签名门槛保留。

发行展开版与实际安装版分别通过 **18 项运行验收**，包含逐文件大小/SHA256、随包 Node/Pi/native 模块、Unicode DWG、PDF/CAD MCP、内置 npm、Pi 实际工具、文档生成、离线 OCR、技能资源、WebSocket 执行及退出/重启数据保留。验证使用独立测试资料与本地模型协议夹具。报告分别为 `.qa/pi-full-fix-desktop-unpacked-verification-20261031.json` 与 `.qa/pi-full-fix-desktop-installed-verification-20261031.json`。

旧程序备份保留在 `C:\Users\zhouh\AppData\Local\Programs\Zelos-backup-20261031-203208`。安装结果见 `release/result.json`，发行逐文件清单见 `release/desktop-package.json`；完整验收索引见 `.qa/pi-full-fix-summary-20261031.json`。执行镜像与服务离线包本轮待重新构建。

真实图纸的识别准确率、四路长任务的成本/延迟与部署接入继续按 `docs/TODO.md` 的实际运行合同记录。Durable/Env/Chord 的独立评估以及上游 HEAD 的 Tool Search、工具顺序等演进保持跟踪。
