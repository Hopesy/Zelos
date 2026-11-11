import { storage } from './storage.js';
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
import {mkdir} from './guarded-fs.mjs';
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
import { DeviceExecution, digest } from "./device-execution.js";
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
import {orderedMcpExposure,toolExposure} from './mcp-exposure.js';
import {mcpRegistration} from './mcp-registration.js';
import { documentConnectors, documentConnection } from './document-mcp.js';
import { documentMcpCommand } from './document-mcp-command.mjs';
import { coreImage } from './image-profile.js';
import { saveDocumentImages } from './document-mcp-images.js';
import { workspacePath } from './workspace.js';
import { ServiceResources, mcpAuthorizationIdentity } from './service-resources.js';
import { contentDigest as requestHash } from './content-digest.js';
import {reserveOwnedDirectoriesWrite} from './storage-owned-write.mjs';
import {writeImmutableStorageFile} from './storage-writes.mjs';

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
  private desktopSessions=new Map<string,Map<string,any>>();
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
    @Inject(ServiceResources) private serviceResources:ServiceResources,
  ) { this.oauth = new McpOAuth(db, config, (row, operation, signal) => this.authRequest(row, operation, signal)); }
  private namespace(){return createHash('sha256').update(this.config.dataDir).digest('hex').slice(0,20);}
  async onApplicationBootstrap() {
    if (process.env.NODE_ENV === 'cli') return;
    await this.db.query('UPDATE mcp_servers SET extension_active=false WHERE extension_task_id IS NOT NULL');
    await this.migrateAccountConnections();
    await this.oauth.recover();
    await this.recoverContainers();
  }
  async recoverContainers(){
    try{const {stdout}=await promisify(execFile)('docker',['ps','-aq','--filter','label=zelos.mcp='+this.namespace()],{windowsHide:true,timeout:3000});const ids=stdout.trim().split(/\s+/).filter(id=>/^[a-f0-9]{12,64}$/.test(id));if(ids.length)await promisify(execFile)('docker',['rm','-f',...ids],{windowsHide:true,timeout:10000});}catch{}
  }
  private async migrateAccountConnections() {
    const owners=await this.db.rows('SELECT DISTINCT owner_id FROM mcp_servers WHERE extension_task_id IS NULL AND account_migrated=false');
    for(const {owner_id:owner} of owners) await this.db.transaction(async tx=>{
      await tx.query('SELECT id FROM users WHERE id=$1 FOR UPDATE',[owner]);
      const rows=(await tx.query('SELECT * FROM mcp_servers WHERE owner_id=$1 AND extension_task_id IS NULL ORDER BY (workspace_id IS NULL) DESC,created',[owner])).rows;
      const names=new Set<string>();
      for(const row of rows){
        let name=row.name;
        if(names.has(name))name=`${name.slice(0,42)} · ${row.id.slice(0,8)}`;
        names.add(name);
        if(row.account_migrated)continue;
        const overrides=(await tx.query('SELECT workspace_id,settings FROM mcp_workspace_overrides WHERE server_id=$1',[row.id])).rows;
        let rules={...orderedMcpExposure(row)};
        // Preserve explicit hidden tools when collapsing old overrides. Never
        // enable a connection which was disabled in one of its old scopes.
        for(const item of overrides)for(const [key,value]of Object.entries(item.settings?.toolExposure||{}))if(value==='hidden')rules[key]='hidden';
        const connection=JSON.parse(this.config.decrypt(row.connection));
        if(overrides.some(item=>item.settings?.exposure==='hidden'))connection.exposure='hidden';
        // Exact rules precede patterns in Pi. Apply every hidden pattern to
        // exact rules, and order hidden patterns before broader allow rules.
        const hidden=Object.fromEntries(Object.entries(rules).filter(([,value])=>value==='hidden'));
        for(const key of Object.keys(rules))if(!key.includes('*')&&(connection.exposure==='hidden'||toolExposure({tool_exposure:hidden},key)==='hidden'))rules[key]='hidden';
        if(connection.exposure==='hidden')for(const key of Object.keys(rules))rules[key]='hidden';
        rules={...hidden,...rules};
        await tx.query(`UPDATE mcp_servers SET name=$2,account_migrated=true,legacy_scope=$3,enabled=$4,
          tool_exposure=$5,connection=$6,tool_exposure_order=$7,workspace_id=$8 WHERE id=$1`,[row.id,name,JSON.stringify({name:row.name,workspaceId:row.workspace_id,overrides}),row.enabled&&!overrides.some(item=>item.settings?.enabled===false),JSON.stringify(rules),this.config.encrypt(JSON.stringify(connection)),Object.keys(rules),row.transport==='stdio'?row.workspace_id:null]);
      }
    });
  }
  /** A folder is an optional runtime dependency, never an installation scope. */
  private async runtimeTarget(owner:string,row:any,workspaceId?:string|null) {
    const bound=row.transport==='stdio'&&row.workspace_id?await requireActiveWorkspace(this.db,owner,row.workspace_id):undefined;
    const current=workspaceId?await requireActiveWorkspace(this.db,owner,workspaceId):undefined;
    const target=row.target==='auto'?(row.transport==='http'?'cloud':bound?.execution_target||current?.execution_target||'cloud'):row.target;
    const directory=row.transport==='stdio'?(bound||(current?.execution_target===target?current:undefined)):undefined;
    return {...row,target,workspace_id:directory?.id||null};
  }
  private deviceScope(owner:string,row:any){return row.workspace_id?{workspaceId:row.workspace_id}:{workspaceId:`mcp-account:${digest(owner)}`,accountScope:owner};}
  private async authRequest(row: any, operation: Extract<McpOperation, { action: 'oauth' }>, signal?: AbortSignal) {
    row=await this.runtimeTarget(row.owner_id,row);
    const controller = new AbortController(), id = randomUUID();
    const combined = AbortSignal.any([controller.signal, ...(signal ? [signal] : [])]);
    this.active.set(id, { owner: row.owner_id, server: row.id, controller });
    const connection = JSON.parse(this.config.decrypt(row.connection));
    try {
      return row.target === 'desktop'
        ? await this.devices.call(row.owner_id, { id, taskId: row.id, runId: 'mcp-auth', ...this.deviceScope(row.owner_id,row),
            tool: 'mcp_auth', authorized: true, deadline: Date.now() + row.timeout_ms + 15000,
            args: { name: row.name, serverId: row.id, version: row.version, connection, operation, timeoutMs: row.timeout_ms } }, combined)
        : await this.runtime.request({ connection, operation, cloud: true, stateDir: storage.userPath(this.config.dataDir,row.owner_id,'runtime'), timeoutMs: row.timeout_ms }, combined);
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
    try { await this.connect(row.owner_id, row.id, { version: row.version }); } catch { /* visible in settings */ }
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
    const desktopTargets=new Map<string,any>();
    for(const sessions of this.desktopSessions.values())for(const [key,target]of sessions)if(target.id===id){desktopTargets.set(target.workspace_id||'account',target);sessions.delete(key);}
    if(row?.target==='desktop')desktopTargets.set(row.workspace_id||'account',row);
    for(const target of desktopTargets.values())
      await this.devices
        .call(target.owner_id, {
          id: randomUUID(),
          taskId: target.id,
          runId: "mcp-config",
          ...this.deviceScope(target.owner_id,target), authorized:true,
          tool: "mcp_close",
          args: { serverId: id },
          deadline: Date.now() + 5000,
        })
        .catch(() => {});
  }
  async finish(task: any) {
    const sessions=this.desktopSessions.get(task.id);this.desktopSessions.delete(task.id);
    for(const row of sessions?.values()||[])await this.devices.call(task.owner_id,{id:randomUUID(),taskId:task.id,runId:'mcp-close',...this.deviceScope(task.owner_id,row),authorized:true,tool:'mcp_close',args:{serverId:row.id,taskOnly:true},deadline:Date.now()+5000}).catch(()=>{});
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
      configSource:row.extension_path?.startsWith('<workspace-mcp:')?row.extension_path.slice(15,-1):undefined,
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

    };
  }
  private defaults = new Map<string, Promise<void>>();
  private async ensureDefaults(owner: string) {
    if (process.env.NODE_ENV === 'cli') {
      // Older CLI sessions included desktop document connectors. Retire only
      // those host-owned entries; caller-configured MCP servers remain intact.
      const previous = await this.db.rows('SELECT id,connection FROM mcp_servers WHERE owner_id=$1 AND enabled=true AND extension_task_id IS NULL', [owner]);
      for (const row of previous) {
        const connection = JSON.parse(this.config.decrypt(row.connection));
        if (connection.command === documentMcpCommand) await this.db.query('UPDATE mcp_servers SET enabled=false WHERE id=$1', [row.id]);
      }
      return;
    }
    // Core deployments keep account/project MCP configuration intact.
    // Built-in document connectors are installed only by the full distribution.
    if (coreImage()) return;
    let pending = this.defaults.get(owner);
    if (!pending) {
      pending = this.db.transaction(async tx => {
        const user = (await tx.query('SELECT settings FROM users WHERE id=$1 FOR UPDATE', [owner])).rows[0];
        if (!user || user.settings?.documentConnectors === 3) return;
        const installed = (await tx.query('SELECT id,connection FROM mcp_servers WHERE owner_id=$1 AND extension_task_id IS NULL', [owner])).rows;
        for (const item of documentConnectors) {
          const prior = installed.find(row => {
            const connection = JSON.parse(this.config.decrypt(row.connection));
            return connection.command === documentMcpCommand && connection.args?.[0] === item.kind;
          });
          if (prior) {
            const connection = JSON.parse(this.config.decrypt(prior.connection));
            await tx.query("UPDATE mcp_servers SET connection=$2,catalog='[]',capabilities='{}',version=version+1,checked_at=NULL,error=NULL WHERE id=$1",
              [prior.id,this.config.encrypt(JSON.stringify({...connection,description:item.description}))]);
            continue;
          }
          const exists = (await tx.query('SELECT id FROM mcp_servers WHERE owner_id=$1 AND name=$2 AND extension_task_id IS NULL', [owner, item.name])).rows.length;
          if (exists) continue;
          await tx.query(`INSERT INTO mcp_servers(id,owner_id,name,target,connection,transport,timeout_ms,enabled,account_migrated)
            VALUES($1,$2,$3,'auto',$4,'stdio',60000,true,true)`,
            [randomUUID(), owner, item.name, this.config.encrypt(JSON.stringify(documentConnection(item)))]);
        }
        await tx.query("UPDATE users SET settings=jsonb_set(COALESCE(settings,'{}'::jsonb),'{documentConnectors}','3'::jsonb) WHERE id=$1", [owner]);
      });
      this.defaults.set(owner, pending);
      // Coalesce concurrent first reads without retaining every account forever.
      void pending.finally(() => this.defaults.delete(owner)).catch(() => {});
    }
    await pending;
  }
  async list(owner: string) {
    await this.ensureDefaults(owner);
    return Promise.all((
      await this.db.rows(
        "SELECT * FROM mcp_servers WHERE owner_id=$1 AND (extension_task_id IS NULL OR extension_active) ORDER BY created",
        [owner],
      )
    ).map((row) => this.public(row)));
  }
  async save(owner: string, body: any, id?: string) {
    const old = id ? await this.row(owner, id) : undefined;
    if(old?.extension_task_id)throw new BadRequestException('该连接由资源管理，请在源配置文件或插件中更改配置');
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
      value.connection.transport==='stdio'?value.workspaceId:null,
    );
    if (workspace && value.target === "desktop" && workspace.execution_target !== "desktop")
      throw new BadRequestException("请选择本机工作空间");
    if(workspace&&value.target==='cloud'&&value.connection.transport==='stdio'&&workspace.execution_target!=='cloud')throw new BadRequestException('请选择云端工作空间');
    const serverId = id || randomUUID();
    const row = await this.db.transaction(async (tx) => {
      await tx.query("SELECT id FROM users WHERE id=$1 FOR UPDATE", [owner]);
      if((await tx.query('SELECT id FROM mcp_servers WHERE owner_id=$1 AND name=$2 AND extension_task_id IS NULL AND id<>$3 LIMIT 1',[owner,value.name,serverId])).rows.length)throw new ConflictException('已有同名连接器，请编辑已有连接或更改名称');
      if (!old) {
        const count = (
          await tx.query(
            "SELECT count(*) AS n FROM mcp_servers WHERE owner_id=$1 AND extension_task_id IS NULL",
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
        value.connection.transport==='stdio'?value.workspaceId:null,
        this.config.encrypt(JSON.stringify(value.connection)),
        value.connection.transport,
        value.timeoutMs,
      ];
      const result = old
        ? await tx.query(
            "UPDATE mcp_servers SET name=$3,target=$4,workspace_id=$5,connection=$6,transport=$7,timeout_ms=$8,account_migrated=true,enabled=false,catalog='[]',capabilities='{}',checked_at=NULL,error=NULL,version=version+1,updated=now() WHERE id=$1 AND owner_id=$2 AND version=$9 RETURNING *",
            [...values, version],
          )
        : await tx.query(
            "INSERT INTO mcp_servers(id,owner_id,name,target,workspace_id,connection,transport,timeout_ms,account_migrated) VALUES($1,$2,$3,$4,$5,$6,$7,$8,true) RETURNING *",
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
  async connect(owner:string,id:string,body:unknown,signal?:AbortSignal){
    const checked=await this.probe(owner,id,body,signal);
    return this.enable(owner,id,{version:checked.version,enabled:true});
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
    if(row.extension_task_id)throw new BadRequestException('该连接由资源管理，请在源配置文件或插件中更改配置');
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
    if(row.extension_task_id)throw new BadRequestException('该连接由资源管理，请在源配置文件或插件中更改配置');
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
    if(row.extension_task_id)throw new BadRequestException('该连接由资源管理，请在源配置文件或插件中更改配置');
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
    const bound=taskId?await this.serviceResources.task(owner,taskId):undefined;
    if(bound){
      await this.serviceResources.assertAuthorized(owner,taskId!);
      return bound.mcp.map(server=>{
        const catalog=this.catalogs.get(this.catalogKey(owner,server,taskId!));
        return {...server,serviceBound:true,connection:this.config.encrypt(JSON.stringify(server.connection)),
          serviceCatalogDigest:requestHash(server.catalog),
          exposure:server.connection.exposure||'deferred',description:server.connection.description,
          ...(catalog?.tools?{catalog:catalog.tools,capabilities:catalog.capabilities}:{})};
      });
    }
    await this.ensureDefaults(owner);
    const current=workspaceId?await this.db.one('SELECT execution_target FROM workspace_catalog WHERE id=$1 AND owner_id=$2',[workspaceId,owner]):undefined;
    const candidates = await this.db.rows(
      "SELECT m.*,w.execution_target AS directory_target FROM mcp_servers m LEFT JOIN workspace_catalog w ON w.id=m.workspace_id AND w.owner_id=m.owner_id WHERE m.owner_id=$1 AND (m.extension_task_id IS NULL OR (m.extension_task_id=$2 AND m.extension_active)) ORDER BY m.created",
      [owner,taskId||null],
    );
    const selected=new Map<string,any>();
    const priority=(row:any)=>row.extension_path?.startsWith('<workspace-mcp:')?2:row.extension_task_id?1:0;
    for(const row of candidates){const key=row.name.replaceAll('-','_'),previous=selected.get(key);if(!previous||priority(row)>priority(previous))selected.set(key,row);}
    const rows=[...selected.values()].filter(row=>row.enabled);
    return rows.map(row => {
      const connection=JSON.parse(this.config.decrypt(row.connection));row={...row,target:row.target==='auto'?(row.transport==='http'?'cloud':row.directory_target||current?.execution_target||'cloud'):row.target,registered_name:row.extension_task_id?row.name:undefined,exposure:connection.exposure||'deferred',description:connection.description,tool_exposure:orderedMcpExposure(row)};
      const catalog = taskId ? this.catalogs.get(this.catalogKey(owner, row, taskId)) : undefined;
      return catalog?.tools ? { ...row, catalog: catalog.tools, capabilities: catalog.capabilities } : row;
    }).filter(row => !coreImage() || row.target !== 'cloud' || JSON.parse(this.config.decrypt(row.connection)).command !== documentMcpCommand);
  }
  async workspaceOverride(_owner:string,_id:string,_workspaceId:string,_body:unknown){
    throw new BadRequestException('连接器已按账号统一管理，请在插件中修改连接器');
  }
  /** Scene selection supplies connection identities; schemas come from tools/list.
   * Called inside the same permission gate as workspace MCP discovery. */
  async sceneServers(task:any) {
    if (!task.scene_context?.connectors?.length || task.permission_mode === 'plan') return [];
    const selected = new Set(task.scene_context.connectors);
    const excluded = new Set(task.scene_context.excludedResources || []);
    return (await this.available(task.owner_id,task.workspace_id,task.id))
      .filter(row=>!row.serviceBound&&!row.extension_task_id&&selected.has(row.name)&&!excluded.has(row.name));
  }
  async prepareScene(task:any,approved:ReadonlyArray<{id:string;version:number}>,runId:string,signal?:AbortSignal) {
    for (const row of await this.sceneServers(task)) {
      const expected = approved.find(item=>item.id===row.id);
      if (!expected) continue;
      if (expected.version!==row.version) throw Error('MCP 配置已变化，请重新连接场景资源：'+row.name);
      signal?.throwIfAborted();
      const result = await this.invoke(task.owner_id,row,{action:'scan'},{id:task.id,runId,workspaceId:task.workspace_id},signal);
      const tools = validateMcpCatalog(result.tools), capabilities = result.capabilities || {};
      this.catalogs.set(this.catalogKey(task.owner_id,row,task.id),{tools,capabilities});
      await this.db.query('UPDATE mcp_servers SET catalog=$2,capabilities=$3,checked_at=now(),error=NULL WHERE id=$1 AND version=$4',
        [row.id,JSON.stringify(tools),JSON.stringify(capabilities),row.version]);
    }
  }
  async prepareBound(task:any,runId:string,signal?:AbortSignal){
    for(const row of await this.available(task.owner_id,task.workspace_id,task.id)){
      signal?.throwIfAborted();
      const result=await this.invoke(task.owner_id,row,{action:'scan'},{id:task.id,runId,workspaceId:task.workspace_id},signal);
      const tools=validateMcpCatalog(result.tools);
      if(requestHash(tools)!==requestHash(row.catalog))throw Error('MCP 工具目录已变化，请核对后发布新资源配置：'+row.name);
      this.catalogs.set(this.catalogKey(task.owner_id,row,task.id),{tools,capabilities:result.capabilities||{}});
    }
  }
  private extensionChanges=new Map<string,Promise<any>>();

  async syncExtensions(task:any,registrations:any[],runId:string,signal?:AbortSignal,warning?:(message:string)=>Promise<void>,discover=true,source:'plugin'|'file'='plugin'){
    const key=task.owner_id+':'+task.id,previous=this.extensionChanges.get(key)||Promise.resolve();
    const next=previous.catch(()=>{}).then(()=>{signal?.throwIfAborted();return this.syncExtensionSnapshot(task,registrations,runId,signal,warning,discover,source);});this.extensionChanges.set(key,next);
    try{return await next;}finally{if(this.extensionChanges.get(key)===next)this.extensionChanges.delete(key);}
  }
  private async syncExtensionSnapshot(task:any,registrations:any[],runId:string,signal?:AbortSignal,warning?:(message:string)=>Promise<void>,discover=true,source:'plugin'|'file'='plugin'){
    const workspace=await requireActiveWorkspace(this.db,task.owner_id,task.workspace_id);
    const values=registrations.map(entry=>mcpRegistration(task,entry,workspace?.execution_target==='desktop'?'desktop':'cloud'));
    const names=new Set<string>();for(const value of values){const key=value.name.replaceAll('-','_');if(names.has(key)||key.startsWith('z_'))throw Error('插件 MCP 命名空间冲突：'+value.name);names.add(key);}
    const previous=(await this.db.rows('SELECT * FROM mcp_servers WHERE owner_id=$1 AND extension_task_id=$2',[task.owner_id,task.id])).filter(row=>row.extension_path?.startsWith('<workspace-mcp:')===(source==='file'));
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
  async refreshCatalogs(task: any, runId: string, signal?: AbortSignal, report?: (status: {serverId: string; serverName: string; message?: string}) => void | Promise<void>) {
    for (const row of await this.available(task.owner_id, task.workspace_id, task.id)) {
      const key = this.catalogKey(task.owner_id, row, task.id);
      if (!this.catalogs.has(key)) continue;
      try {
        const result = await this.invoke(task.owner_id, row, { action: 'catalog' }, { id: task.id, runId, workspaceId: task.workspace_id }, signal);
        if (result.connected) {
          if(row.serviceBound&&requestHash(validateMcpCatalog(result.tools))!==row.serviceCatalogDigest)throw Error('MCP 工具目录已变化，请核对后发布新资源配置');
          this.catalogs.set(key, { tools: validateMcpCatalog(result.tools), capabilities: result.capabilities || {} });
          await report?.({serverId:row.id,serverName:row.name});
        }
      } catch (error: any) {
        signal?.throwIfAborted();
        await report?.({serverId:row.id,serverName:row.name,message:`${row.name}：工具目录刷新失败，${error.message}`});
      }
    }
    return this.available(task.owner_id, task.workspace_id, task.id);
  }
  async resource(task: any, runId: string, serverId: string, version: number, operation: McpOperation, signal?: AbortSignal) {
    if (!['resources', 'resource_templates', 'read_resource'].includes(operation.action)) throw Error('无效的 MCP 资源操作');
    const row = (await this.available(task.owner_id, task.workspace_id, task.id)).find(row => row.id === serverId);
    if (!row || !row.capabilities?.resources) throw Error('连接器未启用或不属于当前账号');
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
    if(row.serviceBound)await this.serviceResources.assertAuthorized(owner,context.id);
    row=await this.runtimeTarget(owner,row,context.workspaceId);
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
      // OAuth CAS uses the live encrypted connection identity. The task retains
      // its frozen transport; a refreshed grant is shared only for the same AS/resource.
      const oauthRow=row.serviceBound&&row.serviceOAuth?await this.row(owner,row.id):row;
      if(row.serviceBound&&row.serviceOAuth&&mcpAuthorizationIdentity(JSON.parse(this.config.decrypt(oauthRow.connection)))!==mcpAuthorizationIdentity(connection))throw Error('MCP 授权配置已变化，请核对资源配置');
      if (!['scan', 'catalog'].includes(operation.action)) {
        const key = this.catalogKey(owner, row, context.id);
        if (!this.catalogs.has(key)) this.catalogs.set(key, {});
      }
      accessToken = row.serviceBound&&!row.serviceOAuth?undefined:await this.oauth.token(oauthRow, combined);
      if(row.target==='desktop'&&operation.action!=='scan'){
        let sessions=this.desktopSessions.get(context.id);if(!sessions)this.desktopSessions.set(context.id,sessions=new Map());
        sessions.set(row.id+':'+(row.workspace_id||'account'),row);
      }
      let container:Parameters<McpRuntime['request']>[0]['container'];
      if(row.target==='cloud'&&connection.transport==='stdio'){
        const taskBound = connection.command === documentMcpCommand || row.serviceBound;
        const scope=await this.db.one('SELECT parent_task_id,subtask_spec,workspace_id FROM tasks WHERE id=$1 AND owner_id=$2',[context.id,owner]);
        if(scope?.subtask_spec?.workspace==='isolated' && row.workspace_id!==scope.workspace_id)throw Error('独立子任务不能使用其他目录的连接器');
        const root=row.workspace_id||taskBound?taskWorkspaceRoot(this.config.dataDir,{...scope,id:context.id,owner_id:owner,workspace_id:row.workspace_id}):storage.userPath(this.config.dataDir,owner,'connectors',row.id);await mkdir(root,{recursive:true});
        const cwd=posix.resolve('/work',connection.cwd||'.');if(cwd!=='/work'&&!cwd.startsWith('/work/'))throw Error('云端 MCP 启动目录必须位于所选工作空间');
        const input=join(root,'input');await mkdir(input,{recursive:true});
        container={image:process.env.SANDBOX_IMAGE||'zelos-app:0.1.0',mounts:[await this.workspaces.mount(root,'/work',false),await this.workspaces.mount(input,'/work/input',true)],cwd,namespace:this.namespace()};
      }
      const request = async (retry = false) =>
        row.target === "desktop"
          ? await this.devices.call(
              owner,
              {
                id: retry ? createHash('sha256').update((context.callId || id) + ':oauth-retry').digest('hex') : context.callId || id,
                taskId: context.id,
                runId: context.runId,
                ...this.deviceScope(owner,row),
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
                stateDir: storage.userPath(this.config.dataDir,owner,'runtime'),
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
        if(row.serviceBound&&!row.serviceOAuth)throw error;
        if (!accessToken || error.authChallenge?.insufficientScope) { await this.oauth.requireLogin(oauthRow, error.authChallenge); throw error; }
        accessToken = await this.oauth.token(oauthRow, combined, accessToken);
        try { result = await request(true); }
        catch (retryError: any) { if (retryError.code === 'MCP_AUTH_REQUIRED') await this.oauth.requireLogin(oauthRow, retryError.authChallenge); throw retryError; }
      }
      try{
        combined.throwIfAborted();
        const current = await this.row(owner, row.id);
        if(row.serviceBound)await this.serviceResources.assertAuthorized(owner,context.id);
        if (!row.serviceBound && current.version !== row.version)throw Error('MCP 配置已变化，请核对原调用的执行结果');
      }catch(error){
        // The server may already have applied tools/call. Revocation after its
        // response must retain an unresolved receipt rather than a retryable failure.
        throw Object.assign(error as Error,{code:operation.action==='call'?'EXECUTION_UNCERTAIN':'MCP_ERROR'});
      }
      if (row.target === 'cloud' && connection.transport === 'stdio' && connection.command === documentMcpCommand && operation.action === 'call') {
        const scope=await this.db.one('SELECT parent_task_id,subtask_spec,workspace_id FROM tasks WHERE id=$1 AND owner_id=$2',[context.id,owner]);
        const root = taskWorkspaceRoot(this.config.dataDir, { ...scope,id: context.id, owner_id: owner, workspace_id: row.workspace_id });
        result=await saveDocumentImages(result,context.callId||id,relative=>workspacePath(root,relative),{signal:combined,
          publish:(target,bytes)=>writeImmutableStorageFile(root,target,bytes,{signal:combined,admit:()=>reserveOwnedDirectoriesWrite(this.config.dataDir,
            {ownerId:owner,workspaceId:row.workspace_id||scope?.workspace_id||context.id,taskId:context.id},
            {targetRoot:root,accountPaths:[storage.account(this.config.dataDir,owner)],workspacePaths:[root],taskPaths:[root],bytes:bytes.length,files:1,signal:combined})})});
      }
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
  @Post([":id/probe", ":id/connect"]) async probe(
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
      return await this.mcp[req.url.split('?')[0]!.endsWith('/connect')?'connect':'probe'](req.user.id, id, body, controller.signal);
    } finally {
      reply.raw.removeListener("close", abort);
    }
  }
}
