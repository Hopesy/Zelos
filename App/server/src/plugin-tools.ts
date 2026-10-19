/** Pi allows extensions to replace its standard filesystem/shell tools. Host
 * orchestration, authorization and result delivery tools keep their identity. */
export const overridablePluginTools=new Set(['read','write','edit','bash','powershell','grep','find','ls']);
export function checkPluginToolNames(catalog:any,hostNames:Iterable<string>){
 const reserved=new Set(hostNames);
 for(const extension of catalog.extensions)for(const tool of extension.tools){
  if((reserved.has(tool.name)&&!overridablePluginTools.has(tool.name))||/^(mcp__|codemode$|tool_search$)/.test(tool.name))throw Error(`插件不能覆盖宿主管理工具 ${tool.name}`);
 }
}
