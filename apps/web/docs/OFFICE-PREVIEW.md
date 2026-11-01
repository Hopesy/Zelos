# Office 只读预览

成果侧栏、资料库文件弹窗和分享页面共用 `OfficePreview`。预览不编辑、覆盖或重新保存原始 Office 文件，也不会生成额外成果或会话工具消息。原有全屏、下载、分享和文件位置操作继续由外层面板提供。

| 格式 | 默认视图 | 能力 |
|---|---|---|
| DOCX / ODT | 文档 | LibreOffice 转成 PDF，PDF.js 连续滚动、缩放、选字复制、全文搜索、页码跳转、可展开缩略图 |
| PPTX / ODP | 幻灯片 | PDF 页面与缩略图导航，适合页面、缩放、左右方向键翻页、文字搜索 |
| XLSX | 表格 | 虚拟滚动、工作表切换、合并单元格、基本格式、当前表搜索、公式栏、选区复制；可切换打印预览 |
| ODS | 打印预览 | PDF 打印分页，不提供结构化网格 |

表格通过点击选择单元格，Shift + 点击或 Shift + 方向键扩展矩形选区，复制按钮或 Ctrl/Cmd + C 复制 TSV。公式显示工作簿中已保存的结果，缺少结果时显示 `—` 并提示；预览不重新计算公式。图表、图片和复杂打印排版通过打印预览查看。隐藏工作表保留名称与「隐藏表」标记。

文字文档默认适合宽度，幻灯片默认适合页面。PDF.js、worker、CMap、标准字体和 WASM 均随前端部署，不使用外部 Office 在线查看服务。阅读组件按需加载，不执行文档中的脚本、批注动作或表单操作。不能展示 PPT 动画与视频；LibreOffice 的字体与分页可能和 Microsoft Office 有差异。

文本视图继续使用原有提取能力；ODF 可做版式预览不代表支持 ODF 文本提取。旧 DOC/XLS/PPT、加密、宏或包含需加载外部资源的文档不在支持范围内。加载失败时提供重试、文本、打印预览（表格）和原文件下载入口。

## 执行位置

| 文件来源 | 处理方式 |
|---|---|
| 本机授权目录的成果 | 服务端通过设备通道发送相对路径、版本哈希及模式；本机执行器读取已登记快照，返回派生 PDF 或结构化工作表数据 |
| 桌面内置服务中的文件 | PDF 使用设置中安装的本机 LibreOffice；表格由有资源限制的解析工作线程读取 |
| 云端文件或已发布分享快照 | PDF 默认使用已有隔离运行容器；表格使用服务端解析工作线程 |

本机原始 Office 文件不因默认预览上传到云端，但派生 PDF 或工作表内容会经已有设备连接传回服务端和浏览器。文本、下载和分享仍沿用原来的文件传输行为。预览不调用模型，也不要求部署额外编辑器服务。

`ZELOS_OFFICE_ROOT` 指向包含 `program/soffice.com`（Windows）或 `program/soffice` 的引擎目录。桌面端自动设置应用专属引擎路径，也能找到系统安装的 LibreOffice；在「设置 → 通用 → 本机文档引擎」安装后可重试。安装仅解压到 Zelos 数据目录，不改变 Office 文件关联。XLSX 表格视图无需 LibreOffice；打印预览需要。云端显式设置此变量时使用宿主引擎，不设置时使用现有 Docker 隔离路径。

更新后端与桌面执行器后，新 `office_preview` 的 `pdf` / `workbook` 模式才可用于本机文件；旧执行器会收到清晰的升级提示，不会静默上传原文件。

## 版本、权限与资源限制

- 按成果 ID 和内容哈希读取已保存版本。工作目录原稿变化或被删除后，仍可读取历史快照。
- 每次请求检查文件访问或分享有效期，转换完成后再次检查。分享撤销、过期、文件删除、目录撤权或设备离线后不再提供相应预览；缓存不能绕过检查。
- Office 输入与转换后的 PDF 各不超过 20 MiB。解析前进行现有 ZIP、条目、宏和外部资源检查。
- 表格最多 30 个工作表、每表 10,000 行 / 200 列、共 100,000 个单元格；累计文本约 100 万字符，单元格文字或公式最多 8,000 字符，结构化响应不超过 12 MiB。截断时显示提示，完整内容仍可下载查看。
- 表格解析工作线程上限 30 秒、老生代内存 384 MiB；取消会终止线程。服务最多同时处理 4 个预览请求，云端转换仍遵守运行容器并发限制。
- 请求上限 120 秒，原生 LibreOffice 子进程上限 90 秒。取消仅终止本次独立配置目录的进程树并清理临时文件，不关闭用户已有 Office 窗口。
- 服务端 PDF / 工作表缓存最多 8 份、64 MiB、10 分钟，仅驻留内存，按文件或分享范围、ID、内容哈希和模式区分。原生引擎另保留原有最多 4 份 / 40 MiB PDF 内存缓存。
- 文件、预览模式、账号切换或关闭预览会取消旧请求；迟到结果不能覆盖当前内容。前端按可见范围渲染表格与 PDF 页面，缩略图延迟绘制。
- 本机预览不写执行回执或 `.zelos-review` 成果，原工作目录不被修改。

## 接口与组件

| 接口 | 返回值 |
|---|---|
| `GET /api/files/:id/preview-pdf` | 需要原文件读取权限的 PDF 字节 |
| `GET /api/shared/:token/preview-pdf` | 有效分享快照对应的 PDF 字节 |
| `GET /api/files/:id/workbook` | 需要原文件读取权限的 XLSX 工作表 JSON |
| `GET /api/shared/:token/workbook` | 有效分享快照对应的 XLSX 工作表 JSON |

新接口均设置 `Cache-Control: no-store`、`Referrer-Policy: no-referrer` 和 `X-Content-Type-Options: nosniff`。原 `/layout?page=1` PNG 接口继续保留兼容，仍遵守 1–200 页与原页面缓存限制；新的 PDF 阅读器不受这个 PNG 页码范围限制。

`OfficePreviews` 负责权限、路由、取消和有界缓存；本机内部 `office_preview` 调用复用 `LocalOffice`、`LocalDocuments`、`LocalSnapshots`。`office-workbook.ts` 定义有界只读工作簿格式。前端由 `OfficePreview.vue` 协调 `PdfReader.vue`、`PdfThumbnail.vue`、`SpreadsheetPreview.vue`，`createPreviewRequest` 管理请求生命周期。

## 验证

```powershell
pnpm --filter @zelos/server run build
pnpm --filter @zelos/web run build
node --test apps/server/test/office-reader.test.mjs
$env:ZELOS_TEST_OFFICE_ROOT = "$env:USERPROFILE\.zelos\office-engine\26.2.6"
node --test apps/server/test/office-preview.test.mjs
node --test apps/web/tests/preview-request.test.mjs apps/web/tests/office-workbook.test.mjs
node apps/web/tests/office-reader-ui.mjs --production
```

`office-reader.test.mjs` 使用真实隔离 LibreOffice 转换，需 Docker 和已构建的 `zelos-app:0.1.0-full` 镜像（通过 SANDBOX_IMAGE 指定）。`office-preview.test.mjs` 的原生引擎部分在没有引擎时跳过，验证时应明确设置引擎目录。测试数据库、账号与文件均位于隔离临时目录。

UI 验收使用正式构建的实际组件与真实后端，检查 Word 搜索及选字、PPT 缩略图和翻页、3,000 行 XLSX 的格式/公式/虚拟滚动/选区复制数据、移动端深色布局、损坏文件及快速切换。离屏 UI 测试拦截剪贴板写入边界，不修改用户剪贴板。截图生成到忽略目录 `apps/web/.qa/office-reader/`。
