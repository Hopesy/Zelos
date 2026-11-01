# 场景插件与按需运行环境交付验收

日期：2026-11-01。平台：Windows x64。本轮桌面改造使用 Pi 1.4.0、pi-code 1.5.2、Node 24.19.0、pnpm 11.25.0、Electron 44.4.5。源码工作区保留此前未提交改动。

## 已实现能力

| 能力 | 实现与验证 |
| --- | --- |
| 静态场景贡献 | 原有 26 个场景、100 个模板迁入 `packages/scene-library`；Pi 包通过 `zelos.scenes` 声明场景，按账号启停显示，读取元数据无需启动扩展。 |
| 按需加载 | 声明 `zelos.activation: "on-demand"` 的包在选择来源场景或关联 Skill 时激活；普通会话跳过这些包的运行进程、扩展、工具和 Skill。两个内置业务 Skill 同样按选择加载。 |
| 任务版本恢复 | 任务保存场景定义、插件 revision 及校验值；插件更新后继续旧任务使用原 revision。更新失败保留旧版，停用/移除提示恢复，跨账号隔离。 |
| 业务工作流 | 插件可声明 `terminal-recognition`、`drawing-digitization`，连接原件登记、子任务、交付核验和汇总。历史场景 ID 保留兼容映射。 |
| Skill 执行绑定 | 执行器按本轮安装的 Skill 快照读取 `runtime.json`，核对文件并运行固定入口。轻量脚本随插件交付，重型环境使用 v2 能力引用。 |
| 独立能力资源 | 数字化 Python、Recad、符号库、字体独立交付。清单及 ZIP 采用 SHA256 引用，核对平台、字节数、逐文件哈希、路径和源码索引。 |
| 共享与恢复 | 同版本跨任务复用，四路调用共用准备；订阅者独立取消，最后一个退出停止作业；跨进程锁、缓存损坏修复、失败重试和原子发布均有回归。 |
| 桌面入口 | 扩展包页面提供本机运行环境导入、进度、取消和已准备列表。补充切页重建组件时监听完成事件并刷新状态。 |
| 交付方式 | 基础安装器、独立能力资源、可导入的标准 Pi 图纸插件，以及组合完整离线 ZIP。正式渠道保留签名门槛，当前为内部测试渠道。 |

Pi 的包管理、资源加载、Skill 解析、扩展和工具调用继续由公开 API 及现有适配处理。本轮补充宿主场景元数据、版本归属与二进制运行环境准备；原有 3 个集中兼容文件保持。模型会话、MCP、历史、压缩及重试继续沿用 Pi。接口核对见 [实施计划](scenario-plugin-plan.md)，使用合同见 [场景插件](scenario-plugins.md)。

同名项目、账号和插件 Skill 沿用 Pi 资源优先级，诊断记录实际加载来源。任务固定提供包 revision，Skill 实际执行绑定本轮资源快照。

## 最终交付与体积

构建标识：`0.1.0-da47ba7fd066`。源码指纹：`da47ba7fd06685eea30f6a0726be08ecd08a95980d4d84c6935958f397c73960`。构建渠道：internal，当前签名状态为 NotSigned，正式发行继续由 `ZELOS_REQUIRE_CODE_SIGNING=1` 控制签名门槛。

| 项目 | 字节数 | MiB |
| --- | ---: | ---: |
| 上一版基础安装器 `0.1.0-09a5291d15ce` | 509,064,799 | 485.48 |
| 本轮基础安装器 | 300,181,026 | 286.27 |
| 基础安装器减少 | 208,883,773 | 199.21（41.03%） |
| 数字化独立能力 ZIP | 216,038,241 | 206.03 |
| 本轮完整离线 ZIP | 526,667,090 | 502.27 |
| 基础安装器展开文件合计 | 1,034,350,925 | 986.43 |

基础安装器包含 31,352 个发行清单文件。Electron、Node/npm、通用文档/CAD/OCR 与服务依赖仍在基础包中。完整离线 ZIP 同时携带基础安装器、独立能力包、能力清单、标准 Pi 图纸插件及导入说明；按需交付带来的直接收益体现在基础安装和业务资源准备时机。

- [基础安装器](../release/Zelos-0.1.0-win-x64-setup.exe)，SHA256：`9d22886b14ff068476564d9816e4865742de88849461a8edb00d4035c48d0540`。
- [完整离线包](../release/Zelos-0.1.0-da47ba7fd066-offline.zip)，SHA256：`cce9ea65c775e8867fcc8ef28184c19ca0967988e45f6624fa4805bd4fd387b7`。
- [能力资源目录](../release/capabilities/catalog.json)；独立 ZIP SHA256：`f235582835b51bb71830dbd74966d430653d859bae2dcb298d6a216677cc6483`，清单 SHA256：`37f2b96ecf580e7fc92859d91e5d3ffc88f83f34188c9f929eb3f27b2998598e`。
- [最终交付核验](../.qa/scenario-delivery-verification.json)：源码指纹、安装器及离线副本一致性、能力引用、离线 ZIP 完整性和 SHA256 共 5 项通过。

日常安装目录继续由用户安装本轮新包后更新；自动化运行验收使用发行展开版和独立 profile。

## 回归与真实执行证据

以下各组含重叠，按组分别记录。后端测试使用本机进程、隔离数据目录及本地模型协议夹具。

| 检查 | 结果 | 证据 |
| --- | --- | --- |
| 冻结依赖、Pi 公开/内部接口及版本门槛 | 通过 | `.qa/scenario-install.log`、`.qa/scenario-pi-verify.log` |
| Pi 全量升级回归 | 156/156 | `.qa/scenario-pi-tests-final.log` |
| 场景及能力专项 | 12/12 | `.qa/scenario-tests-final.log` |
| 原场景及 Skill 兼容 | 16/16 | `.qa/scenario-resource-compat.log` |
| 声明式工作流及项目交付 | 场景断言纳入 Pi 156 项；交付 1/1 | `.qa/scenario-project-delivery.log` |
| Web 回归 | 200/200 | `.qa/scenario-web-tests.log` |
| Web 类型检查与最终构建 | 通过 | `.qa/scenario-web-typecheck-final.log`、`.qa/scenario-ui-final-build.log` |
| 桌面回归 | 51/51 | `.qa/scenario-desktop-regression.log` |
| 打包合同 | 4/4 | `.qa/scenario-packaging-tests.log` |
| 实际 Vue 组件交互 | 5/5 | `.qa/scenario-ui-verification.json`，夹具 `apps/web/tests/capability-ui.html` |
| 独立能力随包运行 | 6/6 | `.qa/scenario-packaged-capabilities-final.log` |
| 最终桌面包文件与运行 | 31,352 文件核验；18/18 运行检查 | `.qa/scenario-desktop-verify-final.log`、`.qa/scenario-desktop-final-verification.json` |
| 最终交付组合核验 | 5/5 | `.qa/scenario-delivery-verification.json` |

场景集成实际经过 HTTP 账号 API → Pi AgentSession → 插件 worker → DeviceExecution → LocalExecutor，运行测试 Skill 并写出 `proof.txt`。同一测试覆盖普通任务跳过按需包、插件更新失败、更新后旧任务继续、账号隔离以及启停移除。

能力验收使用安装包携带的 Node 和 LocalExecutor，从空缓存提示缺资源开始，离线导入、四路共享、安装 Skill 快照并运行真实数字化 `doctor`。Python 依赖、Recad v21、163 个符号及 15 份字体均 ready；toolchain SHA256 为 `4fc0ec5e04da8396eb28d62ffa22265ef9cf8dc1b3fd1bbab79835d7a045f2dd`。

Vue 夹具验证首次进度、导入期间切页、完成刷新、取消、校验失败后重试。Electron 导入控制器另有原生对话框合同及取消回归。浏览器截图采集遇到 `Page.captureScreenshot` 超时，该组界面证据使用真实组件的 DOM 交互断言与页面快照。

最终桌面包在独立 profile 下通过启动、账号与文件、Pi 工具执行、DOCX/XLSX/PPTX/PDF、CAD/PDF MCP、离线 OCR、Skill 引用、设备 WebSocket、权限撤销、退出释放锁及重启恢复。18 项采用本地模型协议夹具；外部模型质量及真实图纸准确率按后续业务验收记录。

本轮中间构建 `0.1.0-96893d44087a` 的离线文件清理被执行工具的自动审批策略拦截，文件保留。当前交付以本文件标注的 `0.1.0-da47ba7fd066` 为准。

## 使用步骤

1. 安装当前基础桌面包，或解压完整离线 ZIP 后运行其中的安装器。
2. 在扩展包页面打开“本机运行环境 → 导入资源包”，选择 `capabilities/` 内的 `.capability.json`；对应 ZIP 与清单保持同目录。
3. 选择图纸数字化场景后，相应业务 Skill 加入 Pi 资源，运行时复用已准备环境。
4. `plugins/zelos-drawing-scenes` 是可独立导入的标准 Pi 包，贡献图纸识别和图纸数字化两个场景；基础桌面端保留这些场景的轻量入口及历史兼容。

## 后续验收

- 配置正式资源托管地址后，补充发布网络上的首次下载、断网及更新验收。当前内部包使用离线导入；下载校验、取消和错误重试已有本地 HTTP 回归。
- CAD、OCR 与通用文档工具当前继续作为基础桌面共享能力，按使用数据和启动依赖继续评估独立分发。
- 在最终桌面包上开展真实图纸与四路长任务验收，记录识别精度、持续推进、资源准备耗时、成本和交付质量。本轮真实业务运行记录为数字化环境自检。
- A2A 按后续安排推进，沿用调用方提供 Skill、MCP、执行环境及入口的约定。
