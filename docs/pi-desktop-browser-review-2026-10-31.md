# PI-Desktop 浏览器实现审核与 Zelos 接入建议

日期：2026-10-31。参考 `vastsa/PI-Desktop` v0.21.0，检出 HEAD `d2c9fc44087f24260521c66530c4f92c04790105`。分析依据为当前源码、ADR 和本机 Node 定向测试。Zelos 当前 Pi 1.4.0、桌面内部版本 `0.1.0-ea42152bba0e`。

## 结论

该方案适合桌面 Agent 的可交互浏览器与本机网页开发：复用 Electron 自带 Chromium，用 Main 持有真实页面，插件提供浏览器界面和 Agent 工具，CDP 提供观察与操作。执行页面和界面选择分别维护，后台任务可以在侧栏折叠、切换会话或 renderer 刷新后继续。

Zelos 值得优先吸收 BrowserHost、独立页面身份、后台承载和 CDP 观察/操作设计；接入时继续使用 Pi 原生工具管线、现有账号/任务授权、接管租约、观察版本和持久回执。浏览器核心代码位于 Electron Main 的 TypeScript 模块，采用该路线可以直接利用当前 Electron 架构。

## 源码结构

| 层 | 实现 | 职责 |
| --- | --- | --- |
| 内置插件 | `apps/desktop/resources/plugins/pi.browser/manifest.json`、`main.js` | 声明 browser 视图及 browser.cdp 权限，注册 Browser 工具 |
| 浏览器外观 | `views/browser.html` | 地址栏、前进/后退/刷新、布局和状态；向宿主报告显示位置 |
| 页面管理 | `electron/main/browser-host.ts` | sessionId/tabId 页面表、显示选择、工具连接、导航版本、会话归属、回执与清理 |
| 原生页面 | `electron/main/browser-view.ts` | WebContentsView、原生裁剪层、导航、文件预览、目录监听、可见性和视口队列 |
| 后台宿主 | `electron/main/browser-backing-host.ts` | 延迟创建隐藏 BrowserWindow，承载后台页面的原生视图 |
| 自动化 | `electron/main/browser-cdp.ts` | Electron webContents.debugger、AX 树、元素操作、截图、console 和 CDP 白名单 |
| 调用来源 | `electron/main/plugin-runtime.ts` | browser.cdp 权限；从在途工具调用取得可信会话身份 |

核心链路：Pi 工具执行 → 插件进程 → 宿主 browser API → BrowserHost → BrowserPane / BrowserCdp → Electron Chromium 页面。界面通过同一 Host 选择展示页面。参考项目的 `pi.browser.*` 属于其宿主 Plugin SDK；当前 Pi 1.4 公开入口提供扩展工具、事件和资源管理，Zelos 的 Electron 页面承载由薄宿主适配补充。

## 页面生命周期的优点

`pages` 使用 `[sessionId, tabId]` 作 key，每页拥有独立 WebContents、CDP 状态、导航版本与状态回调。`selectedTabs` 记录用户显示选择，`connectedTabs` 记录该会话的 Agent 操作目标。建立连接后，用户查看另一标签仍保留原工具目标。

首次导航创建页面并发出展示意图；后续浏览器操作可以在后台执行。BrowserPreview 先建立并启动新页面，再让 renderer 挂载标签。后台状态事件进入所属会话，当前界面的地址栏只接收显示页的状态。

隐藏时页面移到一个惰性创建、`show:false` 的共享 BrowserWindow，重新显示时移动同一个原生 View。这样保留 DOM、表单、滚动和页面 JS，同时维持 Chromium 的输入/截图连接。宿主开启焦点模拟，点击使用页面坐标；截图与点击共用逐页视口队列，临时取消节流，完成后恢复设置和尺寸。

renderer reload 只撤下显示层，Main 保存页面；`browser/getPages` 按会话恢复标签元数据。关闭标签、删除会话、停用插件及退出应用释放页面、调试器和文件监听。应用重启后的恢复对象主要是可保存的导航描述；任意 DOM 和未保存 JS 状态依赖原页面进程存活。

## Agent 能力和成本

Browser 工具包含 navigate、snapshot、screenshot、click、fill、evaluate、console、cdp。工具说明引导通过 ToolSearch 按需发现。Plan/Goal 模式列出的动作是 navigate、snapshot、screenshot、console；click/fill/evaluate/cdp 保留在 Agent 模式。

- snapshot 调用 `Accessibility.getFullAXTree`，展平成带 e1/e2 等 uid 的文本；uid 映射 backendDOMNodeId，下一次 snapshot 替换映射。
- click 解析节点、滚动到可见区、等待两次 requestAnimationFrame，再用可信鼠标事件点击页面坐标。
- fill 使用 Runtime.callFunctionOn 聚焦元素、设置 value/textContent 并派发 input/change。
- evaluate 使用 Runtime.evaluate，等待 Promise，常规包装结果最多 64 KiB 字符。
- screenshot 使用 JPEG quality 70；fullPage 按比例缩放到最大 1280×2048。
- console 最多保留 100 条。CDP 调用设 30 秒截止时间，超时分离调试器并要求重新观察。导航默认等待 15 秒。

优点是可以优先使用结构化文字观察，按需获取截图；桌面复用已随 Electron 交付的 Chromium。资源节省需分别看安装体积、实际页面内存和图像 Token，当前源码证据支持实现路径，具体节省量需要同一任务测量。

## 接入时需要补强的部分

1. **登录资料的分配。** 当前所有 BrowserPane 使用 `persist:work-browser`，跨会话共享该浏览器资料。Zelos 应由账号与明确的 browser profile 管理登录态，任务单独绑定页面并取得执行租约。
2. **常驻页面配额。** Main 的页面集合随打开页面增长，正常关闭释放资源。后续应增加每账号/任务页面上限、最近活动、内存观测和用户可理解的释放策略，保留有未提交表单或在途操作的页面。
3. **复杂网站稳定性。** 该 CDP 适配直接实现元素操作。fill 的赋值/事件方式需用受控输入、contenteditable 和复杂组件回归；全 AX 树还适合增加过滤、深度和输出预算。Zelos 的 observation 版本可用于识别过期快照和防止重放旧操作。
4. **能力分级。** 原始 CDP 使用方法白名单，包含 Runtime.evaluate/callFunctionOn；动态 JS 执行具有广泛页面权限。Zelos 应分别声明观察、交互、脚本和文件能力，继续执行权限钩子与操作审计。
5. **文件授权。** 通用浏览器导航允许显式绝对路径及现有本机 file URL，BrowserPreview 保留 workspace 范围校验。Zelos 使用已授权目录、文件 ID 与预览票据表达可访问资源。
6. **超时与操作回执。** 调试器分离能够结束调用等待，页面端副作用的完成情况仍需下一次观察核验。Zelos 可沿用执行回执的未确认状态和取消规则，避免自动重复提交。
7. **恢复范围。** 当前实现重点保护 renderer 刷新和 UI 切换；应用进程退出、页面崩溃、内存回收后的恢复需要 URL/profile、任务状态与未完成操作的独立合同。

WebContentsView 使用 sandbox、contextIsolation，关闭 Node integration，拒绝浏览器权限请求，并限制导航协议和新窗口。协议白名单、页面数据访问和账号隔离分别由相应层负责；Zelos 沿用已有宿主授权与网络策略。

## 与 Zelos 当前能力对照

| 维度 | PI-Desktop | Zelos 当前 |
| --- | --- | --- |
| 通用浏览器执行 | Electron 内置 Chromium + CDP | Assistant 浏览器使用 Playwright 驱动 Chromium，现有部署路径在执行容器中 |
| 桌面网页检查 | 常驻原生页面，可直接继续交互 | 已有 Electron 隔离预览截图窗口，完成检查后清理 |
| 右侧呈现 | WebContentsView 原生页面 | 项目/HTML 用授权 iframe；助手浏览器通过画面和动作接口展示 |
| 多页归属 | 每 session/tab 持有页面，显示与工具连接分别管理 | Assistant 浏览器按账号运行、任务租约串行占用，worker 使用当前 page |
| 人工接管 | 用户直接操作所显示的原生页 | 已有 human/agent 模式、版本化接管租约与重新观察要求 |
| 任务与交付 | 桌面会话及临时截图 | 持久任务回执、文件登记、核验成果、项目 manifest 与 A2A |
| 本轮已吸收 | 参考设计 | 统一视图协议、标签生命周期、助手浏览器入口、隐藏/关闭清理 |
| 后续增量 | — | 本机多页 BrowserHost、CDP adapter 与现有授权/回执的接合 |

后端开发与测试遵循本机进程要求。桌面可直接利用随包 Electron；独立服务可以通过相同浏览器能力合同连接独立的本机浏览器执行进程或已有 MCP。执行位置由宿主配置确定，Pi 继续负责调用与上下文。

## 建议顺序

1. 在现有能力目录与工作区协议上定义 browser session/page 资源，宿主绑定 account/task/run/profile/page 身份。
2. 实现 Electron Main 的 BrowserHost 与后台承载，先验证多页面、切会话、折叠面板、renderer reload 和关闭清理。
3. 优先经当前 Pi 原生 MCP/扩展接口接入已有匹配工具能力；Electron 页面专属承载、CDP 连接和视图展示补薄适配，保持一条工具执行链。
4. 将原有接管租约、观察版本、目录权限、下载登记、取消和持久回执接入桌面适配。
5. 用本机 HTML 与公开测试页验证真实 Chromium 行为，再测长任务内存、结构化观察 Token、截图成本和响应延迟。

## 本轮验证证据

执行参考项目 7 个 browser 定向测试文件：background-session、capture-resize、cdp-deadline、host-session、pane-navigation、tab-restore、local-file-feedback，**63 项通过，0 失败、0 跳过**。日志：`.qa/pi-browser-review-20261031.log`。

参考检出未安装 TypeScript 测试依赖。使用 `.qa/pi-browser-review-imports.mjs` 将测试的 TypeScript 导入指向本工作区已安装的 5.9.3，与参考项目声明一致；参考源码保持原样。初次尝试缺依赖，随后发现 Zelos 7.0.2 的包入口只提供版本信息，选择匹配版本后完整复验通过。

本轮验证为源码及 Node 合同/模拟 WebContents 回归。参考项目 ADR 中另有原生 Electron E2E 记录；本轮评估引用其设计说明，实际 Electron 后台交互、内存与真实网站兼容性仍需在 Zelos 接入时运行验收。
