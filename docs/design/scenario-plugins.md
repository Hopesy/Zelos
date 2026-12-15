# 场景插件与按需运行环境

本文面向桌面端，当前 Pi 和 pi-code 版本见 [Pi 接入合同](pi-integration.md#pi-110)。

当前交付采用精简基础程序与独立插件，场景、Skill、MCP 和业务运行环境按需加载。离线准备围绕单个插件及其依赖展开；完整工具镜像和全能力离线合集退出当前交付目标。日常开发使用源码与本机进程，基础安装器按明确发布需要构建。

## 使用方式

基础桌面端保留轻量场景目录。选择图纸场景、显式选择业务 Skill 或发送 `/skill:技能名` 后，宿主才把相应内置业务 Skill 加入本轮 Pi 资源。普通会话省去这两项业务 Skill 的文件同步和模型目录开销。已启用的项目、账号 Skill 沿用 Pi 的资源发现规则。

在扩展包页面使用“导入本地包”选择标准 Pi 包文件夹。贡献场景随插件启停显示，并显示来源。声明 `zelos.activation: "on-demand"` 的包，在选择其场景或关联 Skill 时激活；普通任务跳过这个包的进程、扩展、工具与 Skill 加载。其他 Pi 包保持已有自动加载行为。

图纸数字化、OCR、CAD 的独立环境由 `release/capabilities/catalog.json` 索引。离线使用时，把清单和对应 ZIP 放在同一目录，在扩展包页面的“本机运行环境 → 导入资源包”选择 `.capability.json`。完成后同版本环境跨会话、跨工作空间复用。任务执行过程中显示下载、展开和就绪进度；任务取消沿 Pi/设备通道传给准备过程。

发布方配置 `ZELOS_CAPABILITY_BASE_URL=https://实际发布目录` 后，打包脚本把清单及归档地址写入版本引用，首次使用可自动下载。当前内部交付采用离线导入，线上资源托管地址待发布方配置。

图纸识别 Python 环境从 Python.org 与 PyPI 获取清单固定的上游归档，首用可直接下载；同一清单也可随单插件导出后离线导入。Zelos 自有复合能力包继续使用上述托管配置。

## Pi 包合同

包管理、资源发现、Skill 解析、扩展及工具调用复用 Pi 的 `DefaultPackageManager`、`SettingsManager`、`loadSkills`、`loadSkillsFromDir` 和既有宿主桥接。Zelos 补充静态场景元数据及二进制资源准备，沿用现有 3 个内部兼容层文件。

```json
{
  "name": "example-scenes",
  "version": "1.0.0",
  "type": "module",
  "pi": { "extensions": ["index.mjs"], "skills": ["skills"], "prompts": [] },
  "zelos": { "scenes": "scenes.json", "activation": "on-demand" }
}
```

`scenes.json` 为场景数组，每项包括 `id`、`mode`、`name`、`icon`、`skills`、`guidance`、`templates`，以及可选的 `requiredSkills`、`connectors`。模板包括 `id`、`title`、`prompt`。每包最多 64 个场景，每场景最多 32 个模板，清单最大 512 KiB，本地 ID 最长 32 字符。安装时静态校验，读取目录时无需执行扩展。

需要宿主图纸项目合同的场景还可声明 `workflow: "terminal-recognition"` 或 `"drawing-digitization"`。该声明连接原件登记、主子任务、交付核验及汇总规则，插件命名空间下继续保持相同行为。旧任务保留原场景 ID 的兼容映射。

账号目录采用 `包 UUID:场景 ID` 作为标识。任务保存场景定义、提供包的 revision 和校验值。插件更新保留旧 revision 的安装源和配置，继续旧任务时加载固定版本。停用/移除后，原任务提示恢复原插件。跨账号目录和包版本独立。插件自身引入的其他包或外部服务版本按其声明及宿主配置管理。

历史内置场景的 26 个 ID 与 100 个模板迁入 `packages/scene-library`。构建生成 `release/plugins/zelos-drawing-scenes`，包含场景与标准 Pi Skill 目录，可独立导入。内置入口继续兼容现有任务；插件贡献场景固定提供包版本，同名项目、账号及插件资源沿用 Pi 资源优先级，诊断记录实际加载来源。

## 运行环境合同

`runtime.json` 的 `zelos.skill-runtime.v2` 支持按平台声明 `native` 引用。每项包含 `platform`、`arch`，以及 manifest 的 `sha256`、`bytes`、`urls`。manifest 包含 ZIP 的同类引用、展开文件的逐项大小/SHA256，以及源码索引 `sourceIndex`。源码索引校验值与 Skill 的 toolchain checksum 一致。

执行端检查本轮 `install_skill` 固定的全部文件，再读取对应 `runtime.json`。插件轻量脚本可放在包内 `runtime/`；重型依赖使用独立能力包。v1 内置入口继续兼容。业务可信回执须匹配内置 toolchain、entry 和 command 合同，其他插件回执归入 `skill_receipt`。

缓存位于 Zelos 数据目录的 `cache/capabilities`：`objects` 保存内容寻址对象，`runtimes` 保存已校验展开目录，`prepared` 保存准备记录。下载和导入使用临时文件与原子发布；共享准备按订阅者计数取消，最后一个调用退出时停止。跨进程文件锁支持取消等待。同一资源四路调用共用一次下载和展开；缓存损坏会重新校验修复。平台、大小、路径穿越、Windows 特殊路径、逐文件哈希及源码索引均进行核对。

### 同源图纸 Skill 的 Python 环境

`zelos.skill-runtime.v2` 可声明 `resources: [{name, platform, arch, manifest}]`。manifest 为运行目录内的能力清单相对路径，必须进入 Skill 的源码索引。宿主核验固定 Skill 和源码摘要后，注册清单到既有内容寻址对象，再调用 `prepareCapability`。解释器和 wheels 各自拥有固定归档、大小与逐文件 SHA256；并发、取消、重试、缓存修复、离线导入和准备状态均复用同一能力资源实现。

宿主把准备后的资源路径映射和 `cache/skill-environments/<toolchain-checksum>` 传给 Skill entry。图纸 Skill 的 `prepare` 命令核对 Python 版本、依赖版本和实际 import，原子写出 `python.json`，返回该配置路径。业务脚本仍经 `scripts/run.mjs --runtime <配置路径>` 与普通授权 shell 执行。Python 使用隔离模式、关闭 pyc 写入、显式 UTF-8 与模块路径；Skill 固定缓存保持原字节。

权威声明与脚本位于 XDTerminal。维护命令 `apps/server/recognition/scripts/export_zelos_runtime.py` 从其 `pyproject.toml` 和 `uv.lock` 选取基础依赖闭包，生成能力索引；`--check` 校验版本和归档引用，无需下载。当前桌面归档支持 Windows x64，固定 CPython 3.12.10、Pillow 11.3.0、jsonschema 4.25.1、openpyxl 3.1.5 及锁定传递依赖。其他平台和 A2A 使用调用方的 `--python` / `XDTERMINAL_PYTHON`。

权威 exporter 生成 `runtime.json` 和 `runtime/runtime-manifest.json`，Zelos 同源同步及构建保持其字节。`prepare-skill-capabilities.mjs` 将相同清单和原始归档导出到独立资源目录，并加入 catalog；首次在线准备和离线导入具有相同资源身份。二进制留在按需能力资源中，基础 Skill 只增加轻量索引和启动入口。

## 本机回归与按需发布

日常插件回归使用源码和独立本机测试目录：

```powershell
pnpm install --frozen-lockfile
pnpm run verify:pi
pnpm run test:scenarios
pnpm run test:pi
node --test apps/server/test/desktop-plugin-lifecycle.test.mjs
```

明确发布基础程序或进行安装验收时，再执行：

```powershell
pnpm run desktop:dist
pnpm run desktop:verify
pnpm run desktop:verify-capabilities
```

基础安装包携带轻量场景、Skill 及运行环境版本引用，独立资源通过首次调用准备。图纸识别使用 `zelos-recad` / `zelos-repdf` 的 MCP 动态发现与调用；业务 Python 使用上述按需资源。旧数字化运行环境和 legacy verifier 的退出由 D0 迁移继续处理。插件及能力资源分别通过固定引用与清单分发；离线导入选择所需插件和依赖。打包检查核对能力包哈希、技能/宿主引用、源码索引和安装器实际文件，基础包保持精简依赖。实现与历史交付验收见 [桌面能力资源优化](desktop-capability-optimization.md)。

桌面本机模式首次安装账号插件可直接使用隔离的本机 Pi 安装 worker。创建工作空间后，执行器按固定版本准备自己的缓存。更新先安装、验证并记录新版本，再提交账号配置；提交失败时清理新版本。已固定的任务保留原版本快照，卸载清理该包的宿主版本快照，并在删除账号目录记录的同一数据库事务中登记设备清理队列。设备重连及周期维护自动重试，成功回执后删除队列项；记录包含账号、设备、包和可选 revision，支持单版本失败回收。清理使用经过账号鉴权的设备通道，已移除工作空间的设备也可回收缓存。界面显示待清理设备数；重装会生成新的包身份，其他包和账号目录保持独立。共享能力资源的引用回收继续列入后续实施。

Pi 1.4.0 已提供 `DefaultPackageManager.remove/removeAndPersist`，供其管理的源配置和安装使用。Zelos 的跨设备 revision 缓存、离线状态、持久队列与执行回执由宿主管理，本次仅补这层生命周期。新增 `pi_package_cleanup` 持久表与 SQLite 同源 schema；逻辑备份清空设备缓存清理计划，恢复旧版备份时补空表。真实本机 WebSocket 执行器验证了离线卸载、维护服务重建、无目录授权重连、失败重试和账号/版本保留。

本机集成使用真实 Pi 会话、账号 API、插件 worker、DeviceExecution 与 LocalExecutor，实际写出 Skill 结果文件。后端测试使用独立临时目录和本地协议服务。真实图纸精度与四路长任务业务验收沿用项目 TODO，记录源码、Pi、插件及能力资源版本；安装发布验收按实际基础程序和插件产物另行记录。

本轮交付尺寸、文件校验及各组回归结果见 [2026-11-01 验收记录](../histories/desktop-pi-evolution.md#scenes)。界面夹具 `apps/web/tests/capability-ui.html` 使用实际 Vue 组件，覆盖导入期间切换页面、完成刷新、取消和失败重试。
