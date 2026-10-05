import { createHash } from "node:crypto";
export type PermissionMode = "default" | "full";
export const permissionTools: Record<string, string> = {
  bash: "执行 Bash 命令",
  powershell: "执行 PowerShell 命令",
  workspace_exec: "执行工作空间命令",
  run_code: "执行代码",
  mcp_call: "调用 MCP 服务工具（可能修改外部数据）",
  install_dependencies: "下载并安装项目依赖",
  import_repository: "从网络导入代码仓库",
  create_media: "提交媒体生成作业",
};
// Persistent only within this conversation; MCP grants are specific to one
// server/tool, never all connected services.
export function permissionScope(name: string, args: any) {
  return "always:" + (name === "mcp_call" ? permissionDigest({ serverId: args.serverId, tool: args.tool }) : name);
}
function canonical(value: any): any {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [key, canonical(value[key])]),
    );
  return value;
}
export function permissionDigest(args: unknown) {
  return createHash("sha256")
    .update(JSON.stringify(canonical(args)))
    .digest("hex");
}
