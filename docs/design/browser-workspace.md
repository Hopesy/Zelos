# 桌面浏览器与侧栏

更新：2026-11-01。采用 Electron 内置 Chromium、Main 页面管理、CDP 交互以及 Pi 原生工具/扩展接入。设计参考 PI-Desktop v0.21.0 的 retained pages、独立展示目标和后台宿主；实现沿用 Zelos 的任务、账号、权限、执行回执和交付合同。

## 使用

连接桌面本机工作空间后，右侧工作区的“+”入口提供“任务浏览器”。地址栏导航前取得页面人工接管，完成后点“交还 Agent”。Agent 使用 `browser` 工具打开页面；首次创建时侧栏展示该页，后续后台动作保留用户当前标签。标签关闭会释放页面，折叠和切换任务保留 DOM、表单及页面运行状态。

同一任务可以打开多个页面。`pageId` 明确选择操作目标；省略时使用该任务最近连接的页面。用户选择的展示标签单独维护。登录资料通过服务身份、账号和 `profile` 隔离，默认 profile 为 `default`；内置服务以本机数据根标识服务，自动分配端口变化时继续使用同一资料，远端服务以配置的地址标识。同账号同资料下的任务共享相应登录态。应用重启保留 Chromium 资料；运行中的 DOM 和表单在页面进程存活期间保留。

## 工具与 Pi 复用

版本沿[Pi 接入合同](pi-integration.md)。公开 `ToolDefinition`、原生工具 schema/调用管线、扩展 `ExtensionToolContext.executeTool` 和工作区事件继续负责工具调用。此次没有增加 Pi 内部依赖。

调用链为：AgentSession → 宿主权限/hooks → DeviceExecution → 已认证设备通道 → LocalExecutor → Electron Main BrowserHost → Chromium。独立 Node 后端可以通过同一设备通道连接桌面浏览器；主循环、历史、压缩与原生重试持续由 Pi 管理。

| action | 输入和行为 |
| --- | --- |
| `list` | 返回当前任务页面、模式、下载状态和配额 |
| `open` | 可选 `url/profile`，创建新的任务页面 |
| `navigate` | `url`，导航指定或当前连接页；首次使用可创建页面 |
| `observe` | 返回 AX 文本、`eN` 元素标识和 `observation` |
| `screenshot` | 返回当前视口 JPEG，最大视口 1280×900，质量 70 |
| `click/fill/key/scroll` | 使用当前观察标识交互；每次动作后重新观察 |
| `evaluate` | 使用当前观察执行页面脚本；结果最多 24,000 字符 |
| `console` | 读取最多 100 条、每条最多 2,000 字符的控制台记录 |
| `upload` | `path/target/observation`；从已授权工作目录选择普通文件 |
| `downloads` | 列出当前页下载及状态 |
| `save_download` | `downloadId`；保存到 `deliverables/` 并经现有文件服务登记 |
| `close` | 显式释放页面和临时下载 |

权限按观察、交互、脚本和文件四类生成会话授权范围。计划模式可使用观察类动作。原生工具经常规 hooks 和批准流程执行；插件嵌套调用沿用同一流程。浏览器身份取自可信设备/任务上下文，模型参数只表达动作和资源。

`observe` 最多返回 500 个节点和 24,000 字符，标注来源 `chromium-accessibility`。DOM 版本变化、导航、操作、人工接管及交还会使旧观察失效。复杂动态页面可再次观察。人工接管期间 Agent 动作返回明确的接管提示，用户交还后重新观察并继续；操作进行期间原生页暂移后台，保证输入与截图使用同一页面。

## 生命周期、下载和呈现

- 页面由 Electron Main 持有，renderer reload 通过 `list` 恢复标签。布局请求有顺序和实例标识，迟到展示在隐藏/刷新后失效。
- 全局最多 24 页、单账号 12 页、单任务 6 页。达到上限后明确提示关闭已完成页，保留已有表单。诊断提供页面数、任务、活动时间、进程 PID；现有桌面运行诊断记录实际进程内存。
- 关闭页面释放 WebContents、CDP 和临时下载；撤销目录/设备和退出执行器立即清理。账号变化及任务删除由界面清理和 Main 周期校验衔接。
- 工具页面事件以 `workspace_browser` 写入任务事件。插件可以声明 `native-browser` renderer，资源为 `{pageId}`；宿主校验页面的任务归属。声明/展示仍使用工作区 v1。
- 下载最多每页 20 项、单项 64 MiB。上传路径由 LocalExecutor 原有路径守卫解析；下载先落宿主临时目录，再经工具保存为任务成果和不可变快照。Pi 调用、设备执行和文件登记共享已有回执与成果索引。
- 原始下载逐项申请账号/工作区/任务预算，未知长度每秒检查并滚动预留；取消和页面关闭等待Chromium终态再清理结算。Windows启动恢复按进程创建时间、句柄与资料目录确认旧生产者退出，再回收遗留下载。完整profile按账号共享计量，超额关闭页面和ServiceWorker；Cookie、localStorage、IndexedDB及CacheStorage持续保留。新资料使用`session.fromPath`短路径，已有资料优先原位复用。HTTP/code cache沿生命周期回收，失败可重试；详见[存储合同](storage-layout.md#浏览器强杀恢复与完整资料预算)。
- CDP 调用 30 秒截止，导航 15 秒。取消或执行结果未确认时沿用 `EXECUTION_UNCERTAIN`，重新观察核对；相同执行 ID 读取持久回执。

Windows 上验证发现：隐藏页面重新挂载后，CDP 截图等待合成帧可能超时。截图采用 Electron 公开 `webContents.capturePage(undefined, {stayHidden:true,stayAwake:true})` 能力维护捕获生命周期，观察与交互仍走 CDP。这项差异有真实 Electron 回归。

2026-11-11补齐捕获就绪等待：网页与预览共用`capture-image.cjs`，对空图像、`UnknownVizError`、`VizSentEmptyBitmap`和`Current display surface not available for capture`最多捕获5次，间隔100/200/300/400ms并请求重绘。错误名称依据[固定Electron 44.4.5的CopyFromSurface实现](https://github.com/electron/electron/blob/v44.4.5/shell/browser/api/electron_api_web_contents.cc#L611)。每次只重新读取图像，页面导航和业务动作各执行一次；其他错误直接上报。默认总截止5秒，CDP截图沿调用方原30秒截止，预览仍受整体45秒限制。取消、窗口销毁或截止后停止后续尝试，最终错误保留原因和次数。

原生窗口验收按目标`getMediaSourceId()`等待对应来源及有效缩略图，保留整窗和子视图内容。Linux图形入口独占Xvfb的1920×1080×24显示，启用`-noreset`保持客户端切换期间的显示服务；先用`xdpyinfo`确认X连接，再等待Openbox报告窗口管理器就绪后执行测试。失败日志包含Xvfb/窗口管理器状态、捕获错误及Electron/GPU信息。`Graphics checks`提供手动短测，覆盖故障注入、真实隐藏页/双视口/子视图窗口及原浏览器Agent和预览链路；完整业务CI沿相同显示入口执行。

## 验证

标准入口：根目录 `pnpm run test:browser`。后端使用本机 Node、独立 SQLite 数据目录及本地模型协议夹具，页面由真实 Electron Chromium 加载。夹具仅替换测试模型响应及无资源待恢复的容器 bootstrap 钩子。

- 合同回归：可信身份、路径权限、执行 ID 去重、未确认回执、下载登记、插件页面归属、迟到布局和账号切换。
- 原生页面：后台 AX/输入/点击、页面选择、renderer reload、表单保留、截图、profile/账号/任务隔离、配额、人工租约、动态 DOM 观察、取消、上传下载和清理。
- 完整集成：HTTP task → 真实 Pi AgentSession → 实际设备 WebSocket/worker → Electron → 持久工作区事件；实际 Vue 侧栏折叠/展开、接管、刷新和关闭。
- 证据：`.qa/browser-final.log`、`.qa/browser-agent-evidence.json`、`.qa/browser-native-metrics.json`、`.qa/browser-workspace.png`。Pi 全量与前端回归另见 `.qa/browser-pi-tests.log`、`.qa/browser-web-tests.log`。

2026-11-01 验收记录（各组有重叠，按组记录）：

| 范围 | 结果 | 证据 |
| --- | --- | --- |
| 浏览器合同、真实 Chromium 与 Pi/HTTP/设备集成 | 17 项通过，0 失败、0 跳过 | `.qa/browser-final.log` |
| 随包 BrowserHost/CDP/bridge/执行器/preload | 从 `app.asar` 加载，11 项真实 Electron 回归通过 | `.qa/browser-packaged-tests.log` |
| Pi 全量 | 152 项通过；随后新增的模型视觉能力用例已纳入上方 17 项 | `.qa/browser-pi-tests.log` |
| Web 全量 | 200 项通过 | `.qa/browser-web-tests.log` |
| 桌面连接与恢复 | 12 项通过 | `.qa/browser-desktop-regressions.log` |
| 浏览器合同和诊断脱敏 | 12 项通过 | `.qa/browser-final-contract.log` |
| 最终桌面程序运行 | 18 项通过，包含本机/连接模式、实际 Pi 工具、Skill、Office 文件生成、OCR、PDF/CAD 与退出重启恢复 | `.qa/browser-desktop-verification.json` |

内存样本由 `app.getAppMetrics()` 采集。最近单页测试中的页面 renderer 工作集为 82.90 MiB，主进程与 GPU 分开记录；桌面运行面板按页面 PID 去重汇总。该样本取自本机简单测试网页，复杂站点与长期占用按后续实测记录。

自动化验证使用本机测试网页。实际业务站点登录、复杂编辑器、跨域嵌套页面和长时间资源曲线继续按真实任务记录验收。

### 嵌套页面与恢复补强（2026-11-06）

真实Chromium回归复现并修复四处缺口：iframe内容遗漏于AX观察、Shadow DOM变化沿用旧观察、跨进程iframe缺少CDP会话，以及父页面遮挡时点击位置检查不足。BrowserCdp沿Electron公开debugger接口自动连接iframe target，按原生sessionId保存元素身份；逐frame使用隔离世界记录文档与开放ShadowRoot变化。观察返回frameCount/unavailableFrames，最多处理32个frame，继续沿500节点/24000字符输出预算。

原生点击先读取CDP四边形，再将跨进程iframe坐标按父frame内容四边形逐层回映；每层检查实际命中，保持CSS缩放/旋转与父层遮挡的约束。父子CDP会话随页面销毁回收，取消继续沿既有detach和重新观察合同。Pi工具schema与主循环保持原有公开入口。

`pnpm run test:browser`新增`desktop-browser-continuity.test.mjs`，完整25/25通过，最后frame去重调整后的专项7/7通过。覆盖同源/跨域/两层iframe输入与点击、CSS变换、Shadow DOM旧观察拒绝、遮挡拒绝、HttpOnly测试登录跨Electron进程重启/账号隔离，以及20轮四页创建与释放。原生Pi→HTTP→设备→Electron和实际Vue侧栏折叠/接管/刷新回归通过；截图已直接复核。证据`logs/d7-browser-complete-20261106.log`、`logs/d7-browser-final-20261106.log`及`logs/d7-browser-continuity-20261106/`。

该组网页由本机HTTP夹具提供，登录态来自独立测试账号。实际业务网站登录与复杂编辑器继续待验。可设置`ZELOS_BROWSER_SOAK_INTERVAL_MS=30000`执行20轮约10分钟的资源采样；普通回归默认连续执行。扩展时间采样结果随桌面活动计划记录。

本轮十分钟采样已完成：整体618.84秒、7/7通过，20轮每轮4页，清理后页面数均0，`app.getAppMetrics`诊断进程数保持4；工作集合计336.46–342.99MiB，首次336.46、最终341.61MiB。采样点跨度584.03秒，最后一轮之后仍等待30秒后关闭。该数字包含测试宿主的全部诊断进程，原始各进程样本见`logs/d7-browser-soak-20261106/browser-continuity-cycles.json`，汇总`logs/d3-d7-verification-20261106.json`。

## 内部包交付

2026-11-01 构建 `0.1.0-09a5291d15ce`，Electron 44.4.5，Pi 1.4.0。安装器为 `release/Zelos-0.1.0-win-x64-setup.exe`，内部未签名渠道，正式发布继续要求代码签名。

- 安装器：509,064,799 字节（485.48 MiB），相对上一包 `0.1.0-ea42152bba0e` 增加 45,747 字节（44.67 KiB）。
- 安装载荷：1,252,915,649 字节，共 31,350 个文件；新增浏览器复用 Electron 内置 Chromium。
- SHA256：`a14c866ddcf2ba871e3b4c40868547a2ba6a80b5c93dab5d19da3363e0904d17`。
- 源码指纹：`09a5291d15ce10b92d3ad41a16d106801461cfdd5a1f7cb5667240f5f08a55a9`。安装器哈希、当前源码、载荷构建标识及 asar 中全部 31 项显式资源逐一比对通过。
- 证据：`release/desktop-package.json`、`.qa/browser-package-audit.json`、`.qa/browser-desktop-package-final.log`。用户日常安装目录继续运行此前版本，本轮交付新增内部安装器。
- 最终展开版 `release/win-unpacked/Zelos.exe` 的 18 项本机运行验收通过，记录见 `.qa/browser-desktop-verification.json` 和 `.qa/browser-desktop-verification.log`。验收使用独立账号与资料目录；本次 Office 引擎未配置，文档生成、读取、检索、离线 OCR 和 PDF 视觉检查均按现有本机工具完成。
