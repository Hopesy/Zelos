# Pi 插件与右侧工作区实施记录

本轮按 [完整计划](plugin-workspace-plan.md) 依次完成 P0–P4，并执行 P5 组合验证与桌面交付。接口说明见 [协议 v1](plugin-workspace-api.md)，参考依据见 [PI-Desktop 源码对比](pi-desktop-sidebar-plugin-comparison-2026-10-31.md)。

## 复用原则与结构

固定版本继续采用 Pi 1.4.0、pi-code 1.5.2。扩展通过原生 `registerTool`、`registerCommand`、`pi.events`、`session_start` 和现有资源加载接口进入系统。Zelos 的新增部分集中于宿主视图、资源授权、持久展示事件和前端生命周期，已有 Pi 内部兼容接口清单保持原规模。

```text
Pi 扩展工具 / 命令 / 生命周期
  → 公开 pi.events
  → 既有隔离 PluginProcess 与 plugin-bridge
  → WorkspaceViews：来源绑定、权限、去重、generation、回执
  → 任务 events：workspace_catalog / workspace_present
  → 统一能力目录与 Web/桌面工作区
  → 已有文件、diff、项目、子任务、HTML renderer
```

MCP、Skill、模型主循环、工具执行、历史、压缩及重试仍沿用 Pi 现有链路。页面交互生成待确认草稿，经用户确认追加到 Composer，随后由正常发送操作进入同一 Pi 会话。

## 已实现能力

| 阶段 | 实现 | 主要入口 |
| --- | --- | --- |
| P0 合同 | v1 能力探测、声明、展示、注销、请求关联与有界错误；资源实例/单例；即时/交付/被动时机 | `apps/server/src/workspace-views.ts`、`docs/plugin-workspace-api.md` |
| P1 桥接 | 来源扩展由宿主确定；文件、子任务、diff 授权；持久事件；取消、过期及声明落盘失败回滚 | `plugin-bridge.ts`、`agent.ts`、`presentation-files.ts` |
| P2 目录与状态 | 原生能力目录增加视图；统一展示策略、去重、历史静默恢复、账号/任务保存、旧标签兼容 | `capability-catalog.ts`、`artifact-state.ts`、`stores/artifacts.ts` |
| P3 工作区 | “+”统一入口，拖动/键盘排序与关闭，子任务完整对话、答复和停止，diff 检查点入口 | `ArtifactPanel.vue`、`ArtifactTabs.vue`、`SubtaskTranscript.vue` |
| P4 页面与浏览器 | 授权 HTML 与 sandbox，nonce/source/schema 校验、草稿回执；隐藏保留页面、关闭销毁 iframe；现有助手浏览器标签和接管租约清理 | `ProjectPreview.vue`、`workspace-page-bridge.ts`、`AssistantComputer.vue` |
| P5 示例与验证 | 标准 Pi 扩展示例、协议文档、源码回归、实际组件 UI 验收、内部桌面交付 | `apps/server/examples/workspace-view/`、本记录与 `.qa/` 证据 |

文件展示与 `present_files` 共用授权函数，接受本任务成果和已核验的子任务成果；任务、运行、账号和扩展来源由当前宿主上下文决定。独立服务可接收同一请求并保存业务结果和展示意图，回执中的 `presentation: requested` 明确表达接受状态。

## 关键生命周期处理

Pi 会话驻留时，后续轮次通过 `before_agent_start` 继续执行。视图目录因此通过 WeakMap 绑定 `AgentSession`；重入只更换当前轮的权限、取消信号、运行 ID 和持久化上下文，保留扩展声明。generation 随实际插件目录变化，跨轮迟到请求通过捕获的上下文身份校验。真实 Pi 测试覆盖同一会话连续两轮展示。

视图重载或注销会清理对应活动标签；带 `retiredGeneration` 的旧清理事件保持当前新目录有效。注册/注销持久化失败恢复内存声明。前端历史回放恢复资源描述并保持静默，重复请求、旧 run、旧 generation 及跨任务事件均有过滤。

HTML iframe 通过 `allow-scripts allow-downloads` 沙箱展示，每次导航生成新 nonce。有效草稿最多 8000 字符、每页面最多 128 个请求；用户确认后页面取得 `drafted` 回执。普通文件继续使用原有预览。助手浏览器复用账号现有执行环境：隐藏时保留执行和人工租约，关闭时释放本标签持有的租约，接管中的迟到成功结果同样回收。

## 已完成验证

后端验证按用户最新安排采用本机 Node 进程、隔离数据目录和本地协议夹具。桌面脚本中的连接模式验收连接同机测试后端，随包插件验证直接使用发行包内的 Node、Pi SDK 和 PluginProcess。

| 验证 | 结果 | 证据 |
| --- | --- | --- |
| `pnpm run verify:pi` | 通过；Pi 1.4.0 版本、锁、公开导出及集中兼容合同一致 | `.qa/workspace-verify-pi.log` |
| `pnpm run test:pi` | 146 项通过，0 失败、跳过或取消 | `.qa/workspace-pi-verified.log` |
| 最终定向后端 | 9 项通过，包含真实 Pi/worker 两轮、资源授权、去重、取消和回滚；与全量 Pi 测试有重叠 | `.qa/workspace-targeted-final.log` |
| 补充本机 HTTP 宿主集成 | 2 项通过，其中 1 项为原插件测试、1 项为新增真实 API → Agent → worker 两轮集成；覆盖跨账号文件和任务拒绝 | `.qa/workspace-host-integration.log` |
| 随包插件链路 | 1 项通过，发行包内 Node / Pi SDK / PluginProcess 复用同一会话连续两轮展示 | `.qa/workspace-packaged-plugin.log` |
| Web 全量 | 199 项通过，0 失败、跳过或取消 | `.qa/workspace-web-final.log` |
| Web / Server 构建 | 通过 | `.qa/workspace-web-final-build.log`、`.qa/workspace-server-final-build.log` |
| ego-browser 界面运行 | 实际 Vue 组件 + 隔离 API 夹具，8 项通过 | `.qa/workspace-browser/results.json`、`review-page.png` |
| 发行展开版 | 18 项通过，本机后端、Pi 工具、Skill/MCP、文档、OCR、WebSocket 与重启恢复 | `.qa/workspace-desktop-unpacked-verification.json` |
| 实际安装版 | 18 项通过，安装目录逐文件核验与相同本机运行链路复验 | `.qa/workspace-desktop-installed-verification.json` |

界面运行覆盖 HTML 展示、确认草稿回执、子任务完整对话、键盘排序、切换后表单保留、关闭后 iframe 释放、浏览器隐藏/关闭的租约变化及 diff 检查点入口。浏览器任务空间和本轮 Vite 验收服务已清理。一次后续截图请求超时，语义验证继续完成；首张复核页面截图已经查看。

首次完整 Pi 回归 143 项通过后继续补充了生命周期与资源校验。中间一轮在源码/测试更新期间启动，遇到新测试读取旧 dist；随后冻结源码、重新构建，最终 146 项完整回归通过，以上表格以最终日志为准。

完整回归后新增一个本机 HTTP 集成用例，直接使用真实任务接口、实际 `AgentService`、Pi 模型循环、SQLite 持久层及原生 PluginProcess，验证两轮采用同一声明与 generation、不同 run ID、能力目录投影和跨账号拒绝。夹具将插件部署接到本机 worker，并关闭该独立测试目录无须执行的容器恢复钩子；后端始终为本机 Node 进程。扩展的 `session_start` 计数保持 1，worker 只加载一次。新用例放入已经被 `test:pi` 包含的 `workspace-plugin.test.mjs`，该文件两项定向复验通过，功能源码与发行包保持一致。

## 桌面交付

标准 `pnpm run desktop:dist` 构建通过，内部构建标识为 **`0.1.0-ea42152bba0e`**，随包 Pi 为 **1.4.0**。安装器 `release/Zelos-0.1.0-win-x64-setup.exe` 为 **485.44 MiB**，载荷 **1194.82 MiB / 31,349 文件**；SHA256 为 `6416c7dbf251cd14fe319bf4a05cc4ff54e9bbe58692bde990419e11bcba2669`。原有包体预算通过，新增视图实现仅增加约 0.01 MiB 安装体积。逐文件索引为 `release/desktop-package.json`。

`pnpm run desktop:verify` 已完成发行展开版 **18 项运行验收**。脚本使用随机独立资料目录、本地模型协议夹具及随包 Node 后端；连接模式使用同机该后端，工具执行使用本机执行器。Office 验证覆盖原生文档生成、读取和 PDF 渲染，本次未配置额外 LibreOffice 引擎。

新包已安装到 `C:\Users\zhouh\AppData\Local\Programs\Zelos`，31,349 个载荷文件核验通过，安装目录的构建标识与发行清单一致。旧程序保留于 `C:\Users\zhouh\AppData\Local\Programs\Zelos-backup-20261031-224314`。安装结果见 `release/result.json`；实际安装目录同样完成 **18 项运行复验**，详见 `.qa/workspace-desktop-installed-verification.json`。本轮证据索引为 `.qa/workspace-implementation-summary.json`。

发行包采用内部未签名渠道，正式发布保留 `ZELOS_REQUIRE_CODE_SIGNING=1` 门槛。升级前已通过 computer-use 正常关闭旧窗口；原有日常连接配置指向 `http://127.0.0.1:3100`，本轮查询时该服务未响应，窗口处于重连状态。日常连接配置保留，运行验收单独启动本机后端并使用隔离资料。

## 后续真实业务验收

1. 真实图纸项目中验证四路识别子任务持续推进，使用独立子任务视图处理问题与交付，记录原图评分分母、识别准确率和人工介入。
2. 在同一长任务里组合 HTML 复核、模型多轮、插件重载、撤权、断线恢复及 A2A 标准成果接收，记录 Token、缓存、首 Token 延迟和压缩前后变化。
3. 扩大外部 Pi 插件兼容样本，实测长会话的标签、iframe 和子任务对话资源占用；依据数据优化刷新方式。
4. 桌面本机多页面 BrowserHost/CDP 作为后续执行环境能力评估，继续复用现有浏览器授权、接管、任务归属及 Pi 工具入口。

上述事项继续登记于 `docs/TODO.md`，真实图纸、远端部署和 XDTerminal 接收按既有项目合同单独记录运行证据。
