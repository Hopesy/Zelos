import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  Get,
  Inject,
  Injectable,
  NotFoundException,
  Param,
  Patch,
  Post,
  Req,
  Query,
  Res,
  type OnModuleDestroy,
} from "@nestjs/common";
import { randomUUID, createHash } from "node:crypto";
import { join,posix } from "node:path";
import {mkdir} from 'node:fs/promises';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {WorkspacesService} from './workspaces.js';
import {taskWorkspaceRoot} from './workspace-catalog.js';
import { z } from "zod";
import { Type } from "typebox";
import { defineTool } from "@earendil-works/pi-coding-agent";
import { Ajv } from "ajv";
import { Ajv2020 } from "ajv/dist/2020.js";
import type { FastifyReply } from "fastify";
import { Public, type Request } from "./auth.js";
import { Config } from "./config.js";
import { Database } from "./database.js";
import { DeviceExecution } from "./device-execution.js";
import { requireActiveWorkspace } from "./workspace-lifecycle.js";
import {
  mcpInput,mcpExposure,
  mcpToolExposure,
  mcpOperation,
  redactMcp,
  type McpConnection,
  type McpOperation,
} from "./mcp-schema.js";
import { McpRuntime } from "./mcp-runtime.js";
import { McpOAuth } from './mcp-oauth.js';
import { validateMcpCatalog, mcpDefinitionKey, mcpToolDigest } from './mcp-catalog.js';
import {orderedMcpExposure,toolExposure,workspaceMcpSettings} from './mcp-exposure.js';
import {mcpRegistration} from './mcp-registration.js';

const text = (value: unknown) => ({
  content: [
    {
      type: "text" as const,
      text: typeof value === "string" ? value : JSON.stringify(value),
    },
  ],
  details: {},
});
const parse = <T>(schema: z.ZodType<T>, value: unknown): T => {
  const result = schema.safeParse(value);
  if (!result.success)
    throw new BadRequestException(
      result.error.issues.map((issue) => issue.message).join("；"),
    );
  return result.data;
};
const versionSchema = z
  .object({ version: z.number().int().positive() })
  .strict();

@Injectable()
export class McpService implements OnModuleDestroy {
  private runtime = new McpRuntime();
  private oauth: McpOAuth;
  private catalogs = new Map<string, { tools?: any[]; capabilities?: object }>();
  private catalogKey(owner: string, row: any, taskId: string) { return `${owner}:${row.id}:${row.version}:${taskId}`; }
  private active = new Map<
    string,
    { owner: string; server: string; controller: AbortController }
  >();
  constructor(
    @Inject(Database) private db: Database,
    @Inject(Config) private config: Config,
    @Inject(DeviceExecution) private devices: DeviceExecution,
    @Inject(WorkspacesService) private workspaces:WorkspacesService,
  ) { this.oauth = new McpOAuth(db, config, (row, operation, signal) => this.authRequest(row, operation, signal)); }
  private namespace(){return createHash('sha256').update(this.config.dataDir).digest('hex').slice(0,20);}
  async onApplicationBootstrap() {
    await this.db.query('UPDATE mcp_servers SET extension_active=false WHERE extension_task_id IS NOT NULL');
    await this.oauth.recover();
    try{const {stdout}=await promisify(execFile)('docker',['ps','-aq','--filter','label=zelos.mcp='+this.namespace()],{windowsHide:true,timeout:3000});const ids=stdout.trim().split(/\s+/).filter(id=>/^[a-f0-9]{12,64}$/.test(id));if(ids.length)await promisify(execFile)('docker',['rm','-f',...ids],{windowsHide:true,timeout:10000});}catch{}
  }
  private async authRequest(row: any, operation: Extract<McpOperation, { action: 'oauth' }>, signal?: AbortSignal) {
    await requireActiveWorkspace(this.db, row.owner_id, row.workspace_id);
    const controller = new AbortController(), id = randomUUID();
    const combined = AbortSignal.any([controller.signal, ...(signal ? [signal] : [])]);
    this.active.set(id, { owner: row.owner_id, server: row.id, controller });
    const connection = JSON.parse(this.config.decrypt(row.connection));
    try {
      return row.target === 'desktop'
        ? await this.devices.call(row.owner_id, { id, taskId: row.id, runId: 'mcp-auth', workspaceId: row.workspace_id,
            tool: 'mcp_auth', authorized: true, deadline: Date.now() + row.timeout_ms + 15000,
            args: { name: row.name, serverId: row.id, version: row.version, connection, operation, timeoutMs: row.timeout_ms } }, combined)
        : await this.runtime.request({ connection, operation, cloud: true, stateDir: join(this.config.dataDir, 'runtime', row.owner_id), timeoutMs: row.timeout_ms }, combined);
    } finally { this.active.delete(id); }
  }
  async login(owner: string, id: string, body: unknown, redirectUrl: string, signal?: AbortSignal) {
    const row = await this.row(owner, id), { version } = parse(versionSchema, body);
    if (row.version !== version) throw new ConflictException('配置已变化，请刷新后重试');
    try { return await this.oauth.start(row, redirectUrl, signal); }
    catch (error) {
      if (error instanceof ConflictException || error instanceof BadRequestException) throw error;
      throw new BadRequestException(redactMcp(error instanceof Error ? error.message : 'OAuth 登录未完成', JSON.parse(this.config.decrypt(row.connection))).slice(0,1200));
    }
  }
  async loginStatus(owner: string, id: string) { return this.oauth.status(await this.row(owner, id)); }
  async logout(owner: string, id: string) {
    const row = await this.row(owner, id);
    await this.cancel(id, row); await this.oauth.clear(id);
    await this.db.query('UPDATE mcp_servers SET enabled=false,checked_at=NULL,error=NULL,version=version+1 WHERE id=$1 AND owner_id=$2', [id, owner]);
    return this.public(await this.row(owner, id));
  }
  async completeLogin(query: unknown, callbackServer?: string) {
    const input = parse(z.object({ state: z.string().min(16).max(256), code: z.string().min(1).max(8000).optional(),
      iss: z.string().max(3000).optional(), error: z.string().max(1000).optional() }), query);
    const row = await this.oauth.complete(input, undefined, callbackServer);
    // Signing in also refreshes capabilities. A failure leaves a connected
    // grant available for an explicit retry from settings.
    try { await this.probe(row.owner_id, row.id, { version: row.version }); } catch { /* visible in settings */ }
    finally { await this.oauth.verified(row); }
  }
  async onModuleDestroy() {
    for (const item of this.active.values()) item.controller.abort();
    await this.runtime.close();
  }
  private async cancel(id: string, row?: any) {
    for (const key of this.catalogs.keys()) if (key.includes(`:${id}:`)) this.catalogs.delete(key);
    for (const item of this.active.values())
      if (item.server === id) item.controller.abort();
    await this.runtime.closeMatching((key) => key.includes(`:${id}:`));
    if (row?.target === "desktop")
      await this.devices
        .call(row.owner_id, {
          id: randomUUID(),
          taskId: row.id,
          runId: "mcp-config",
          workspaceId: row.workspace_id,
          tool: "mcp_close",
          args: { serverId: id },
          deadline: Date.now() + 5000,
        })
        .catch(() => {});
  }
  async finish(task: any) {
    await this.db.query('UPDATE mcp_servers SET extension_active=false WHERE extension_task_id=$1 AND owner_id=$2',[task.id,task.owner_id]);
    for (const key of this.catalogs.keys()) if (key.endsWith(`:${task.id}`)) this.catalogs.delete(key);
    await this.runtime.closeMatching((key) =>
      key.endsWith(`:${task.id}`),
    );
    if (task.workspace_id) {
      const row = await this.db.one(
        "SELECT execution_target FROM workspace_catalog WHERE id=$1 AND owner_id=$2",
        [task.workspace_id, task.owner_id],
      );
      if (row?.execution_target === "desktop")
        await this.devices
          .call(task.owner_id, {
            id: randomUUID(),
            taskId: task.id,
            runId: "mcp-close",
            workspaceId: task.workspace_id,
            tool: "mcp_close",
            args: {},
            deadline: Date.now() + 5000,
          })
          .catch(() => {});
    }
  }
  private async row(owner: string, id: string) {
    const row = await this.db.one(
      "SELECT * FROM mcp_servers WHERE owner_id=$1 AND id=$2",
      [owner, id],
    );
    if (!row) throw new NotFoundException("MCP 服务不存在");
    return row;
  }
  private async public(row: any) {
    const connection: McpConnection = JSON.parse(
      this.config.decrypt(row.connection),
    );
    return {
      id: row.id,
      name: row.name,
      target: row.target,
      workspaceId: row.workspace_id,
      extensionTaskId:row.extension_task_id,extensionActive:row.extension_active,
      transport: row.transport,
      endpoint:
        connection.transport === "http" ? connection.url : connection.command,
      secretKeys: Object.keys(
        connection.transport === "http" ? connection.headers : connection.env,
      ),
      enabled: row.enabled,
      version: row.version,
      timeoutMs: row.timeout_ms,
      tools: row.catalog,
      toolExposure: orderedMcpExposure(row),
      exposure:connection.exposure||'deferred',description:connection.description||row.capabilities?.instructions||'',
      cwd:connection.transport==='stdio'?connection.cwd:undefined,credentialKeys:Object.keys(connection.credentialValues||{}),
      capabilities: row.capabilities || {},
      checkedAt: row.checked_at,
      error: row.error,
      oauth: await this.oauth.status(row),
      workspaceOverrides:row.workspace_id||row.extension_task_id?undefined:(await this.db.rows('SELECT workspace_id AS "workspaceId",settings FROM mcp_workspace_overrides WHERE server_id=$1',[row.id])).map(value=>({...value,settings:workspaceMcpSettings(value.settings)})),
    };
  }
  async list(owner: string) {
    return Promise.all((
      await this.db.rows(
        "SELECT * FROM mcp_servers WHERE owner_id=$1 ORDER BY created",
        [owner],
      )
    ).map((row) => this.public(row)));
  }
  async save(owner: string, body: any, id?: string) {
    const old = id ? await this.row(owner, id) : undefined;
    if(old?.extension_task_id)throw new BadRequestException('该连接由插件管理，请在插件中更改配置');
    const version = old
      ? parse(versionSchema, { version: body?.version }).version
      : 0;
    const { version: ignored, ...input } = body || {};
    const value = parse(mcpInput, {
      ...input,
      ...(old && !input.connection
        ? { connection: JSON.parse(this.config.decrypt(old.connection)) }
        : {}),
    });
    const workspace = await requireActiveWorkspace(
      this.db,
      owner,
      value.workspaceId,
    );
    if (value.target === "desktop" && workspace?.execution_target !== "desktop")
      throw new BadRequestException("请选择本机工作空间");
    if(value.target==='cloud'&&value.connection.transport==='stdio'&&workspace?.execution_target!=='cloud')throw new BadRequestException('请选择云端工作空间');
    const serverId = id || randomUUID();
    const row = await this.db.transaction(async (tx) => {
      await tx.query("SELECT id FROM users WHERE id=$1 FOR UPDATE", [owner]);
      if((await tx.query('SELECT id FROM mcp_servers WHERE owner_id=$1 AND name=$2 AND workspace_id IS NOT DISTINCT FROM $3 AND extension_task_id IS NULL AND id<>$4 LIMIT 1',[owner,value.name,value.workspaceId||null,serverId])).rows.length)throw new ConflictException('此范围内已有同名 MCP 连接，请编辑已有连接或更改名称');
      if (!old) {
        const count = (
          await tx.query(
            "SELECT count(*) AS n FROM mcp_servers WHERE owner_id=$1",
            [owner],
          )
        ).rows[0];
        if (Number(count.n) >= 30)
          throw new BadRequestException("最多配置 30 个 MCP 服务");
      }
      const values = [
        serverId,
        owner,
        value.name,
        value.target,
        value.workspaceId,
        this.config.encrypt(JSON.stringify(value.connection)),
        value.connection.transport,
        value.timeoutMs,
      ];
      const result = old
        ? await tx.query(
            "UPDATE mcp_servers SET name=$3,target=$4,workspace_id=$5,connection=$6,transport=$7,timeout_ms=$8,enabled=false,catalog='[]',capabilities='{}',checked_at=NULL,error=NULL,version=version+1,updated=now() WHERE id=$1 AND owner_id=$2 AND version=$9 RETURNING *",
            [...values, version],
          )
        : await tx.query(
            "INSERT INTO mcp_servers(id,owner_id,name,target,workspace_id,connection,transport,timeout_ms) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *",
            values,
          );
      if (!result.rows[0])
        throw new ConflictException("配置已变化，请刷新后重试");
      return result.rows[0];
    });
    await this.cancel(serverId, old || row);
    if (old) await this.oauth.clear(serverId);
    return this.public(row);
  }
  async enable(owner: string, id: string, body: unknown) {
    const value = parse(
        z
          .object({
            version: z.number().int().positive(),
            enabled: z.boolean(),
          })
          .strict(),
        body,
      ),
      row = await this.row(owner, id);
    if(row.extension_task_id)throw new BadRequestException('该连接由插件管理，请在插件中更改配置');
    if (value.enabled) {
      await requireActiveWorkspace(this.db, owner, row.workspace_id);
      if (!row.checked_at || row.error)
        throw new BadRequestException("请先测试连接并刷新工具列表");
    }
    const changed = await this.db.one(
      "UPDATE mcp_servers SET enabled=$3,version=version+1,updated=now() WHERE id=$1 AND owner_id=$2 AND version=$4 RETURNING *",
      [id, owner, value.enabled, value.version],
    );
    if (!changed) throw new ConflictException("配置已变化，请刷新后重试");
    await this.cancel(id, row);
    return this.public(changed);
  }
  async remove(owner: string, id: string, body: unknown) {
    const { version } = parse(versionSchema, body);
    const row = await this.row(owner, id);
    if(row.extension_task_id)throw new BadRequestException('该连接由插件管理，请在插件中更改配置');
    if (
      !(await this.db.one(
        "DELETE FROM mcp_servers WHERE id=$1 AND owner_id=$2 AND version=$3 RETURNING id",
        [id, owner, version],
      ))
    )
      throw new ConflictException("配置已变化，请刷新后重试");
    await this.cancel(id, row);
    return { ok: true };
  }
  async setToolExposure(owner: string, id: string, body: unknown) {
    const value = parse(z.object({ version: z.number().int().positive(), toolExposure: mcpToolExposure }).strict(), body);
    const row = await this.row(owner, id);
    if(row.extension_task_id)throw new BadRequestException('该连接由插件管理，请在插件中更改配置');
    const names = new Set(row.catalog.map((tool: any) => tool.name));
    if (Object.keys(value.toolExposure).some(name => !name.includes('*')&&!names.has(name))) throw new BadRequestException('工具目录已变化，请刷新后重新选择工具');
    const changed = await this.db.one('UPDATE mcp_servers SET tool_exposure=$4,tool_exposure_order=$5,version=version+1,updated=now() WHERE id=$1 AND owner_id=$2 AND version=$3 RETURNING *',
      [id, owner, value.version, JSON.stringify(value.toolExposure),Object.keys(value.toolExposure)]);
    if (!changed) throw new ConflictException('配置已变化，请刷新后重试');
    await this.cancel(id, row);
    return this.public(changed);
  }
  async probe(owner: string, id: string, body: unknown, signal?: AbortSignal) {
    const { version } = parse(versionSchema, body),
      row = await this.row(owner, id);
    if (row.version !== version)
      throw new ConflictException("配置已变化，请刷新后重试");
    try {
      const result = await this.invoke(
        owner,
        row,
        { action: "scan" },
        { id: randomUUID(), runId: "mcp-test", workspaceId: row.workspace_id },
        signal,
      );
      validateMcpCatalog(result.tools);
      const updated = await this.db.one(
        "UPDATE mcp_servers SET catalog=$4,capabilities=$5,checked_at=now(),error=NULL,version=version+1,updated=now() WHERE id=$1 AND owner_id=$2 AND version=$3 RETURNING *",
        [id, owner, version, JSON.stringify(result.tools), JSON.stringify(result.capabilities || {})],
      );
      if (!updated)
        throw new ConflictException("配置在连接期间变化，请重新测试");
      return this.public(updated);
    } catch (error: any) {
      if (error instanceof ConflictException) throw error;
      if (signal?.aborted) throw new BadRequestException("连接测试已取消");
      await this.db.query(
        "UPDATE mcp_servers SET error=$4,enabled=false,version=version+1 WHERE id=$1 AND owner_id=$2 AND version=$3",
        [id, owner, version, String(error.message).slice(0, 1200)],
      );
      throw new BadRequestException(error.message);
    }
  }
  async available(owner: string, workspaceId?: string | null, taskId?: string) {
    const candidates = await this.db.rows(
      "SELECT s.*,o.settings AS workspace_override FROM mcp_servers s LEFT JOIN mcp_workspace_overrides o ON o.server_id=s.id AND o.workspace_id=$2 WHERE owner_id=$1 AND (s.workspace_id IS NULL OR s.workspace_id=$2) AND (extension_task_id IS NULL OR (extension_task_id=$3 AND extension_active)) ORDER BY s.created",
      [owner, workspaceId || null,taskId||null],
    );
    const selected=new Map<string,any>();
    for(const row of candidates){const previous=selected.get(row.name),priority=(row:any)=>row.extension_task_id?2:row.workspace_id?1:0;if(!previous||priority(row)>=priority(previous))selected.set(row.name,row);}
    const rows=[...selected.values()].filter(row=>row.workspace_override?.enabled??row.enabled);
    return rows.map(row => {
      const connection=JSON.parse(this.config.decrypt(row.connection)),override=workspaceMcpSettings(row.workspace_override||{});row={...row,registered_name:row.extension_task_id?row.name:undefined,exposure:override.exposure||connection.exposure||'deferred',description:connection.description,tool_exposure:override.toolExposure||orderedMcpExposure(row),tool_exposure_order:override.toolExposure?Object.keys(override.toolExposure):row.tool_exposure_order};
      const catalog = taskId ? this.catalogs.get(this.catalogKey(owner, row, taskId)) : undefined;
      return catalog?.tools ? { ...row, catalog: catalog.tools, capabilities: catalog.capabilities } : row;
    });
  }
  async workspaceOverride(owner:string,id:string,workspaceId:string,body:unknown){
    const input=parse(z.object({version:z.number().int().positive(),settings:z.object({enabled:z.boolean().optional(),exposure:mcpExposure.optional(),toolExposure:mcpToolExposure.optional()}).strict().nullable()}).strict(),body);
    await requireActiveWorkspace(this.db,owner,workspaceId);const row=await this.row(owner,id);
    if(row.workspace_id||row.extension_task_id)throw new BadRequestException('只有个人连接可以设置工作空间覆盖');
    if(input.settings?.enabled===true&&(!row.checked_at||row.error))throw new BadRequestException('请先测试连接并刷新工具列表');
    await this.db.transaction(async tx=>{
      await tx.query('SELECT id FROM users WHERE id=$1 FOR UPDATE',[owner]);
      const changed=await tx.query('UPDATE mcp_servers SET version=version+1,updated=now() WHERE id=$1 AND owner_id=$2 AND version=$3 RETURNING id',[id,owner,input.version]);
      if(!changed.rows.length)throw new ConflictException('配置已变化，请刷新后重试');
      if(input.settings===null||!Object.keys(input.settings).length)await tx.query('DELETE FROM mcp_workspace_overrides WHERE server_id=$1 AND workspace_id=$2',[id,workspaceId]);
      else await tx.query('INSERT INTO mcp_workspace_overrides(server_id,workspace_id,settings) VALUES($1,$2,$3) ON CONFLICT(server_id,workspace_id) DO UPDATE SET settings=$3',[id,workspaceId,JSON.stringify({...input.settings,...(input.settings.toolExposure?{toolExposureOrder:Object.keys(input.settings.toolExposure)}:{})})]);
    });
    await this.cancel(id,row);return this.public(await this.row(owner,id));
  }
  private extensionChanges=new Map<string,Promise<any>>();
  async syncExtensions(task:any,registrations:any[],runId:string,signal?:AbortSignal,warning?:(message:string)=>Promise<void>,discover=true){
    const key=task.owner_id+':'+task.id,previous=this.extensionChanges.get(key)||Promise.resolve();
    const next=previous.catch(()=>{}).then(()=>{signal?.throwIfAborted();return this.syncExtensionSnapshot(task,registrations,runId,signal,warning,discover);});this.extensionChanges.set(key,next);
    try{return await next;}finally{if(this.extensionChanges.get(key)===next)this.extensionChanges.delete(key);}
  }
  private async syncExtensionSnapshot(task:any,registrations:any[],runId:string,signal?:AbortSignal,warning?:(message:string)=>Promise<void>,discover=true){
    const workspace=await requireActiveWorkspace(this.db,task.owner_id,task.workspace_id);
    const values=registrations.map(entry=>mcpRegistration(task,entry,workspace?.execution_target==='desktop'?'desktop':'cloud'));
    const names=new Set<string>();for(const value of values){const key=value.name.replaceAll('-','_');if(names.has(key)||key.startsWith('z_'))throw Error('插件 MCP 命名空间冲突：'+value.name);names.add(key);}
    const previous=await this.db.rows('SELECT * FROM mcp_servers WHERE owner_id=$1 AND extension_task_id=$2',[task.owner_id,task.id]);
    const removed=previous.filter(row=>!values.some(value=>value.id===row.id));
    const changed:any[]=[];
    // Validate the entire snapshot before replacing any current registration.
    await this.db.transaction(async tx=>{
      await tx.query('SELECT id FROM users WHERE id=$1 FOR UPDATE',[task.owner_id]);
      for(const row of removed)await tx.query('DELETE FROM mcp_servers WHERE id=$1 AND owner_id=$2',[row.id,task.owner_id]);
      for(const value of values){
        const old=previous.find(row=>row.id===value.id),serialized=JSON.stringify(value.connection);
        const same=old&&this.config.decrypt(old.connection)===serialized&&old.target===value.target&&old.timeout_ms===value.timeoutMs&&JSON.stringify(orderedMcpExposure(old))===JSON.stringify(value.toolExposure);
        if(same){await tx.query('UPDATE mcp_servers SET extension_active=true,enabled=$2 WHERE id=$1',[value.id,value.enabled]);if(!old.checked_at||old.error)changed.push({...old,enabled:value.enabled});continue;}
        const result=await tx.query(`INSERT INTO mcp_servers(id,owner_id,name,target,workspace_id,connection,transport,timeout_ms,enabled,extension_task_id,extension_path,extension_active,tool_exposure,tool_exposure_order)
          VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,true,$12,$13)
          ON CONFLICT(id) DO UPDATE SET connection=$6,target=$4,transport=$7,timeout_ms=$8,enabled=$9,extension_active=true,tool_exposure=$12,tool_exposure_order=$13,version=mcp_servers.version+1,catalog='[]',capabilities='{}',checked_at=NULL,error=NULL RETURNING *`,
          [value.id,task.owner_id,value.name,value.target,task.workspace_id||null,this.config.encrypt(serialized),value.connection.transport,value.timeoutMs,value.enabled,task.id,value.extensionPath,JSON.stringify(value.toolExposure),Object.keys(value.toolExposure)]);
        if(old)await tx.query('DELETE FROM mcp_oauth WHERE server_id=$1',[old.id]);
        changed.push(result.rows[0]);
      }
    });
    for(const row of [...removed,...changed])await this.cancel(row.id,row);
    for(const row of changed){
      if(!row.enabled||!discover)continue;signal?.throwIfAborted();
      try{const result=await this.invoke(task.owner_id,row,{action:'scan'},{id:task.id,runId,workspaceId:task.workspace_id},signal);
        await this.db.query('UPDATE mcp_servers SET catalog=$2,capabilities=$3,checked_at=now(),error=NULL WHERE id=$1 AND version=$4',[row.id,JSON.stringify(validateMcpCatalog(result.tools)),JSON.stringify(result.capabilities||{}),row.version]);
      }catch(error){signal?.throwIfAborted();const message=(error as Error).message;await this.db.query('UPDATE mcp_servers SET error=$2 WHERE id=$1 AND version=$3',[row.id,message,row.version]);await warning?.(`${row.name}：${message}`);}
    }
    return this.available(task.owner_id,task.workspace_id,task.id);
  }
  async refreshCatalogs(task: any, runId: string, signal?: AbortSignal, warning?: (message: string) => void | Promise<void>) {
    for (const row of await this.available(task.owner_id, task.workspace_id, task.id)) {
      const key = this.catalogKey(task.owner_id, row, task.id);
      if (!this.catalogs.has(key)) continue;
      try {
        const result = await this.invoke(task.owner_id, row, { action: 'catalog' }, { id: task.id, runId, workspaceId: task.workspace_id }, signal);
        if (result.connected) this.catalogs.set(key, { tools: validateMcpCatalog(result.tools), capabilities: result.capabilities || {} });
      } catch (error: any) {
        signal?.throwIfAborted();
        await warning?.(`${row.name}：工具目录刷新失败，${error.message}`);
      }
    }
    return this.available(task.owner_id, task.workspace_id, task.id);
  }
  async resource(task: any, runId: string, serverId: string, version: number, operation: McpOperation, signal?: AbortSignal) {
    if (!['resources', 'resource_templates', 'read_resource'].includes(operation.action)) throw Error('无效的 MCP 资源操作');
    const row = (await this.available(task.owner_id, task.workspace_id, task.id)).find(row => row.id === serverId);
    if (!row || !row.capabilities?.resources) throw Error('MCP 资源服务未启用或不属于当前工作空间');
    if (row.version !== version) throw Error('MCP 配置已变化，请在下一轮重新加载后继续');
    return this.invoke(task.owner_id, row, parse(mcpOperation, operation), { id: task.id, runId, workspaceId: task.workspace_id }, signal);
  }
  private async invoke(
    owner: string,
    row: any,
    operation: McpOperation,
    context: {
      id: string;
      runId: string;
      workspaceId?: string | null;
      callId?: string;
    },
    signal?: AbortSignal,
    update?: (value: any) => void,
  ) {
    if (operation.action === 'oauth') throw Error('OAuth 必须通过登录接口执行');
    await requireActiveWorkspace(this.db, owner, context.workspaceId);
    if (
      this.active.size >= 16 ||
      [...this.active.values()].filter((item) => item.owner === owner).length >=
        4
    )
      throw Error("MCP 调用较多，请稍后重试");
    const id = randomUUID(),
      controller = new AbortController();
    this.active.set(id, { owner, server: row.id, controller });
    const combined = signal
      ? AbortSignal.any([signal, controller.signal])
      : controller.signal;
    const connection: McpConnection = JSON.parse(
      this.config.decrypt(row.connection),
    );
    let accessToken: string | undefined;
    try {
      if (!['scan', 'catalog'].includes(operation.action)) {
        const key = this.catalogKey(owner, row, context.id);
        if (!this.catalogs.has(key)) this.catalogs.set(key, {});
      }
      accessToken = await this.oauth.token(row, combined);
      let container:Parameters<McpRuntime['request']>[0]['container'];
      if(row.target==='cloud'&&connection.transport==='stdio'){
        const root=taskWorkspaceRoot(this.config.dataDir,{id:context.id,owner_id:owner,workspace_id:row.workspace_id});await mkdir(root,{recursive:true});
        const cwd=posix.resolve('/work',connection.cwd||'.');if(cwd!=='/work'&&!cwd.startsWith('/work/'))throw Error('云端 MCP 启动目录必须位于所选工作空间');
        const input=join(root,'input');await mkdir(input,{recursive:true});
        container={image:process.env.SANDBOX_IMAGE||'zelos-runtime:0.1.0',mounts:[await this.workspaces.mount(root,'/work',false),await this.workspaces.mount(input,'/work/input',true)],cwd,namespace:this.namespace()};
      }
      const request = async (retry = false) =>
        row.target === "desktop"
          ? await this.devices.call(
              owner,
              {
                id: retry ? createHash('sha256').update((context.callId || id) + ':oauth-retry').digest('hex') : context.callId || id,
                taskId: context.id,
                runId: context.runId,
                workspaceId: row.workspace_id,
                tool: operation.action === 'catalog' ? 'mcp_catalog' : "mcp_request",
                // Agent calls pass the shared permission gate; probing is an
                // explicit user action from connector settings.
                authorized: true,
                // The executor's MCP client owns an idle timeout renewed by
                // progress. An absolute outer deadline would defeat renewal.
                deadline: operation.action === 'call' ? null : Date.now() + row.timeout_ms + 120000,
                args: {
                  name: row.name,
                  serverId: row.id,
                  version: row.version,
                  connection,
                  operation,
                  timeoutMs: row.timeout_ms,
                  accessToken,
                },
              },
              combined,
              update,
            )
          : await this.runtime.request(
              {
                connection,
                operation,
                stateDir: join(this.config.dataDir, "runtime", owner),
                cloud: true,
                container,
                timeoutMs: row.timeout_ms,
                accessToken,
                sessionKey:
                  operation.action !== "scan"
                    ? this.catalogKey(owner, row, context.id)
                    : undefined,
              },
              combined,
              update,
            );
      let result;
      try { result = await request(); }
      catch (error: any) {
        if (error.code !== 'MCP_AUTH_REQUIRED') throw error;
        if (!accessToken || error.authChallenge?.insufficientScope) { await this.oauth.requireLogin(row, error.authChallenge); throw error; }
        accessToken = await this.oauth.token(row, combined, accessToken);
        try { result = await request(true); }
        catch (retryError: any) { if (retryError.code === 'MCP_AUTH_REQUIRED') await this.oauth.requireLogin(row, retryError.authChallenge); throw retryError; }
      }
      combined.throwIfAborted();
      const current = await this.row(owner, row.id);
      if (current.version !== row.version)
        throw Object.assign(Error(operation.action === 'call' ? "MCP 配置已变化，原调用的执行结果需核对" : 'MCP 配置已变化，请重新读取资源'), {
          code: operation.action === 'call' ? "EXECUTION_UNCERTAIN" : 'MCP_ERROR',
        });
      return redactMcp(result, connection, [accessToken || '']);
    } catch (error: any) {
      throw Object.assign(
        Error(redactMcp(String(error.message || error), connection, [accessToken || ''])),
        { code: error.code },
      );
    } finally {
      this.active.delete(id);
    }
  }
  tools(task: any, runId: string, halt?: (reason: string) => void, versions?: ReadonlyMap<string, number>) {
    return [
      defineTool({
        name: "mcp_list",
        label: "发现 MCP 工具",
        description:
          "列出当前工作空间已启用的 MCP 服务及工具摘要。query 可筛选；更多工具用 offset 翻页。工具参数需用 mcp_describe 查看。",
        parameters: Type.Object({
          query: Type.Optional(Type.String({ maxLength: 200 })),
          offset: Type.Optional(Type.Integer({ minimum: 0 })),
          limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 50 })),
        }),
        execute: async (_id, args) => {
          const servers = await this.available(
            task.owner_id,
            task.workspace_id,
            task.id,
          );
          const list = servers
            .flatMap((row) =>
              row.catalog.filter((tool: any) => toolExposure(row,tool.name) !== 'hidden').map((tool: any) => ({
                serverId: row.id,
                server: row.name,
                target: row.target,
                name: tool.name,
                description: (tool.description || "").slice(0, 500),
              })),
            )
            .filter(
              (tool) =>
                !args.query ||
                `${tool.server} ${tool.name} ${tool.description}`
                  .toLowerCase()
                  .includes(args.query.toLowerCase()),
            );
          const offset = args.offset || 0,
            limit = args.limit || 20;
          return text({
            tools: list.slice(offset, offset + limit),
            total: list.length,
            nextOffset: offset + limit < list.length ? offset + limit : null,
          });
        },
      }),
      defineTool({
        name: "mcp_describe",
        label: "查看 MCP 参数",
        description:
          "查看 MCP 工具真实的 JSON Schema，再按此填写 mcp_call 的 args。",
        parameters: Type.Object({
          serverId: Type.String(),
          tool: Type.String(),
        }),
        execute: async (_id, args) => {
          const servers = await this.available(
              task.owner_id,
              task.workspace_id,
              task.id,
            ),
            row = servers.find((row) => row.id === args.serverId);
          const tool = row?.catalog.find(
            (tool: any) => tool.name === args.tool,
          );
          if (!tool || toolExposure(row,args.tool) === 'hidden')
            throw Error("MCP 服务未启用、工具不存在或不属于当前工作空间");
          return text({
            serverId: row.id,
            server: row.name,
            target: row.target,
            ...tool,
          });
        },
      }),
      defineTool({
        name: "mcp_call",
        label: "调用 MCP 工具",
        description:
          "调用已启用 MCP 服务中的工具。先 list/describe 确认真实名称和参数；可能修改外部数据，默认权限需要用户确认。出现执行结果不确定时先核对，不要自动重试。",
        executionMode: "sequential",
        parameters: Type.Object({
          serverId: Type.String(),
          tool: Type.String(),
          args: Type.Record(Type.String(), Type.Unknown()),
          definitionKey: Type.Optional(Type.String()),
        }),
        execute: async (id, args, signal, update) => {
          const servers = await this.available(
              task.owner_id,
              task.workspace_id,
              task.id,
            ),
            row = servers.find((row) => row.id === args.serverId);
          const tool = row?.catalog.find(
            (tool: any) => tool.name === args.tool,
          );
          if (!tool || toolExposure(row,args.tool) === 'hidden')
            throw Error("MCP 服务未启用、工具不存在或不属于当前工作空间");
          if (Buffer.byteLength(JSON.stringify(args.args)) > 128 * 1024)
            throw Error("MCP 参数超过 128 KiB，请缩小请求范围");
          if (versions && versions.get(row.id) !== row.version)
            throw Error('MCP 配置已变化，请在下一轮重新加载工具后继续');
          if (args.definitionKey && args.definitionKey !== mcpDefinitionKey(row.version, tool))
            throw Error('MCP 工具定义已变化，请使用更新后的工具重新调用');
          if (tool.inputSchema?.$async) throw Error("不支持异步 JSON Schema");
          const validator = String(tool.inputSchema?.$schema || "").includes(
            "2020-12",
          )
            ? new Ajv2020({ strict: false, validateFormats: false })
            : new Ajv({ strict: false, validateFormats: false });
          if (
            !validator.validate(
              tool.inputSchema || { type: "object" },
              args.args,
            )
          )
            throw Error("MCP 参数不符合工具 schema：" + validator.errorsText());
          let result;
          try {
            result = await this.invoke(
              task.owner_id,
              row,
              parse(mcpOperation, {
                action: "call",
                tool: args.tool,
                args: args.args,
                toolDigest: mcpToolDigest(tool),
              }),
              {
                id: task.id,
                runId,
                workspaceId: task.workspace_id,
                callId: createHash("sha256")
                  .update(`${task.id}:${runId}:${id}`)
                  .digest("hex"),
              },
              signal,
              update,
            );
          } catch (error: any) {
            if (error.code === "EXECUTION_UNCERTAIN") halt?.(error.message);
            throw error;
          }
          // A received MCP domain error is still a complete CallToolResult.
          // Transport/uncertain execution errors above remain exceptions.
          return result;
        },
      }),
    ];
  }
}

@Controller("api/mcp")
export class McpController {
  constructor(@Inject(McpService) private mcp: McpService) {}
  @Get() list(@Req() req: Request) {
    return this.mcp.list(req.user.id);
  }
  @Get(':id/oauth') loginStatus(@Req() req: Request, @Param('id') id: string) { return this.mcp.loginStatus(req.user.id, id); }
  @Post(':id/oauth/login') async login(@Req() req: Request, @Res({ passthrough: true }) reply: FastifyReply, @Param('id') id: string, @Body() body: unknown) {
    const origin = new URL(req.headers.origin || `${req.protocol}://${req.headers.host}`);
    if ((origin.protocol !== 'https:' && !(origin.protocol === 'http:' && /^(localhost|127\.\d+\.\d+\.\d+|\[::1\])$/.test(origin.hostname))) || origin.username || origin.password)
      throw new BadRequestException('OAuth 登录需要 HTTPS 或本机访问地址');
    const controller = new AbortController();
    const abort = () => { if (!reply.raw.writableFinished) controller.abort(); };
    reply.raw.once('close', abort);
    try { return await this.mcp.login(req.user.id, id, body, `${origin.origin}/api/mcp/oauth/callback`, controller.signal); }
    finally { reply.raw.off('close', abort); }
  }
  @Delete(':id/oauth') logout(@Req() req: Request, @Param('id') id: string) { return this.mcp.logout(req.user.id, id); }
  @Public()
  @Get(['oauth/callback', 'oauth/callback/:server']) async callback(@Query() query: unknown, @Res() reply: FastifyReply, @Param('server') server?: string) {
    let ok = true;
    try { await this.mcp.completeLogin(query, server); } catch { ok = false; }
    return reply.code(ok ? 200 : 400).header('Content-Type', 'text/html; charset=utf-8')
      .header('Cache-Control', 'no-store').header('Referrer-Policy', 'no-referrer')
      .header('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'")
      .send(`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Zelos 登录</title><style>body{font:16px system-ui;margin:0;min-height:100vh;display:grid;place-items:center;background:#fafafa;color:#202020}main{max-width:400px;margin:24px}h1{font-size:24px}p{line-height:1.8;color:#666}</style><main><h1>${ok ? '登录成功' : '登录未完成'}</h1><p>${ok ? '已连接到 Zelos。你可以关闭此页面，返回应用继续。' : '授权可能已取消、过期或失效。请返回 Zelos 的 MCP 设置重新登录。'}</p></main></html>`);
  }
  @Post() create(@Req() req: Request, @Body() body: unknown) {
    return this.mcp.save(req.user.id, body);
  }
  @Patch(":id") save(
    @Req() req: Request,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    return this.mcp.save(req.user.id, body, id);
  }
  @Patch(":id/enabled") enable(
    @Req() req: Request,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    return this.mcp.enable(req.user.id, id, body);
  }
  @Patch(':id/tools') toolExposure(@Req() req: Request, @Param('id') id: string, @Body() body: unknown) {
    return this.mcp.setToolExposure(req.user.id, id, body);
  }
  @Patch(':id/workspaces/:workspace') workspaceOverride(@Req() req:Request,@Param('id') id:string,@Param('workspace') workspace:string,@Body() body:unknown){return this.mcp.workspaceOverride(req.user.id,id,workspace,body);}
  @Delete(":id") remove(
    @Req() req: Request,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    return this.mcp.remove(req.user.id, id, body);
  }
  @Post(":id/probe") async probe(
    @Req() req: Request,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    const controller = new AbortController();
    const abort = () => {
      if (!reply.raw.writableFinished) controller.abort();
    };
    reply.raw.once("close", abort);
    try {
      return await this.mcp.probe(req.user.id, id, body, controller.signal);
    } finally {
      reply.raw.removeListener("close", abort);
    }
  }
}
