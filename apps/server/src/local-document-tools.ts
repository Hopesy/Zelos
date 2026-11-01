import "reflect-metadata";
import { Type } from "typebox";
import { officeParameters } from "./office.js";
import { localPreviewTools } from "./local-preview-tools.js";

const path = Type.String({ minLength: 1, maxLength: 240 });
const paging = {
  offset: Type.Optional(Type.Integer({ minimum: 0 })),
  length: Type.Optional(Type.Integer({ minimum: 1, maximum: 16000 })),
};

// Shared by the cloud tool catalog and the local validator. These definitions
// contain no filesystem operations or credentials.
export const localDocumentTools = [
  {
    name: "convert_document", label: "转换本机文档",
    description: "在本机用 LibreOffice 将 DOCX/ODT、XLSX/ODS、PPTX/ODP 转为同类 Office 格式或 PDF。outputPath 必须是新的输出文件路径；覆盖前先读取目标版本。不会修改原稿。需要设置中安装本机文档引擎；不支持旧二进制格式、宏、外部链接资源或跨文档类型转换。排版可能变化，转换后用 render_artifact 检查。",
    parameters: Type.Object({ path, format: Type.Union([Type.Literal("pdf"), Type.Literal("docx"), Type.Literal("xlsx"), Type.Literal("pptx")]), outputPath: path }),
  },
  {
    name: "render_artifact", label: "渲染本机文档",
    description: "在本机将 PDF 或 DOCX/XLSX/PPTX/ODT/ODS/ODP 的指定页面渲染成真实 PNG。Office 先经本机文档引擎转换。pages 从 1 开始，默认第一页，每批最多 5 页、页码最多 200。也支持 HTML，HTML 不接受 pages，固定截取桌面和手机首屏，资源须为相对路径且不加载外部网络。视觉模型直接收到图片；纯文本模型只能检查诊断，渲染成功不等于视觉质量通过。",
    parameters: Type.Object({ path, pages: Type.Optional(Type.Array(Type.Integer({ minimum: 1, maximum: 200 }), { minItems: 1, maxItems: 5 })) }),
  },
  {
    name: "read_file", label: "读取本机文档",
    description: "在本机提取 PDF、DOCX、XLSX、PPTX 或 UTF-8 文本并分段读取。offset 从 0 开始，是 UTF-16 字符偏移，不是原生 read 的行号；length 默认 12000，最多 16000。按 nextOffset 续读，保留页码/工作表/幻灯片位置和提取警告。源文件最多 20 MiB。",
    parameters: Type.Object({ path, ...paging }),
  },
  {
    name: "search_file", label: "检索本机文档",
    description: "在本机文档提取文本中按字面关键词搜索，不区分大小写、不执行正则。返回节选、来源位置、字符 offset 和提取是否截断，再用 read_file 读取附近内容。源文件最多 20 MiB。",
    parameters: Type.Object({ path, query: Type.String({ minLength: 1, maxLength: 100 }), limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 20 })) }),
  },
  {
    name: "ocr_file", label: "识别本机扫描件",
    description: "完全在本机识别 PNG/JPEG 或扫描 PDF（最多前 10 页），支持简体中文 chi_sim 和英文 eng；结果含置信度及误识别警告。offset/length 为字符分页，可按 nextOffset 续读；源文件最多 20 MiB。不会将扫描件上传云端 OCR。",
    parameters: Type.Object({ path, language: Type.Optional(Type.Union([Type.Literal("eng"), Type.Literal("chi_sim")])), ...paging }),
  },
  {
    name: "create_document", label: "生成本机 Word",
    description: "在本机工作空间生成真正可编辑的 DOCX，支持标题、段落、列表和表格，path 必须以 .docx 结尾。生成后自动登记成果；覆盖已有文件前必须 read_file 读取当前版本。",
    parameters: officeParameters.docx,
  },
  {
    name: "create_spreadsheet", label: "生成本机 Excel",
    description: "在本机生成 XLSX；path 以 .xlsx 结尾，sheets 的每行列数必须与 headers 一致。单元格支持文本、数字、布尔和 null；totals=true 添加数字列求和公式及缓存值，普通文本不当作公式执行。覆盖前先 read_file，完成后自动登记成果。",
    parameters: officeParameters.xlsx,
  },
  {
    name: "create_presentation", label: "生成本机 PowerPoint",
    description: "在本机生成带封面、内容页和备注的可编辑 PPTX；path 以 .pptx 结尾，最多 30 页内容，每页最多 5 条、每条 150 字。覆盖前先 read_file，完成后自动登记成果。",
    parameters: officeParameters.pptx,
  },
  {
    name: "create_pdf", label: "生成本机 PDF",
    description: "在本机将标题和正文排版为中文 PDF，带页码；path 必须以 .pdf 结尾。覆盖已有文件前先 read_file，完成后自动登记成果。",
    parameters: Type.Object({ path, title: Type.String({ minLength: 1, maxLength: 150 }), content: Type.String({ maxLength: 100000 }) }),
  },
];

export const localToolNames = new Set(["read", "write", "edit", "ls", "find", "grep", "bash", "powershell", "publish_file", "browser", ...localDocumentTools.map(tool => tool.name), ...localPreviewTools.map(tool => tool.name)]);
export const localDocumentFormats: Record<string, "docx" | "xlsx" | "pptx" | "pdf"> = {
  create_document: "docx", create_spreadsheet: "xlsx", create_presentation: "pptx", create_pdf: "pdf",
};
