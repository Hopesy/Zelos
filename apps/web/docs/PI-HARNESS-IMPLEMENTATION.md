# Pi 1.0.2 harness 整体落实记录

2026-10-14 文档整理：下方保留 A–G 34 项的历史实现及当时验证，不代表所有组合路径完全等价。2026-10-09 补充审查的 F01–F36、B01–B04、R01–R03 已记录整改；当前实现与验证边界统一见 [Agent 架构](../../../docs/design/agent-architecture.md#10-验证记录与代码入口)，剩余开发和真实环境验收见 [TODO](../../../docs/exec-plans/README.md)。

范围固定为 [完整审查的 A–G 34 项](PI-SDK-AUDIT-2026-09-29.md)。下表描述整改后的实现；原审查的 inventory、coverage、差异探针保留历史含义，不把“成功复现缺陷”当作修复证据。

## 逐项落实

测试文件均位于 `apps/server/test/`；表中列出主要行为证据，交付检查见文末。

| 编号 | 已落实的能力 | 主要验证 |
| --- | --- | --- |
| A1 | 空闲插件消息进入统一任务入口，创建拥有账号、消息流、取消和用量的新执行；旧租约失效。 | `harness-background-run.test.mjs`、`agent-sessions.test.mjs`：实际定时器、数据库/JSONL 对账、失效租约。 |
| A2 | 区分文字完成、输入被插件处理、纯工具终结、等待用户；副作用核验保留，无额外模型轮次凑文字。 | `pi-harness-conformance.test.mjs`、`pi-tool-pipeline.test.mjs`、`agent-reliability.test.mjs`。 |
| A3 | 41 个扩展事件及 ctx.tools 接通。边界追加的 context_edit、compaction、custom_message、custom 条目落盘，可显示内容进入消息流/组件。 | `harness-event-contract.test.mjs`：同插件原生/实际 worker 的顺序、返回、修改、错误、取消差分；`harness-session-models.test.mjs`：边界内容落盘及展示。 |
| A4 | provider+id 完整身份；预校验、串行提交、失败恢复原生模型和思考程度，数据库事件及价格同步；注销账号清除对应持久目录的可用状态。 | `harness-session-models.test.mjs`：同名模型、认证、提交故障、冷恢复及费用；`pi-harness-conformance.test.mjs`。 |
| A5 | 插件常驻，不受普通空闲池淘汰。无需调用模型即可加载命令、补全和认证目录；保留原会话状态/草稿，首次消息复用原生 session ID。 | `harness-session-models.test.mjs`、`agent-sessions.test.mjs`、`extension-host.test.mjs`；Electron 草稿检查。 |
| A6 | 增量 JSONL、全树祖先校验、归档暂存和大帧分块落盘；不静默截断。仅清理有明确归属且进程已退出的私有临时目录。 | `harness-large-session.test.mjs`：69 MB；`harness-large-wire.test.mjs`：实际 worker 40 MiB 双向传输；`conversation-tree.test.mjs`、`harness-temporary.test.mjs`。 |
| B1 | 模型目录、认证状态、刷新、完整/流式生成、分类和图片生成由宿主代理，统一权限、取消、成果和费用，维护阶段同样可用。 | `harness-maintenance-models.test.mjs`、`harness-provider-bridge.test.mjs`、`agent-codemode.test.mjs`。 |
| B2 | 自定义/组合供应商的认证、流适配、目录刷新、注销与原子注册回滚；不允许覆盖共享账号供应商。 | `harness-provider-bridge.test.mjs`、`harness-session-models.test.mjs`。 |
| B3 | 原生虚拟路由原因/状态、选择和实际模型分离；压缩/分支摘要逐次记账，多次请求可落到不同物理模型。 | `harness-provider-bridge.test.mjs`、`harness-virtual-maintenance.test.mjs`、`harness-session-models.test.mjs`、`agent-context.test.mjs`。 |
| B4 | 请求头/请求体钩子保留顺序与修改，未修改的隐藏凭据恢复原值；宿主和 worker 共用逻辑事件总线，避免回声/旧绑定。 | `harness-plugin-network.test.mjs`、`pi-harness-conformance.test.mjs`、`harness-event-contract.test.mjs`。 |
| B5 | 云端 fetch 按需读取、独立取消，大响应不再整体缓冲至 8 MiB；兼容报告说明真实网络、命令和依赖环境。 | `harness-plugin-network.test.mjs`：早到分块、9 MiB、取消、SSRF；`harness-package-sources.test.mjs`。 |
| C1 | 受控覆盖原生工具，保留参数准备、校验、权限、回执与调度，移除插件恢复默认工具。 | `harness-tool-overrides.test.mjs`、`plugin-worker.test.mjs`。 |
| C2 | 安全并行声明与宿主读写锁；defaultTools 分层、替换、+/-、初始禁用及重载。 | `harness-tool-overrides.test.mjs`、`tool-scheduler.test.mjs`、`pi-tool-pipeline.test.mjs`。 |
| C3 | 插件动态注册、替换、卸载 MCP 和统一目录，沿用会话所有权与宿主授权；内置可替换扩展保留原生机制。 | `harness-dynamic-mcp.test.mjs`、`mcp-dynamic.test.mjs`、`pi-sdk-advanced.test.mjs`。 |
| C4 | 个人/项目覆盖、动态优先级、cwd、服务说明、普通查询参数、通配 exposure、工具策略及账号凭据引用；OAuth 元数据端点、客户端名称、CIMD。 | `harness-mcp-policy.test.mjs`、`harness-dynamic-mcp.test.mjs`、`mcp-oauth.test.mjs`：指定元数据及完整回调。 |
| C5 | MCP 进度续期空闲超时，取消和断连贯穿所有执行端；保存脱敏日志，不重放不确定副作用。 | `harness-mcp-policy.test.mjs`：16.8 秒进度跨旧总时限；`mcp-native.test.mjs`、`mcp.test.mjs`。 |
| C6 | Codemode on/only、内联预算及可调用的 `read_harness_docs`；超大输出分页保存，保存失败可恢复而不重放工具。 | `agent-codemode.test.mjs`、`harness-output-recovery.test.mjs`、`pi-sdk-advanced.test.mjs`、`tool-results.test.mjs`。 |
| C7 | 云端 stdio 在工作空间容器内运行，私有管道传凭据，正确管理目录、取消和进程清理。 | `harness-cloud-mcp.test.mjs`：真实 Linux 容器；`harness-device-wire.test.mjs`：独立本机执行器。 |
| D1 | 任意位置补全、原生替换逻辑、版本/焦点/中文输入/会话隔离；冲突时保留用户新草稿。 | `extension-host.test.mjs`、`harness-presentation.test.mjs`、`apps/web/tests/extension-host-ui.mjs`。 |
| D2 | 工作提示、指示器、思考标签、标题、快捷键、组件、Markdown 和各类 renderer 的桌面投影；工具流保留 state/lastComponent、实际宽度和结束清理；图片独立保存。 | `harness-presentation.test.mjs`、`harness-session-models.test.mjs`、`agent-extension-ui.test.mjs`；前端消息帧和展示测试。 |
| D3 | 忙闲/编辑/分支统一 256k 字符、100 附件；长粘贴变附件，GIF 首帧、可选缩放和 blockImages。 | `harness-media.test.mjs`、`agent-input-attachments.test.mjs`、前端 `input-attachments.test.mjs`。 |
| E1 | flags 按类型在加载前注入，配置及版本持久化；更新失败恢复旧运行和监听器。 | `harness-plugin-reload.test.mjs`、`pi-harness-conformance.test.mjs`。 |
| E2 | 模型→个人→项目运行配置合并；个人包按本地/云端继承，项目同源覆盖；包内资源过滤、autoload、恢复继承；目录刷新沿用当前会话的合并偏好。 | `harness-package-inheritance.test.mjs`：本机及真实云端；`resource-settings.test.mjs`、`resource-inheritance.test.mjs`；桌面包列表。 |
| E3 | 本地单文件/目录、不可变快照、开发重载、任意 HTTPS Git、私有 npm/Git 和显式 npm 命令；私密认证不进普通元数据/命令参数。 | `harness-package-sources.test.mjs`、`plugin-packages.test.mjs`：实际 npm/Git 安装、更新、移除。 |
| E4 | 重载先暂存验证，成功后关闭旧会话；失败保留旧命令。实际兼容报告说明参数、依赖、错误及 project_trust 的宿主授权契约。 | `harness-plugin-reload.test.mjs`、`harness-package-inheritance.test.mjs`、`harness-event-contract.test.mjs`。 |
| F1 | 常用模型集合、逐模型思考偏好、供应商身份贯穿选择/恢复/分支，保留 High 默认和指定档位。 | `harness-session-models.test.mjs`、`conversation-thinking.test.mjs`、`model-catalog.test.mjs`；桌面设置。 |
| F2 | 账号专属目录缓存和刷新，失败保留上次结果；凭据撤销更新可用状态，执行中目录变更有明确限制。 | `model-accounts.test.mjs`、`harness-session-models.test.mjs`、`harness-diagnostics.test.mjs`。 |
| F3 | AWS IAM/临时凭据/Bearer、Google API Key/服务账号/用户 ADC，账号加密存储并在私有请求进程使用，不读取共享宿主凭据。 | `harness-enterprise-models.test.mjs`：原生 SigV4；`harness-vertex-native.test.mjs`：原生 GoogleAuth 刷新/JWT、区域、撤销、取消。 |
| F4 | 原生传输、重试、HTTP 空闲/WS 连接超时、压缩/分支保留、思考预算和 Shell 配置进入实际消费者。模型代理按账号隔离；WS 缓存按会话/凭据复用；Shell 配置纳入授权和回执。 | `harness-http-proxy.test.mjs`：实际 CONNECT/空闲超时；`harness-cached-transport.test.mjs`：真实 WS 及 previous_response_id；`harness-shell-settings.test.mjs`、`execution-timeouts.test.mjs`。 |
| F5 | llama.cpp 连接、目录、加载/卸载、Hugging Face 搜索/量化/下载、进度、取消和失败回退、重启中断记录。 | `harness-llama.test.mjs`：原生 router/HTTP/SSE；`apps/web/tests/harness-ui.mjs`：表单、加载取消、刷新、窄窗口深色。 |
| G1 | 执行详情按需呈现原生缓存预热状态、经济性、失效及重新计费信息，并关联实际模型用量。 | `harness-diagnostics.test.mjs`、`model-pricing.test.mjs`、`usage.test.mjs`。 |
| G2 | 统一版本、会话/运行、合并配置、插件来源/兼容、MCP 状态、模型及用量诊断；不导出共享密钥、原始工具参数和整段会话。 | `harness-diagnostics.test.mjs`；个人包覆盖/过滤与运行兼容报告。 |
| G3 | 固定跨层验收矩阵，服务全量扫描、失败复测、真实 worker/执行器/容器、Electron 操作及正式包检查。 | 下方交付结果与 `apps/web/qa/pi-harness-implementation-2026-10-07/`。 |
| G4 | 构建校验 SDK 精确版本、依赖锁、嵌套包和内部接口；镜像校验 worker 依赖/源码标记；桌面校验内置 Node/npm/SDK/服务清单。 | `harness-sdk-gate.test.mjs`、`scripts/verify-pi-runtime.mjs`、`scripts/verify-desktop.mjs`。 |

## 明确保留的平台边界

- 终端屏幕、PTY/原始按键、自定义终端编辑器、终端主题及 Pi CLI print/JSON/RPC 不冒称浏览器兼容。交互、卡片、图片、补全和快捷键提供桌面对应流程，终端依赖有适配提示。
- 事件总线跨进程传输 JSON，不能传函数/流/进程句柄。原生模块、外部程序、独立 Pi CLI 仍需实际环境依赖和独立认证；安装不执行 npm 生命周期脚本。
- 云端子进程无直接网络。联网 MCP 可用 HTTP；云端 stdio 使用工作空间已安装依赖。账号凭据解析不读取共享宿主环境或执行任意凭据命令。
- 自定义供应商自己的网络/代理/重试由适配器负责，兼容报告明确提示；模型代理调用宿主管理模型时沿用宿主策略。企业隔离请求不混用自定义 fetch。
- 重启恢复持久化会话和状态，不承诺任意 JS 定时器原样续跑，不自动重放不确定副作用。
- llama.cpp 服务仍由用户提供。原生客户端经受控 router/Hugging Face 协议端点验收，未下载大型模型或进行 GPU 推理。AWS/Google 验收使用真实认证库及本地协议端点，未进行付费云端请求。
- 保留消息流授权、总是允许、默认视觉/High、黑白主题；不恢复累计 token、模型轮次、任务总时限。网络空闲超时、故障重试和解码内存保护另行保留。

## 交付验收

- 前端 82 项测试通过，前后端构建和 SDK 校验通过。
- 服务端全量扫描 611 项：603 通过、6 个条件跳过、2 个失败计数。失败来自同一个旧工具清单断言及其父套件，遗漏新增的 `read_harness_docs`；更新后对整个集成套件复测，16 项全部通过。保留首轮原始结果，不改称一次无失败的扫描。
- 最终专项复测覆盖边界草稿、切换提交失败、41 事件差分、混合模型摘要记账、企业认证/代理/空闲超时、WS 缓存续接、个人云端包及流式 renderer 状态。
- Electron 隔离账号实际执行设置保存、llama.cpp 加载取消/重载、个人包展示、命令补全/草稿冲突，并检查截图及浏览器错误。未改动用户业务会话。
- 正式 Windows 包通过 15 项运行检查：自带 SDK/Node/npm、文件工具、本机执行器、文档生成/OCR/原生技能/PDF 渲染、退出清理、立即重启和数据保留。
- Linux Docker 补充检查 29 项全部通过，包含长任务无隐式总时限、完整命令日志、取消和恢复。本次源码/镜像/桌面包信息记录于 [delivery.json](../qa/pi-harness-implementation-2026-10-07/delivery.json)。未配置的 Windows LibreOffice 转换及 Office 版式用例不计为通过；Office 文件生成/读取、PDF 渲染、OCR 已验证。
- 已关闭旧桌面并由启动器正常停止其服务，再启动当前源码。运行数据继续使用原目录，执行镜像源码标记已核对。

主要日志：仓库 `logs/pi-harness-*.log`。`pi-harness-full-server-final.log` 是完整首轮扫描，`pi-harness-integration-recheck.log` 是修复后的集成复测。早期中断或错误参数的日志不作为通过证据。SDK 升级仍须重新生成 inventory/coverage 并复跑交付校验，本次完成不等于未来版本自动兼容。
