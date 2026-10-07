import { z } from 'zod';
import { permissionDigest } from './tool-permissions.js';

export function validateMcpCatalog(value: unknown) {
  if (!Array.isArray(value) || value.length > 500 || Buffer.byteLength(JSON.stringify(value)) > 1024 * 1024)
    throw Error('工具目录超过 500 个或 1 MiB，请在 MCP 服务端缩小范围');
  const tools = z.array(z.object({ name: z.string().min(1).max(200), description: z.string().max(16000).optional(),
    inputSchema: z.record(z.string(), z.unknown()).optional() }).passthrough()).parse(value);
  if (new Set(tools.map(tool => tool.name)).size !== tools.length) throw Error('MCP 返回了重复的工具名称');
  return tools;
}

/** Identifies the exact definition approved, independently of result/connection state. */
export const mcpToolDigest = (tool: unknown) => permissionDigest(tool);
export const mcpDefinitionKey = (version: number, tool: unknown) => permissionDigest({ version, tool });
