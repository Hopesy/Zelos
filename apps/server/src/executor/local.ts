import { detectSupportedImageMimeTypeFromFile } from '@earendil-works/pi-coding-agent';
import { loadPiInternal } from '../pi/compatibility.mjs';
import { executionOnly } from '../execution-profile.js';
import { StorageMaintenance } from '../storage-maintenance.mjs';
import { storeReceipt, loadReceipt, type StorageAdmission } from './content-store.js';
import { isInternalInput, isInputTransferPath } from '../workspace-internals.js';
import { access, copyFile, lstat, mkdir, open, readFile, readdir, realpath, unlink } from "node:fs/promises";
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { createHash, randomUUID } from "node:crypto";
import { Check } from "typebox/value";
import { createReadToolDefinition, createWriteToolDefinition, createEditToolDefinition, createBashToolDefinition, createLocalBashOperations, createPowerShellToolDefinition, createLocalPowerShellOperations, createGrepToolDefinition, createFindToolDefinition, createLsToolDefinition, type ToolDefinition } from "@earendil-works/pi-coding-agent";
import type { DeviceCall } from "../device-execution.js";
import { executionAuthority, validateExecutionContract, executionEvidence, type ExecutionAuthority, type ExecutionEvidence } from '../execution-contract.js';
import { localExecutionCapabilities } from '../execution-capabilities.js';
import {capabilityCache} from '../storage-paths.mjs';
import { windowsGlob } from "./find.js";
import { readResultMetadata } from '../tool-summary.js';
import { LocalDocuments } from "./documents.js";
import {preparationUpdate,publishPrepared,sharePreparation} from '../resource-preparation.mjs';
import {bindDesktopStorage,reserveDesktopWorkspaceWrite} from '../storage-desktop.mjs';
import {reserveOwnedDirectoriesWrite} from '../storage-owned-write.mjs';
import {StorageWriteError,storageWriteError,storageFailure} from '../storage-errors.mjs';
import {executorStorageStatus} from '../storage-device-status.mjs';
import {StorageEmergencyReserve} from '../storage-emergency.mjs';
import {ProcessStorage} from '../storage-process.mjs';
import {writeImmutableStorageFile,replaceStorageFile} from '../storage-writes.mjs';
import { LocalSkills } from "./skills.js";
import { LocalOffice, findOffice } from "./office.js";
import { localDocumentTools, localDocumentFormats } from "../local-document-tools.js";
import { documentSlice, searchDocument } from "../documents.js";
import { bufferSnapshot, fileDifference } from "../agent-observation.js";
import { LocalSnapshots } from "./snapshots.js";
import { LocalPreviews, type PreviewRender } from "./previews.js";
import { localPreviewTools, previewReads } from "../local-preview-tools.js";
import { renderOfficePage } from "../office-preview-format.js";
import { McpRuntime } from "../mcp-runtime.js";
import { documentMcpCommand } from '../document-mcp-command.mjs';
import { saveDocumentImages } from '../document-mcp-images.js';
import { mcpConnection, mcpOperation, redactMcp } from "../mcp-schema.js";
import { readWorkspaceResources } from "../workspace-resources.js";
import { capturePreview, previewPath } from './project-preview.js';
import { isReadOnlyTool, ToolQueueFullError, ToolScheduler } from '../tool-scheduler.js';
import { ExecutionScheduler, executionClass } from '../execution-scheduler.js';
import { LocalCommandLogs } from './command-logs.js';
import type {RunAuthority} from './run-authority.js';
import { executionDeadlineTimer, executionTimeoutMs, validExecutionDeadline } from '../execution-timing.js';
import { contextRequest, searchWorkspaceContext, readWorkspaceContext } from '../workspace-context.js';
import {FileCheckpoints} from '../file-checkpoints.js';
import {LocalPlugins} from './plugins.js';
import {executionIdentity,runtimeShellSchema} from '../execution-identity.js';
import { prepareSubtaskWorkspace } from '../subtask-workspace.js';
import { verificationRequest } from '../delivery-verification.js';
import { verifyLocalDigitization } from '../digitization-verifier.js';
import {verifyCallerDelivery} from '../caller-delivery.js';
import {sourceInventory} from '../source-inventory.js';
import { resolveRuntimePath, privateRuntimePath, runtimeRelative, runtimeRoot } from './runtime-storage.mjs';
import {emptyExecutionSettings,executionSettingsVersion,hookMatches,nativeSandboxTool,type ExecutionSettings} from '../workspace-execution-settings.js';
import {nativeSearch} from './native-search.js';
import {localHook,httpHookAllowed} from '../workspace-hooks.js';
import {writeProjectOutput} from '../project-output.js';
import {outputSchema} from '../project-contracts.js';
import {SkillRuntime,validateSkillCall} from '../skill-runtime.js';
import {browserArguments,type BrowserExecute} from '../browser-tools.js';
import {imageViewTool} from '../image-view-tool.js';

// Pin this helper to the same installed SDK as the tools: drive/file URL/@/Unicode
// path semantics must be resolved on the execution OS, never on the cloud server.
const { resolveToCwd } = await loadPiInternal('toolPaths');
const sha = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");
const receiptStorage = (error: unknown, effectsPossible = false) => {
  const storage = storageFailure(error, { effectsPossible });
  return storage ? { storage } : {};
};
const text = (value: unknown) => ({ content: [{ type: "text", text: typeof value === "string" ? value : JSON.stringify(value) }], details: {} });
export type LocalGrant = { id: string; root: string; name: string; parentRoot?: string };
type Approval = (call: DeviceCall, grant: LocalGrant, signal: AbortSignal) => Promise<boolean>;
type Receipt = { digest: string; status: string; result?: any; execution?:ExecutionEvidence; scheduling?: {source:string;category:string;queueMs:number;executionMs:number;cancellationCleanupMs:number}; error?: { message: string; code: string; storage?: ReturnType<typeof storageFailure> } };

/** Dedicated desktop process: no model, account session or provider credentials. */
export class LocalExecutor {
  readonly storageStatusVersion = 1 as const;
  readonly executionContractVersion = 1 as const;
  private authority?: ExecutionAuthority;
  setExecutionAuthority(value: ExecutionAuthority) {
    const next=executionAuthority(value);
    const owner=this.options.executionOwnerId ?? this.options.storage?.ownerId;
    if (this.authority && (this.authority.ownerId!==next.ownerId || this.authority.deviceId!==next.deviceId) || owner && owner!==next.ownerId)
      throw Object.assign(Error('执行器账号或设备归属已变化，请重新创建执行器'),{code:'EXECUTION_CONTRACT_INVALID'});
    this.authority=next;
  }
  private maintenance: StorageMaintenance;
  private skillRuntime:SkillRuntime;
  private settingsCache=new Map<string,ExecutionSettings>();
  private plugins:LocalPlugins;
  private mcp = new McpRuntime();
  private mcpClosures = new Set<Promise<void>>();
  private active = new Map<string, { digest: string; call:DeviceCall; controller: AbortController; result: Promise<Receipt> }>();
  private scheduler: ExecutionScheduler;
  private contextScheduler = new ToolScheduler({ concurrency: 4, maxQueued: 24 });
  private pluginScheduler = new ToolScheduler({ concurrency: 8, maxQueued: 32 });
  private controlScheduler = new ToolScheduler({ concurrency: 8, maxQueued: 24 });
  private closing?: Promise<void>;
  private scopedRoots = new Map<string, Promise<string>>();
  private preparations=new Set<Promise<string>>();
  private grantController=new AbortController();
  private storageBinding?:Promise<unknown>;
  private emergency?:StorageEmergencyReserve;
  private processes:ProcessStorage;
  private storageIdentity(){return this.options.storage||{ownerId:'executor-'+sha(resolve(this.stateDir))};}
  private accountWrite:StorageAdmission=request=>reserveOwnedDirectoriesWrite(this.options.storage?.home||this.stateDir,
    {ownerId:this.storageIdentity().ownerId},{...request,targetRoot:this.stateDir,accountPaths:[this.stateDir]});
  private bindStorage(){return this.storageBinding??=bindDesktopStorage(this.stateDir,this.storageIdentity()).then(async location=>{
    this.emergency??=new StorageEmergencyReserve(join(this.stateDir,'receipts.emergency-reserve'));
    this.emergency.initialize();await this.commandLogs.recover();await this.processes.recover();return location;
  }).catch(error=>{this.storageBinding=undefined;throw this.emergency?.handle(error)||storageWriteError(error);});}
  private async persistReceipt(file:string,value:Receipt,compact=false){
    const temp=file+'.'+randomUUID()+'.tmp';
    const encoded=JSON.stringify(compact?value:await storeReceipt(this.stateDir,value,this.accountWrite));
    let created=false,failed=false;
    try{
      const handle=await open(temp,'wx',0o600);created=true;
      try{await handle.writeFile(encoded);await handle.sync();}finally{await handle.close();}
      await publishPrepared(temp,file,undefined);
    }catch(error){failed=true;throw error;}
    finally{if(created)await unlink(temp).catch(error=>{if(error.code!=='ENOENT'&&!failed)throw error;});}
  }
  private async executionGrant(call: DeviceCall,signal?:AbortSignal): Promise<LocalGrant | undefined> {
    signal=signal?AbortSignal.any([signal,this.grantController.signal]):this.grantController.signal;
    const grant=this.grants.get(call.workspaceId);
    if(!grant)return;
    await this.bindStorage();
    signal.throwIfAborted();
    if(!call.subtaskInputs)return grant;
    const key=JSON.stringify([this.stateDir,this.storageIdentity().ownerId,grant.id,grant.root,call.taskId,call.subtaskParent,call.subtaskInputs,call.subtaskRetryOf,call.subtaskSource,call.subtaskLayout]);
    const prepared=this.scopedRoots.get(key);
    const root=prepared?await prepared:await sharePreparation('desktop-inputs:'+key,signal,undefined,async (sharedSignal:AbortSignal)=>{
      const preparation=(async()=>{
      await this.path(grant,'.');
      const destination=call.subtaskLayout===3?await privateRuntimePath(this.stateDir,grant.root,`tasks/${call.taskId}`,true):undefined;
      const previous=call.subtaskLayout===3&&call.subtaskRetryOf?await privateRuntimePath(this.stateDir,grant.root,`tasks/${call.subtaskRetryOf}`):undefined;
      const parent=call.subtaskParent
        ? {...grant,root:await privateRuntimePath(this.stateDir,grant.root,`tasks/${call.subtaskParent}`)}
        : grant;
      return prepareSubtaskWorkspace(parent.root,call.taskId,call.subtaskInputs!,sharedSignal,call.subtaskRetryOf,call.subtaskSource,call.subtaskLayout,destination,previous,source=>this.path(parent,source),{
        reserve:request=>reserveDesktopWorkspaceWrite(this.stateDir,{ownerId:this.storageIdentity().ownerId,workspaceId:grant.id,taskId:call.taskId,projectRoot:grant.root},
          {...request,home:this.options.storage?.home,workspaceLayout:call.subtaskLayout||1}),
      });
      })();this.preparations.add(preparation);
      try{const result=await preparation;this.scopedRoots.set(key,Promise.resolve(result));return result;}finally{this.preparations.delete(preparation);}
    });
    signal.throwIfAborted();
    if(this.grants.get(grant.id)?.root!==grant.root)throw Error('本机目录授权已撤销');
    return {...grant,root,parentRoot:grant.root};
  }
  private validGrant(grant:LocalGrant){return this.grants.get(grant.id)?.root===(grant.parentRoot||grant.root);}
  private versions = new Map<string, string>();
  private grants = new Map<string, LocalGrant>();
  private documents: LocalDocuments;
  private skills: LocalSkills;
  private office: LocalOffice;
  private previews: LocalPreviews;
  private previewReadCount = 0;
  private commandLogs: LocalCommandLogs;
  constructor(readonly stateDir: string, grants: LocalGrant[], private approve: Approval, private options: { officeRoot?: string; render?: PreviewRender; browser?:BrowserExecute; userHome?: string; userAgentsHome?: string; storage?:{home:string;ownerId:string}; executionOwnerId?:string; explicitSkills?: string[]; executionLimits?: { concurrency?: number; maxQueued?: number } } = {}) {
    this.scheduler = new ExecutionScheduler(options.executionLimits);
    this.processes=new ProcessStorage(stateDir,{home:options.storage?.home||stateDir,ownerId:this.storageIdentity().ownerId});
    this.mcp=new McpRuntime(16,this.processes);
    this.skillRuntime = new SkillRuntime(stateDir,undefined,this.processes);
    this.plugins = new LocalPlugins(stateDir,{home:options.storage?.home||stateDir,ownerId:this.storageIdentity().ownerId});
    this.commandLogs = new LocalCommandLogs(stateDir,{home:options.storage?.home||stateDir,ownerId:this.storageIdentity().ownerId});
    this.previews = new LocalPreviews(options.render);
    this.setGrants(grants);
    this.documents = new LocalDocuments(stateDir,this.accountWrite);
    this.skills = new LocalSkills(stateDir);
    this.office = new LocalOffice(stateDir, this.documents, options.officeRoot,this.processes);
    this.maintenance = new StorageMaintenance(stateDir);
    this.maintenance.start();
  }
  setGrants(grants: LocalGrant[]) {
    if ([...this.grants.values()].some(old => !grants.some(grant => grant.id === old.id && grant.root === old.root))) void this.cancelAll().catch(error=>console.error('授权撤销后的进程回收待核对：',error.message));
    this.grants = new Map(grants.map(grant => [grant.id, grant]));
  }
  revokeGrant(id: string) { this.setGrants([...this.grants.values()].filter(grant => grant.id !== id)); }
  cancel(id: string) { this.active.get(id)?.controller.abort();void this.commandLogs.cancel(id).catch(error=>console.error('命令进程树取消待核对：',error.message)); }
  setRunAuthority(authority:RunAuthority){this.commandLogs.setRunAuthority(authority);}
  async releaseRun(taskId:string,runId:string,workspaceId:string){
    const active=[...this.active.values()].filter(entry=>entry.call.taskId===taskId&&entry.call.runId===runId&&entry.call.workspaceId===workspaceId);
    for(const entry of active)entry.controller.abort(Object.assign(Error('此轮执行环境已释放'),{code:'EXECUTION_RUN_RELEASED'}));
    await this.commandLogs.release(taskId,runId,workspaceId);
    await Promise.all(active.map(entry=>entry.result.catch(()=>{})));
    await this.mcp.closeMatching((key,scope)=>key.startsWith(workspaceId+':')&&key.endsWith(':'+taskId)&&scope?.runId===runId);
    await this.processes.recover();
  }
  diagnostics() { return this.scheduler.diagnostics(); }
  async initialize(){await this.bindStorage();}
  cancelAll() {
    this.grantController.abort();this.grantController=new AbortController();
    for (const item of this.active.values()) item.controller.abort();
    this.previews.stopAll();
    const pluginClose=this.plugins.close();
    const previous = this.mcp;
    // A disconnected executor can reconnect with the remaining grants.
    this.mcp = new McpRuntime(16,this.processes);
    const closing = previous.close().finally(() => this.mcpClosures.delete(closing));
    this.mcpClosures.add(closing);
    // Revocation and reconnect can replace the runtime before its old child
    // processes exit. A final shutdown must also await those prior runtimes.
    return Promise.all([pluginClose,this.commandLogs.stopAll(),...this.mcpClosures,...[...this.active.values()].map(item=>item.result.catch(()=>{}))]).then(()=>Promise.allSettled([...this.preparations])).then(()=>this.skillRuntime.flush());
  }
  close() {
    return this.closing ??= Promise.resolve().then(async () => {
      await this.maintenance.close();
      await this.commandLogs.close();
      this.previews.close();
      await this.cancelAll();
      await this.storageBinding?.catch(()=>{});
      await this.skillRuntime.close();
    });
  }
  async execute(call: DeviceCall, update: (result: any) => void = () => {}): Promise<Receipt> {
    validateExecutionContract(call,this.authority);
    const receipt=await this.executeCall(call,update);
    return call.executionContract?{...receipt,execution:receipt.execution||executionEvidence(call,receipt.status)}:receipt;
  }
  private async executeCall(call: DeviceCall, update: (result: any) => void): Promise<Receipt> {
    if (this.closing) throw Object.assign(Error('本机执行器正在关闭'), { code: 'EXECUTOR_CLOSED' });
    if (![1, 2].includes(call.version) || !/^[a-f0-9-]{16,80}$/i.test(call.id) || !/^[a-f0-9-]{16,80}$/i.test(call.taskId) || !validExecutionDeadline(call.deadline) || call.version === 1 && call.deadline === null) throw Error("Invalid execution envelope");
    if(call.runtimeShell){if(call.tool!=='bash')throw Error('Shell 配置仅适用于 Bash 工具');call.runtimeShell=runtimeShellSchema.parse(call.runtimeShell);}
    const signature = executionIdentity(call);
    const running = this.active.get(call.id);
    if (running) {
      if (running.digest !== signature) throw Error("调用标识与参数冲突");
      return running.result;
    }
    let accountGrant: LocalGrant | undefined;
    if(call.accountScope){
      const plugin=call.tool==='plugin_remove'&&call.workspaceId===`plugin-account:${sha(call.accountScope)}`&&call.args?.scope==='account'&&call.args?.ownerId===call.accountScope;
      const mcp=call.workspaceId===`mcp-account:${sha(call.accountScope)}`&&['mcp_request','mcp_auth','mcp_catalog','mcp_close'].includes(call.tool);
      if(!/^[a-f0-9-]{36}$/i.test(call.accountScope) || !plugin&&!mcp || call.authorized!==true)
        throw Error('账号连接器请求无效');
      const root=join(this.stateDir,plugin?'plugin-maintenance':'connectors',sha(call.accountScope));
      accountGrant={id:call.workspaceId,root,name:plugin?'插件清理':'连接器'};
    }
    if (call.tool === 'storage_status' || call.tool === 'execution_status') {
      if (++this.previewReadCount > 24) { this.previewReadCount--; throw Error('存储状态请求过多'); }
      try {
        const grant = this.grants.get(call.workspaceId);
        if (!grant || call.accountScope || call.subtaskInputs || call.deadline === null || Date.now() >= call.deadline) throw Error('存储查询授权或截止时间已变化');
        await this.path(grant, '.');
        const result = call.tool==='storage_status'?await executorStorageStatus(this.options.storage?.home || this.stateDir, this.storageIdentity().ownerId, grant.root):await localExecutionCapabilities(capabilityCache(this.stateDir));
        if (!this.validGrant(grant) || this.closing || Date.now() >= call.deadline) throw Error('存储查询授权或截止时间已变化');
        await this.path(grant, '.');
        return { digest: signature, status: 'completed', result };
      } catch { return { digest: signature, status: 'failed', error: { code: call.tool==='storage_status'?'STORAGE_STATUS_UNAVAILABLE':'EXECUTION_STATUS_UNAVAILABLE', message: '设备状态暂时不可用，请核对授权与设备连接后刷新' } }; }
      finally { this.previewReadCount--; }
    }
    if (call.tool === 'command_log') {
      if (++this.previewReadCount > 24) { this.previewReadCount--; throw Error('命令日志读取请求过多'); }
      try {
        if (call.deadline !== null && Date.now() >= call.deadline) throw Error('命令日志读取已过期');
        const grant = await this.executionGrant(call); if (!grant) throw Error('本机目录授权已撤销');
        const root = await this.path(grant, '.');
        const result = await this.commandLogs.request(call, root, async () => {
          if (call.deadline !== null && Date.now() >= call.deadline) throw Error('命令日志读取已过期');
          if (!this.validGrant(grant)) throw Error('本机目录授权已撤销');
          await this.path(grant, '.');
        });
        return { digest: signature, status: 'completed', result };
      } catch (error: any) { return { digest: signature, status: 'failed', error: { code: 'TOOL_ERROR', message: error.message } }; }
      finally { this.previewReadCount--; }
    }
    if (call.tool === "mcp_close") {
      if (!accountGrant && !this.grants.has(call.workspaceId)) throw Error("本机目录授权已撤销");
      const prefix = `${call.workspaceId}:`;
      await this.mcp.closeMatching(key => key.startsWith(prefix)
        && (typeof call.args?.serverId !== "string" || key.startsWith(`${prefix}${call.args.serverId}:`))
        && (typeof call.args?.serverId === "string" && call.args?.taskOnly !== true || key.endsWith(`:${call.taskId}`)));
      return { digest: signature, status: "completed", result: text("MCP 会话已关闭") };
    }
    const ephemeral = previewReads.has(call.tool) || ['mcp_auth', 'mcp_catalog', 'workspace_context', 'workspace_resources'].includes(call.tool);
    if (ephemeral && !['office_preview', 'mcp_auth', 'mcp_catalog', 'workspace_context', 'workspace_resources'].includes(call.tool)) {
      if (++this.previewReadCount > 24) { this.previewReadCount--; throw Error("预览请求过多"); }
      try {
        if (call.deadline !== null && Date.now() >= call.deadline) throw Error("预览请求已过期");
        const grant = await this.executionGrant(call); if (!grant) throw Error("本机目录授权已撤销");
        await this.path(grant, ".");
        if (call.tool === 'preview_snapshot' || call.tool === 'preview_resource') {
          const snapshots = new LocalSnapshots(this.stateDir,this.accountWrite), root = await this.path(grant, '.');
          const guard = async (path: string) => {
            if (!this.validGrant(grant)) throw Error('本机目录授权已撤销');
            return this.path(grant, path, true);
          };
          if (call.tool === 'preview_snapshot') {
            const entry = call.args?.entry;
            if (typeof entry !== 'string') throw Error('网站入口无效');
            const manifest = await capturePreview(entry, guard, snapshots, grant.id, root);
            return { digest: signature, status: 'completed', result: manifest };
          }
          const path = previewPath(encodeURIComponent(String(call.args?.path || '')));
          await this.path(grant, path, true);
          const bytes = await snapshots.get(grant.id, root, path, call.args?.hash, 8 * 1024 * 1024);
          if (!bytes) throw Error('网站资源快照不可用');
          return { digest: signature, status: 'completed', result: { body: bytes.toString('base64') } };
        }
        const result = call.tool === "preview_status" ? this.previews.status(call.taskId, grant.id)
          : await this.previews.fetch(call.taskId, grant.id, call.args?.previewId, typeof call.args?.path === "string" ? call.args.path : "");
        return { digest: signature, status: "completed", result };
      } catch (error: any) { return { digest: signature, status: "failed", error: { code: error instanceof StorageWriteError?error.code:"TOOL_ERROR", message: error.message } }; }
      finally { this.previewReadCount--; }
    }
    if(['plugin_reply','plugin_close','plugin_poll'].includes(call.tool)){
      const controller=new AbortController();
      const stopTimer=executionDeadlineTimer(call.deadline,()=>controller.abort());
      if(call.deadline!==null&&Date.now()>=call.deadline)controller.abort();
      // Replies and teardown must progress while plugin RPCs await host input.
      const result=this.controlScheduler.run(true,async()=>{
        const grant=await this.executionGrant(call,controller.signal);if(!grant)throw Error('Workspace authorization revoked');
        controller.signal.throwIfAborted();
        return {digest:signature,status:'completed',result:await this.plugins.execute(call,await this.path(grant,'.'),controller.signal,update)};
      },controller.signal).catch((error:any)=>({digest:signature,status:'failed',error:{code:error.code==='EXECUTOR_BUSY'?error.code:'EXECUTION_UNCERTAIN',message:error.message}}))
        .finally(()=>{stopTimer();this.active.delete(call.id);});
      this.active.set(call.id,{digest:signature,call,controller,result});return result;
    }
    const controller = new AbortController();
    const queuedAt=performance.now();let admittedAt:number|undefined,cancelledAt:number|undefined;
    const cancelled=()=>{cancelledAt??=performance.now();};controller.signal.addEventListener('abort',cancelled,{once:true});
    const scheduling=()=>({source:'host-monotonic',category:executionClass(call.tool),queueMs:(admittedAt??performance.now())-queuedAt,
      executionMs:admittedAt===undefined?0:performance.now()-admittedAt,cancellationCleanupMs:cancelledAt===undefined||admittedAt===undefined?0:performance.now()-cancelledAt});
    const stopTimer = executionDeadlineTimer(call.deadline, () => controller.abort());
    if (call.deadline !== null && Date.now() >= call.deadline) controller.abort();
    const operation = async (admissionError?: unknown): Promise<Receipt> => {
      // Keep binding inside the tracked operation so shutdown/cancellation owns
      // its wait, and verify ownership before receipt replay or any state write.
      try { await this.bindStorage(); }
      catch (error:any) { return {digest:signature,status:'failed',error:{code:error.code||'TOOL_ERROR',message:error.message||String(error),...receiptStorage(error)}}; }
      const directory = join(this.stateDir, "receipts");
      try { if (!ephemeral) await mkdir(directory, { recursive: true }); }
      catch (error:any) { const failure=this.emergency?.handle(error)||storageWriteError(error);return {digest:signature,status:'failed',error:{code:failure.code||'TOOL_ERROR',message:failure.message,...receiptStorage(failure)}}; }
      const file = join(directory, call.id + ".json");
      const stored = ephemeral ? undefined : await readFile(file, "utf8").then(JSON.parse).catch((error: any) => { if (error.code !== "ENOENT") throw error; });
      const previous: Receipt | undefined = stored === undefined ? undefined : await loadReceipt(this.stateDir,stored);
      if (previous) {
        if (previous.digest !== signature) throw Error("调用标识与持久化参数冲突");
        if (previous.status !== "started") return call.executionContract&&!previous.execution?{...previous,execution:executionEvidence(call,previous.status,true)}:previous;
        return { digest: signature, status: "failed", error: { code: "EXECUTION_UNCERTAIN", message: "上次本机执行已开始但没有完成回执，禁止自动重放；请先核对文件和命令结果" } };
      }
      const persist = async (value: Receipt,compact=false) => {
        if (ephemeral) return;
        await this.persistReceipt(file,call.executionContract?{...value,execution:executionEvidence(call,value.status)}:value,compact);
      };
      let effectStarted = false,invoked=false,resultObtained=false;
      try {
        if (admissionError) throw admissionError;
        if (call.deadline !== null && Date.now() >= call.deadline) controller.abort();
        controller.signal.throwIfAborted();
        if(!ephemeral)this.emergency?.assertReady();
        if (accountGrant) await mkdir(accountGrant.root, { recursive: true });
        if(accountGrant)await this.bindStorage();
        const grant = accountGrant || await this.executionGrant(call,controller.signal);
        if (!grant) throw Error("此工作空间尚未在本机授权或授权已撤销");
        controller.signal.throwIfAborted();
        await persist({ digest: signature, status: "started" });
        invoked=true;
        const result = await this.invoke(call, grant, controller.signal, update, () => { effectStarted = true; });
        resultObtained=true;
        const completed: Receipt = { digest: signature, status: "completed", result, scheduling:scheduling() };
        await persist(completed);
        return completed;
      } catch (error: any) {
        error=this.emergency?.handle(error)||storageWriteError(error);
        const admissionFailure=error instanceof StorageWriteError||/^EXECUTION_SANDBOX_[A-Z_]+$/.test(error.code)||['EXECUTION_CONTRACT_INVALID','EXECUTION_RUN_RELEASED','DEVICE_UNAVAILABLE','EXECUTION_CONTROL_CAPACITY','EXECUTOR_UPDATE_REQUIRED'].includes(error.code);
        const failed: Receipt = { digest: signature, status: "failed", error: { code: ['MCP_AUTH_REQUIRED', 'MCP_CATALOG_CHANGED'].includes(error.code) || admissionFailure && !effectStarted && !controller.signal.aborted ? error.code : !ephemeral && (effectStarted || controller.signal.aborted || error.code === "EXECUTION_UNCERTAIN") ? "EXECUTION_UNCERTAIN" : "TOOL_ERROR", message: error.message || String(error), ...(error.code === 'MCP_AUTH_REQUIRED' ? { authChallenge: error.authChallenge } : {}) } };
        if(failed.error)Object.assign(failed.error,receiptStorage(error,failed.error.code==='EXECUTION_UNCERTAIN'));
        failed.scheduling=scheduling();
        if(failed.error)failed.error.message=failed.error.message.slice(0,512);
        if(error instanceof StorageWriteError&&(effectStarted||resultObtained)&&!ephemeral){failed.error={code:'EXECUTION_UNCERTAIN',message:'本机调用已进入执行，结果因存储空间不足待核对；请释放空间并核对成果后继续',...receiptStorage(error,true)};}
        try { await persist(failed,true); }
        catch (persistenceError:any) {
          const failure=this.emergency?.handle(persistenceError)||storageWriteError(persistenceError);
          failed.error={code:invoked&&!ephemeral?'EXECUTION_UNCERTAIN':failure.code||'TOOL_ERROR',message:invoked&&!ephemeral?'本机调用已进入执行，完成回执保存失败；请核对成果后继续':String(failure.message).slice(0,512),...receiptStorage(failure,invoked&&!ephemeral)};
        }
        return failed;
      }
    };
    // User context selection remains responsive during a long command. Its
    // reader checks versions and never mutates workspace files.
    let entered = false;
    const admitted = () => { entered = true; admittedAt=performance.now();return operation(); };
    const lane = call.tool === 'workspace_context' ? this.contextScheduler : call.tool === 'plugin_rpc' ? this.pluginScheduler : undefined;
    const pending = (lane ? lane.run(true,admitted,controller.signal) : this.scheduler.run({workspace:call.workspaceId,project:call.projectId||call.workspaceId,
      task:call.taskId,category:executionClass(call.tool),readOnly:isReadOnlyTool(call.tool),isolated:!!call.subtaskInputs||call.tool==='browser'},admitted,controller.signal)).catch(error => {
      if (entered) throw error;
      if (error instanceof ToolQueueFullError) return { digest: signature, status: 'failed', scheduling:scheduling(),error: { code: error.code, message: error.message } };
      // A cancelled waiter has made no workspace changes. Record its terminal
      // receipt immediately, so reconnecting the same ID never starts it later.
      return operation(error);
    }).finally(()=>{
      stopTimer();
      controller.signal.removeEventListener('abort',cancelled);
    });
    this.active.set(call.id, { digest: signature, call, controller, result: pending });
    try { return await pending; } finally {
      this.active.delete(call.id);
      this.maintenance.request(call.tool==='plugin_remove'?'resource-uninstalled':'resource-released');
    }
  }
  async path(grant: LocalGrant, input: string, write = false, allowMissing = write): Promise<string> {
    const root = await realpath(grant.root), path = resolveToCwd(input, root);
    if (root.toLowerCase() !== resolve(grant.root).toLowerCase()) throw Error("授权目录位置已变化，请重新选择目录");
    const runtime = await resolveRuntimePath(this.stateDir,root,path,allowMissing);
    if(runtime)return runtime;
    const rel = relative(root, path);
    if (rel === ".." || rel.startsWith(".." + sep) || isAbsolute(rel) || rel.includes(":")) throw Error("文件路径超出本机授权目录");
    // A migrated legacy input root keeps historical file-tool references valid.
    // Existing legacy roots are left in place until an explicit migration.
    const parts = rel.split(sep);
    if (parts[0]?.toLowerCase() === '.zelos-input') {
      try { await lstat(join(root, parts[0])); }
      catch (error: any) {
        if (error.code !== 'ENOENT') throw error;
        let mapped = parts[1]?.toLowerCase() === 'skills' ? join('.zelos', 'cache', 'skills', ...parts.slice(2)) : join('.zelos', 'inputs', ...parts.slice(1));
        try { await lstat(join(root, mapped)); } catch (missing: any) {
          if (missing.code !== 'ENOENT') throw missing;
          mapped = parts[1]?.toLowerCase() === 'skills' ? join('.zelos', 'runtime', 'skills', ...parts.slice(2)) : join('.zelos', 'runtime', 'inputs', ...parts.slice(1));
        }
        return this.path(grant, mapped, write, allowMissing);
      }
    }
    if(write && grant.parentRoot && (rel.split(sep)[0].toLowerCase()==='input'||rel==='subtask-inputs.json')) throw Error('子任务输入副本和来源记录只读');
    let current = root;
    for (const part of rel.split(sep).filter(Boolean)) {
      if (process.platform === "win32" && (/[. ]$/.test(part) || /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i.test(part))) throw Error("不支持该 Windows 文件路径");
      current = join(current, part);
      try {
        const info = await lstat(current);
        if (info.isSymbolicLink()) throw Error("本机文件工具不跟随符号链接或目录联接");
      } catch (error: any) { if (allowMissing && error.code === "ENOENT") continue; throw error; }
    }
    return path;
  }
  private async invoke(call: DeviceCall, grant: LocalGrant, signal: AbortSignal, update: (value: any) => void, markEffect: () => void) {
    if (executionOnly() && (call.tool === 'run_skill' || localDocumentTools.some(tool => tool.name === call.tool) || localPreviewTools.some(tool => tool.name === call.tool)))
      throw Error('CLI 使用调用方项目脚本或 MCP 执行该业务操作');
    const root = await realpath(grant.root), args = { ...call.args };
    const runtime=runtimeRoot(this.stateDir,root);
    const fileRoot=(target:string)=>{
      const normalized=(path:string)=>process.platform==='win32'?path.toLowerCase():path;
      return normalized(target)===normalized(runtime)||normalized(target).startsWith(normalized(runtime)+sep)?runtime:root;
    };
    const admitFile=(target:string,buffer:Buffer)=>reserveOwnedDirectoriesWrite(this.options.storage?.home||this.stateDir,
      {ownerId:this.storageIdentity().ownerId,workspaceId:grant.id,taskId:call.taskId},
      {targetRoot:fileRoot(target),accountPaths:[this.stateDir,root],workspacePaths:[root,runtime],taskPaths:[root,runtime],bytes:buffer.length,files:1,signal});
    let settings=emptyExecutionSettings();
    if(call.settingsVersion&&call.tool!=='workspace_resources'&&!call.accountScope){
      const key=`${grant.id}:${grant.parentRoot||root}:${call.settingsVersion}`;
      if(!this.settingsCache.has(key))await this.invoke({...call,tool:'workspace_resources',args:{}},grant,signal,()=>{},()=>{});
      const cached=this.settingsCache.get(key);if(!cached)throw Error('工作空间执行配置已变化，请刷新资源后继续');
      if(cached.invalid)throw Error('工作空间执行配置无效');settings=cached;
    }
    if(nativeSandboxTool(call.tool,args)&&!call.accountScope&&call.shellSandbox!==settings.shellSandbox)
      throw Object.assign(Error('原生沙箱请求与固定配置不一致，请刷新工作空间资源'),{code:'EXECUTION_CONTRACT_INVALID'});
    if(call.tool==='workspace_hook'){
      const hook=settings.hooks[args.index];
      if(call.authorized!==true||!call.settingsVersion||settings.hookPolicy?.disableAllHooks||!hook||!hookMatches(hook,args.event,args.input||{}))throw Error('Hook 请求未授权或不匹配固定配置');
      if(!httpHookAllowed(hook,settings))throw Error('HTTP hook URL 超出 allowedHttpHookUrls 配置');
      await this.path(grant,'.');signal.throwIfAborted();markEffect();
      return localHook(hook,args.input,root,settings.env,signal,grant.parentRoot||root);
    }
    if(args.connection?.transport==='stdio'&&!call.accountScope)args.connection={...args.connection,env:{...settings.env,...args.connection.env}};
    if(['plugin_install','plugin_remove','plugin_rpc','plugin_export'].includes(call.tool)){markEffect();return this.plugins.execute(call,root,signal,update);}
    if(call.tool==='file_checkpoint'){
      if(call.authorized!==true)throw Error('文件检查点操作尚未授权');
      await this.path(grant,'.');
      const historyPath=join(this.stateDir,'checkpoints',sha(grant.id+'\0'+root));
      const history=new FileCheckpoints(root,historyPath,undefined,(destination,request)=>reserveOwnedDirectoriesWrite(this.options.storage?.home||this.stateDir,
        {ownerId:this.storageIdentity().ownerId,workspaceId:grant.id,taskId:call.taskId},{...request,targetRoot:destination==='history'?historyPath:root,
          accountPaths:[this.stateDir,...destination==='workspace'?[root]:[]],exclusiveAccountPaths:true,
          workspacePaths:[runtimeRoot(this.stateDir,grant.parentRoot||root),historyPath,...destination==='workspace'?[root]:[]],taskPaths:[historyPath,...destination==='workspace'?[root]:[]]}),markEffect);
      if(args.action==='list')return history.list();
      if(args.action==='preview'&&typeof args.checkpointId==='string')return history.preview(args.checkpointId,signal);
      if(args.action==='capture'&&typeof args.label==='string')return history.capture(args.label,call.id,signal);
      if(args.action==='restore'&&typeof args.checkpointId==='string'&&/^[a-f0-9]{64}$/.test(args.version))return history.restore(args.checkpointId,args.version,call.id,signal);
      throw Error('文件检查点操作无效');
    }
    if (['mcp_request', 'mcp_auth', 'mcp_catalog'].includes(call.tool)) {
      const connection = mcpConnection.parse(args.connection), operation = mcpOperation.parse(args.operation);
      const nativeSandbox=call.shellSandbox?{settingsVersion:call.settingsVersion!}:undefined;
      if((call.subtaskInputs||nativeSandbox) && connection.transport==='stdio' && connection.cwd) await this.path(grant,connection.cwd);
      if (typeof args.serverId !== "string" || !/^(?:[a-f0-9-]{36}|[a-f0-9]{64})$/.test(args.serverId) || !Number.isInteger(args.version) || args.version < 1) throw Error("MCP 服务标识无效");
      if (!Number.isInteger(args.timeoutMs) || args.timeoutMs < 1000 || args.timeoutMs > 2147468647) throw Error("MCP 超时配置无效");
      if (call.tool === 'mcp_auth') {
        if (operation.action !== 'oauth' || call.authorized !== true) throw Error('MCP 登录尚未授权');
        await this.path(grant, '.');
        // Private OAuth responses never reach local or cloud execution receipts.
        return this.mcp.request({ connection, operation, stateDir: this.stateDir, cloud: false, scope:{taskId:call.taskId,workspaceId:grant.id,runId:call.runId},timeoutMs: args.timeoutMs }, signal);
      }
      if (operation.action === 'oauth') throw Error('MCP 登录必须使用专用通道');
      await this.path(grant, ".");
      if (call.tool === 'mcp_catalog') {
        if (operation.action !== 'catalog' || call.authorized !== true) throw Error('无效的 MCP 工具目录请求');
        return this.mcp.request({ connection, operation, cwd: root, stateDir: this.stateDir, cloud: false,nativeSandbox, scope:{taskId:call.taskId,workspaceId:grant.id,runId:call.runId},timeoutMs: args.timeoutMs,
          accessToken: typeof args.accessToken === 'string' ? args.accessToken : undefined,
          sessionKey: `${grant.id}:${args.serverId}:${args.version}:${call.taskId}` }, signal);
      }
      if (operation.action === 'catalog') throw Error('MCP 目录刷新必须使用专用通道');
      const action = operation.action === 'scan' ? '连接并发现工具和资源'
        : operation.action === 'call' ? `调用工具：${operation.tool}\n参数：${JSON.stringify(operation.args).slice(0, 6000)}`
          : operation.action === 'read_resource' ? `读取资源：${operation.uri}` : operation.action === 'resources' ? '查看资源列表' : '查看资源模板';
      const command = `MCP：${String(args.name).slice(0, 60)}\n${action}\n${connection.transport === "stdio" ? `启动程序：${connection.command}\n参数：${JSON.stringify(connection.args)}` : `地址：${connection.url}`}`;
      if (!await this.approve({ ...call, args: { command } }, grant, signal)) throw Error("用户拒绝本次 MCP 操作，不能绕过许可重试");
      signal.throwIfAborted();
      if (!call.accountScope && !this.validGrant(grant)) throw Error("本机目录授权已撤销");
      if (operation.action === "call") markEffect();
      try {
        const result = await this.mcp.request({ connection, operation, cwd: root, stateDir: this.stateDir, cloud: false,nativeSandbox, scope:{taskId:call.taskId,workspaceId:grant.id,runId:call.runId},timeoutMs: args.timeoutMs, accessToken: typeof args.accessToken === 'string' ? args.accessToken : undefined, sessionKey: operation.action !== "scan" ? `${grant.id}:${args.serverId}:${args.version}:${call.taskId}` : undefined }, signal, value => update(redactMcp(value, connection, [args.accessToken || ''])));
        return connection.transport === 'stdio' && connection.command === documentMcpCommand && operation.action === 'call'
          ? await saveDocumentImages(result,call.id,relative=>this.path(grant,relative,true),{absolutePaths:true,signal,
            publish:(target,buffer)=>writeImmutableStorageFile(fileRoot(target),target,buffer,{signal,admit:()=>admitFile(target,buffer),
              beforePublish:async()=>{if(!this.validGrant(grant))throw Error('本机目录授权已撤销');await this.path(grant,target,true);}})}) : result;
      }
      catch (error: any) { throw Object.assign(Error(redactMcp(String(error.message), connection, [args.accessToken || ''])), { code: error.code, authChallenge: error.authChallenge }); }
    }
    if (call.tool === "workspace_info") return { cwd: root, runtimeDirectory:runtimeRoot(this.stateDir,root), platform: process.platform, executionOnly: executionOnly(), browser:!!this.options.browser, office: !executionOnly() && !!await findOffice(this.options.officeRoot), pdfRendering: !executionOnly(), htmlRendering: !executionOnly() && !!this.options.render, staticPreview: !executionOnly(), commandLogs: true };
    const guard = (path: string, write = false) => this.path(grant, path, write);
    if(call.tool==='run_skill'){
      if(call.authorized!==true)throw Error('技能执行尚未授权');
      const binding=await this.skills.runtime(call,args.skill,guard,signal);
      const {call:request}=await validateSkillCall(root,args,guard,call.subtaskSource,binding);
      markEffect();return this.skillRuntime.execute(root,{...call,args:request,binding,environment:settings.env},signal,value=>update({runtimePreparation:value}));
    }
    if(call.tool==='project_source_inventory')return sourceInventory(guard,args.directory,signal);
    if(call.tool==='project_output'){
      if(call.authorized!==true||call.subtaskInputs||grant.parentRoot)throw Error('标准项目输出需要宿主主任务授权');
      const manifest=outputSchema.parse(args.manifest);
      if(manifest.projectTaskId!==call.taskId||!Array.isArray(args.sources))throw Error('标准项目输出身份无效');
      const snapshots=new LocalSnapshots(this.stateDir,this.accountWrite,signal);
      return writeProjectOutput(root,manifest,async file=>{
        signal.throwIfAborted();if(!this.validGrant(grant))throw Error('本机目录授权已撤销');
        const references=args.sources.filter((item:any)=>item.fileId===file.fileId);
        if(references.length!==1)throw Error('交付快照来源缺失或重复');
        const source=references[0];
        if(source.workspaceId!==grant.id||source.taskId!==file.taskId||source.path!==file.originalPath)throw Error('交付快照来源身份不一致');
        const scoped=await this.executionGrant({...call,taskId:source.taskId,subtaskInputs:source.subtaskInputs,subtaskRetryOf:source.subtaskRetryOf,subtaskSource:source.subtaskSource,subtaskLayout:source.subtaskLayout});
        if(!scoped)throw Error('交付快照的工作空间已撤销');
        const original=await this.path(scoped,source.path,false,true);
        const bytes=await snapshots.get(scoped.id,scoped.root,runtimeRelative(this.stateDir,scoped.root,original),file.sha256,128*1024*1024);
        if(!bytes)throw Error('固定版本的交付快照缺失：'+file.originalPath);
        return bytes;
      },signal,request=>reserveOwnedDirectoriesWrite(this.options.storage?.home||this.stateDir,
        {ownerId:this.storageIdentity().ownerId,workspaceId:grant.id,taskId:call.taskId},
        {...request,targetRoot:join(root,manifest.rootDirectory),accountPaths:[this.stateDir,join(root,manifest.rootDirectory)],exclusiveAccountPaths:true,
          workspacePaths:[runtimeRoot(this.stateDir,root),join(root,manifest.rootDirectory)],taskPaths:[join(root,manifest.rootDirectory)]}),markEffect);
    }
    if (call.tool === 'verify_project_delivery') {
      const request = verificationRequest.parse(args);
      if (!call.subtaskSource || request.sha256 !== call.subtaskSource.sha256 || request.bytes !== call.subtaskSource.bytes)
        throw Error('项目校验缺少宿主绑定的原图身份');
      await guard(request.sourcePath); await guard(request.directory);
      if(request.callerContract)return verifyCallerDelivery(request.callerContract,call.subtaskSource,request.sourcePath,request.directory,
        (path,limit)=>readWorkspaceContext(async value=>{
          signal.throwIfAborted();if(!this.validGrant(grant))throw Error('本机目录授权已撤销');return guard(value);
        },path,signal,limit));
      return verifyLocalDigitization(root,request,signal,{runtime:this.skillRuntime,scope:{...call,environment:settings.env}});
    }
    if (call.tool === 'workspace_context') {
      const input = contextRequest.parse(args);
      const scoped = async (path: string) => {
        signal.throwIfAborted();
        if (!this.validGrant(grant)) throw Error('本机目录授权已撤销');
        return guard(path);
      };
      if (input.action === 'search') return searchWorkspaceContext(scoped, input.query, signal);
      const { bytes, info } = await readWorkspaceContext(scoped, input.path, signal);
      await new LocalSnapshots(this.stateDir).put(grant.id, root, input.path, bytes);
      await scoped(input.path); return info;
    }
    if (call.tool === "workspace_resources") {
      // An isolated worker executes in its own folder, but inherits resource
      // definitions from the selected project, not from generated task folders.
      const resourceRoot=grant.parentRoot||root,resourceGrant={...grant,root:resourceRoot};
      const containing = [...this.grants.values()].filter(candidate => {
        const path = relative(resolve(candidate.root), resolve(resourceRoot));
        return path !== '..' && !path.startsWith('..' + sep) && !isAbsolute(path);
      }).sort((a, b) => resolve(a.root).length - resolve(b.root).length);
      const parent = containing[0] || grant;
      const ancestry = { cwd: resourceRoot, boundary: parent.root, resourceGuard: async (path: string) => {
        signal.throwIfAborted();
        if (!this.validGrant(grant)) throw Error('本机目录授权已撤销');
        const authorized = [...this.grants.values()].find(candidate => {
          const rel = relative(resolve(candidate.root), resolve(path));
          return rel !== '..' && !rel.startsWith('..' + sep) && !isAbsolute(rel);
        });
        if (!authorized) throw Error('额外资源目录未授权');
        const checked = await this.path(authorized, path);
        if (this.grants.get(authorized.id)?.root !== authorized.root) throw Error('本机目录授权已撤销');
        return checked;
      }, guard: async (path: string) => {
        signal.throwIfAborted();
        if (this.grants.get(parent.id)?.root !== parent.root || !this.validGrant(grant)) throw Error('本机目录授权已撤销');
        return this.path(parent, path);
      } };
      const snapshot=await readWorkspaceResources(path => this.path(resourceGrant,path,false,true), signal, this.options.userHome, ancestry, this.options.userAgentsHome, this.options.explicitSkills);
      const settings=snapshot.executionSettings||emptyExecutionSettings();
      this.settingsCache.set(`${grant.id}:${resourceRoot}:${executionSettingsVersion(settings)}`,settings);
      if(this.settingsCache.size>512)this.settingsCache.delete(this.settingsCache.keys().next().value!);
      return snapshot;
    }
    if (call.tool === "install_skill") return this.skills.install(call, guard, signal);
    await this.skills.verifyRun(call, guard, signal);
    const logRoot = join(this.stateDir, "logs", call.taskId);
    const readPath = async (input: string) => {
      const candidate = resolveToCwd(input, root);
      if (call.tool === "read" && dirname(candidate) === logRoot && /^pi-(bash|powershell)-[\w-]+\.log$/.test(basename(candidate))) {
        return this.path({ ...grant, root: logRoot }, candidate);
      }
      return this.path(grant, input);
    };
    const versionKey = (path: string) => JSON.stringify([call.taskId, path]);
    const bytes = async (path: string, maxBytes = 128 * 1024 * 1024) => {
      const target = await readPath(path);
      const info = await lstat(target);
      if (!info.isFile() || info.size > maxBytes) throw Error(`只能读取 ${maxBytes / 1024 / 1024} MB 以内的普通文件`);
      return readFile(target);
    };
    const guardedRead = async (path: string) => { const result = await bytes(path); this.versions.set(versionKey(path), sha(result)); return result; };
    const snapshots = new LocalSnapshots(this.stateDir,this.accountWrite,signal);
    const localChanges: NonNullable<ReturnType<typeof fileDifference>>[] = [];
    const relativePath = (path: string) => runtimeRelative(this.stateDir,root,path);
    if (call.tool === 'view_image') {
      const tool = imageViewTool(async path => {
        const target = await readPath(path), buffer = await bytes(target, 20 * 1024 * 1024);
        this.versions.set(versionKey(target), sha(buffer));
        return buffer;
      });
      if (!Boolean(Check(tool.parameters, args))) throw Error('工具参数不符合 Pi schema');
      const result = await tool.execute(call.id, args, signal, update as any, {cwd:root} as any);
      signal.throwIfAborted();
      if (!this.validGrant(grant)) throw Error('本机目录授权已撤销');
      result.details.visualSource.path = relativePath(await readPath(args.path));
      return result;
    }
    const guardedWrite = async (path: string, content: string | Buffer) => {
      signal.throwIfAborted();
      const target = await this.path(grant, path, true);
      if(isInternalInput(relativePath(target)))throw Error('任务输入和运行快照只读');
      let before: ReturnType<typeof bufferSnapshot> = { exists: false, bytes: 0, text: "" };
      try {
        const existing = await bytes(target), previous = this.versions.get(versionKey(target));
        if (!previous || previous !== sha(existing)) throw Error("文件尚未读取或已被其他程序修改，请重新 read 后再修改");
        before = bufferSnapshot(existing);
      } catch (error: any) { if (error.code !== "ENOENT") throw error; }
      const buffer = Buffer.isBuffer(content) ? content : Buffer.from(content, "utf8");
      const mode=before.exists?(await lstat(target)).mode&0o777:0o600;
      await replaceStorageFile(root,target,buffer,{signal,mode,admit:()=>admitFile(target,buffer),beforePublish:async()=>{
        if(!this.validGrant(grant))throw Error('本机目录授权已撤销');await this.path(grant,target,true);
        if(before.exists&&sha(await bytes(target))!==this.versions.get(versionKey(target)))throw Error('文件已被其他程序修改，请重新 read 后再修改');
        // Keep the intended immutable version before atomically publishing it.
        await snapshots.put(grant.id,root,relativePath(target),buffer);
        signal.throwIfAborted();if(!this.validGrant(grant))throw Error('本机目录授权已撤销');markEffect();
      }});
      this.versions.set(versionKey(target), sha(content));
      const change = fileDifference(relativePath(target), before, bufferSnapshot(buffer));
      if (change) localChanges.push(change);
    };
    const inspect = async (input: string, capture = true) => {
      const path = await this.path(grant, input), buffer = await bytes(path);
      if (capture) await snapshots.put(grant.id, root, relativePath(path), buffer);
      return { path: relativePath(path), name: basename(path), size: buffer.length, hash: sha(buffer) };
    };
    if (call.tool === 'browser') {
      if (!this.options.browser) throw Error('此执行设备尚未提供浏览器');
      const input=browserArguments.parse(args);
      if (!await this.approve(call,grant,signal)) throw Error('浏览器调用尚未获得任务授权');
      const uploadPath=input.action==='upload'?await this.path(grant,input.path!):undefined;
      if(uploadPath && !(await lstat(uploadPath)).isFile())throw Error('请选择普通文件上传');
      signal.throwIfAborted();
      const result=await this.options.browser({taskId:call.taskId,workspaceId:call.workspaceId,runId:call.runId,args:{...input,...(uploadPath?{uploadPath}:{})}},signal);
      if (!this.validGrant(grant)) throw Error('本机目录授权已撤销');
      signal.throwIfAborted();
      const {image,mimeType,download,...metadata}=result;
      let localFile;
      if(download){
        if(!/^[a-f0-9-]{36}$/i.test(download.id)||typeof download.bytes!=='string'||download.bytes.length>90*1024*1024)throw Error('下载结果格式无效');
        const name=String(download.name).replace(/[^\p{L}\p{N}_.-]/gu,'_').slice(-100)||'download';
        const output=`deliverables/browser-${download.id}-${name}`,destination=await this.path(grant,output,true);
        const buffer=Buffer.from(download.bytes,'base64');
        await writeImmutableStorageFile(root,destination,buffer,{signal,admit:()=>admitFile(destination,buffer),beforePublish:async()=>{
          if(!this.validGrant(grant))throw Error('本机目录授权已撤销');await this.path(grant,destination,true);markEffect();
        }});
        localFile=await inspect(output);
      }
      return {content:[{type:'text',text:JSON.stringify(metadata)},...(image?[{type:'image',data:image,mimeType}]:[])],details:{},
        ...(localFile?{localFile}:{}),...(result.page?{browserPage:result.page,browserReveal:['open','navigate'].includes(input.action)}:{}),
        ...(result.closed?{browserPage:{pageId:result.pageId},browserClosed:true}:{})};
    }
    if (call.tool === "office_preview") {
      const mode = args.mode ?? 'page';
      if (typeof args.path !== "string" || args.path.length > 240 || !/^[a-f0-9]{64}$/.test(args.hash) || !['page','pdf','workbook'].includes(mode) || (mode === 'page' && (!Number.isInteger(args.page) || args.page < 1 || args.page > 200))) throw Error("文档预览参数无效");
      // Preview the registered revision, including an old snapshot after the
      // working file changes or disappears. Never publish preview PNGs as files.
      const path = await this.path(grant, args.path, true);
      const source = await snapshots.get(grant.id, root, relativePath(path), args.hash) ?? await bytes(path);
      if (source.length > 20 * 1024 * 1024 || sha(source) !== args.hash) throw Error("所选成果版本不可用，请重新登记文件");
      const input = { bytes: source, name: basename(path) };
      const result = mode === 'pdf' ? { pdf:(await this.office.convert(input,'pdf',signal,`preview:${grant.id}`,{taskId:call.taskId,workspaceId:grant.id})).toString('base64'),contentHash:args.hash }
        : mode === 'workbook' ? { ...(await this.documents.execute('preview_spreadsheet',{},signal,input)),contentHash:args.hash }
          : await renderOfficePage(this.office, this.documents, input, args.page, signal, `preview:${grant.id}`,{taskId:call.taskId,workspaceId:grant.id});
      if (!this.validGrant(grant)) throw Error("本机目录授权已撤销");
      signal.throwIfAborted();
      return result;
    }
    const previewTool = localPreviewTools.find(tool => tool.name === call.tool);
    const htmlRender = call.tool === "render_artifact" && /\.html?$/i.test(args.path || "");
    if (previewTool || htmlRender) {
      const schema = previewTool?.parameters || localDocumentTools.find(tool => tool.name === "render_artifact")!.parameters;
      if (!Boolean(Check(schema, args))) throw Error("预览工具参数不符合 schema");
      const previewGuard = async (path: string) => {
        if (!this.validGrant(grant)) throw Error("本机目录授权已撤销");
        return this.path(grant, path);
      };
      if (call.tool === "start_preview" || htmlRender) {
        const selected = relativePath(await previewGuard(args.path));
        if (selected.split("/").some(part => part.startsWith(".") || part === "node_modules")) throw Error("预览不提供隐藏目录或 node_modules 中的文件");
      }
      if (call.tool === "start_preview") {
        const preview = await this.previews.start(call.taskId, grant.id, args.path, previewGuard, signal);
        return { ...text({ ...preview, notice: "静态网页预览已启动，可在项目预览卡片中打开；用 inspect_preview 检查截图。" }), preview };
      }
      if (call.tool === "stop_preview") { this.previews.stop(call.taskId); return { ...text("预览已停止，项目文件保留。"), preview: this.previews.status(call.taskId, grant.id) }; }
      if (htmlRender && args.pages) throw Error("HTML 按桌面和手机视口截图，不接受 pages 页码参数");
      const key = htmlRender ? call.id : call.taskId;
      try {
        if (htmlRender) await this.previews.start(key, grant.id, args.path, previewGuard, signal);
        update(text("正在本机截取桌面和手机页面…"));
        const result = await this.previews.inspect(key, grant.id, signal);
        if (result.pages.length !== 2) throw Error("网页渲染未返回两个视口");
        const images: any[] = [];
        for (let index = 0; index < result.pages.length; index++) {
          const page = result.pages[index]!, buffer = Buffer.from(page.base64, "base64");
          if (buffer.length > 8 * 1024 * 1024 || buffer.subarray(0, 8).toString("hex") !== "89504e470d0a1a0a") throw Error("网页截图无效或超过 8 MiB");
          if (args.includeImages === true) images.push({ type: "text", text: `${page.name} ${page.width}×${page.height}` }, { type: "image", mimeType: "image/png", data: page.base64 });
        }
        const review = { source: htmlRender ? args.path : "workspace-preview", previewId: result.previewId, resources: result.resources,
          viewports: result.pages.map(({ base64, ...page }) => page), errors: result.errors, rendered: true,
          passed: !result.errors.length && result.pages.every(page => !page.overflow), visualInput: args.includeImages === true,
          notice: `已截取桌面和手机的首屏；未检查滚动区域和交互流程。${args.includeImages === true ? "请查看截图核对布局；诊断通过不等于视觉质量通过。" : "当前模型未开启视觉，不能宣称看过页面。"} 外部网络资源不加载，静态构建资源请使用相对路径。` };
        return { content: [...text(review).content, ...images], details: {}, review };
      } finally { if (htmlRender) this.previews.stop(key); }
    }
    if (["stat_file", "stat_snapshot", "snapshot_file", "export_file"].includes(call.tool)) {
      if (typeof args.path !== "string") throw Error("缺少文件路径");
      if (["export_file","stat_snapshot"].includes(call.tool) && args.hash) {
        const path = await this.path(grant, args.path, false, true);
        const buffer = await snapshots.get(grant.id, root, relativePath(path), args.hash);
        if (buffer) return { path: relativePath(path), name: basename(path), size: buffer.length, hash: args.hash,...(call.tool==='export_file'?{base64:buffer.toString('base64')}:{}) };
      }
      // stat_file deliberately verifies the CURRENT file for finish_task.
      const info = await inspect(args.path, call.tool === "snapshot_file");
      if (args.hash && args.hash !== info.hash) throw Error("本机文件版本已变化，请重新登记成果");
      if (call.tool === "export_file") {
        if (info.size > 20 * 1024 * 1024) throw Error("单次成果传输上限为 20 MB");
        const buffer = await bytes(await this.path(grant, args.path));
        if (sha(buffer) !== info.hash) throw Error("文件在读取期间变化，请重试");
        return { ...info, base64: buffer.toString("base64") };
      }
      return info;
    }
    if (["import_file", "stage_file"].includes(call.tool)) {
      if (typeof args.path !== "string" || !isInputTransferPath(args.path)) throw Error("输入文件路径无效");
      const path = await this.path(grant, args.path, true);
      let buffer: Buffer;
      if (call.tool === "stage_file") {
        if (typeof args.source !== "string") throw Error("缺少源文件路径");
        const source = await this.path(grant, args.source, false, true);
        buffer = await snapshots.get(grant.id, root, relativePath(source), args.hash) ?? await bytes(source);
      } else buffer = Buffer.from(args.base64 || "", "base64");
      if (buffer.length > 20 * 1024 * 1024 || sha(buffer) !== args.hash) throw Error("输入文件校验失败");
      await writeImmutableStorageFile(fileRoot(path),path,buffer,{signal,expectedHash:args.hash,admit:()=>admitFile(path,buffer),
        beforePublish:async()=>{if(!this.validGrant(grant))throw Error('本机目录授权已撤销');await this.path(grant,path,true);}});
      return {...text("输入文件已保存到应用运行目录。"),path:args.path,absolutePath:path};
    }
    if (call.tool === "list_tree") {
      const entries: any[] = []; let visited = 0, truncated = false;
      const walk = async (prefix: string, depth: number) => {
        if (depth > 10 || visited >= 1000) { truncated = true; return; }
        for (const entry of await readdir(await this.path(grant, prefix || "."), { withFileTypes: true })) {
          signal.throwIfAborted();
          if (++visited > 1000) { truncated = true; break; }
          if (entry.isSymbolicLink() || [".git", "node_modules", ".zelos", ".zelos-input", ".zelos-review", ".zelos-preview"].includes(entry.name)) continue;
          const path = prefix ? prefix + "/" + entry.name : entry.name;
          const info = await lstat(await this.path(grant, path));
          entries.push({ path, name: entry.name, directory: info.isDirectory(), size: info.isDirectory() ? undefined : info.size });
          if (info.isDirectory()) await walk(path, depth + 1);
        }
      };
      await walk("", 0); return { entries, truncated };
    }
    const documentTool = localDocumentTools.find(tool => tool.name === call.tool);
    if (documentTool) {
      if (!Boolean(Check(documentTool.parameters, args))) throw Error("文档工具参数不符合 schema");
      if (["convert_document", "render_artifact"].includes(call.tool)) {
        const sourcePath = await this.path(grant, args.path), info = await lstat(sourcePath);
        if (!info.isFile() || info.size > 20 * 1024 * 1024) throw Error("文档输入超过 20 MiB 或不是普通文件");
        const source = await bytes(sourcePath), sourceHash = sha(source);
        let target: string | undefined;
        if (call.tool === "convert_document") {
          const outputPath: string = await this.path(grant, args.outputPath, true); target = outputPath;
          if (extname(outputPath).toLowerCase() !== "." + args.format) throw Error("输出路径扩展名必须与目标格式一致");
          if (isInternalInput(relativePath(outputPath)) || outputPath.toLowerCase() === sourcePath.toLowerCase()) throw Error("请使用原稿和只读输入目录以外的输出路径");
          try { const current = await bytes(outputPath); if (this.versions.get(versionKey(outputPath)) !== sha(current)) throw Error("输出文件尚未读取或已变化，请先读取目标文件版本"); } catch (error: any) { if (error.code !== "ENOENT") throw error; }
        }
        update(text(call.tool === "render_artifact" ? "正在本机渲染文档页面…" : "正在本机转换文档…"));
        const pdfInput = extname(sourcePath).toLowerCase() === ".pdf";
        const converted = call.tool === "render_artifact" && pdfInput ? source : await this.office.convert({ bytes: source, name: basename(sourcePath) }, call.tool === "render_artifact" ? "pdf" : args.format, signal, `${call.taskId}:${call.runId}`,{taskId:call.taskId,workspaceId:grant.id});
        if (sha(await bytes(sourcePath)) !== sourceHash) throw Error("原稿在处理期间发生变化，请重新读取后重试");
        if (target) {
          await mkdir(await this.path(grant, dirname(target), true), { recursive: true });
          await guardedWrite(target, converted);
          return { ...text({ source: args.path, outputPath: args.outputPath, notice: "转换已完成，请用 render_artifact 检查实际排版。" }), localFile: await inspect(target), localChanges };
        }
        const { rendered } = await this.documents.execute("render_pdf", { pages: args.pages }, signal, { bytes: converted, name: "document.pdf" });
        if (!rendered) throw Error("页面渲染没有返回结果");
        if (sha(await bytes(sourcePath)) !== sourceHash) throw Error("原稿在渲染期间发生变化，请重新渲染");
        const images: any[] = [];
        for (const page of rendered.pages) {
          signal.throwIfAborted();
          const buffer = Buffer.from(page.bytes);
          if (args.includeImages === true) images.push({ type: "text", text: `第 ${page.page} 页，${page.width}×${page.height}` }, { type: "image", mimeType: "image/png", data: buffer.toString("base64") });
        }
        const review = { source: args.path, sha256: sourceHash, totalPages: rendered.totalPages, renderedPages: rendered.pages.map(page => page.page), passed: true, rendered: true, visualInput: args.includeImages === true,
          notice: `已渲染 ${rendered.pages.length}/${rendered.totalPages} 页。渲染成功不等于排版质量通过；${args.includeImages === true ? "请查看图片核对文字、重叠、裁切和布局。" : "当前模型未开启视觉，只能确认渲染和文件结构，不能声称看过页面。"} Office 排版由 LibreOffice 生成，可能与 Microsoft Office 不同。` };
        return { content: [...text(review).content, ...images], details: {}, review };
      }
      const format = localDocumentFormats[call.tool];
      const path = await this.path(grant, args.path, !!format);
      if (format) {
        if (extname(path).toLowerCase() !== "." + format) throw Error(`输出路径必须以 .${format} 结尾`);
        if (isInternalInput(relativePath(path))) throw Error("任务输入副本只读，请使用新的输出路径");
        update(text("正在本机生成文档…"));
        const { bytes: buffer } = await this.documents.execute(call.tool, args, signal);
        if (!buffer || buffer.length > 20 * 1024 * 1024) throw Error("文档生成失败或超过 20 MiB");
        signal.throwIfAborted();
        await mkdir(await this.path(grant, dirname(path), true), { recursive: true });
        await guardedWrite(path, buffer);
        return { ...text(`已在本机生成 ${relative(root, path).replaceAll("\\", "/")}，请用 read_file 核验内容。`), localFile: await inspect(path), localChanges };
      }
      const info = await lstat(path);
      if (info.size > 20 * 1024 * 1024) throw Error("文档提取上限为 20 MiB");
      const buffer = await bytes(path), hash = sha(buffer);
      update(text(call.tool === "ocr_file" ? "正在本机识别扫描文字…" : "正在本机提取文档内容…"));
      const { document } = await this.documents.execute(call.tool, args, signal, { bytes: buffer, name: basename(path) },value=>update(preparationUpdate(value)));
      if (!document) throw Error("文档提取未返回有效结果");
      signal.throwIfAborted();
      if (sha(await bytes(path)) !== hash) throw Error("文件在提取期间被其他程序修改，请重新读取");
      this.versions.set(versionKey(path), hash);
      const value = call.tool === "search_file" ? searchDocument(document, args.query, args.limit) : documentSlice(document, args.offset, args.length);
      return { ...text(value), details: { source: args.path, contentHash: hash, extracted: true, format: document.format } };
    }
    let readBytes: Buffer | undefined, readImage = false, entries = 0;
    const fsOptions = {
      readFile: async (path: string) => { const bytes = await guardedRead(path); if (call.tool === 'read') readBytes = bytes; return bytes; },
      access: async (path: string) => { await access(await readPath(path)); },
      detectImageMimeType: async (path: string) => { const mime = await detectSupportedImageMimeTypeFromFile(await readPath(path)); readImage = !!mime; return mime; },
    };
    const tools: ToolDefinition<any, any>[] = [
      createReadToolDefinition(root, { operations: fsOptions }),
      createWriteToolDefinition(root, { operations: { writeFile: guardedWrite, mkdir: async path => { await mkdir(await this.path(grant, path, true), { recursive: true }); } } }),
      createEditToolDefinition(root, { operations: { ...fsOptions, readFile: async path => {
        const buffer = await bytes(path), known = this.versions.get(versionKey(path));
        if (!known || known !== sha(buffer)) throw Error("编辑前需要重新 read：文件尚未读取或版本已变化");
        return buffer;
      }, writeFile: guardedWrite } }),
      createGrepToolDefinition(root), createFindToolDefinition(root, process.platform === "win32" ? { operations: {
        exists: async path => { try { await this.path(grant, path); return true; } catch { return false; } },
        glob: (pattern, path, options) => windowsGlob(pattern, path, options.limit, signal),
      } } : undefined),
      createLsToolDefinition(root, { operations: { exists: async path => { try { await this.path(grant, path); return true; } catch { return false; } }, stat: async path => { const stat = await lstat(await this.path(grant, path)); if (path !== prepared.path) entries++; return stat; }, readdir: async path => readdir(await this.path(grant, path)) } }),
      createBashToolDefinition(root, { exposeSessionEnvironment: false, ...call.runtimeShell,
        // Pi decodes captured output as UTF-8. Windows Python otherwise uses
        // the system code page for pipes, corrupting Chinese paths and text.
        spawnHook: context => process.platform === 'win32' ? { ...context, env: { ...context.env,
          PYTHONUTF8: context.env.PYTHONUTF8 ?? '1', PYTHONIOENCODING: context.env.PYTHONIOENCODING ?? 'utf-8',
        } } : context,
        operations: this.commandLogs.operations(createLocalBashOperations({shellPath:call.runtimeShell?.shellPath}), call, root, markEffect,settings.env) }),
      ...(process.platform === "win32" ? [createPowerShellToolDefinition(root, { exposeSessionEnvironment: false, operations: this.commandLogs.operations(createLocalPowerShellOperations(), call, root, markEffect,settings.env) })] : []),
    ];
    const tool = tools.find(tool => tool.name === call.tool);
    if (!tool) throw Error("本机不支持该工具：" + call.tool);
    const prepared: any = (tool.prepareArguments ? await tool.prepareArguments(args as any) : args) ?? args;
    if (!Boolean(Check(tool.parameters, prepared))) throw Error("工具参数不符合 Pi schema");
    // Preserve native schemas; additional host limits explicitly bound resource use.
    for (const key of ["offset", "limit", "context"]) if (prepared[key] !== undefined && (!Number.isInteger(prepared[key]) || prepared[key] < (key === "context" ? 0 : 1))) throw Error(key + " 必须为有效整数");
    if (["bash", "powershell"].includes(call.tool)) {
      if (prepared.command.length > 12000) throw Error("单次命令最多 12000 字符，请拆分后逐条核对执行");
      executionTimeoutMs(prepared.timeout);
      if (!await this.approve({ ...call, args: prepared }, grant, signal)) throw Error("用户拒绝本次本机命令，不能绕过许可重试");
      signal.throwIfAborted();
      await this.skills.verifyRun(call, guard, signal);
    } else {
      const path = call.tool === "read" ? await readPath(prepared.path) : await this.path(grant, prepared.path || ".", call.tool === "write");
      prepared.path = path;
      if (["write", "edit"].includes(call.tool) && isInternalInput(relativePath(path))) throw Error("任务输入副本只读");
    }
    // Commands receive a per-process temp environment in LocalCommandLogs.
    // Never mutate this worker's process.env while independent tasks overlap.
    let result: any = call.shellSandbox&&['grep','find'].includes(call.tool)
      ?await nativeSearch(this.processes,this.stateDir,root,call,prepared,signal)
      :await tool.execute(call.id, prepared, signal, update as any, { cwd: root } as any);
    if (["bash", "powershell"].includes(call.tool) && result.details?.fullOutputPath) {
      const source=result.details.fullOutputPath;
      await mkdir(logRoot,{recursive:true});
      const target=join(logRoot,basename(source));await copyFile(source,target);
      result.details.fullOutputPath=target;
      for(const block of result.content||[])if(block.type==='text')block.text=block.text.replaceAll(source,target);
      if(result.structuredContent?.full_output_path)result.structuredContent.full_output_path=target;
    }
    if (readBytes) result.details = { ...result.details, zelosRead: readResultMetadata(readBytes, readImage, prepared) };
    if(readBytes&&readImage)result.details={...result.details,visualSource:{sha256:sha(readBytes),path:relativePath(prepared.path)}};
    if (call.tool === 'ls') result.details = { ...result.details, zelosEntries: entries };
    if (call.tool === 'write' && !result.isError) result.details = { ...result.details, zelosWriteBytes: Buffer.byteLength(prepared.content, 'utf8') };
    if (["write", "edit"].includes(call.tool) && !result.isError) {
      return { ...result, localFile: await inspect(prepared.path), localChanges };
    }
    return result;
  }
}
