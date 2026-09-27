# 文档处理

首页、项目任务输入框和追问支持最多 10 个附件；资料库与项目资产支持批量上传。点击文件可打开内容预览，下载入口始终提供原文件。

## 格式与限制

| 格式 | 提取结果 | 限制 |
| --- | --- | --- |
| PDF | 可识别文字，保留页码；浏览器原文预览 | 提取最多前 200 页；扫描文字通过单独 OCR 作业识别 |
| DOCX | 正文段落 | 图片、批注、排版和复杂表格未还原 |
| XLSX | 工作表名、单元格地址、文字/数值、公式和缓存值 | 不执行或重算公式；最多 30 个工作表、每表 10,000 行/100 列、总计 100,000 个单元格 |
| PPTX | 按播放顺序提取幻灯片文字及演讲备注 | 最多 200 张；不还原图片、图表、动画和版式 |
| UTF-8 文本 | 原始文本；Markdown 支持格式化预览 | 最多 2 MB；包含空字节或无效 UTF-8 时拒绝 |

上传上限为 20 MB。PDF / Office 提取结果最多 200,000 字符，达到任一限制会设置 `truncated: true` 并附带警告。加密、损坏及其他未支持的二进制格式会返回明确错误；原文件仍可下载。旧版 DOC/XLS/PPT 可先在工具工作台转换。扫描 PDF 的文字提取为空时，可点击“识别扫描文字”创建 OCR 作业。

## 接口与工具

`GET /api/files/:id/content` 先验证账号归属，返回：

```json
{
  "content": "第 1 页\n文档中的文字……",
  "format": "pdf",
  "sections": [{ "label": "第 1 页", "start": 0, "end": 16 }],
  "warnings": [],
  "truncated": false,
  "totalPages": 1
}
```

`sections` 使用 JavaScript 字符偏移 `[start, end)`；示例仅说明字段。Excel 额外包含 `totalSheets`，PowerPoint 包含 `totalSlides`。返回内容使用纯文本渲染，不执行文档中的 HTML、脚本、宏或外部链接。

Pi 工具与网页预览共用 `DocumentsService`：

- `read_file({ path, offset?, length? })`：读取一段文字，返回 `totalCharacters`、`nextOffset`、警告和截断状态。默认长度 12,000，最大 16,000。`nextOffset: null` 只表示已到达提取内容末尾，是否为完整文档仍需检查 `truncated`。
- `search_file({ path, query, limit? })`：不区分大小写的字面关键词搜索，返回总命中数及至多 20 条上下文、偏移和所在页/工作表。查找范围是已提取内容。

模型接收到的系统指令要求引用 PDF 页码、Excel 工作表/单元格或 PPT 幻灯片序号，并说明缺失内容和公式缓存限制。

## 原生 Office 成果

- `create_document`：DOCX，标题与最多 30 个章节，每章支持小标题、段落、项目符号和表格。表格最多 10 列、100 行，每行列数必须匹配。
- `create_spreadsheet`：XLSX，最多 20 个工作表、每表 30 列/2,000 行、总计 20,000 个数据单元格。保留数值、布尔、空值与文本类型；表头、筛选、冻结首行和自动列宽。`totals: true` 为纯数字列生成 SUM 公式和求和缓存值。用户文本即使以 `=` 开头也不会解释为公式。
- `create_presentation`：PPTX，宽屏封面与最多 30 张内容页，每页最多 5 条、每条 150 字的要点；可附演讲备注。内容保持原生可编辑文本，采用 Zelos 绿白主题。当前不包含自定义母版、图片、图表或复杂动画。

单次生成参数 JSON 最多 180,000 字符，成果最多 20 MB。路径必须使用对应扩展名，不能覆盖输入资料。`write_file` 提供 Markdown、CSV、HTML 等 UTF-8 文件，拒绝伪装成 DOCX/XLSX/PPTX/PDF；`create_pdf` 使用 PDFKit 和中文字体生成真正的 PDF。

## OCR、转换与媒体

工具工作台及文件预览提供 OCR / 格式转换入口。OCR 使用随应用安装的 Tesseract 中英文语言包，不上传文件到外部 OCR 服务；单并发、90 秒、PDF 前 10 页、图片最多 1,200 万像素。识别输出含置信度和警告，并保存完整文本文件。表格、手写和小字必须人工核对。

LibreOffice 转换在无网络临时容器中运行，支持匹配的 Office 文件到 PDF 或现代 Office 格式；不保证复杂排版完全保真。代码执行和浏览器截图也能生成成果。图片、MP3、MP4 的预览与下载均经过账号/团队权限检查。媒体生成需要用户配置对应模型，详见 [工具与团队](EXTENSIONS.md)。

三类成果自动进入任务附件卡片与成果列表，支持文字预览、原文件下载、收藏和再次附加至后续任务。继续修改时 Agent 读取原文件并生成新文件，当前不提供原始 Office 版式保真编辑。

## 实现与验证

解析依赖 [PDF.js](https://mozilla.github.io/pdf.js/api/)、[Mammoth](https://github.com/mwilliamson/mammoth.js)、[ExcelJS](https://github.com/exceljs/exceljs)；Office 包验证使用 [yauzl](https://github.com/thejoshwolfe/yauzl)。依赖版本锁定在服务端 package-lock 中。

DOCX 生成使用 [docx](https://docx.js.org/)，PPTX 生成使用 [PptxGenJS](https://gitbrent.github.io/PptxGenJS/)，PPTX XML 解析使用 [fast-xml-parser](https://github.com/NaturalIntelligence/fast-xml-parser)，禁用包含 DTD/实体声明的输入，并且不读取包外部关系目标。

解析线程、缓存与 Agent 都属于现有 NestJS 应用，无需新增部署服务。测试覆盖实际格式文件、无文字 PDF、截断、压缩包上限、损坏格式、缓存失效、取消等待、账号隔离，以及真实 Pi SDK 读取三类文件并检索生成报告的全过程。

浏览器验收见 [文档读取验收](../qa/DOCUMENTS-VERIFY.md) 与 [Office 与记忆验收](../qa/OFFICE-MEMORY-VERIFY.md)。
