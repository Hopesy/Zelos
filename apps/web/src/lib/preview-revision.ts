const writes = new Set(['write', 'edit', 'write_file', 'bash', 'powershell', 'workspace_exec', 'run_code', 'mcp_call', 'publish_file', 'create_document', 'create_spreadsheet', 'create_presentation', 'create_pdf', 'convert_document', 'start_preview', 'stop_preview']);
export function previewRevision(events: { id?: string; type: string; data: any }[]) {
  return [...events].reverse().find(event => event.type === 'workspace_preview' || event.type === 'file_change' || event.type === 'tool_end' && (writes.has(event.data.name) || event.data.name?.startsWith('mcp__')))?.id || '';
}
