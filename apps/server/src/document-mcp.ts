import { documentMcpCommand } from './document-mcp-command.mjs';
export const documentConnectors = [
  { kind: 'pdf', name: 'PDF 文档', description: 'RePDF：检查 PDF、读取文字与原生证据、渲染整页或局部，按持久 jobId 读取和导出成果图片。' },
  { kind: 'cad', name: 'CAD 图纸', description: 'ReCAD：读取 DWG/DXF 布局与场景证据，渲染 PDF/PNG，按持久 jobId 查询、取消和导出成果。' },
] as const;
export function documentConnection(item: typeof documentConnectors[number]) {
  return { transport: 'stdio', command: documentMcpCommand, args: [item.kind], env: {}, exposure: 'deferred', description: item.description };
}
