import { WebSocket } from "ws";
import { LocalExecutor, type LocalGrant } from "./local.js";
import type { DeviceCall } from "../device-execution.js";
import { randomUUID } from "node:crypto";
import type { PreviewRender } from "./previews.js";
import {sendWireAsync,WireReceiver} from '../plugin-wire.mjs';
import { proxyRoutes, proxyAgent } from './network-proxy.mjs';
import type {BrowserExecute} from '../browser-tools.js';
import {RunAuthorityClient,unavailableRunAuthority} from './run-authority.js';

const browsers=new Map<string,(value:any)=>void>();
const browser:BrowserExecute=(request,signal)=>new Promise((resolve,reject)=>{
  const id=randomUUID();let settled=false;
  const finish=(value:any)=>{if(settled)return;settled=true;clearTimeout(timer);signal.removeEventListener('abort',abort);browsers.delete(id);value.error?reject(Object.assign(Error(value.error),{code:value.code||'TOOL_ERROR'})):resolve(value.result);};
  const abort=()=>{process.send?.({type:'browser-cancel',id});finish({error:'浏览器操作已中断，请重新观察并核对结果',code:'EXECUTION_UNCERTAIN'});};
  const timer=setTimeout(abort,60000);browsers.set(id,finish);signal.addEventListener('abort',abort,{once:true});
  if(signal.aborted)abort();else process.send?.({type:'browser-call',id,request});
});

let socket: WebSocket | undefined, executor: LocalExecutor | undefined, closing = false;
let reconnect: NodeJS.Timeout | undefined, disconnectTimeout: NodeJS.Timeout | undefined;
const renders = new Map<string, (value: any) => void>();
const render: PreviewRender = (request, signal) => new Promise((resolve, reject) => {
  const id = randomUUID();
  const finish = (message: any) => { clearTimeout(timer); renders.delete(id); signal.removeEventListener("abort", abort); message.error ? reject(Error(message.error)) : resolve(message.result); };
  const abort = () => { process.send?.({ type: "preview-cancel", id }); finish({ error: "网页截图已取消或超时" }); };
  const timer = setTimeout(abort, 55000);
  renders.set(id, finish); signal.addEventListener("abort", abort, { once: true });
  if (signal.aborted) abort(); else process.send?.({ type: "preview-render", id, request });
});
let settings: { origin: string; token: string; stateDir: string; grants: LocalGrant[]; ownerId?:string; officeRoot?: string; userHome?: string; userAgentsHome?: string; desktopProxy?: boolean; browser?:boolean };
let activeCalls = 0;
const proxyRequests = new Map<string, (value: any) => void>();
let routeIndex = 0, connecting = false, networkEpoch = 0;
function resolveProxy(): Promise<string> {
  if (!settings.desktopProxy) return Promise.resolve('DIRECT');
  return new Promise((resolve, reject) => {
    const id = randomUUID(), timer = setTimeout(() => { proxyRequests.delete(id); reject(Error('读取桌面网络代理超时')); }, 10000);
    proxyRequests.set(id, value => { clearTimeout(timer); proxyRequests.delete(id); value.error ? reject(Error(value.error)) : resolve(value.proxy); });
    process.send?.({ type: 'resolve-proxy', id });
  });
}
function shutdown(){
  if(closing)return;
  closing=true;clearTimeout(reconnect);clearTimeout(disconnectTimeout);socket?.close();
  const deadline=setTimeout(()=>process.exit(),12000);
  void executor?.close().catch(()=>{}).finally(()=>{clearTimeout(deadline);process.exit();});
}
let framing=false, negotiatedContract=false;
const send = (value: any) => {
  if (socket?.readyState !== WebSocket.OPEN) return;
  if(framing){const current=socket;void sendWireAsync(value,(line:string)=>new Promise<void>((resolve,reject)=>{if(current.readyState!==WebSocket.OPEN){reject(Error('设备连接已关闭'));return;}current.send(line,error=>error?reject(error):resolve());})).catch(()=>current.terminate());return;}
  let data = JSON.stringify(value);
  if (Buffer.byteLength(data) > 32 * 1024 * 1024) {
    if (value.type !== "result") return;
    data = JSON.stringify({ type: "result", id: value.id, error: { code: "EXECUTION_UNCERTAIN", message: "本机执行已结束，但结果超过传输上限；请核对本机文件，不要重复执行修改。" } });
  }
  if (socket.bufferedAmount > 32 * 1024 * 1024) { socket.terminate(); return; }
  socket.send(data);
};
async function connect() {
  if (closing || connecting || (socket && socket.readyState < WebSocket.CLOSING)) return;
  connecting = true;
  const epoch = networkEpoch;
  let agent;
  try {
    const routes = proxyRoutes(await resolveProxy());
    agent = proxyAgent(routes[routeIndex % routes.length]);
  } catch {
    connecting = false;
    if (!closing) { process.send?.({ type: 'status', online: false, phase: 'reconnecting', error: '代理配置暂不可用，正在重试' }); reconnect = setTimeout(connect, 1500); }
    return;
  }
  connecting = false;
  if (closing) { agent?.destroy(); return; }
  if (epoch !== networkEpoch) { agent?.destroy(); void connect(); return; }
  const url = new URL("/api/devices/connect", settings.origin);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  framing=false;const receiver=new WireReceiver();
  let authority:RunAuthorityClient|undefined;
  const current = socket = new WebSocket(url, { agent, headers: { Authorization: "Bearer " + settings.token, 'X-Zelos-Execution-Protocol': '2','X-Zelos-Execution-Framing':'1','X-Zelos-Workspace-Layout':'3','X-Zelos-Execution-Settings':'1','X-Zelos-Execution-Lifecycle':'1','X-Zelos-Storage-Status':'1','X-Zelos-Execution-Contract':'1' }, maxPayload: 32 * 1024 * 1024, perMessageDeflate: false, handshakeTimeout: 10000 });
  let ready = false;
  let connectionError = '';
  current.on("error", (error: Error & {code?: string}) => {
    if (closing) return;
    connectionError ||= error.code === 'ECONNREFUSED' ? '无法连接 Zelos 服务，请确认服务已启动后重试' : /certificate|cert_|ssl|tls/i.test(error.code || error.message) ? '服务的 HTTPS 证书无效，请检查证书配置' : '设备通道未连接成功，请确认服务支持 WebSocket 转发';
    process.send?.({ type: "status", online: false, phase: "reconnecting", error: connectionError });
  });
  current.on("close", code => {
    authority?.close();
    agent?.destroy();
    if (!ready && epoch === networkEpoch) routeIndex++;
    receiver.close();
    process.send?.({ type: "status", online: false, phase: code === 4003 ? "revoked" : code === 4002 ? "error" : "reconnecting", error: code === 4003 ? "设备凭据已更新或授权已撤销，请重新连接并核对授权" : code === 4002 ? "设备连接被另一连接替代" : connectionError || "设备通道已断开，正在自动重连" });
    if (code === 4003 || code === 4002) { shutdown(); return; }
    disconnectTimeout ??= setTimeout(() => { void executor?.cancelAll().catch(error=>console.error('断线后的进程回收待核对：',error.message)); disconnectTimeout = undefined; }, 30000);
    if (!closing) { clearTimeout(reconnect); reconnect = setTimeout(connect, epoch === networkEpoch ? 1500 : 0); }
  });
  current.on("unexpected-response", (_req, response) => {
    const status = response.statusCode;
    connectionError = status === 401 || status === 403 ? '设备身份验证失败，请在设备与连接中重新连接' : `设备通道未能升级为 WebSocket（HTTP ${status || '未知'}），请检查服务转发配置`;
    if (!closing) process.send?.({ type: 'status', online: false, phase: status === 401 || status === 403 ? 'error' : 'reconnecting', error: connectionError });
    response.resume(); current.terminate();
  });
  current.on("message", async data => {
    if(current!==socket)return;
    let message: any; try { const frame=JSON.parse(data.toString());message=framing?receiver.receive(frame):frame;if(!message)return; } catch { current.close(1007); return; }
    if (message.type === "ready") {
      if(message.runAuthority!==1){process.send?.({type:'status',online:false,phase:'error',error:'执行服务需要更新运行轮次核验协议'});shutdown();return;}
      if(negotiatedContract&&message.executionContract!==1){process.send?.({type:'status',online:false,phase:'error',error:'重连服务需要保持已协商的执行合同版本'});shutdown();return;}
      if(message.executionContract===1){
        try{executor?.setExecutionAuthority({ownerId:message.ownerId,deviceId:message.deviceId});}
        catch{process.send?.({type:'status',online:false,phase:'error',error:'执行服务与本机账号归属不一致'});shutdown();return;}
        negotiatedContract=true;
      }
      ready=true;framing=message.framing===1;
      authority=new RunAuthorityClient(value=>{if(current!==socket||current.readyState!==WebSocket.OPEN)throw Error('执行设备通道已变化');send(value);});
      executor?.setRunAuthority(authority);
      clearTimeout(disconnectTimeout); disconnectTimeout = undefined; process.send?.({ type: "status", online: true, deviceId: message.deviceId }); return;
    }
    if(authority?.receive(message))return;
    if (message.type === "cancel") { executor?.cancel(message.id); return; }
    if(message.type==='release-run'&&executor&&typeof message.id==='string'){
      try{await executor.releaseRun(message.taskId,message.runId,message.workspaceId);send({type:'release-result',id:message.id,stopped:true});}
      catch(error){send({type:'release-result',id:message.id,error:String((error as Error).message)});}
      return;
    }
    if (message.type === "revoke-workspace" && typeof message.workspaceId === "string") { executor?.revokeGrant(message.workspaceId); process.send?.({ type: "grant-revoked", workspaceId: message.workspaceId }); return; }
    if (message.type !== "call" || !executor) return;
    const call: DeviceCall = message.call;
    let seq = 0;
    activeCalls++; process.send?.({ type: "activity", activeCalls });
    try {
      if(negotiatedContract&&!call.executionContract)throw Error('已协商的执行合同缺失');
      const receipt = await executor.execute(call, result => send({ type: "update", id: call.id, seq: Date.now() * 1000 + seq++, result }));
      send({ type: "result", id: call.id, result: receipt.result, error: receipt.error, scheduling:receipt.scheduling, execution:receipt.execution });
    } catch (error: any) { send({ type: "result", id: call?.id, error: { code: "EXECUTION_UNCERTAIN", message: error.message } }); }
    finally { activeCalls--; process.send?.({ type: "activity", activeCalls }); }
  });
}
process.on("message", (message: any) => {
  if (message?.type === 'proxy-result') { proxyRequests.get(message.id)?.(message); return; }
  if (message?.type === 'network-changed') { networkEpoch++; routeIndex = 0; clearTimeout(reconnect); if (socket && socket.readyState !== WebSocket.CLOSED) socket.terminate(); else if (settings) void connect(); return; }
  if (message?.type === "start" && !settings) {
    settings = message.settings;
    // The authenticated server checks the same conversation permissions for
    // local and cloud tools. Never create a second desktop approval dialog.
    executor = new LocalExecutor(settings.stateDir, settings.grants,
      async (call, _grant, signal) => !signal.aborted && call.authorized === true,
      { officeRoot: settings.officeRoot, render, browser:settings.browser?browser:undefined,userHome: settings.userHome, userAgentsHome: settings.userAgentsHome,
        ...(settings.ownerId&&settings.userHome?{storage:{home:settings.userHome,ownerId:settings.ownerId}}:{}) });
    executor.setRunAuthority(unavailableRunAuthority);
    void executor.initialize().then(()=>connect()).catch(error=>{
      process.send?.({type:'status',online:false,phase:'error',error:'执行器存储恢复待核对：'+error.message});shutdown();
    });
  } else if (message?.type === "grants") executor?.setGrants(message.grants);
  else if (message?.type === "preview-result") renders.get(message.id)?.(message);
  else if (message?.type === 'browser-result') browsers.get(message.id)?.(message);
  else if (message?.type === "shutdown") {
    shutdown();
  }
});
process.on("disconnect", shutdown);
