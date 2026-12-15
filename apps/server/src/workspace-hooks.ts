import { getShellConfig, SHELL_COMMAND_ENV_VAR, type ShellConfig } from '@earendil-works/pi-coding-agent';
import { hookMatches, processEnvironment, type ExecutionSettings, type HookEvent, type HookCommand } from './workspace-execution-settings.js';
import { piHookDecisions, piHookRunners } from './pi-code-hooks.js';

export type HookProcessResult={exitCode:number|null;stdout:string;stderr:string;failed?:boolean};
export type HookResult={decision?:'allow'|'ask'|'deny';reason?:string;context:string[];warnings:string[];updatedInput?:Record<string,unknown>;stop?:boolean};

// Host background work is drained before delivery, so retain its explicit budget.
// Pi supplies per-type defaults and the safe Node timer ceiling for every runner.
export function workspaceHookTimeoutMs(hook:HookCommand):number {
  const bounded={...hook,async:false,asyncRewake:false};
  return hook.event==='SessionEnd'?piHookRunners.sessionEndTimeoutMs!(bounded):piHookRunners.timeoutMs!(bounded);
}

/** Self-contained so the very same runner can execute inside the cloud sandbox.
 * Configuration and event data are JSON on stdin, never shell interpolation. */
export async function hookProcess(request:{program:string;args:string[];cwd:string;env:Record<string,string|undefined>;input:unknown;timeout:number},signal?:AbortSignal):Promise<HookProcessResult>{
  const {spawn}=await import('node:child_process');
  signal?.throwIfAborted();
  return new Promise((resolve,reject)=>{
    const child=spawn(request.program,request.args,{cwd:request.cwd,env:request.env,windowsHide:true,detached:process.platform!=='win32',stdio:['pipe','pipe','pipe']});
    let stdout='',stderr='',bytes=0,failed=false,settled=false;
    const kill=()=>{
      if(!child.pid)return;
      if(process.platform==='win32'){
        const killer=spawn('taskkill',['/PID',String(child.pid),'/T','/F'],{windowsHide:true,stdio:'ignore'});
        killer.on('error',()=>child.kill());
      }else{try{process.kill(-child.pid,'SIGKILL');}catch{child.kill('SIGKILL');}}
    };
    const abort=()=>{failed=true;kill();};
    const timer=setTimeout(abort,request.timeout*1000);
    signal?.addEventListener('abort',abort,{once:true});
    const clean=()=>{clearTimeout(timer);signal?.removeEventListener('abort',abort);};
    const collect=(key:'stdout'|'stderr',chunk:string)=>{
      bytes+=Buffer.byteLength(chunk);if(bytes>65536){abort();return;}
      if(key==='stdout')stdout+=chunk;else stderr+=chunk;
    };
    child.stdout.setEncoding('utf8');child.stderr.setEncoding('utf8');
    child.stdout.on('data',chunk=>collect('stdout',chunk));child.stderr.on('data',chunk=>collect('stderr',chunk));
    child.stdin.on('error',()=>{});
    child.on('error',()=>{if(settled)return;settled=true;clean();reject(Error('Hook 进程无法启动，请检查 shell 和命令配置'));});
    child.on('close',exitCode=>{if(settled)return;settled=true;clean();if(signal?.aborted){reject(signal.reason||Error('Hook 已取消'));return;}resolve({exitCode,stdout,stderr,failed});});
    child.stdin.end(JSON.stringify(request.input));
    if(signal?.aborted)abort();
  });
}
export async function localHook(hook:HookCommand,input:any,cwd:string,env:Record<string,string>,signal?:AbortSignal,projectRoot=cwd){
  if(hook.type==='http')return httpHook(hook,{...input,cwd},env,signal);
  if(hook.type!=='command')throw Error('模型 Hook 应由当前任务账户执行');
  const shell:ShellConfig=hook.shell==='powershell'?{shell:process.platform==='win32'?'powershell.exe':'pwsh',args:['-NoProfile','-NonInteractive','-Command']}:getShellConfig();
  const environment=processEnvironment(process.env,{...env,CLAUDE_PROJECT_DIR:projectRoot,ZELOS_PROJECT_DIR:projectRoot});
  // Hook stdin carries the event JSON, including when Pi selects a WSL launcher.
  let args=shell.args;
  if(shell.commandTransport==='env')environment[SHELL_COMMAND_ENV_VAR]=hook.command;
  else args=[...(shell.commandTransport==='stdin'?['-c']:args),hook.command];
  return hookProcess({program:shell.shell,args,cwd,env:environment,input:{...input,cwd},timeout:workspaceHookTimeoutMs(hook)/1000},signal);
}
export function cloudHookCode(hook:HookCommand,input:any,env:Record<string,string>){
  if(hook.type!=='command')throw Error('云端代码运行器仅执行 command hook');
  const request={program:hook.shell==='powershell'?'pwsh':'/bin/bash',args:hook.shell==='powershell'?['-NoProfile','-NonInteractive','-Command',hook.command]:['-c',hook.command],cwd:'/work',env:{PATH:'/work/node_modules/.bin:/work/.venv/bin:/usr/local/bin:/usr/bin:/bin',HOME:'/tmp',LANG:'C.UTF-8',...env,CLAUDE_PROJECT_DIR:'/work',ZELOS_PROJECT_DIR:'/work'},input:{...input,cwd:'/work'},timeout:workspaceHookTimeoutMs(hook)/1000};
  return `(${hookProcess.toString()})(${JSON.stringify(request)}).then(result=>console.log(JSON.stringify(result))).catch(error=>{console.error(error.message);process.exitCode=1;});`;
}
function hookHeaders(hook:Extract<HookCommand,{type:'http'}>,env:Record<string,string>){
  const headers:Record<string,string>={'Content-Type':'application/json'};
  for(const [key,value] of Object.entries(hook.headers||{}))headers[key]=value.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}|\$([A-Za-z_][A-Za-z0-9_]*)/g,(_match,a,b)=>(hook.allowedEnvVars||[]).includes(a||b)?env[a||b]||'':'');
  return headers;
}
/** Desktop HTTP request. Expand only pinned, explicitly named env variables. */
export async function httpHook(hook:Extract<HookCommand,{type:'http'}>,input:unknown,env:Record<string,string>,signal?:AbortSignal):Promise<HookProcessResult>{
  const deadline=AbortSignal.timeout(Math.ceil(workspaceHookTimeoutMs(hook))),combined=signal?AbortSignal.any([deadline,signal]):deadline;
  const headers=hookHeaders(hook,env);
  try{
    const response=await fetch(hook.url,{method:'POST',headers,body:JSON.stringify(input),signal:combined,redirect:'error'});
    const reader=response.body?.getReader();let bytes=0,stdout='';const decoder=new TextDecoder();
    if(reader)try{while(true){const chunk=await reader.read();if(chunk.done)break;bytes+=chunk.value.length;if(bytes>65536)throw Error('Hook 输出超限');stdout+=decoder.decode(chunk.value,{stream:true});}stdout+=decoder.decode();}finally{await reader.cancel().catch(()=>{});}
    return {exitCode:response.ok?0:1,stdout:response.ok?stdout:'',stderr:response.ok?'':`HTTP hook 状态 ${response.status}`,failed:!response.ok};
  }catch{
    signal?.throwIfAborted();return {exitCode:1,stdout:'',stderr:deadline.aborted?'HTTP hook 超时':'HTTP hook 请求失败',failed:true};
  }
}
/** Cloud workspaces have no network. Use the host's existing DNS/address-pinned
 * HTTP boundary, with explicit task headers and no ambient service env. */
export async function cloudHttpHook(hook:Extract<HookCommand,{type:'http'}>,input:unknown,env:Record<string,string>,signal?:AbortSignal):Promise<HookProcessResult>{
  const {remoteRequest}=await import('./http.js');
  try{
    signal?.throwIfAborted();
    const response=await remoteRequest(hook.url,{method:'POST',headers:hookHeaders(hook,env),body:JSON.stringify(input),maxBytes:65536,redirects:0,timeout:workspaceHookTimeoutMs(hook),signal});
    const ok=response.status>=200&&response.status<300;
    return {exitCode:ok?0:1,stdout:ok?response.body.toString('utf8'):'',stderr:ok?'':`HTTP hook 状态 ${response.status}`,failed:!ok};
  }catch{signal?.throwIfAborted();return {exitCode:1,stdout:'',stderr:'云端 HTTP hook 请求失败，请检查地址、出站策略或服务状态',failed:true};}
}
export function httpHookAllowed(hook:HookCommand,settings:ExecutionSettings){
  if(hook.type!=='http'||settings.hookPolicy?.allowedHttpHookUrls===undefined)return true;
  return settings.hookPolicy.allowedHttpHookUrls.some(pattern=>new RegExp('^'+pattern.split('*').map(part=>part.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')).join('.*')+'$').test(hook.url));
}
export async function runWorkspaceHooks(settings:ExecutionSettings,event:HookEvent,input:any,execute:(hook:HookCommand,input:any,index:number)=>Promise<HookProcessResult>):Promise<HookResult>{
  const result:HookResult={context:[],warnings:[]};
  if(settings.hookPolicy?.disableAllHooks)return result;
  if(event==='Elicitation')throw Error('Elicitation 需要先接入 MCP 交互及权限决策通道');
  const secrets=[...Object.values(settings.env),...settings.hooks.flatMap(hook=>hook.type==='http'?Object.values(hook.headers||{}):[])].filter(value=>value.length>=3);
  const clean=(text:string)=>secrets.reduce((value,secret)=>value.replaceAll(secret,'[已隐藏]'),text).slice(0,12000);
  const decide=(decision:'allow'|'ask'|'deny',reason?:string)=>{
    const rank={allow:1,ask:2,deny:3};if(rank[decision]>rank[result.decision||'allow']||!result.decision){result.decision=decision;result.reason=reason&&clean(reason);}
  };
  for(const [index,hook] of settings.hooks.entries()){
    if(!hookMatches(hook,event,input))continue;
    if(!httpHookAllowed(hook,settings)){decide('deny','HTTP hook URL 超出 allowedHttpHookUrls 配置');continue;}
    let output:HookProcessResult;
    try{output=await execute(hook,{...input,hook_event_name:event},index);}catch(error){throw error;}
    const blocking=['PreToolUse','PermissionRequest','UserPromptSubmit','Stop','SubagentStop'].includes(event);
    if(output.failed||output.exitCode!==0&&output.exitCode!==2){
      const reason='Hook 执行失败、超时或输出超限：'+hook.source+(output.stderr?'；'+clean(output.stderr).slice(0,1200):'');
      if((hook.onFailure==='block'||hook.onFailure!== 'continue'&&hook.type!=='command')&& (blocking||event==='PermissionRequest'))decide('deny',reason);else result.warnings.push(reason);
      continue;
    }
    if(output.exitCode===2){if(blocking)decide('deny',output.stderr||'Hook 阻止了当前操作');else result.warnings.push(clean(output.stderr||'Hook 返回退出码 2'));continue;}
    // Notification/failure observers cannot mutate the original outcome or feed
    // a new model turn. Their process receipts and failures remain visible.
    if(event==='Notification'||event==='StopFailure')continue;
    const stdout=output.stdout.trim();if(!stdout&&hook.type!=='prompt'&&hook.type!=='agent')continue;
    const value=piHookDecisions.tryParseJson!(stdout);
    if(!value){
      if(hook.type==='prompt'||hook.type==='agent'){if(blocking||event==='PermissionRequest')decide('deny','模型 Hook 返回的 JSON 格式无效');else result.warnings.push('模型 Hook 返回的 JSON 格式无效');continue;}
      if(['SessionStart','UserPromptSubmit','SubagentStart'].includes(event))result.context.push(clean(stdout));
      else if(stdout.startsWith('{')){if(blocking)decide('deny','Hook 返回的 JSON 格式无效');else result.warnings.push('Hook 返回的 JSON 格式无效');}
      continue;
    }
    if(!value||typeof value!=='object'){result.warnings.push('Hook 输出必须为 JSON 对象');continue;}
    if((hook.type==='prompt'||hook.type==='agent')&&typeof value.ok!=='boolean'&&value.decision!=='block'&&!['allow','ask','deny'].includes(value.hookSpecificOutput?.permissionDecision)){
      if(blocking||event==='PermissionRequest')decide('deny','模型 Hook 未返回有效判断');else result.warnings.push('模型 Hook 未返回有效判断');continue;
    }
    if(value.continue===false){result.stop=true;decide('deny',value.stopReason||'Hook 请求停止');}
    const verdict=piHookDecisions.jsonBlockVerdict!(value,'Hook 检查未通过');
    if(verdict){if(blocking||event==='PermissionRequest')decide('deny',verdict.reason);else result.context.push(clean(verdict.reason));}
    if(typeof value.systemMessage==='string')result.warnings.push(clean(value.systemMessage));
    const specific=value.hookSpecificOutput;
    if(!specific)continue;
    if(specific.hookEventName!==undefined&&specific.hookEventName!==event){if(blocking)decide('deny','Hook 输出事件与当前事件不一致');continue;}
    if(typeof specific.additionalContext==='string')result.context.push(clean(specific.additionalContext));
    if(event==='PreToolUse'){
      if(['allow','ask','deny'].includes(specific.permissionDecision))decide(specific.permissionDecision,specific.permissionDecisionReason);
      if(specific.updatedInput&&typeof specific.updatedInput==='object'&&!Array.isArray(specific.updatedInput))result.updatedInput=specific.updatedInput;
    }
    const permissionDecision=specific.decision||{behavior:specific.permissionDecision,message:specific.permissionDecisionReason};
    if(event==='PermissionRequest'&&['allow','deny'].includes(permissionDecision.behavior)){
      decide(permissionDecision.behavior,permissionDecision.message);
      // Rewriting an already displayed approval would invalidate its digest.
      if(permissionDecision.updatedInput||permissionDecision.updatedPermissions)decide('deny','PermissionRequest 不支持修改已审核参数或保存权限规则，请在 PreToolUse 中调整参数');
    }
  }
  return result;
}
