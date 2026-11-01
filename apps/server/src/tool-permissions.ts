import { createHash } from "node:crypto";
import {browserPermission} from './browser-tools.js';
export type PermissionMode = "default" | "full" | "plan";
export const permissionTools: Record<string, string> = {
  browser:'使用任务浏览器',
  run_skill:'运行技能独立执行包',
  run_workspace_hook:'执行工作空间配置的 Hook 脚本',
  connect_workspace_mcp: '连接配置文件中的 MCP 服务（可能启动本机进程或访问远程服务）',
  cloud_browser:'使用云端浏览器（可能访问账号内容或修改网页数据）',
  model_complete: '插件调用模型',
  model_classify: '调用分类模型',
  model_generate_images: '调用图像生成模型',
  run_plugin: "运行已安装的插件（可以访问和修改当前工作空间）",
  bash: "执行 Bash 命令",
  powershell: "执行 PowerShell 命令",
  workspace_exec: "执行工作空间命令",
  run_code: "执行代码",
  mcp_call: "调用 MCP 服务工具（可能修改外部数据）",
  list_mcp_resources: "查看 MCP 服务中的资源列表",
  list_mcp_resource_templates: "查看 MCP 服务中的资源模板",
  read_mcp_resource: "读取 MCP 服务中的资源",
  install_dependencies: "下载并安装项目依赖",
  import_repository: "从网络导入代码仓库",
  create_media: "提交媒体生成作业",
};
// Persistent only within this conversation; MCP grants are specific to one
// server/tool, never all connected services.
export function permissionScope(name: string, args: any):string {
  if(args.policyVersion){const {policyVersion,...input}=args;return 'always:'+permissionDigest({scope:permissionScope(name,input),policyVersion});}
  if(name==='browser')return 'always:'+permissionDigest({tool:name,capability:browserPermission(args),profile:args.profile||'default'});
  if(name==='run_workspace_hook')return 'always:'+permissionDigest({tool:name,workspace:args.workspace,version:args.version});
  if (name === 'connect_workspace_mcp') return 'always:' + permissionDigest({tool:name,workspace:args.workspace,version:args.version});
  return "always:" + (name==='bash'&&args.shellRuntime?permissionDigest({tool:name,shellRuntime:args.shellRuntime}):['model_complete','model_classify','model_generate_images'].includes(name) ? permissionDigest({tool:name,provider:args.provider,model:args.model}) : name === 'run_plugin' ? permissionDigest({tool:name,packages:args.packages,workspace:args.workspace}) : name === "mcp_call" ? permissionDigest({ serverId: args.serverId, tool: args.tool, ...(args.definitionKey ? { definitionKey: args.definitionKey } : {}) })
    : ['list_mcp_resources', 'list_mcp_resource_templates', 'read_mcp_resource'].includes(name)
      ? permissionDigest({ tool: name, server: args.server || '*' }) : name);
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
