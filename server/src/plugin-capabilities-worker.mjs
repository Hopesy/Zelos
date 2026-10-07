import {readFile} from 'node:fs/promises';
import {basename,dirname,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

export async function pluginCapabilities(loaded,cloud){
 const sdk=JSON.parse(await readFile(resolve(dirname(fileURLToPath(import.meta.resolve('@earendil-works/pi-coding-agent'))),'../package.json'),'utf8'));
 const extensions=[];
 for(const extension of loaded.extensions){
  let source='';try{source=await readFile(extension.resolvedPath||extension.path,'utf8');}catch{}
  const terminal=['custom','onTerminalInput','setEditorComponent'].filter(name=>new RegExp('(?:ui\\.|\\.)'+name+'\\s*\\(').test(source));
  const conditions=[];
  if(/registerProvider\s*\(/.test(source))conditions.push('自定义供应商的网络、代理和重试由其适配器负责；通过模型服务代理调用宿主管理的模型时沿用宿主运行策略。');
  if(/child_process|\b(?:exec|spawn|fork)\s*\(/.test(source))conditions.push('调用外部程序：依赖需安装在实际执行环境，云端子进程没有直接网络或宿主凭据。');
  if(/spawn\s*\(\s*['"]pi['"]/.test(source))conditions.push('派生 Pi CLI 不自动继承 Zelos 模型账号；请显式配置独立认证或使用宿主子任务工具。');
  if(/\.node['"]|node-gyp|node-pre-gyp/.test(source))conditions.push('检测到原生模块依赖；安装不运行生命周期脚本，需要与当前 Node ABI 和平台匹配的构建。');
  extensions.push({name:basename(extension.path),path:extension.path,tools:[...extension.tools.keys()],commands:[...extension.commands.keys()],
   flags:[...extension.flags].map(([name,flag])=>({name,type:flag.type,configured:loaded.runtime.flagValues.has(name)})),
   adaptations:[...(extension.markdownTransformer?['Markdown 转换在插件进程执行，结果按消息版本投影']:[]),
    ...(extension.messageRenderers.size||extension.entryRenderers?.size||extension.toolRenderers?.length||[...extension.tools.values()].some(tool=>tool.definition.renderResult||tool.definition.renderCall)?['终端 renderer 转为可展开文本卡片；工具权限和回执外框由宿主保留']:[]),
    ...(extension.shortcuts.size?['快捷键在输入框中生效；系统保留键可通过插件操作指令访问']:[])],terminal,conditions,
  });
 }
 return {version:1,sdkVersion:sdk.version,checkedAt:new Date().toISOString(),target:cloud?'cloud':'desktop',platform:process.platform,architecture:process.arch,node:process.version,
  network:cloud?'宿主代理的可取消 HTTP(S) 流；子进程无直接网络':'当前电脑网络',
  filesystem:cloud?'当前工作空间可写；插件安装版本只读':'所选本地目录与当前用户权限',
  contracts:['模型请求经宿主认证、用量与取消代理；共享账号原始凭据不传入插件','主题使用黑白设置；交互式终端 custom/原始按键/编辑器工厂不适用于浏览器','事件总线跨进程传输 JSON 数据；函数、流和进程句柄不能作为消息字段','服务重启后重新加载插件，持久状态请使用原生会话条目；任意 JS 计时器不会跨重启续跑','安装不执行 npm 生命周期脚本'],
  extensions,errors:loaded.errors.map(error=>({path:error.path,message:String(error.error).slice(0,2000)}))};
}
