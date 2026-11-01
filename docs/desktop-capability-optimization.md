# 桌面基础包继续精简

当前交付约定（2026-11-01）：基础程序与插件分别分发，业务依赖按需获取或按单个插件离线导入。本文的完整离线 ZIP、安装器和镜像相关数据作为历史验收记录保存；后续开发使用源码和本机进程，构建按明确发布需要执行。当前路线见 [打包与分发](packaging.md)。

2026-11-01，基线 `0.1.0-c34d87ba1e89`，安装器 260.40 MiB。

## Pi 能力核对与实施范围

已读取固定 Pi 1.4.0 的公开 `McpClient`、`StdioTransport` 类型及当前 MCP 调用路径。连接、工具列表、调用、取消及关闭继续由 Pi 承担。宿主增量为准备工具二进制及依赖目录，复用 `prepareCapability`、`importCapability`、共享准备与哈希缓存。模型主循环、工具 schema、扩展资源生命周期保持现有 Pi 接口。

1. OCR 与 CAD 分别生成能力包，基础桌面保存固定平台、版本与 SHA256 引用；首次调用准备资源，支持取消和并发去重。现有本机运行环境界面承担离线导入。
2. OCR 保留现有语言模型、OEM=1 行为及上游引擎候选，仅裁剪浏览器构建与未选用语言数据。实测 Tesseract 7 的 Node getCore 参数匹配使 OEM=1 仍加载组合引擎，因此随能力包保留原候选文件。CAD 保留实际使用的 UTF-8 worker 和运行依赖，移除原始 worker 及 libiconv 构建暂存文件。
3. 前端使用操作系统中文字体，图片进行无损 WebP 优化；发布结果排除原始替代图片及完整字体资源，保留来源记录。
4. 独立 Node/npm 暂时沿用现有进程与 CLI 合同。其压缩占用约 23.18 MiB；合并到 Electron 运行环境需要独立验证原生模块 ABI、后台生命周期和 CLI 启动，本轮优先处理能力包与静态资源。
5. 本机验证能力包缺失提示、离线导入、真实 OCR/CAD、缓存损坏恢复、并发与取消，随后执行 Pi、桌面、Web 回归和最终安装器验证。

线上能力资源由 `ZELOS_CAPABILITY_BASE_URL` 在发布时绑定。该轮内部验收曾生成基础安装器与完整离线包；后续按插件及其依赖分别交付。所有后端测试使用本机进程。

## 发行环境中发现并修复的问题

- Tesseract 7 的 worker 将布尔 `lstmOnly` 传给按数值 OEM 判断的 Node `getCore`。实际使用组合引擎，OCR 包保留原引擎候选；英文“LOCAL BUDGET 12800”和中文“端子编号 X1 12800”真实识别通过。中文结果中的空格按 OCR 文本保留。
- pnpm 严格依赖布局下，PDF 平台程序从 `@sylphx/anymd` 自身的依赖闭包解析，源码环境和展开发行环境使用相同逻辑。
- DWG MCP 的原生包包含 Python DLL 加载器。保留完整 npm 目录后，深层哈希缓存路径超过 Windows 加载器长度限制；独立能力包现把原生运行文件和许可证放在根下的 `cad/`，宿主使用该固定入口。实际失败路径下重测，程序路径缩短到 176 字符，中文图纸、真实渲染与仅系统 PATH 均通过。

中间构建 `0.1.0-cce184344b51` 的安装器为 185.00 MiB；其 CAD 深路径问题已由后续构建修复。最终交付以本文件后续验收结果和 `release/desktop-package.json` 为准。

## 最终发行数据

内部构建：`0.1.0-95b906b1bff5`。所有体积以 1 MiB = 1,048,576 bytes 计。

| 项目 | 上轮基线 | 本轮 | 减少 |
| --- | ---: | ---: | ---: |
| 基础安装器 | 260.40 MiB | 184.98 MiB | 75.42 MiB，28.96% |
| 基础安装内容 | 908.17 MiB | 738.15 MiB | 170.02 MiB |
| 完整离线 ZIP | 476.33 MiB | 469.95 MiB | 6.38 MiB |
| 基础安装文件数 | 31,159 | 30,874 | 285 |

独立能力 ZIP：图纸数字化 206.03 MiB、CAD 22.58 MiB、OCR 46.45 MiB。完整离线交付保留全部能力，基础安装和首次下载按使用场景减少资源占用。当前内部包通过设置页面离线导入；发布时可绑定 HTTPS 资源地址。

- 安装器：`release/Zelos-0.1.0-win-x64-setup.exe`，193,966,468 bytes；SHA256 `bf4803ff4a3a568594e9c006e9d13e5af6d73452ce10f32c5e3f57b062611b87`。
- 完整离线包：`release/Zelos-0.1.0-95b906b1bff5-offline.zip`，492,779,996 bytes；SHA256 `69c75ce37f988cd7c1b8206793e79cd0af43632a1246f110560fb45954dec028`。
- 安装器预算降为 200 MiB，安装内容 800 MiB、服务依赖 330 MiB。打包门槛检查独立依赖、旧转换器及静态资源的排除，并核对包内 OCR/CAD 引用与外部清单、归档哈希。
- 压缩归因来自本轮安装器的实际 LZMA2 块；跨分类块按展开字节占比分摊，记录于 `.qa/installer-size-0.1.0-95b906b1bff5/report.json`。完整记录同时核验安装器 SHA256、各块压缩与展开大小、清单文件大小。

## 验收证据

- `verify:pi` 通过。Pi 全量 155 项通过，暂存重建时跳过的搜索项随后补测通过，共 156 项；Web 200 项、桌面回归 51 项通过。
- 资源协议及宿主加载 6 项通过：缺失提示、平台校验、离线导入、四路共享、独立/全量取消、错误重试与损坏缓存修复；本机 CAD/PDF 专项 5 项和文档工具 5 项通过。
- 最终安装器 30,874 文件大小及 SHA256 一致，桌面 19 项运行、独立数字化资源 6 项和完整离线交付 7 项通过。桌面覆盖实际 Pi 工具调用、本机文档与离线 OCR、原生 Skill、PDF 渲染、设备授权撤销、退出与立即重启后的持久状态；结果记录在 `apps/desktop/.qa/verification.json`。
- 29 张图片逐像素 RGBA 一致，原始资源减少 2,530,547 bytes；浏览器检查系统字体、中文排版和全部优化图片，编译后的 29 个资源查找均指向已随包交付的 WebP。
- 真实包内中英文 OCR、中文 DWG 路径、PDF/CAD 渲染和缺包后的离线导入已通过；Node/npm 移出系统 PATH 后，包内 npm 实际安装测试通过。

主要证据：`.qa/desktop-capability-pi-tests.log`、`.qa/desktop-capability-search-retest.log`、`.qa/desktop-capability-web-final.log`、`.qa/desktop-capability-desktop-tests.log`、`.qa/desktop-capability-unit-final.log`、`.qa/desktop-capability-cad-final.log`、`.qa/desktop-capability-cad-path.json`、`.qa/desktop-image-optimization.json`、`.qa/desktop-capability-package-verified.log`、`.qa/desktop-capability-skill-verified.log`、`apps/desktop/.qa/offline-verification.json`。

汇总记录：`.qa/desktop-capability-verification.json`。当前安装器压缩归因主要为 Electron/Chromium 与桌面壳 98.28 MiB（53.13%）、Node/npm 23.18 MiB（12.53%）；Pi SDK 约 6.09 MiB（3.29%），完整保留当前集成能力。

日常安装保持此前版本，测试使用独立本机目录。正式签名门槛保留。后续继续配置资源托管，并按真实图纸核验四路任务持续推进和识别质量；DWG MCP 上游 DXF 中文编码问题沿既有诊断与验收记录跟进。
