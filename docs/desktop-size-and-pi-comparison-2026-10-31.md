# 桌面体积与 PI-Desktop 技术路线对照

调研日期：2026-10-31。用户指定参考项目：[vastsa/PI-Desktop](https://github.com/vastsa/PI-Desktop)。源码以发布标签 `v0.21.0` 为准，提交 `d2c9fc44087f24260521c66530c4f92c04790105`。该桌面项目由 vastsa 维护，Pi Agent 引擎来自 [earendil-works/pi](https://github.com/earendil-works/pi)。

Zelos 对照构建：`0.1.0-20f33d598d70`，统计来自该构建清单中 46,561 个载荷文件的记录，原清单现保留于 `release/history/0.1.0-20f33d598d70/desktop-package.json`。MiB 按 1,048,576 字节计算，安装体积为文件大小合计。

同日优化包 `0.1.0-67890d707295` 已生成，安装器为 **485.41 MiB**（减少 24.62%），安装载荷为 **1,194.51 MiB**、**31,325 个文件**。本篇保留调研时基线和压缩实验；新包的裁剪、7z 载荷、预算与安装验收结果见[桌面优化记录](desktop-optimization-2026-10-31.md)。

## 实际体积

| Zelos 安装内容 | MiB | 占比 | 文件数 |
| --- | ---: | ---: | ---: |
| 服务端 node_modules | 498.46 | 39.8% | 43,732 |
| Electron 外壳及其他顶层资源 | 320.66 | 25.6% | 25 |
| 图纸技能离线归档及清单 | 208.49 | 16.6% | 4 |
| 独立 Node/npm | 100.43 | 8.0% | 1,907 |
| 本机执行工具，含自带 .NET 的 CAD 转换器 | 86.19 | 6.9% | 202 |
| 前端资源 | 34.37 | 2.7% | 363 |
| 后端代码及其他资源 | 4.19 | 0.3% | 328 |
| 合计 | 1,252.80 | 100% | 46,561 |

Zelos 当前完整安装器为 **643.99 MiB**。参考项目 [v0.21.0 发布页](https://github.com/vastsa/PI-Desktop/releases/tag/v0.21.0) 中的 `PI-Desktop-Setup-0.21.0.exe` 为 **115.72 MiB**，此数据来自 GitHub Release API 的资产字节数，未安装或执行该外部程序。两项均为压缩安装器大小；参考项目安装后的磁盘占用未实测。

同一 `release/win-unpacked` 载荷另做压缩实验：7z/LZMA2、压缩等级 5、solid、4 线程生成 **492.09 MiB** 的归档，用时 **198.8 秒**。与现有约 644 MiB 的 ZIP 载荷安装器相比，下载内容有约 **152 MiB（23.6%）** 的缩减空间。该数字是归档压缩实验，尚需重新构建安装器并验收最终大小、安装耗时和升级行为；安装后的文件总量仍约 1,252.80 MiB。

计量记录：`logs/desktop-size-comparison-20261031.json`、`logs/desktop-compression-comparison-20261031.json`。本轮调研保留当前已验收安装包。

## Zelos 依赖内容

服务端依赖中较大的部分包括：

- `@dmytro-prototypes/dwg-mcp-server` 74.23 MiB。
- OCR 引擎和中英文语言资源合计约 78.13 MiB。
- `@napi-rs/canvas-win32-x64-msvc` 36.54 MiB。
- `@sylphx/anymd-win32-x64-msvc` 26.62 MiB。
- `@electric-sql/pglite` 20.18 MiB，现有迁移与兼容代码仍有使用。
- `pi-web-access` 16.54 MiB，`pdfjs-dist` 15.81 MiB。
- `@earendil-works/pi-coding-agent` 顶层目录连同嵌套依赖为 58.39 MiB；排除其嵌套 node_modules 后，自身文件约 16.05 MiB。

按文件大小和 SHA256 分组，服务端 node_modules 中存在 **19,530 个额外重复文件，共 56.93 MiB**。例如 OpenAI SDK 的相同文件在顶层及 Pi 嵌套依赖中出现多次。模块去重还需核对版本、peer 依赖与 Node 实际解析路径。

另检出类型声明 53.29 MiB、TypeScript 源码约 19.64 MiB、Markdown 文档 12.03 MiB。这些统计与重复文件存在交集，收益分别评估。动态扩展加载会使用部分源码；采用 bundle 和明确资源清单后，再逐项确定保留范围。

## 参考项目的技术路线

来源：[架构文档](https://github.com/vastsa/PI-Desktop/blob/v0.21.0/docs/spec/02-architecture/01-architecture.md)、[桌面 package.json](https://github.com/vastsa/PI-Desktop/blob/v0.21.0/apps/desktop/package.json)。

| 层次 | 实现 |
| --- | --- |
| 桌面外壳 | Electron 43，窗口、生命周期、更新与进程管理 |
| 界面 | React 19、TypeScript、Vite、Tailwind、Zustand |
| 原生宿主 | Rust `host-core`，工具、权限、插件服务及 SQLite 持久化 |
| Agent | 独立 Pi Agent 子进程，Pi SDK 1.3.0 |
| 通信 | preload IPC；宿主和 Agent 子进程间的 stdio NDJSON/JSON-RPC |
| 能力扩展 | 插件、MCP、技能、主题和用户安装的资源 |
| 发布 | electron-builder，Windows NSIS、ZIP、portable |

其桌面端 Agent 启动器使用 `process.execPath` 和 `ELECTRON_RUN_AS_NODE=1`，复用 Electron 自带的 Node。独立无界面宿主允许采用普通 Node，启动策略由宿主传入。

来源：[桌面 Agent 启动器](https://github.com/vastsa/PI-Desktop/blob/v0.21.0/apps/desktop/electron/main/agent-sidecar.ts)、[共享子进程传输](https://github.com/vastsa/PI-Desktop/blob/v0.21.0/packages/host-runtime/src/agent-sidecar.ts)。

## 对体积有直接影响的工程做法

1. **运行时 bundle。** `packages/agent-runtime/scripts/bundle.mjs` 使用 esbuild，启用 `bundle`、`minify`、ESM `splitting`。交付 `sidecar.js`、分块、必要 WASM 和 package 标记文件。图像 worker 单独构建并显式带入资源。
2. **桌面依赖按构建用途分类。** 大部分 JavaScript 模块由 Vite/esbuild 合并。桌面生产 dependencies 只有 `electron-updater`、`transcribe-cpp`、`@picovoice/pvrecorder-node` 三项，原生模块保留目录形式。
3. **复用 Electron 的 Node。** 桌面 Agent 子进程复用已有可执行文件，节省单独的 Node 运行时。Zelos 随包独立 Node/npm 为 100.43 MiB，其中 `node.exe` 为 88.53 MiB；npm、CLI 入口及原生模块 ABI 仍需单独设计和验证。
4. **业务资源采用插件扩展。** 参考发行配置随附基础技能和插件；Zelos 当前同时交付 Python/Recad、DWG MCP、.NET CAD 转换器、OCR 和文档处理资源。
5. **体积约束进入测试。** `packaging-footprint.test.mjs` 检查生产依赖、字体回退、渲染压缩、资源排除和许可证保留；Agent bundle 测试检查独立运行、分块加载及入口大小。

来源：[Agent bundle 脚本](https://github.com/vastsa/PI-Desktop/blob/v0.21.0/packages/agent-runtime/scripts/bundle.mjs)、[Vite 配置](https://github.com/vastsa/PI-Desktop/blob/v0.21.0/apps/desktop/electron.vite.config.ts)、[体积回归](https://github.com/vastsa/PI-Desktop/blob/v0.21.0/apps/desktop/test/packaging-footprint.test.mjs)。

## 建议的 Zelos 调整顺序

1. 将服务与执行器编译为可追踪的 bundle。单独保留原生扩展、WASM、worker 入口和动态加载资源，按模型协议、插件、技能、迁移、文档处理执行回归。
2. 设计“基础桌面包 + 按需能力包 + 完整离线包”。将约 208 MiB 的技能归档、CAD/OCR 等大型业务能力作为带版本与哈希的资源包；保留完整离线交付入口。
3. 评估桌面服务/执行器复用 Electron Node，保持面向 XDTerminal 的独立服务构建与独立部署方式。验证 CLI、npm 扩展安装、系统证书、代理、子进程清理及原生模块兼容。
4. 依赖去重与静态资源精简，建立总量、分项和文件数的构建预算。
5. 在独立 7-Zip 解压已支持长路径的基础上，重新评估安装载荷的 7z/LZMA2 压缩。压缩格式影响下载大小，安装后文件总量由实际交付内容决定。

优先沿用现有 Electron + Vue + 服务架构来优化交付。Rust 宿主可按系统能力和长期维护需要独立评估。参考项目当前也使用 Electron，其打包策略已提供直接的精简路径。
