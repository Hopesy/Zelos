import { documentMcpCatalog } from './document-mcp-catalog.mjs';
import { documentMcpCommand } from './document-mcp-command.mjs';
export const documentConnectors = [
  { kind: 'pdf', name: 'PDF 文档', description: '读取和检索 PDF 原生文字、页数与版面；渲染整页、放大裁剪局部，返回图片供视觉识别。', catalog: documentMcpCatalog.pdf, toolExposure: {} },
  { kind: 'cad', name: 'CAD 图纸', description: '打开 DWG/DXF，查询文字、图层与实体，查看布局并渲染整图或指定坐标区域；无需 AutoCAD。', catalog: documentMcpCatalog.cad, toolExposure: { 'dwg.set_entity_properties': 'hidden' } },
] as const;
export function documentConnection(item: typeof documentConnectors[number]) {
  return { transport: 'stdio', command: documentMcpCommand, args: [item.kind], env: {}, exposure: 'deferred', description: item.description };
}
