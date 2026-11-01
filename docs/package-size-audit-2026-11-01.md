# 基础桌面安装程序与服务端镜像体积审计

审计日期：2026-11-01。范围为现存桌面基础安装程序和最近一份可验证的服务端 core 镜像。读取既有发行清单、安装器压缩流、镜像归档和当前源码；本轮未执行构建、容器启动或运行代码修改。

结论：可以继续精简。优先精准裁剪依赖中的开发及备用资源，再将 PDF/Office 与旧库兼容能力按需准备。服务镜像优先同步已完成的 Web 精简，随后按部署合同拆分 Docker 执行能力。继续保留 Pi SDK 的会话、工具、扩展和资源加载能力。

所有 MiB 使用 1,048,576 bytes。安装器压缩归因、安装内容文件大小和 Docker 报告值分别统计。

## 证据与测量方法

### 桌面

- 发行清单：`release/desktop-package.json`。
- 安装器：`release/Zelos-0.1.0-win-x64-setup.exe`。
- 构建：`0.1.0-95b906b1bff5`；Electron 44.4.5；2026-11-01 内部测试包。
- 文件大小：193,966,468 bytes，184.98 MiB。
- SHA256：`bf4803ff4a3a568594e9c006e9d13e5af6d73452ce10f32c5e3f57b062611b87`，本轮重新计算一致。
- 安装内容：774,010,123 bytes，738.15 MiB，30,874 个文件。
- 7-Zip 文件列表：`logs/desktop-installer-blocks-20261101.txt`。
- 可重复分析脚本：`logs/analyze-package-composition-20261101.cjs`，从仓库根目录通过 Node 执行。
- 分析结果：`logs/desktop-package-composition-20261101.json`。

安装器包含两个 7z 固实压缩块。分析脚本读取其 3,947 个 LZMA2 数据块，校验压缩流边界、总展开字节与清单文件大小，并依归档中的文件流顺序分配压缩字节。跨文件数据块按覆盖的展开字节分摊。BCJ 变换保持数据长度。归档头、安装器外壳及流结束标记单列。

这些数值用于判断组件的压缩占比。固实字典跨文件共享，移除组件后的实际收益需要在后续发布时重新打包测量。

### 服务端

- 镜像：`zelos-app:offline-d903feb22dd178e3`。
- 镜像 ID：`sha256:d903feb22dd178e3c2c46a39778c4f4a206476f085d109fff39e935cdd4c293f`。
- 验收记录：`logs/service-tasks-20261030/release-verification.json`。
- 镜像数据来源：`release/zelos-app-offline-0.1.0-linux-amd64-20261030.zip` 内 app 镜像对应的 OCI 层；通过流式读取分析。
- 元数据：`logs/package-image-metadata-20261101.json`。
- 分析结果：`logs/server-image-composition-20261101.json`。

该镜像构建于 2026-10-30，内部 Pi 为 1.3.0。当前源码及本机安装 Pi 为 1.4.0；新镜像体积待按发布安排构建后测量。这里只累计 app 镜像的层，归档中的 PostgreSQL、Caddy 独立镜像另计。

## 桌面安装程序构成

| 内容 | 压缩归因 MiB | 安装程序占比 | 展开文件 MiB | 用途 |
| --- | ---: | ---: | ---: | --- |
| Electron、Chromium 与桌面壳 | 98.28 | 53.13% | 320.70 | 主窗口、侧栏浏览器、渲染、GPU 与媒体运行时 |
| 服务依赖 | 49.10 | 26.54% | 288.07 | Pi、模型 SDK、图片/文档处理、存储和协议库 |
| 独立 Node/npm | 23.18 | 12.53% | 100.43 | 内置服务、执行器、CLI、插件安装和子进程 |
| Web 前端资源 | 10.58 | 5.72% | 16.73 | 页面、图片、PDF 预览与相关资源 |
| 搜索执行工具 | 2.00 | 1.08% | 7.95 | rg、fd 等 |
| Zelos 服务代码及配置 | 0.81 | 0.44% | 4.28 | 宿主业务代码与启动配置 |
| 安装器及压缩格式开销 | 1.05 | 0.57% | — | 安装引导、头部和元数据 |
| 合计 | 184.98 | 100% | 738.15 | 各行显示值经过四舍五入 |

服务依赖中的主要组成如下。按最后一层 `node_modules` 的包名归属，嵌套依赖独立统计，避免重复计入父包。

| 依赖 | 展开 MiB | 压缩归因 MiB | 当前角色 |
| --- | ---: | ---: | --- |
| `@napi-rs/canvas` 及 Windows 实现 | 36.62 | 8.58 | 核心图片输入处理、PDF 页面渲染 |
| `@sylphx/anymd-win32-x64-msvc` | 26.62 | 7.40 | 文档转换程序 |
| `openai`，三个包实例 | 22.38 | 1.20 | 模型访问依赖 |
| `@electric-sql/pglite` | 20.01 | 5.00 | 历史存储布局兼容及迁移 |
| `@earendil-works/pi-coding-agent`，自身文件 | 15.45 | 4.70 | Pi 会话及扩展运行能力 |
| 服务端 `pdfjs-dist` | 15.41 | 2.24 | PDF 文本提取及页面渲染 |
| `@esbuild/win32-x64` | 11.15 | 3.39 | 运行时 TypeScript/扩展相关依赖链 |
| `pdfkit` | 7.38 | 1.91 | PDF 生成 |
| `exceljs` | 6.63 | 0.52 | Excel 读写 |
| `docx` | 4.24 | 0.27 | Word 生成 |

Pi 自身文件、各模型 SDK 与其传递依赖在这张表中分开计数。包内 `.ts` 文件也可能承担 Pi 扩展加载，裁剪需依据运行入口。

## 桌面精简项与实施顺序

### 1. 精准裁剪依赖残留

| 候选 | 展开 MiB | 压缩归因 MiB | 依据和验证 |
| --- | ---: | ---: | --- |
| PDFKit `.yarn/` | 3.59 | 1.56 | 发布包附带 Yarn 开发文件；核对 Node 导出及 PDF 生成 |
| ExcelJS `dist/` | 5.73 | 0.44 | Node 入口 `excel.js` 使用 `lib/`，`dist/` 用于浏览器构建；验证工作簿读写 |
| 服务端 PDF.js `build/` | 4.77 | 0.84 | 现有服务调用明确使用 `legacy/build/pdf.mjs`；保留 worker、字体、CMap、WASM，单独保留 Web 所用资源 |
| pi-web-access `banner.png` | 1.22 | 1.19 | 产品代码检索未发现引用；补查扩展自身引用与加载行为后裁剪 |
| 合计候选 | 15.31 | 4.03 | 按包名、版本和路径设置精准规则，保留许可证 |

实现位置可沿用 `scripts/prune-container.mjs` 与桌面打包清单校验。避免按文件扩展名一概移除脚本、图片或文档。

### 2. PDF/Office 继续按需准备

桌面基础程序仍包含 anymd、服务端 PDF.js、PDFKit、ExcelJS、docx、pptxgenjs、mammoth。上述直接包合计 **63.63 MiB 展开 / 12.73 MiB 压缩归因**，其专属传递依赖在后续闭包分析中补充。

当前 `apps/server/src/builtin-capabilities.mjs` 仅登记 `cad`、`ocr`。已有下载、SHA256 校验、缓存、并发共享、取消、进度及离线导入可以继续复用；后续为文档能力补齐目录声明、准备入口及 worker 的依赖解析。`document-worker.mjs`、`office.ts`、`office-workbook.ts`、`pdf.ts` 和执行器的 PDF 渲染需要一起接入。

基础 Web PDF 预览与服务端文档处理分别核对依赖。`vision.ts` 顶层使用 Canvas 做图片处理，Canvas 先保留在基础运行能力中。

### 3. 历史数据库兼容与迁移按需加载

PGlite 占 **20.01 MiB 展开 / 5.00 MiB 压缩归因**。

`local-database-worker.mjs` 对 layout v3 使用 SQLite，旧布局仍使用 PGlite；`database.ts` 也保留旧模式入口。`storage-migration.ts` 与 `sqlite-migration.ts` 顶层导入 PGlite，CLI 迁移路径会加载这些模块。

后续先将历史兼容/迁移依赖改成准备后加载，再从基础依赖清单移出。保留旧数据识别、备份、回读核对、迁移失败恢复与回滚验收。

PDF/Office 与 PGlite 两项合计 **83.63 MiB 展开 / 17.73 MiB 压缩归因**。上一步部分裁剪候选已包含在文档包中，节省量合并时按文件清单去重。

### 4. 继续优化展示资源

Web 已完成系统中文字体与 29 张图片的无损 WebP 优化。当前仍有一个 **1.55 MiB** 的欢迎 SVG，内部嵌入 PNG；三张灵感示例 WebP 合计约 **3.09 MiB**。后续核对实际展示路径、显示尺寸与资源引用，再决定去除闲置资源、转码或缩放，并做界面对照。这里仅记录资源现状，尚未计入可节省量。

### 5. 单独评估 Electron Node 复用

独立 Node/npm 合计 **100.43 MiB 展开 / 23.18 MiB 压缩归因**。`scripts/prepare-desktop.mjs` 明确复制 Node 与 npm，生成 CLI 启动脚本；`apps/desktop/runtime/execution.cjs` 从该路径启动执行器。

复用 Electron 内置 Node 涉及后台服务生命周期、CLI 独立运行、内置 SQLite、Node 版本、原生模块 ABI、npm/插件子进程与退出后恢复。此项列为独立验证工作，实际收益随保留的 npm 和辅助运行文件调整。

桌面清单中同 SHA256 文件的额外逻辑副本共 **49.14 MiB**，例如重复 OpenAI 包和 ICU。当前安装器固实压缩已共享很多相同内容；这类优化主要关注安装后占用，并保持 Node 模块路径与 peer 依赖语义。

## 服务端 core 镜像构成

| 统计口径 | MiB | 含义 |
| --- | ---: | --- |
| 当时 Docker 报告的镜像 Size | 869.23 | 原验收时 Docker 返回值 |
| app 镜像所有压缩层 | 215.18 | 现存 OCI 归档中 app 对应层的压缩 blob 字节合计 |
| 层内普通文件数据 | 568.78 | 逐层累计普通文件数据，硬链接仅计实际数据项 |
| 层 tar 展开字节 | 607.53 | 包含 tar 头及填充 |

以上分别反映引擎记录、归档层和文件数据口径。初次审计时 Docker 已停止，使用历史记录与已有归档完成核对；后续新镜像实测见本文末节。

| 层内容 | 压缩 MiB | 普通文件 MiB |
| --- | ---: | ---: |
| Debian 基础 | 26.94 | 71.40 |
| Node/npm 等运行时层 | 48.71 | 141.43 |
| Yarn 层 | 1.63 | 6.85 |
| Git、rg、证书及系统依赖 | 33.76 | 94.46 |
| Docker CLI | 19.35 | 42.29 |
| fd | 1.51 | 3.54 |
| Zelos 服务、执行器与 JS 依赖 | 53.81 | 174.41 |
| 当时的 Web 资源 | 29.46 | 34.37 |
| 其他元数据及许可层 | 0.01 | 0.02 |
| 合计 | 215.18 | 568.78 |

服务 core 依赖清单已排除 CAD、OCR、anymd、PDF.js、Office 和 Playwright。应用与执行器的相同文件已通过硬链接共享约 **108.25 MiB**，该项收益已经落地。

可继续推进的方向：

1. **同步当前 Web 资源。** 旧镜像 Web 为 34.37 MiB，当前桌面 Web 为 16.73 MiB，两份产物相差 17.64 MiB。旧资源含约 15.27 MiB 的完整中文字体；当前源码已采用系统字体。后续服务构建时测量新的真实结果。
2. **Docker CLI 随执行提供方准备。** 当前独立层为 42.29 MiB 展开 / 19.35 MiB 压缩。根据实际部署选用 Docker 执行能力，并保留现有隔离和 broker 合同。需先检查调用链与健康检查，再调整基础镜像。
3. **精简最终 Node 运行层。** 评估 Yarn、Node 头文件等运行阶段需求。通过多阶段构建选择运行文件；父层已有字节会继续随镜像分发，下一层删除只改变最终可见文件。
4. **迁移能力独立。** 按桌面相同思路处理 PGlite 的历史存储入口；服务端 PostgreSQL 驱动与已有数据合同保持完整。
5. **审查 Git 工具依赖。** Git 与系统依赖层较大，包含 Perl 等运行依赖。Pi 包管理和 shell 工具依赖相关命令，先核对实际调用再选择精简方式。

## Pi 复用和后续验收

本轮核对安装的 Pi 1.4.0 公开导出：`DefaultPackageManager`、`DefaultResourceLoader`、`loadSkills`、`loadSkillsFromDir`。后续插件与 Skill 继续使用这些入口；MCP 连接与工具调用沿用 Pi 接口。宿主补充原生业务运行文件的准备、路径解析与能力缓存。

实施顺序建议为：精准裁剪 → 文档能力按需加载 → 历史存储能力按需加载 → 展示资源优化；Node 复用与服务执行提供方拆分单独验证。

代码改动后使用本机隔离数据目录验证文档读写、中文 PDF 渲染、基础图片输入、旧库迁移恢复、插件首次准备、取消、缓存修复与离线导入。涉及 Pi 集成时执行 `pnpm run verify:pi`、`pnpm run test:pi`。安装器和镜像在明确发布或验收需要时构建，再记录实际压缩收益。

## 后续实施与本机验收

2026-11-01，用户确认开始精简并要求控制磁盘占用后，已完成以下源码和打包规则修改：

- 桌面从锁定工作区直接复制基础依赖闭包，省去先部署全部依赖再展开复制的中间副本。将 `documents`、`pdf-connector`、`legacy-storage` 与 CAD/OCR 纳入同一能力准备接口；发布清单检查对应依赖已移出基础服务。
- 按固定版本裁剪 PDFKit `.yarn/`、ExcelJS 浏览器构建和 pi-web-access 介绍图片。文档能力包保留 PDF.js 的公共入口，方便其依赖继续遵循包原有导出。
- 修复真实隔离验证发现的 Canvas 原生实例问题：PDF.js 和 PDF/OCR 渲染使用同一文档能力闭包中的 Canvas。核心图片输入继续使用基础 Canvas。
- 历史存储模块延迟加载，迁移前准备兼容能力；新增 `zelos storage prepare --from <能力清单> --home <AgentHome>`，支持后端启动前导入，并保持已有存储布局。
- 服务及执行镜像最终阶段从固定 Debian 基础选择 Node/npm 与许可证；Yarn、头文件、Corepack 及 Node 发行包说明文件留在构建阶段。Docker CLI、Git、搜索工具和既有部署合同继续保留。Debian manifest digest 通过公开注册表核实。
- 增加构建空间预检，保留 8 GiB 用户空间，另为桌面准备、安装器、镜像预留工作预算；能力包逐个构建，`finally` 清除展开目录及临时 ZIP，清理前验证绝对路径和真实路径均属于生成目录。

隔离验证使用 `scripts/verify-detached-runtime.mjs`，只生成验证所需的临时基础依赖和三个能力包；验证结束后整个目录已清理。结果保存在 `logs/detached-runtime-verification.json`。

| 项目 | 审计基线 | 本轮实际测量 |
| --- | ---: | ---: |
| 基础服务依赖逻辑字节 | 302,060,440 | 195,301,241 |
| 基础服务依赖 MiB | 288.07 | 186.25 |
| 基础服务依赖文件数 | 28,234 | 24,383 |
| 减少 | — | 101.81 MiB，35.34% |
| 文档能力 ZIP | — | 28.63 MiB |
| PDF 连接器能力 ZIP | — | 10.45 MiB |
| 历史存储兼容能力 ZIP | — | 6.95 MiB |

能力 ZIP 使用独立压缩和完整依赖闭包，分别按需获取。文档能力保留自身 Canvas 实例以维持原生类型一致性；其下载大小使用独立 ZIP 实测。

假定桌面其他组成维持审计基线，基础安装内容投影约为 636.34 MiB。当前已有安装器仍为此前的 184.98 MiB；本机依赖验收阶段未重新生成安装器或镜像。后续服务镜像实际构建见下节，新的桌面安装器压缩大小留待发布测量。打包预算将基础依赖上限调整为 220 MiB、安装内容 700 MiB、文件数 30,000，安装器上限暂沿用 200 MiB。

已验收：

- `verify:pi` 通过，Pi 1.4.0 / pi-code 1.5.2 一致；`test:pi` 155 项通过，默认因无暂存搜索工具跳过的 1 项通过现存发行工具补测，共 156 项通过。
- 工具、依赖复制、能力资源与清理保护定向测试 16 项通过，其中含上述搜索补测。
- 最新本机文档、OCR、SQLite 和历史迁移回归 11 项通过；PDF MCP 专项另行通过。
- 隔离基础闭包校验、实际 Pi 加载、Word/Excel/PPTX 生成和嵌套 worker 提取、工作簿视图、中文 PDF 生成/提取/渲染、原生 PDF MCP、旧库 CLI 导入、SQLite 迁移与回读全部通过。
- 隔离验证先后发现测试数字显示断言过严和 Canvas 实例混用，均修复后重跑通过；各次验证临时目录在失败或成功后清理。

上述本机验收之后的 core 容器验证见下节；基础安装器继续按后续发布安排验收。

## Core 服务镜像实际构建与容器验收

2026-11-01，用户明确要求继续验证后，仅构建 core 服务镜像。Docker 从空镜像、空容器、空卷环境启动，数据盘路径核实为 `C:\Users\zhouh\AppData\Local\Docker\wsl\disk\docker_data.vhdx`，Codex LocalCache 未出现第二份数据盘。

验收镜像为 `zelos-app:verify-core-20261101`，镜像索引 ID 为 `sha256:225c7baf318e59be6cf442c93f2ff55fac4e35d1772263ce39607bc0dafe0adb`，运行源码标签为 `1ddbaca0873bfc1babd58b4fe91f92581a38c7422292d09172638ba1b757b726`。工作区包含尚未提交的改动，镜像构建元数据标注 `be2704e-dirty`。

| 统计口径 | 2026-10-30 基线 | 本次实测 | 减少 |
| --- | ---: | ---: | ---: |
| Docker 报告 Size | 869.23 MiB | 811.49 MiB | 57.74 MiB，6.64% |
| 压缩层合计 | 215.18 MiB | 192.99 MiB | 22.18 MiB，10.31% |
| 层内普通文件数据 | 568.78 MiB | 534.41 MiB | 34.36 MiB，6.04% |
| 层 tar 展开字节 | 607.53 MiB | 572.83 MiB | 34.70 MiB，5.71% |

精确字节：Docker Size `850,913,701`，压缩层 `202,367,909`，普通文件数据 `560,374,065`，tar 展开 `600,653,312`。通过流式读取 `docker image save` 测量各层，未将镜像 tar/ZIP 写入磁盘。旧镜像使用 Pi 1.3.0，当前镜像使用 Pi 1.4.0 / pi-code 1.5.2；对比反映两份实际交付物的总变化。

| 当前组成 | 压缩 MiB | 普通文件 MiB |
| --- | ---: | ---: |
| Debian 基础 | 26.94 | 71.40 |
| Node 可执行文件 | 43.97 | 121.00 |
| npm | 2.95 | 11.64 |
| Node 许可证 | 0.02 | 0.15 |
| Git、rg、证书及系统依赖 | 33.69 | 93.93 |
| Docker CLI | 19.35 | 42.29 |
| fd 与其许可证 | 1.51 | 3.55 |
| 服务、执行器及 JS 依赖 | 52.72 | 173.72 |
| Web | 11.85 | 16.73 |

主要收益来自 Web 资源更新和 Node 运行层选择。服务/执行器仍保留 Pi 完整集成与 Node/npm/Git/搜索/Docker 执行合同，硬链接共享约 108.61 MiB。core 继续排除 CAD、OCR、Office、PDF.js、anymd 和 Playwright 的业务运行依赖；服务端 PGlite 历史兼容依赖仍在该镜像中。

本次额外修复统一镜像中的 worker 打包路径：原脚本按 basename 平铺共享模块，会将 `pi/contracts.mjs` 和 `pi/compatibility.mjs` 放错目录；现按源码相对路径复制，并在镜像探针中实际加载 SDK 适配、TypeScript 插件和 Skill，执行插件工具取得结果 `42`。

验证结果：

- 镜像构建中的前后端编译、Pi 版本与架构门槛通过；本机 `verify:pi` 及 4 项裁剪/清理保护测试通过。
- 应用和执行角色的依赖闭包、跨角色硬链接、业务依赖排除、核心模块加载与 Canvas 图片输入通过。
- Pi 原生 `grep/find/ls`、隔离搜索 worker、Node/Bash/Git/rg/fd 与 runner 成果导出通过。
- Pi 插件 worker 加载 TypeScript 扩展、发现 Skill、执行注册工具通过。
- 生产模式使用真实 `postgres:17-bookworm`：61 张表初始化、数据库 `SELECT 1` 健康检查、Web HTML/JavaScript、账号初始化接口、既有 A2A card/认证路由检查通过；重启服务后 4 项 HTTP 检查再次通过。
- 首次验证脚本尝试从 Docker 内网读取宿主发布端口，端口为空导致测试中断；已改为容器内执行相同 HTTP 检查，复跑全部通过。两次验证均清理临时容器和网络。模型长任务和真实图纸识别按专项安排验收。

可重复入口为 `node scripts/verify-core-image.mjs <本地core镜像>`，测试数据库与服务数据全部使用 tmpfs。结果文件：`logs/core-image-verification.json`、`logs/core-image-composition-20261101.json`、`logs/core-image-build-metadata.json`。

验收结束已删除测试容器、网络和 PostgreSQL 镜像，Docker 构建缓存从 4.437 GB 清理为 0；仅保留上述成功 core 镜像。Docker 恢复为停止状态，桌面 `.stage` 未生成，镜像归档与完整合集未生成。Windows 数据盘文件仍约 7.36 GiB，内部空闲空间的宿主文件收缩尚待处理；C 盘可用空间约 104.6 GiB。清理记录为 `logs/core-image-cleanup-20261101.json`，其中分别记录引擎缓存和 VHDX 实际分配字节。当前进程为普通权限，已留下管理员运行的 `logs/compact-verified-docker-disk.ps1`；脚本仅针对该固定数据盘，校验 Docker 已关闭后只读挂载并执行 DiskPart 压缩。脚本语法检查通过，物理压缩尚未执行。
