import { BadRequestException, ConflictException, Body, Controller, Delete, Get, Inject, Injectable, NotFoundException, Param, Patch, Post, Req, HttpException, type OnModuleDestroy } from "@nestjs/common";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { Server } from "node:http";
import { WebSocket, WebSocketServer } from "ws";
import { z } from "zod";
import { Database,type Sql } from "./database.js";
import type { Request } from "./auth.js";
import { previewReads } from "./local-preview-tools.js";
import { permissionDigest, permissionScope } from "./tool-permissions.js";
import { executionDeadlineTimer, validExecutionDeadline } from './execution-timing.js';
import {sendWireAsync,WireReceiver} from './plugin-wire.mjs';
import {executionIdentity,type RuntimeShell} from './execution-identity.js';
import { isolatedSubtask } from './subtask-workspace.js';
import {executionContext,hasExecutionSettings,nativeSandboxTool} from './workspace-execution-settings.js';
import {executionTiming} from './execution-scheduler.js';
import {ExecutionReleaseQueue,enqueueWorkspaceExecutionReleases,reserveExecutionRelease,sealExecutionRun,type ExecutionRelease} from './execution-release.js';
import type {RunAuthority,RunScope} from './executor/run-authority.js';
import {storageFailure} from './storage-errors.mjs';
import {normalizeDeviceStorageStatus} from './storage-device-status.mjs';
import { executionContract, confirmedExecutionEvidence, type ExecutionContract, type ExecutionAuthority, type ExecutionEvidence } from './execution-contract.js';
import { normalizeExecutionCapabilities } from './execution-capabilities.js';

export const wireLimit = 32 * 1024 * 1024;
export const digest = (value: string) => createHash("sha256").update(value).digest("hex");
export type DeviceCall = { version: 1 | 2; id: string; taskId: string; runId: string; workspaceId: string; projectId?: string; tool: string; args: any; deadline: number | null; authorized?: boolean;runtimeShell?:RuntimeShell;settingsVersion?:string;shellSandbox?:'windows-mxc';accountScope?:string;subtaskInputs?:string[];subtaskParent?:string;subtaskRetryOf?:string;subtaskSource?:import('./project-sources.js').ProjectSource;subtaskLayout?:number;executionContract?:ExecutionContract };
type Pending = { device: string; call: DeviceCall; resolve: (value: any) => void; reject: (error: Error) => void; update?: (value: any) => void; cleanup: () => void; seq: number; accepting?: boolean };
export interface EmbeddedExecutor {
  readonly storageStatusVersion?: 1;
  readonly executionContractVersion?: 1;
  setExecutionAuthority?(authority: ExecutionAuthority): void;
  execute(call: DeviceCall, update: (result: any) => void): Promise<{ result?: any; execution?: ExecutionEvidence; error?: { message: string; code: string; storage?: ReturnType<typeof storageFailure> } }>;
  cancel(id: string): void;
  revokeGrant(id: string): void;
  close(): Promise<void>;
  releaseRun?(taskId:string,runId:string,workspaceId:string):Promise<void>;
  setRunAuthority?(authority:RunAuthority):void;
}
export class DeviceExecutionError extends HttpException {
  constructor(message: string, readonly code = "DEVICE_UNAVAILABLE", readonly storage?: ReturnType<typeof storageFailure>) { super({ message, code, ...(storage ? { storage } : {}) }, code === "TOOL_ERROR" ? 400 : 503); }
}

@Injectable()
export class DeviceExecution implements OnModuleDestroy {
  private sockets = new Map<string, WebSocket>();
  private embedded = new Map<string, EmbeddedExecutor>();
  private unboundedExecutors = new WeakSet<WebSocket>();
  private framedExecutors=new WeakSet<WebSocket>();
  private externalRuntimeExecutors=new WeakSet<WebSocket>();
  private settingsExecutors=new WeakSet<WebSocket>();
  private lifecycleExecutors=new WeakSet<WebSocket>();
  private storageStatusExecutors=new WeakSet<WebSocket>();
  private contractExecutors=new WeakSet<WebSocket>();
  private releases=new Map<string,{device:string;finish:(error?:Error)=>void}>();
  private releaseQueue:ExecutionReleaseQueue;
  private pending = new Map<string, Pending>();
  private wss?: WebSocketServer;
  private heartbeat?: NodeJS.Timeout;
  private disconnected = new Map<string, NodeJS.Timeout>();
  private closing = false;
  private onlineListeners=new Set<(id:string)=>Promise<void>>();
  constructor(@Inject(Database) private db: Database) {this.releaseQueue=new ExecutionReleaseQueue(db,id=>this.online(id),row=>this.sendRelease(row));}
  async onApplicationBootstrap(){await this.releaseQueue.start();}
  enqueueRunRelease(owner:string,workspace:string,task:string,run:string,tx?:Sql){return this.releaseQueue.enqueue(owner,workspace,task,run,tx);}
  flushExecutionReleases(){return this.releaseQueue.flush();}
  private async sendRelease(row:ExecutionRelease){
    // Also seal pending releases written before the authority protocol upgrade.
    await this.db.transaction(async tx=>{await tx.query('SELECT id FROM users WHERE id=$1 FOR UPDATE',[row.owner_id]);await sealExecutionRun(tx,row.owner_id,row.workspace_id,row.task_id,row.run_id);});
    const device=await this.db.one('SELECT id FROM execution_devices WHERE id=$1 AND owner_id=$2 AND revoked IS NULL',[row.device_id,row.owner_id]);
    if(!device)throw Error('设备授权已变化，执行释放待核对');
    const local=this.embedded.get(row.device_id);
    if(local){if(!local.releaseRun)throw Error('执行器需要更新任务释放协议');await local.releaseRun(row.task_id,row.run_id,row.workspace_id);return;}
    const socket=this.sockets.get(row.device_id);
    if(!socket||socket.readyState!==WebSocket.OPEN)throw Error('设备离线，执行释放待重试');
    if(!this.lifecycleExecutors.has(socket))throw Error('执行器需要更新任务释放协议');
    await new Promise<void>((resolve,reject)=>{
      const id=randomUUID(),finish=(error?:Error)=>{clearTimeout(timer);this.releases.delete(id);error?reject(error):resolve();};
      const timer=setTimeout(()=>finish(Error('执行释放确认超时')),30000);timer.unref();
      this.releases.set(id,{device:row.device_id,finish});
      this.send(row.device_id,{type:'release-run',id,taskId:row.task_id,runId:row.run_id,workspaceId:row.workspace_id});
    });
  }
  online(id: string) { return this.embedded.has(id) || this.sockets.get(id)?.readyState === WebSocket.OPEN; }
  private async authorizeWorkbenchRun(tx:Sql,owner:string,device:string,call:DeviceCall){
    if(!call.runId.startsWith('workbench:'))return false;
    const id=call.runId.slice('workbench:'.length);
    const job=(await tx.query(`SELECT j.id,j.task_id,j.status,w.device_id FROM integration_jobs j
      JOIN workspace_catalog w ON w.id=j.request->>'workspaceId' AND w.owner_id=j.owner_id
      WHERE j.id=$1 AND j.owner_id=$2 AND w.id=$3`,[id,owner,call.workspaceId])).rows[0];
    if(!job||job.status!=='running'||job.device_id!==device||(job.task_id||job.id)!==call.taskId)
      throw new DeviceExecutionError('工作台作业已结束或执行目录已变化','EXECUTION_RUN_RELEASED');
    return true;
  }
  async authorizeExecutionRun(device:string,callId:string){
    const pending=this.pending.get(callId);
    if(!pending||pending.device!==device||!['bash','powershell'].includes(pending.call.tool))throw new DeviceExecutionError('命令已结束或派发身份已变化','EXECUTION_RUN_RELEASED');
    const call=pending.call;
    await this.db.transaction(async tx=>{
      const registered=(await tx.query('SELECT owner_id FROM execution_devices WHERE id=$1 AND revoked IS NULL',[device])).rows[0];
      if(!registered)throw new DeviceExecutionError('执行设备授权已变化','EXECUTION_RUN_RELEASED');
      await tx.query('SELECT id FROM users WHERE id=$1 FOR UPDATE',[registered.owner_id]);
      if(await this.authorizeWorkbenchRun(tx,registered.owner_id,device,call))return;
      const task=(await tx.query(`SELECT t.status,t.agent_state,t.stop_requested_at,t.execution_released_run_id,w.device_id
        FROM tasks t JOIN workspace_catalog w ON w.id=t.workspace_id WHERE t.id=$1 AND t.owner_id=$2 AND w.owner_id=$2 AND w.id=$3`,[call.taskId,registered.owner_id,call.workspaceId])).rows[0];
      if(!task||task.device_id!==device||!['running','waiting'].includes(task.status)||task.stop_requested_at||task.agent_state?.runId!==call.runId||task.execution_released_run_id===call.runId)
        throw new DeviceExecutionError('此轮执行环境已释放，请开启新的运行轮次','EXECUTION_RUN_RELEASED');
    });
    if(this.pending.get(callId)!==pending)throw new DeviceExecutionError('命令派发已取消','EXECUTION_RUN_RELEASED');
  }
  async retireExecutionRun(device:string,scope:RunScope){
    if(!scope||!['taskId','runId','workspaceId'].every(key=>typeof scope[key as keyof RunScope]==='string'&&scope[key as keyof RunScope].length>0&&scope[key as keyof RunScope].length<=160))throw Error('运行轮次身份无效');
    await this.db.transaction(async tx=>{
      const registered=(await tx.query('SELECT owner_id FROM execution_devices WHERE id=$1 AND revoked IS NULL',[device])).rows[0];
      if(!registered)throw Error('执行设备授权已变化');
      await tx.query('SELECT id FROM users WHERE id=$1 FOR UPDATE',[registered.owner_id]);
      const task=(await tx.query('SELECT owner_id,workspace_id FROM tasks WHERE id=$1',[scope.taskId])).rows[0];
      if(task&&(task.owner_id!==registered.owner_id||task.workspace_id!==scope.workspaceId))throw Error('运行轮次归属不一致');
      const binding=(await tx.query('SELECT device_id FROM workspace_catalog WHERE id=$1 AND owner_id=$2',[scope.workspaceId,registered.owner_id])).rows[0];
      const receipt=(await tx.query('SELECT id FROM execution_calls WHERE owner_id=$1 AND device_id=$2 AND workspace_id=$3 AND task_id=$4 AND (run_id=$5 OR run_id IS NULL) LIMIT 1',[registered.owner_id,device,scope.workspaceId,scope.taskId,scope.runId])).rows[0];
      // A shared executor can contain another CLI schema's history. Missing in
      // this database proves obsolescence only with this device's own receipt.
      if(!task){if(!receipt)throw Error('释放记录归属待核对');return;}
      if(binding?.device_id!==device&&!receipt)throw Error('原执行设备身份待核对');
      await sealExecutionRun(tx,registered.owner_id,scope.workspaceId,scope.taskId,scope.runId);
      await tx.query('UPDATE execution_releases SET requested=true,retry_at=now(),updated=now() WHERE owner_id=$1 AND workspace_id=$2 AND task_id=$3 AND run_id=$4 AND requested=false',[registered.owner_id,scope.workspaceId,scope.taskId,scope.runId]);
    });
    this.releaseQueue.wake();
  }
  onOnline(listener:(id:string)=>Promise<void>){this.onlineListeners.add(listener);return ()=>{this.onlineListeners.delete(listener);};}
  private notifyOnline(id:string){for(const listener of this.onlineListeners)void listener(id).catch(error=>console.error('Device online maintenance:',error.message));this.releaseQueue.wake();}
  /** CLI transport: keep the same authorization, scope and durable receipts. */
  async attachEmbedded(owner: string, id: string, executor: EmbeddedExecutor) {
    const device = await this.db.one('SELECT id FROM execution_devices WHERE id=$1 AND owner_id=$2 AND revoked IS NULL', [id, owner]);
    if (!device) throw new NotFoundException('设备不存在或授权已撤销');
    if (this.online(id) || this.closing) throw new ConflictException('执行器已连接或正在关闭');
    executor.setExecutionAuthority?.({ownerId:owner,deviceId:id});
    this.embedded.set(id, executor);
    executor.setRunAuthority?.({authorize:(call,signal)=>{signal.throwIfAborted();return this.authorizeExecutionRun(id,call.id);},retire:scope=>this.retireExecutionRun(id,scope)});
    await this.db.query('UPDATE execution_devices SET last_seen=now() WHERE id=$1', [id]);
    this.notifyOnline(id);
  }
  async list(owner: string) {
    const [rows, spaces] = await Promise.all([
      this.db.rows("SELECT id,name,platform,created,last_seen,revoked FROM execution_devices WHERE owner_id=$1 ORDER BY created DESC", [owner]),
      this.db.rows("SELECT w.id,w.name,w.device_id,(SELECT count(*) FROM tasks t WHERE t.owner_id=$1 AND t.workspace_id=w.id AND t.status IN ('running','queued')) AS active_tasks FROM workspace_catalog w WHERE w.owner_id=$1 AND w.execution_target='desktop' AND w.device_id IS NOT NULL ORDER BY w.created", [owner]),
    ]);
    return rows.map(row => ({ ...row, online: !row.revoked && this.online(row.id), workspaces: spaces.filter(space => space.device_id === row.id).map(({ device_id, ...space }) => ({ ...space, active_tasks: Number(space.active_tasks) })) }));
  }
  async storageStatus(owner: string, deviceId: string, workspaceId: string) {
    return this.deviceStatus(owner,deviceId,workspaceId,'storage_status');
  }
  async executionStatus(owner:string,deviceId:string,workspaceId:string){
    return this.deviceStatus(owner,deviceId,workspaceId,'execution_status');
  }
  private async deviceStatus(owner:string,deviceId:string,workspaceId:string,tool:'storage_status'|'execution_status'){
    const target = await this.target(owner, workspaceId);
    if(target.device_id !== deviceId)throw new NotFoundException('工作空间归属已变化');
    if(!this.online(deviceId))return {status:'offline',deviceId,workspaceId};
    const supported=tool==='storage_status'?(this.embedded.get(deviceId)?.storageStatusVersion===1||this.storageStatusExecutors.has(this.sockets.get(deviceId)!))
      :(this.embedded.get(deviceId)?.executionContractVersion===1||this.contractExecutors.has(this.sockets.get(deviceId)!));
    if(!supported)return {status:'unsupported',deviceId,workspaceId};
    const result=await this.call(owner,{id:randomUUID(),taskId:randomUUID(),runId:tool,workspaceId,tool,args:{},deadline:Date.now()+25000});
    const latest=await this.target(owner,workspaceId);
    if(latest.device_id!==deviceId)throw new NotFoundException('工作空间归属已变化');
    return {status:'ready',deviceId,workspaceId,...(tool==='storage_status'?normalizeDeviceStorageStatus(result):normalizeExecutionCapabilities(result))};
  }
  async rename(owner: string, id: string, name: string) {
    const row = await this.db.one("UPDATE execution_devices SET name=$3 WHERE id=$1 AND owner_id=$2 AND revoked IS NULL RETURNING id,name", [id, owner, name]);
    if (!row) throw new NotFoundException("设备不存在或已撤销");
    return row;
  }
  async register(owner: string, input: { id?: string; name: string; platform: string }) {
    const id = input.id || randomUUID(), token = randomBytes(32).toString("base64url");
    if (input.id) {
      const row = await this.db.one("SELECT id FROM execution_devices WHERE id=$1 AND owner_id=$2 AND revoked IS NULL", [id, owner]);
      if (!row) throw new NotFoundException("设备已撤销，请重新授权本机工作空间");
      await this.db.query("UPDATE execution_devices SET token_hash=$2,platform=$3 WHERE id=$1", [id, digest(token), input.platform]);
      this.sockets.get(id)?.close(4003, "credentials renewed");
    } else {
      const count = await this.db.one("SELECT count(*) AS n FROM execution_devices WHERE owner_id=$1 AND revoked IS NULL", [owner]);
      if (Number(count?.n) >= 20) throw new BadRequestException("最多绑定 20 台设备，请先撤销旧设备");
      await this.db.query("INSERT INTO execution_devices(id,owner_id,name,platform,token_hash) VALUES($1,$2,$3,$4,$5)", [id, owner, input.name, input.platform, digest(token)]);
    }
    return { id, token, ownerId: owner };
  }
  async revoke(owner: string, id: string) {
    const row = await this.db.one("UPDATE execution_devices SET revoked=now() WHERE id=$1 AND owner_id=$2 RETURNING id", [id, owner]);
    if (!row) throw new NotFoundException("设备不存在");
    await this.db.query("UPDATE workspace_catalog SET device_id=NULL WHERE owner_id=$1 AND device_id=$2", [owner, id]);
    this.sockets.get(id)?.close(4003, "device revoked");
    const embedded = this.embedded.get(id); this.embedded.delete(id); await embedded?.close();
    for (const pending of this.pending.values()) if (pending.device === id) pending.reject(new DeviceExecutionError("本机设备授权已撤销，请核对正在执行的操作", "EXECUTION_UNCERTAIN"));
    return { ok: true };
  }
  async bind(owner: string, device: string, value: { id: string; name: string }) {
    return this.db.transaction(async tx => {
      await tx.query("SELECT id FROM users WHERE id=$1 FOR UPDATE", [owner]);
      const found = (await tx.query("SELECT id FROM execution_devices WHERE id=$1 AND owner_id=$2 AND revoked IS NULL", [device, owner])).rows[0];
      if (!found) throw new NotFoundException("设备不存在或授权已撤销");
      const count = (await tx.query("SELECT count(*) AS n FROM workspace_catalog WHERE owner_id=$1 AND deleted_at IS NULL AND is_default=false", [owner])).rows[0];
      if (Number(count.n) >= 100) throw new BadRequestException("自建工作空间已达 100 个，请先移除不再显示的工作空间");
      return (await tx.query("INSERT INTO workspace_catalog(id,owner_id,name,execution_target,device_id) VALUES($1,$2,$3,'desktop',$4) RETURNING id,name,created,updated,execution_target,device_id,archived_at,deleted_at,version", [value.id, owner, value.name, device])).rows[0];
    });
  }
  async target(owner: string, workspace: string) {
    const row = await this.db.one("SELECT w.id,w.name,w.device_id,w.execution_target,d.platform,d.revoked FROM workspace_catalog w LEFT JOIN execution_devices d ON d.id=w.device_id WHERE w.id=$1 AND w.owner_id=$2", [workspace, owner]);
    if (!row || !row.device_id || row.execution_target !== "desktop" || row.revoked) throw new NotFoundException("本机工作空间不存在或设备已撤销");
    return row;
  }
  async attachWorkspace(owner: string, device: string, workspace: string) {
    let previous: string | null = null;
    const result = await this.db.transaction(async tx => {
      await tx.query('SELECT id FROM users WHERE id=$1 FOR UPDATE', [owner]);
      const registered = (await tx.query('SELECT id FROM execution_devices WHERE id=$1 AND owner_id=$2 AND revoked IS NULL', [device, owner])).rows[0];
      const space = (await tx.query('SELECT * FROM workspace_catalog WHERE id=$1 AND owner_id=$2 FOR UPDATE', [workspace, owner])).rows[0];
      if (!registered || !space) throw new NotFoundException('本地空间不存在');
      if(space.plugin_operation?.status==='running')throw new ConflictException('正在更新工作空间插件，请等待完成后再选择目录');
      if (space.execution_target !== 'desktop' || space.archived_at || space.deleted_at) throw new BadRequestException('请选择使用中的本地空间');
      if (!this.online(device)) throw new ConflictException('本地执行环境正在准备，请稍后再试');
      const busy = (await tx.query(`SELECT
        (SELECT count(*) FROM tasks WHERE workspace_id=$1 AND (status IN ('queued','running') OR file_checkpoint_operation->>'status'='running' OR COALESCE(agent_state->'contextOperation'->>'status','') IN ('running','cancelling','prepared'))) +
        (SELECT count(*) FROM integration_jobs WHERE status IN ('queued','running') AND (request->>'workspaceId'=$1 OR task_id IN (SELECT id FROM tasks WHERE workspace_id=$1))) AS total`, [workspace])).rows[0];
      if (Number(busy.total) || [...this.pending.values()].some(item => item.call.workspaceId === workspace)) throw new ConflictException('此空间仍有任务正在执行，请结束后再选择文件夹');
      previous = space.device_id;
      if(previous&&previous!==device)await enqueueWorkspaceExecutionReleases(tx,owner,workspace,previous);
      return (await tx.query(`UPDATE workspace_catalog SET device_id=$3,updated=now(),version=version+1 WHERE id=$1 AND owner_id=$2
        RETURNING id,name,created,updated,execution_target,device_id,archived_at,deleted_at,version,is_default`, [workspace, owner, device])).rows[0];
    });
    if (previous && previous !== device) this.send(previous, { type: 'revoke-workspace', workspaceId: workspace });
    this.releaseQueue.wake();
    return { ...result, online: true };
  }
  async revokeWorkspace(owner: string, device: string, workspace: string) {
    await this.db.transaction(async tx=>{
      await tx.query('SELECT id FROM users WHERE id=$1 FOR UPDATE',[owner]);
      const row=(await tx.query('SELECT id FROM workspace_catalog WHERE id=$1 AND owner_id=$2 AND device_id=$3 FOR UPDATE',[workspace,owner,device])).rows[0];
      if(!row)throw new NotFoundException('工作空间不存在');
      await enqueueWorkspaceExecutionReleases(tx,owner,workspace,device);
      await tx.query('UPDATE workspace_catalog SET device_id=NULL WHERE id=$1',[workspace]);
    });
    this.send(device, { type: "revoke-workspace", workspaceId: workspace });
    this.releaseQueue.wake();
    for (const item of [...this.pending.values()]) if (item.call.workspaceId === workspace) { this.send(device, { type: "cancel", id: item.call.id }); item.reject(new DeviceExecutionError("本机目录授权已撤销，请核对正在执行的操作", "EXECUTION_UNCERTAIN")); }
    return { ok: true };
  }
  attach(server: Server) {
    this.wss = new WebSocketServer({ noServer: true, maxPayload: wireLimit, perMessageDeflate: false });
    server.on("upgrade", (req, socket, head) => {
      if (req.url !== "/api/devices/connect") return;
      // Device credentials are carried in headers, never URL/history/logs. Browser
      // cookie authentication alone must not open the privileged executor channel.
      const token = req.headers.authorization?.match(/^Bearer ([\w-]{43})$/)?.[1];
      socket.on("error", () => {});
      const timer = setTimeout(() => socket.destroy(), 10000);
      void (async () => {
        const row = token && await this.db.one("SELECT id,owner_id FROM execution_devices WHERE token_hash=$1 AND revoked IS NULL", [digest(token)]);
        if (!row || req.headers.origin || socket.destroyed) { socket.destroy(); return; }
        this.wss!.handleUpgrade(req, socket, head, ws => this.connected(row.id, ws, req.headers['x-zelos-execution-protocol'] === '2',req.headers['x-zelos-execution-framing']==='1',req.headers['x-zelos-workspace-layout']==='3',req.headers['x-zelos-execution-settings']==='1',req.headers['x-zelos-execution-lifecycle']==='1',req.headers['x-zelos-storage-status']==='1',req.headers['x-zelos-execution-contract']==='1'?row.owner_id:undefined));
      })().catch(() => socket.destroy()).finally(() => clearTimeout(timer));
    });
    const alive = new WeakSet<WebSocket>();
    this.heartbeat = setInterval(() => {
      for (const ws of this.sockets.values()) {
        if (!alive.has(ws)) { ws.terminate(); continue; }
        alive.delete(ws); ws.ping();
      }
    }, 30000);
    this.heartbeat.unref();
    this.wss.on("connection", ws => { alive.add(ws); ws.on("pong", () => alive.add(ws)); });
  }
  private connected(id: string, ws: WebSocket, unbounded = false,framed=false,externalRuntime=false,executionSettings=false,lifecycle=false,storageStatus=false,contractOwner?:string) {
    if(contractOwner)this.contractExecutors.add(ws);
    if(storageStatus)this.storageStatusExecutors.add(ws);
    if(lifecycle)this.lifecycleExecutors.add(ws);
    if(executionSettings)this.settingsExecutors.add(ws);
    const receiver=new WireReceiver();if(framed)this.framedExecutors.add(ws);
    if(externalRuntime)this.externalRuntimeExecutors.add(ws);
    clearTimeout(this.disconnected.get(id)); this.disconnected.delete(id);
    this.sockets.get(id)?.close(4002, "replaced");
    this.sockets.set(id, ws);
    if (unbounded) this.unboundedExecutors.add(ws);
    this.wss!.emit("connection", ws);
    void this.db.query("UPDATE execution_devices SET last_seen=now() WHERE id=$1", [id]).catch(() => {});
    ws.on("pong", () => { if (this.sockets.get(id) === ws) void this.db.query("UPDATE execution_devices SET last_seen=now() WHERE id=$1 AND revoked IS NULL", [id]).catch(() => {}); });
    ws.on("error", () => {});
    ws.on("close", () => {
      receiver.close();
      if (this.sockets.get(id) !== ws) return;
      void this.db.query("UPDATE execution_devices SET last_seen=now() WHERE id=$1", [id]).catch(() => {});
      this.sockets.delete(id);
      for(const release of [...this.releases.values()])if(release.device===id)release.finish(Error('设备连接已断开，执行释放待重试'));
      if (this.closing) return;
      for (const item of this.pending.values()) if (item.device === id) item.update?.({ content: [{ type: "text", text: "本机连接已断开，等待设备重连并核对执行回执…" }], details: { disconnected: true } });
      const timer = setTimeout(() => {
        this.disconnected.delete(id);
        for (const item of [...this.pending.values()]) if (item.device === id) item.reject(new DeviceExecutionError("本地执行环境已断开，执行结果尚未确认。恢复后请核对回执与文件，再继续任务", "EXECUTION_UNCERTAIN"));
      }, 30000);
      timer.unref(); this.disconnected.set(id, timer);
    });
    let authorityRequests=0;
    ws.on("message", bytes => {
      let data: any;
      try { const frame=JSON.parse(bytes.toString());data=framed?receiver.receive(frame):frame; } catch { ws.close(1007); return; }
      if (!data || typeof data.id !== "string") return;
      if(data.type==='run-authorize'||data.type==='run-retire'){
        if(this.sockets.get(id)!==ws||data.id.length>80||authorityRequests>=32){ws.close(1008);return;}
        authorityRequests++;
        const operation=data.type==='run-authorize'?this.authorizeExecutionRun(id,data.callId):this.retireExecutionRun(id,data.scope);
        void operation.then(()=>({ok:true}),error=>({ok:false,error:String(error.message).slice(0,1000),code:error.code||'EXECUTION_RUN_RELEASED'})).then(result=>{
          if(this.sockets.get(id)===ws)this.send(id,{type:'run-authority-result',id:data.id,...result});
        }).finally(()=>authorityRequests--);return;
      }
      if(data.type==='release-result'){
        const release=this.releases.get(data.id);
        if(release?.device===id&&this.sockets.get(id)===ws)release.finish(data.stopped===true?undefined:Error(String(data.error||'执行停止状态待核对')));
        return;
      }
      const pending = this.pending.get(data.id);
      if (!pending || pending.device !== id || this.sockets.get(id) !== ws) return;
      if (data.type === "update" && !pending.accepting && Number.isSafeInteger(data.seq) && data.seq > pending.seq) {
        pending.seq = data.seq; pending.update?.(data.result); return;
      }
      if (data.type !== "result") return;
      // Persist before resolving to the Agent. Reconnects replay the same call ID;
      // the local durable receipt is authoritative about execution, not the socket.
      this.acceptResult(pending, data);
    });
    ws.send(JSON.stringify({ type: "ready", version: unbounded ? 2 : 1, deviceId: id,runAuthority:1,...(framed?{framing:1}:{}),...(contractOwner?{executionContract:1,ownerId:contractOwner}:{}) }));
    for (const item of [...this.pending.values()]) if (item.device === id) {
      if (item.call.version === 2 && !unbounded || item.call.subtaskLayout===3&&!externalRuntime || item.call.settingsVersion&&!executionSettings || item.call.executionContract&&!contractOwner) item.reject(new DeviceExecutionError('重连的本机执行器版本较旧，执行结果尚未确认；请更新桌面并核对回执', 'EXECUTION_UNCERTAIN'));
      else this.send(id,{ type: "call", call: item.call });
    }
    this.notifyOnline(id);
  }
  async call(owner: string, input: Omit<DeviceCall, "version" | "deadline"> & { deadline?: number | null }, signal?: AbortSignal, update?: (result: any) => void) {
    if (this.closing) throw new DeviceExecutionError('服务正在关闭，本机调用尚未派发', 'EXECUTOR_CLOSED');
    signal?.throwIfAborted();
    let target;
    if(input.accountScope){
      const plugin=input.tool==='plugin_remove'&&input.workspaceId===`plugin-account:${digest(owner)}`&&input.args?.scope==='account'&&input.args?.ownerId===owner;
      const mcp=input.workspaceId===`mcp-account:${digest(owner)}`&&['mcp_request','mcp_auth','mcp_catalog','mcp_close'].includes(input.tool);
      if(input.accountScope!==owner || !plugin&&!mcp || input.authorized!==true)
        throw new DeviceExecutionError('账号连接器请求无效','TOOL_ERROR');
      const candidates=await this.db.rows('SELECT id AS device_id FROM execution_devices WHERE owner_id=$1 AND revoked IS NULL ORDER BY last_seen DESC',[owner]);
      target=candidates.find(device=>this.online(device.device_id)&&(!plugin||device.device_id===input.args.deviceId));
      if(!target)throw new DeviceExecutionError('请打开桌面版以使用本地连接器');
    }else target = await this.target(owner, input.workspaceId);
    if (!this.online(target.device_id)) throw new DeviceExecutionError("本地执行环境未就绪，请检查本地文件夹后继续");
    const ephemeral = previewReads.has(input.tool) || ['mcp_close', 'mcp_auth', 'mcp_catalog', 'command_log', 'workspace_context','workspace_resources','plugin_rpc','plugin_reply','plugin_close'].includes(input.tool);
    const deadline = input.deadline === undefined ? ephemeral ? Date.now() + 30000 : null : input.deadline;
    if (!validExecutionDeadline(deadline)) throw new DeviceExecutionError('本机调用截止时间无效', 'TOOL_ERROR');
    const socket = this.sockets.get(target.device_id)!;
    const embedded = this.embedded.has(target.device_id);
    if(input.tool==='storage_status' && !(this.embedded.get(target.device_id)?.storageStatusVersion===1 || this.storageStatusExecutors.has(socket)))
      throw new DeviceExecutionError('执行器需要更新存储状态协议','EXECUTOR_UPDATE_REQUIRED');
    if(input.tool==='execution_status' && !(this.embedded.get(target.device_id)?.executionContractVersion===1 || this.contractExecutors.has(socket)))
      throw new DeviceExecutionError('执行器需要更新执行合同协议','EXECUTOR_UPDATE_REQUIRED');
    const unbounded = embedded || this.unboundedExecutors.has(socket);
    if (!unbounded && (deadline === null || deadline - Date.now() > 10 * 60_000))
      throw new DeviceExecutionError('本机执行器版本较旧，尚不支持无默认时限的执行，请更新并重启桌面后继续', 'EXECUTOR_UPDATE_REQUIRED');
    const call: DeviceCall = { ...input, version: unbounded ? 2 : 1, deadline };
    delete call.executionContract;
    delete call.shellSandbox;
    const execution=executionContext.getStore();
    if(execution){
      if(hasExecutionSettings(execution.settings)){
        if(!embedded&&!this.settingsExecutors.has(socket))throw new DeviceExecutionError('本机执行器尚不支持 hooks、env 和权限配置，请重启更新后的桌面端','EXECUTOR_UPDATE_REQUIRED');
        call.settingsVersion=execution.version;
      }
      if(execution.authorized&&['bash','powershell','workspace_hook','run_skill','browser'].includes(call.tool))call.authorized=true;
      if(execution.settings.shellSandbox&&nativeSandboxTool(call.tool,call.args)){
        if(!(this.embedded.get(target.device_id)?.executionContractVersion===1||this.contractExecutors.has(socket)))throw new DeviceExecutionError('原生沙箱需要更新后的执行合同协议','EXECUTOR_UPDATE_REQUIRED');
        call.shellSandbox=execution.settings.shellSandbox;
      }
    }
    // The server derives execution scope from persisted tasks, never model tool arguments.
    delete call.subtaskInputs;
    delete call.subtaskParent;
    delete call.subtaskRetryOf;
    delete call.subtaskSource;
    delete call.subtaskLayout;
    delete call.projectId;
    const scope = await this.db.one('SELECT parent_task_id,subtask_spec,workspace_id,project_id FROM tasks WHERE id=$1 AND owner_id=$2',[call.taskId,owner]);
    if(scope?.project_id)call.projectId=scope.project_id;
    if (scope && isolatedSubtask(scope)) {
      if (call.workspaceId!==scope.workspace_id || call.accountScope) throw new DeviceExecutionError('独立子任务不能使用其他目录的连接器','TOOL_ERROR');
      call.subtaskInputs=scope.subtask_spec.inputFiles||[];
      if(scope.subtask_spec.depth>1)call.subtaskParent=scope.parent_task_id;
      if(scope.subtask_spec.retryOf)call.subtaskRetryOf=scope.subtask_spec.retryOf;
      if(scope.subtask_spec.source)call.subtaskSource=scope.subtask_spec.source;
      if(scope.subtask_spec.workspaceLayout>=2)call.subtaskLayout=scope.subtask_spec.workspaceLayout;
      if(call.subtaskLayout===3&&!embedded&&!this.externalRuntimeExecutors.has(socket))throw new DeviceExecutionError('本机执行器尚不支持项目外运行目录，请更新并重启桌面端','EXECUTOR_UPDATE_REQUIRED');
    }
    if (["bash", "powershell", "run_skill", "browser"].includes(call.tool) && call.authorized !== true) {
      const task = await this.db.one("SELECT permission_mode FROM tasks WHERE id=$1 AND owner_id=$2 AND workspace_id=$3", [call.taskId, owner, call.workspaceId]);
      const decision = await this.db.one("SELECT allowed FROM task_tool_permissions WHERE task_id=$1 AND name=$2 AND digest IN ($3,$4) ORDER BY (digest=$3) DESC LIMIT 1", [call.taskId, call.tool, permissionDigest(call.args), permissionScope(call.tool, call.args)]);
      if (!task || decision?.allowed === false || (!decision?.allowed && task.permission_mode !== "full"))
        throw new DeviceExecutionError("命令尚未在对话中获得授权", "TOOL_ERROR");
      call.authorized = true;
    }
    if (ephemeral && [...this.pending.values()].filter(item => item.device === target.device_id && previewReads.has(item.call.tool)).length >= 24) throw new DeviceExecutionError("预览请求过多，请稍后重试", "TOOL_ERROR");
    if(this.embedded.get(target.device_id)?.executionContractVersion===1 || this.contractExecutors.has(socket))call.executionContract=executionContract(call,{ownerId:owner,deviceId:target.device_id});
    const signature = executionIdentity(call);
    const previous = !ephemeral && await this.db.one("SELECT * FROM execution_calls WHERE id=$1", [call.id]);
    if (previous) {
      if (previous.owner_id !== owner || previous.digest !== signature || previous.device_id !== target.device_id) throw Error("工具调用标识冲突");
      if (previous.result) {
        if (previous.result.error) throw Object.assign(new DeviceExecutionError(previous.result.error.message, previous.result.error.code, storageFailure(previous.result.error)), { authChallenge: previous.result.error.authChallenge });
        return previous.result.result;
      }
    }
    if(!ephemeral)await this.db.transaction(async tx=>{
      await tx.query('SELECT id FROM users WHERE id=$1 FOR UPDATE',[owner]);
      const workbench=await this.authorizeWorkbenchRun(tx,owner,target.device_id,call);
      if(scope&&!call.accountScope&&!workbench){
        const latest=(await tx.query('SELECT workspace_id,status,agent_state,execution_released_run_id FROM tasks WHERE id=$1 AND owner_id=$2 FOR UPDATE',[call.taskId,owner])).rows[0];
        const binding=(await tx.query('SELECT device_id FROM workspace_catalog WHERE id=$1 AND owner_id=$2',[call.workspaceId,owner])).rows[0];
        if(!latest||latest.workspace_id!==call.workspaceId||binding?.device_id!==target.device_id)
          throw new DeviceExecutionError('执行目录已变化，请重新读取工作空间','EXECUTION_UNCERTAIN');
        const taskRun=latest.agent_state?.runId===call.runId||['bash','powershell'].includes(call.tool);
        // Host operations (output publication, checkpoints, previews) have their
        // own operation IDs and remain available after the Agent finishes.
        if(taskRun){
          if(latest.agent_state?.runId&&(latest.agent_state.runId!==call.runId||latest.execution_released_run_id===call.runId||['completed','blocked','failed','cancelled','interrupted'].includes(latest.status)))
            throw new DeviceExecutionError('此轮执行环境已释放，请开启新的运行轮次','EXECUTION_RUN_RELEASED');
          try{await reserveExecutionRelease(tx,{owner_id:owner,device_id:target.device_id,workspace_id:call.workspaceId,task_id:call.taskId,run_id:call.runId});}
          catch(error){
            const failure=error as Error&{code?:string};
            if(failure.code==='EXECUTION_RELEASE_CAPACITY'||failure.code==='EXECUTION_RUN_RELEASED')throw new DeviceExecutionError(failure.message,failure.code);
            throw error;
          }
        }
      }
      if(!previous)await tx.query("INSERT INTO execution_calls(id,owner_id,device_id,workspace_id,task_id,digest,status,run_id) VALUES($1,$2,$3,$4,$5,$6,'started',$7)", [call.id, owner, target.device_id, call.accountScope ? null : call.workspaceId, call.taskId, signature,call.runId]);
    });
    if (this.pending.has(call.id)) throw Error("工具调用已在进行中");
    if (this.closing) throw new DeviceExecutionError('服务正在关闭，本机调用尚未派发', 'EXECUTOR_CLOSED');
    return new Promise<any>((resolve, reject) => {
      let pending: Pending;
      const finish = (action: () => void) => {
        // A cancelled call can be looked up again while its old database write
        // settles. Only this exact waiter owns its timer and map entry.
        if (this.pending.get(call.id) !== pending) return;
        pending.cleanup(); this.pending.delete(call.id); action();
      };
      const cancel = () => {
        if (this.pending.get(call.id) !== pending) return;
        this.send(target.device_id, { type: "cancel", id: call.id });
        finish(() => reject(new DeviceExecutionError(ephemeral ? "预览读取已取消或超时" : "本机调用已请求取消；写入可能已经完成，请核对结果", ephemeral ? "TOOL_ERROR" : "EXECUTION_UNCERTAIN")));
      };
      const stopTimer = executionDeadlineTimer(call.deadline, cancel);
      pending = { device: target.device_id, call, seq: -1, update,
        resolve: value => finish(() => resolve(value)), reject: error => finish(() => reject(error)),
        cleanup: () => { stopTimer(); signal?.removeEventListener("abort", cancel); } };
      this.pending.set(call.id, pending);
      signal?.addEventListener("abort", cancel, { once: true });
      if (signal?.aborted) cancel(); else this.send(target.device_id, { type: "call", call });
    });
  }
  private acceptResult(pending: Pending, data: any) {
    if (this.pending.get(pending.call.id) !== pending || pending.accepting) return;
    try { data={...data,execution:confirmedExecutionEvidence(pending.call,data.execution,!!data.error)}; }
    catch { pending.reject(new DeviceExecutionError('执行合同回执未确认，请核对原调用结果','EXECUTION_UNCERTAIN'));return; }
    data={...data,scheduling:executionTiming(data.scheduling),...(data.error?{error:{...data.error,storage:storageFailure(data.error)}}:{})};
    pending.accepting = true;
    void (previewReads.has(pending.call.tool) || ['mcp_close', 'mcp_auth', 'mcp_catalog', 'command_log', 'workspace_context','workspace_resources','plugin_rpc','plugin_reply','plugin_close'].includes(pending.call.tool) ? Promise.resolve() : this.db.query("UPDATE execution_calls SET status=$2,result=$3,updated=now() WHERE id=$1", [pending.call.id, data.error ? "failed" : "completed", JSON.stringify(data)]))
      .then(() => data.error ? pending.reject(Object.assign(new DeviceExecutionError(String(data.error.message).slice(0, 200000), data.error.code || "TOOL_ERROR", data.error.storage), { authChallenge: data.error.authChallenge })) : pending.resolve(data.result))
      .catch(() => pending.reject(new DeviceExecutionError("本机结果保存失败，执行状态未知，请先核对文件", "EXECUTION_UNCERTAIN")));
  }
  private send(device: string, data: any) {
    const local = this.embedded.get(device);
    if (local) {
      if (data.type === 'cancel') local.cancel(data.id);
      if (data.type === 'revoke-workspace') local.revokeGrant(data.workspaceId);
      if (data.type === 'call') {
        const pending = this.pending.get(data.call.id)!;
        void local.execute(data.call, result => {
          if (this.pending.get(data.call.id) === pending) pending.update?.(result);
        }).then(receipt => this.acceptResult(pending, { type: 'result', id: data.call.id, ...receipt }),
          error => this.acceptResult(pending, { type: 'result', id: data.call.id, error: { code: 'EXECUTION_UNCERTAIN', message: String(error?.message || error) } }));
      }
      return;
    }
    const ws = this.sockets.get(device);
    if (ws?.readyState === WebSocket.OPEN){
      if(this.framedExecutors.has(ws))void sendWireAsync(data,(line:string)=>new Promise<void>((resolve,reject)=>{if(ws.readyState!==WebSocket.OPEN){reject(Error('设备连接已关闭'));return;}ws.send(line,error=>error?reject(error):resolve());})).catch(()=>ws.terminate());
      else ws.send(JSON.stringify(data));
    }
  }
  async onModuleDestroy() {
    this.closing = true;
    for(const release of [...this.releases.values()])release.finish(Error('服务关闭，执行释放待重试'));
    await this.releaseQueue.stop();
    clearInterval(this.heartbeat);
    for (const timer of this.disconnected.values()) clearTimeout(timer);
    this.disconnected.clear();
    await Promise.all([...this.embedded.values()].map(executor => executor.close()));
    this.embedded.clear();
    for (const item of [...this.pending.values()]) item.reject(new DeviceExecutionError("服务正在关闭，本机调用状态需要恢复核对", "EXECUTION_UNCERTAIN"));
    for (const ws of this.sockets.values()) ws.terminate();
    this.wss?.close();
  }
}

@Controller("api/devices")
export class DevicesController {
  constructor(@Inject(DeviceExecution) private devices: DeviceExecution) {}
  @Get() list(@Req() req: Request) { return this.devices.list(req.user.id); }
  @Get(':id/workspaces/:workspace/storage') storageStatus(@Req() req: Request, @Param('id') id: string, @Param('workspace') workspace: string) {
    if(!z.uuid().safeParse(id).success || !z.uuid().safeParse(workspace).success)throw new BadRequestException('设备或工作空间标识无效');
    return this.devices.storageStatus(req.user.id,id,workspace);
  }
  @Get(':id/workspaces/:workspace/execution') executionStatus(@Req() req: Request, @Param('id') id: string, @Param('workspace') workspace: string) {
    if(!z.uuid().safeParse(id).success || !z.uuid().safeParse(workspace).success)throw new BadRequestException('设备或工作空间标识无效');
    return this.devices.executionStatus(req.user.id,id,workspace);
  }
  @Patch(":id") rename(@Req() req: Request, @Param("id") id: string, @Body() body: unknown) {
    const value = z.object({ name: z.string().trim().min(1).max(80) }).safeParse(body);
    if (!z.uuid().safeParse(id).success || !value.success) throw new BadRequestException("设备名称需要 1–80 个字符");
    return this.devices.rename(req.user.id, id, value.data.name);
  }
  @Post("register") register(@Req() req: Request, @Body() body: unknown) {
    const value = z.object({ id: z.uuid().optional(), name: z.string().trim().min(1).max(80), platform: z.enum(["win32", "linux", "darwin"]) }).safeParse(body);
    if (!value.success) throw new BadRequestException("设备参数无效");
    return this.devices.register(req.user.id, value.data);
  }
  @Delete(":id") revoke(@Req() req: Request, @Param("id") id: string) { return this.devices.revoke(req.user.id, id); }
  @Post(":id/workspaces/:workspace/revoke") revokeWorkspace(@Req() req: Request, @Param("id") id: string, @Param("workspace") workspace: string) { return this.devices.revokeWorkspace(req.user.id, id, workspace); }
  @Post(':id/workspaces/:workspace/attach') attachWorkspace(@Req() req: Request, @Param('id') id: string, @Param('workspace') workspace: string) { return this.devices.attachWorkspace(req.user.id, id, workspace); }
  @Post(":id/workspaces") bind(@Req() req: Request, @Param("id") id: string, @Body() body: unknown) {
    const value = z.object({ id: z.uuid(), name: z.string().trim().min(1).max(80) }).safeParse(body);
    if (!value.success) throw new BadRequestException("工作空间参数无效");
    return this.devices.bind(req.user.id, id, value.data);
  }
}
