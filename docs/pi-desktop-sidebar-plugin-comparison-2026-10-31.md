# PI-Desktop 右侧工作区与 Zelos 插件机制对比

日期：2026-10-31。状态：源码分析与定向回归已完成，本文提出的视图协议与迁移阶段待实施。

## 1. 结论与范围

建议先补齐 **Pi 扩展到 Zelos 宿主界面的贡献与展示协议**，再将右侧工作区接到统一视图目录。现有 Agent 执行、工具注册、扩展生命周期、MCP、Skill 和压缩继续复用 Pi；新增部分集中于视图声明、展示请求、任务归属、前端焦点和资源生命周期。

参考项目最值得吸收的设计是：插件声明视图、宿主生成入口、插件显式请求展示、视图跟随会话、页面执行与面板可见性分开管理。Zelos 同时保留账号和任务授权、版本化成果、主子任务协作、独立服务与 A2A 交付。

本轮参考版本：`vastsa/PI-Desktop` v0.21.0，HEAD `d2c9fc44087f24260521c66530c4f92c04790105`，其 Agent Runtime 固定 Pi 1.3.0。Zelos 当前固定 Pi 1.4.0。参考源码位于 `.qa/pi-desktop-source/`；用户提供的 `C:/Users/zhouh/Desktop/参考源码/pi` 为上游 SDK 源码，分别承担产品设计与 SDK 能力核对用途。

本轮证据来自当前源码、SDK 类型、参考 ADR 和定向测试。参考 Electron 应用的实际交互、跨端联调与长时间资源占用仍待运行验收。

## 2. 已有插件能力与增量

| 维度 | Zelos 当前实现 | 建议增量 |
| --- | --- | --- |
| Agent 执行与工具 | 完整 `AgentSession`、原生工具管线、扩展事件、取消和重试 | 继续沿用现有执行链 |
| 资源与能力 | Pi 资源加载、插件重载、Skill、MCP；统一目录投影实际工具、曝光和可调用状态 | 为宿主视图补充来源、版本、启用状态、执行位置及可展示状态 |
| 插件交互 | `select`、`confirm`、`input`、`editor`，状态、通知、文本 widget、输入框与快捷操作映射 | 声明式视图与显式展示请求 |
| 插件渲染 | Markdown transformer；消息、条目及工具 renderer 经插件进程生成文字投影 | 先复用宿主文件、diff、网页与子任务 renderer，再支持插件自带页面 |
| 插件状态 | 原生会话条目、会话镜像、跨进程事件总线与运行上下文 | 为展示事件增加可信来源、任务身份、去重、版本与重放规则 |
| 右侧工作区 | 固定的 `file/diff/project` 标签与 `artifacts/subtasks` 分区 | 用统一视图注册表承载现有能力，再增量扩展 |

源码：`apps/server/src/agent-native-extensions.ts`、`agent-extension-ui.ts`、`plugin-worker.mjs`、`plugin-bridge.ts`、`plugin-capabilities-worker.mjs`、`plugin-presentation.ts`、`capability-catalog.ts`。

参考项目的 `contributes.views`、`pi.ui.revealView()`、`pi.session.getActive()` 属于 **PI-Desktop 宿主 Plugin SDK**。Pi 1.4 的公开 `ExtensionUIContext` 提供通用对话框、状态、文本 widget 和终端组件接口；网页/桌面视图注册需要由 Zelos 增加宿主适配。后续文中的 `ViewDefinition`、`PresentationRequest` 为建议协议名称。

## 3. 右侧工作区实现与能力对照

| 项目 | PI-Desktop v0.21.0 | Zelos 当前实现 |
| --- | --- | --- |
| 组织方式 | `new/review/file/plugin/subagent`；启动菜单由插件视图声明生成 | `file/diff/project`；另有成果与子任务分区 |
| 标签身份 | 普通插件视图按插件 ID + view ID 复用；浏览器资源和子 Agent 可各开独立标签 | 文件按成果及版本打开；项目预览为工作空间标签 |
| 会话隔离 | 每会话保存标签、活动项和文件定位；避免陈旧异步投影覆盖新上下文 | 每账号 + 任务在 `sessionStorage` 保存面板状态，恢复最多 30 个标签 |
| 布局 | 默认 360px，普通最小 244px；按窗口与聊天区可用宽度约束；拖拽和键盘排序 | 默认 440px，恢复范围 340–1000px；拖动按窗口计算，窄屏 overlay，全屏切换 |
| 文件 | 内置 file-manager 插件提供目录树、编辑保存、搜索、移动、结构化预览；文件链接可回退宿主预览 | 版本化成果和只读预览，含 Office、PDF、媒体、Markdown、HTML/SVG、代码；项目成果清单与下载 |
| Review | 消息所属变更快照和逐变更回滚 | 统一/并排 diff；另有 FileCheckpoints 对话框提供检查点预览与恢复 |
| 子 Agent | 每个 delegation 独立完整对话标签，包含 thinking、工具与结果，可停止 | 批次进度、活动、问题答复、失败与停止；可跳转子任务页，独立右侧完整对话待整合 |
| 浏览器 | Main 拥有 `sessionId + tabId` 页面；插件提供浏览器工具和界面 | 项目预览使用授权 ticket + sandbox iframe；另有云端 Assistant 浏览器及人工接管租约 |
| 页面存活 | 切换标签、折叠面板和 renderer reload 保留 Main 页面及其 DOM | 已访问文件组件保留；项目预览换版时捕获/恢复部分状态；通用浏览器页与成果面板待统一 |
| 持久化 | 面板宽度进入 localStorage；会话工作区主要驻留内存，浏览器 shell reload 从 Main 恢复页面元数据 | account/task 的 sessionStorage 状态与服务端持久成果、事件分别维护 |
| 服务场景 | 远端会话使用简化 files/review 界面，依可读工作空间能力显示 | Web、桌面、云端执行与 A2A 共用任务和成果合同 |

参考当前实现使用内部 flex dock，面板打开时原生窗口额外占用固定为 0。历史 ADR 中的固定宽度上限和扩窗描述需结合当前代码核对。浏览器页面的存活范围覆盖当前应用进程；应用重启后任意 DOM、未保存表单和 JS 堆的恢复仍需独立设计。

参考文件管理器使用本机文件能力；Zelos 接入编辑、移动与数据库查看时，路径解析和读写应继续经过实际执行端及账号/任务授权。版本冻结的子任务交付继续读取核验版本。

## 4. 触发时机对照

| 触发 | PI-Desktop | Zelos |
| --- | --- | --- |
| 用户点标签、文件链接或入口 | 打开/选择所属会话的标签 | 打开成果/预览并记录当前 run 的手动选择 |
| 普通工具完成、文件写入 | 更新消息和变更，Review 由用户打开 | `artifact` 与 `file_change` 登记文件和变更 |
| Agent 展示文件 | 专用宿主/插件接口发起展示 | `present_files` 发出 `artifact_present`，在本轮 final 文本开始或 completed 后自动展示一个主成果 |
| 启动网页预览 | `BrowserPreview` 先创建页面，再展示标签；普通后续浏览器调用可后台运行 | `start_preview` 成功后的首个 live `workspace_preview` 立即展示，同轮早先手动选择也会被该显式请求覆盖 |
| 插件请求视图 | `revealView` 校验视图声明、权限和当前会话后打开 | 通用插件视图请求入口待补齐 |
| 计划待审批 | planning `awaiting_approval` 及恢复待审批计划时打开计划文件 | 当前成果面板按已有成果/预览事件驱动；本轮未梳理全部计划 UI |
| 新子任务批次 | 可按 delegation 打开独立对话标签 | 父任务运行、批次 active、当前 run 无手动选择、宽度 >900px 时自动切子任务分区 |
| 历史回放 | 会话上下文恢复与待审批计划恢复分别处理 | 记录已展示标识，成果/预览历史事件保持静默 |
| 后台会话消息 | 可更新所属会话保留上下文；插件 reveal 要求目标仍为当前会话 | 按 task 状态维护；统一插件展示协议需明确前台展示与后台登记 |

Zelos 当前“最终回答阶段交付”已有系统提示和状态机约定。迁移时建议保留该默认行为，用明确的展示意图承载立即打开的需求，并同步工具说明、回执和测试。普通更新、最终交付与即时展示分别由统一 reducer 裁决，避免规则散落到组件。

现有普通成果自动展示还受 `manualRun` 与 `pinned` 保护。网页立即展示、子任务批次自动展开的优先级应在迁移合同中单列，覆盖用户刚关闭面板、切换任务和后台任务迟到事件等场景。

## 5. Pi SDK 复用映射

以当前安装的 `@earendil-works/pi-coding-agent` 1.4.0 公开类型和实际桥接代码为准：

| 需求 | 已有入口 | 宿主补充 |
| --- | --- | --- |
| 工具执行、结果与取消 | `registerTool`、`tool_call/tool_result`、工具执行事件和原生信号 | 将受支持的展示信息映射为宿主请求，继续沿用权限和回执 |
| 普通插件交互 | `ExtensionUIContext` 的 select/confirm/input/editor/status/widget | 复用已有 `agent-extension-ui.ts` 映射 |
| 扩展与宿主通信 | `pi.events`；现有 worker → `plugin-bridge.ts` → 会话事件总线 | 增加有版本的命名空间、schema 校验、大小限制和可信来源封装 |
| 扩展持久状态 | `appendEntry`、SessionManager 和原生会话条目 | 需要恢复的视图描述写宿主状态；高频布局/可见性由前端管理 |
| 资源安装、启停、重载 | 原生资源加载器和已有插件加载、注册事务 | 为视图补充 generation、生效时机、回滚和失效清理 |
| 工具与 Skill 发现 | 原生工具/资源注册结果、现有 capability catalog | 投影宿主 views 字段，展示当前账号和执行端的可用能力 |
| MCP | 原生 MCP 注册、曝光与工具执行 | MCP 工具结果可走受支持的展示适配；插件页面能力单独声明 |

优先采用已有公开通信与工具返回通道。具体桥接形态需验证：当前事件总线适于 JSON 通知，UI 请求所需的来源身份、授权和可靠回执由宿主补充；插件传入的账号/任务/插件身份应由宿主绑定上下文校验。复用事件总线时同时验证跨插件来源识别，避免仅靠 payload 中自报的 pluginId。

视图布局、组件状态和高频进度主要保留在宿主/UI 层。模型只接收完成任务所需的工具声明、简洁结果或操作回执，以现有请求遥测核对新增 token 开销。需要给模型看的内容可经原生消息接口投递；纯展示状态优先采用事件或自定义条目。

## 6. 建议的宿主视图协议

以下为设计草案，字段名和实现位置在开发时按现有合同收敛。

1. **视图定义 `ViewDefinition`**：稳定的 owner/view ID、协议版本、标题、renderer 类型、资源种类、单例/多实例策略、所需能力、恢复策略。首期 renderer 采用现有宿主组件。
2. **展示请求 `PresentationRequest`**：request ID、由宿主绑定的 account/task/run/插件 generation、目标视图、授权资源引用、展示原因及时机。区分用户动作、Agent 即时请求、最终交付、被动更新和历史恢复。
3. **宿主响应**：分别表示接受、等待交付阶段、资源暂不可用、权限失效与实际前端展示。服务端记录请求状态，在线前端可回报展示状态；A2A 和 CLI 沿用任务结果与文本/成果回执。
4. **工作区状态**：按账号 + 任务隔离；活动标签和用户选择留在前端；后台请求登记到所属任务；request ID 和 run/generation 联合消除重复及过期提交。
5. **资源生命周期**：明确创建、显示、隐藏、挂起、关闭、销毁和恢复；浏览器执行 owner 与当前显示位置分离；账号切换、权限撤销、插件禁用、任务删除和进程退出有统一清理入口。
6. **能力探测**：插件读取当前宿主提供的 renderer、执行端与交互能力；服务模式返回可持久保存的资源和结果，UI 在线时再承担展示。

插件可执行页面作为后续 renderer 类型：浏览器端使用隔离页面与受控消息桥；桌面确有需要时采用 Electron 原生页面承载。文件、网络、浏览器控制等调用继续复用执行授权链，并显式处理页面崩溃、热重载和授权撤销。

## 7. 实施顺序与验收

### 阶段一：协议与现有能力接入

- 记录 SDK 能力核对与宿主缺口，确定视图声明、展示请求、权限来源及生命周期合同。
- 在统一能力目录增加宿主视图投影，将现有成果、diff、项目预览和子任务概览注册到同一目录。
- 以适配器接收原 `artifact_present`、`workspace_preview` 及子任务状态，保留已有交付时机与历史数据。
- 整合展示 reducer，验证用户手动选择、固定标签、关闭后迟到请求、run 切换、后台任务和历史重放。
- 使用一个最小 Pi 扩展完成“注册工具 → 执行 → 请求已有 renderer 展示 → 用户操作回执”的完整流程，并验证纯服务调用。

### 阶段二：右侧工作区补齐

- 增加统一启动入口、可排序标签、独立子任务完整对话视图和任务归属提示。
- 将现有 FileCheckpoints 的恢复能力接入 diff 工作流，保留当前版本备份和冲突核验。
- 将通用浏览器作为独立资源视图，先明确现有云端 Assistant 浏览器与桌面本机页面的能力差异和授权，再落实共同的标签/展示合同。
- 验证面板隐藏时 Agent 继续操作、切换会话保持页面、关闭标签释放资源，以及延迟响应始终回到所属页面。

### 阶段三：插件自带页面与长期兼容

- 增加插件页面隔离、消息桥、资源配额、崩溃恢复、重载失败回滚及禁用清理。
- 对视图协议做版本协商，并为旧插件提供现有文字/文件展示回退。
- 以请求 token、首内容延迟、页面数量、内存、资源释放和长任务推进记录验收。
- Pi 相关实现执行 `pnpm run verify:pi` 与 `pnpm run test:pi`；补充 Web/桌面/CLI/A2A 同任务状态一致性与真实业务验收。

阶段一完成后即可改善插件与右侧的接合，并为图纸核验、Office、数据库查看等业务视图提供统一入口。后续视图按实际任务需求逐项接入。

## 8. 本轮验证

Zelos 定向回归：

```powershell
node --test apps/web/tests/artifacts.test.mjs apps/web/tests/preview-request.test.mjs apps/web/tests/subtask-progress.test.mjs
```

结果：23 项通过，0 失败。日志：`.qa/pi-desktop-sidebar-zelos-20261031.log`。

参考项目定向回归，从 `.qa/pi-desktop-source/apps/desktop/` 执行：

```powershell
node --test test/work-panel-tabs.test.mjs test/work-panel-tab-reorder.test.mjs test/work-panel-resize.test.mjs test/work-panel-presentation.test.mjs test/browser-preview-tool.test.mjs test/plugin-work-panel-views.test.mjs
```

结果：69 项通过，0 失败。日志：`.qa/pi-desktop-sidebar-reference-20261031.log`。首次从 Zelos 根目录执行时，一个静态源码合同文件因 `process.cwd()` 解析路径失败；正确 cwd 复验已通过。参考检出保持干净。

本轮只新增分析文档和待办索引，产品实现与实际安装包沿用上一轮交付。上述测试核验当前行为与源码合同；参考 Electron 运行验收和拟议协议实现仍列入后续工作。

## 9. 关键源码与参考文档

Zelos：

- `apps/web/src/lib/artifact-state.ts`：成果、预览、交付阶段与用户选择规则。
- `apps/web/src/stores/artifacts.ts`：账号/任务面板状态与恢复。
- `apps/web/src/components/artifacts/ArtifactPanel.vue`、`ProjectPreview.vue`、`ArtifactDiff.vue`：面板、iframe 与 diff。
- `apps/web/src/components/AgentSubtasks.vue`、`FileCheckpoints.vue`：子任务协作及文件恢复。
- `apps/server/src/agent.ts`、`agent-execution.ts`、`extension-tools.ts`：展示工具、交付和网页预览事件。
- `apps/server/src/agent-extension-ui.ts`、`plugin-worker.mjs`、`plugin-bridge.ts`、`plugin-capabilities-worker.mjs`：Pi 插件 UI 与跨进程映射。
- `apps/server/src/capability-catalog.ts`、`assistant-browser.ts`：能力投影及云端浏览器。
- `apps/server/node_modules/@earendil-works/pi-coding-agent/dist/core/extensions/types.d.ts`：当前安装 Pi 公开扩展合同。

PI-Desktop（均相对参考检出根目录）：

- `apps/desktop/src/lib/work-panel-tabs.ts`、`stores/slices/work-panel-slice.ts`、`stores/slices/events-slice.ts`：标签、会话上下文和触发规则。
- `apps/desktop/src/components/workpanel/WorkPanel.tsx`、`PluginViewTab.tsx`、`SubagentTranscriptTab.tsx`：视图入口、native view 挂载与子 Agent 对话。
- `apps/desktop/src/features/app/useAppShellRuntime.tsx`：浏览器与插件展示事件。
- `apps/desktop/electron/main/plugin-runtime.ts`：`session.getActive`、`revealWorkPanelView` 和权限检查。
- `apps/desktop/resources/plugins/pi.browser`、`pi.file-manager`：内置浏览器和文件插件。
- `docs/adr/0224-right-panel-tab-strip.md`、`0331-plugin-session-follow-and-work-panel-reveal.md`、`0330-open-html-files-in-work-panel-browser-from-plugins.md`。
- `docs/adr/browser-background-lifecycle.md`、`retained-browser-pages-per-tab.md`：后台浏览器与页面生命周期。
