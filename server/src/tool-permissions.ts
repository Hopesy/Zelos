import { createHash } from "node:crypto";
export type PermissionMode = "default" | "full";
export const permissionTools: Record<string, string> = {
  mcp_call: "调用 MCP 服务工具（可能修改外部数据）",
  install_dependencies: "下载并安装项目依赖",
  import_repository: "从网络导入代码仓库",
  create_media: "提交媒体生成作业",
};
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
