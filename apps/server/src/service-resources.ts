import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { Database, type Sql } from './database.js';
import { Config } from './config.js';
import { resourceProfileInput, type ResourceReference } from './service-resources-schema.js';
import { readSkill } from './resource-files.js';
import { storage } from './storage.js';
import { skillChecksum, validateSkillFiles } from './skill-bundle.js';
import { mcpConnection, mcpSecrets } from './mcp-schema.js';
import { orderedMcpExposure } from './mcp-exposure.js';
import { compileWorkspaceResources, readWorkspaceResources, type ResourceSnapshot } from './workspace-resources.js';
import { taskWorkspaceRoot } from './workspace-catalog.js';
import { workspacePath } from './workspace.js';
import { requireActiveWorkspace } from './workspace-lifecycle.js';
import { WorkspacesService } from './workspaces.js';
import { contentDigest as requestHash } from './content-digest.js';

type Metadata={name:string;revision:number;digest:string;execution:{kind:'isolated'}|{kind:'workspace';workspaceId:string;version:number};
  runtimeImage:string;skills:{id:string;name:string;checksum:string}[];mcp:{id:string;name:string;version:number;oauth:boolean;authIdentity:string}[]};
type Snapshot={resources:ResourceSnapshot;mcp:any[];metadata:Metadata};
const runtimeImage=()=>process.env.SANDBOX_IMAGE||'zelos-app:0.1.0';
export const mcpAuthorizationIdentity=(connection:any)=>requestHash({transport:connection.transport,url:connection.url,oauth:connection.oauth});

export async function copyTaskResourceBinding(sql:Sql,owner:string,source:string,target:string){
  await sql.query(`INSERT INTO task_resource_bindings(task_id,owner_id,payload,metadata)
    SELECT $3,owner_id,payload,metadata FROM task_resource_bindings WHERE task_id=$1 AND owner_id=$2`,[source,owner,target]);
}

/** Account grants and immutable input snapshots. Pi owns loading and execution. */
@Injectable()
export class ServiceResources {
  private listeners=new Set<(owner:string,name:string)=>void>();
  constructor(@Inject(Database) private db:Database,@Inject(Config) private config:Config,
    @Inject(WorkspacesService) private workspaces:WorkspacesService){}
  list(owner:string){return this.db.rows('SELECT name,revision,metadata,enabled,updated FROM service_resource_profiles WHERE owner_id=$1 ORDER BY name',[owner]);}
  async capture(owner:string,input:unknown){
    const parsed=resourceProfileInput.safeParse(input);
    if(!parsed.success)throw new BadRequestException('资源配置参数无效：'+parsed.error.issues.map(i=>i.path.join('.')+': '+i.message).join('; ').slice(0,600));
    const value=parsed.data;
    if(new Set(value.skills.map(s=>s.id)).size!==value.skills.length||new Set(value.mcp.map(s=>s.id)).size!==value.mcp.length)throw new BadRequestException('资源引用重复');
    const workspaceId=value.execution.kind==='workspace'?value.execution.workspaceId:undefined;
    const scope={id:randomUUID(),owner_id:owner,workspace_id:workspaceId};
    const root=taskWorkspaceRoot(this.config.dataDir,scope);
    await requireActiveWorkspace(this.db,owner,workspaceId);
    if(workspaceId){
      const row=await this.db.one('SELECT version,execution_target FROM workspace_catalog WHERE id=$1 AND owner_id=$2',[workspaceId,owner]);
      if(row.execution_target!=='cloud')throw new BadRequestException('服务资源的工作空间需使用 cloud 执行入口');
      if(row.version!==(value.execution as any).version)throw new ConflictException('执行入口版本已变化，请刷新后发布');
    }
    const account=storage.account(this.config.dataDir,owner);
    const resources=await this.workspaces.withFrozenFiles(scope,()=>readWorkspaceResources(path=>workspacePath(root,path),undefined,account,undefined,join(account,'.compatibility','.agents')));
    // Capture context/settings through the existing reader; resource membership is explicit.
    resources.skills=[];resources.mcp=[];
    const skills:Metadata['skills']=[],servers:any[]=[];
    let bytes=0;
    for(const ref of value.skills){
      const row=await this.db.one('SELECT * FROM skills WHERE id=$1 AND owner_id=$2 AND enabled=true',[ref.id,owner]);
      if(!row)throw new NotFoundException('已授权技能不存在');
      const files=row.package_path?await readSkill(storage.account(this.config.dataDir,owner),row.package_path):row.package_files;
      try{bytes+=validateSkillFiles(files);}catch{throw new BadRequestException('资源配置需要有效的原生 Skill 文件包');}
      const checksum=skillChecksum(files);
      if(checksum!==ref.checksum)throw new ConflictException('Skill 内容已变化，请刷新摘要后发布');
      if(bytes>16*1024*1024)throw new BadRequestException('资源配置的 Skill 总量超过 16 MiB');
      resources.skills.push({path:`.zelos/skills/${row.name}/SKILL.md`,entryPath:'SKILL.md',files});
      skills.push({id:row.id,name:row.name,checksum});
    }
    for(const ref of value.mcp){
      const row=await this.db.one('SELECT * FROM mcp_servers WHERE id=$1 AND owner_id=$2 AND enabled=true AND extension_task_id IS NULL',[ref.id,owner]);
      if(!row)throw new NotFoundException('已授权 MCP 不存在');
      if(row.version!==ref.version)throw new ConflictException('MCP 版本已变化，请刷新后发布');
      if(!row.checked_at||row.error)throw new ConflictException('请先检查 MCP 连接并获取有效工具目录');
      const connection=mcpConnection.parse(JSON.parse(this.config.decrypt(row.connection)));
      const serviceOAuth=connection.transport==='http'&&!!(connection.oauth||await this.db.one('SELECT server_id FROM mcp_oauth WHERE server_id=$1',[row.id]));
      if(row.target==='desktop')throw new BadRequestException('服务资源 MCP 使用 cloud 或 auto 入口');
      if(connection.transport==='stdio'&&row.workspace_id&&row.workspace_id!==workspaceId)throw new BadRequestException('stdio MCP 的目录需与执行入口一致');
      servers.push({id:row.id,owner_id:owner,name:row.name,version:row.version,target:'cloud',workspace_id:row.workspace_id,
        transport:row.transport,connection,timeout_ms:row.timeout_ms,enabled:true,catalog:row.catalog,capabilities:row.capabilities,
        tool_exposure:orderedMcpExposure(row),tool_exposure_order:row.tool_exposure_order,serviceOAuth});
    }
    if(new Set(servers.map(s=>s.name.replaceAll('-','_'))).size!==servers.length)throw new BadRequestException('MCP 工具命名空间重复');
    const compiled=compileWorkspaceResources(resources,'cloud');
    if(compiled.executionSettings.invalid||compiled.metadata.diagnostics.some(d=>d.severity!=='warning'))throw new BadRequestException('执行入口资源存在诊断错误，请修正后发布');
    const revision=value.expectedRevision+1;
    const metadata:Metadata={name:value.name,revision,digest:requestHash({resources,servers,execution:value.execution,runtimeImage:runtimeImage()}),
      execution:value.execution,runtimeImage:runtimeImage(),skills,mcp:servers.map(s=>({id:s.id,name:s.name,version:s.version,oauth:s.serviceOAuth,authIdentity:mcpAuthorizationIdentity(s.connection)}))};
    return this.db.transaction(async tx=>{
      await tx.query('SELECT id FROM users WHERE id=$1 FOR UPDATE',[owner]);
      const old=(await tx.query('SELECT revision FROM service_resource_profiles WHERE owner_id=$1 AND name=$2',[owner,value.name])).rows[0];
      if((old?.revision||0)!==value.expectedRevision)throw new ConflictException('资源配置版本已变化，请刷新后发布');
      await this.assertSources(tx,owner,metadata,true);
      await tx.query(`INSERT INTO service_resource_profiles(owner_id,name,revision,payload,metadata) VALUES($1,$2,$3,$4,$5)
        ON CONFLICT(owner_id,name) DO UPDATE SET revision=$3,payload=$4,metadata=$5,updated=now()`,
        [owner,value.name,revision,this.config.encrypt(JSON.stringify({resources,mcp:servers})),JSON.stringify(metadata)]);
      return metadata;
    });
  }
  async enable(owner:string,name:string,revision:number,enabled:boolean){
    const row=await this.db.one('UPDATE service_resource_profiles SET enabled=$4,updated=now() WHERE owner_id=$1 AND name=$2 AND revision=$3 RETURNING name,revision,enabled',[owner,name,revision,enabled]);
    if(!row)throw new ConflictException('资源配置版本已变化，请刷新后操作');
    if(!enabled)for(const listener of this.listeners)listener(owner,name);
    return row;
  }
  async select(owner:string,ref:ResourceReference){
    const row=await this.db.one('SELECT * FROM service_resource_profiles WHERE owner_id=$1 AND name=$2',[owner,ref.name]);
    if(!row)throw new NotFoundException('资源配置不存在');
    if(!row.enabled)throw new ForbiddenException('资源配置授权已撤销');
    if(row.revision!==ref.revision)throw new ConflictException('资源配置版本已变化，请选择当前发布版本');
    await this.assertSources(this.db,owner,row.metadata);
    return row as {payload:string;metadata:Metadata};
  }
  async bind(sql:Sql,owner:string,taskId:string,selected:{payload:string;metadata:Metadata}){
    const row=(await sql.query('SELECT revision,enabled FROM service_resource_profiles WHERE owner_id=$1 AND name=$2',[owner,selected.metadata.name])).rows[0];
    if(!row?.enabled||row.revision!==selected.metadata.revision)throw new ConflictException('资源配置在提交期间已变化，请重新提交');
    await this.assertSources(sql,owner,selected.metadata);
    await sql.query('INSERT INTO task_resource_bindings(task_id,owner_id,payload,metadata) VALUES($1,$2,$3,$4)',[taskId,owner,selected.payload,JSON.stringify(selected.metadata)]);
  }
  async task(owner:string,id:string):Promise<Snapshot|undefined>{
    const row=await this.db.one('SELECT payload,metadata FROM task_resource_bindings WHERE task_id=$1 AND owner_id=$2',[id,owner]);
    return row?{...JSON.parse(this.config.decrypt(row.payload)),metadata:row.metadata}:undefined;
  }
  async assertAuthorized(owner:string,id:string){
    const row=await this.db.one('SELECT metadata FROM task_resource_bindings WHERE task_id=$1 AND owner_id=$2',[id,owner]);
    if(!row)return;
    const grant=await this.db.one('SELECT enabled FROM service_resource_profiles WHERE owner_id=$1 AND name=$2',[owner,row.metadata.name]);
    if(!grant?.enabled)throw new ForbiddenException('资源配置授权已撤销');
    await this.assertSources(this.db,owner,row.metadata);
  }
  private async assertSources(sql:Sql,owner:string,metadata:Metadata,publishing=false){
    for(const skill of metadata.skills){
      const row=(await sql.query('SELECT name,enabled,package_checksum FROM skills WHERE id=$1 AND owner_id=$2',[skill.id,owner])).rows[0];
      if(!row?.enabled||row.name!==skill.name)throw new ForbiddenException('Skill 授权已撤销：'+skill.name);
      if(publishing&&row.package_checksum!==skill.checksum)throw new ConflictException('Skill 发布期间已变化');
    }
    for(const server of metadata.mcp){
      const row=(await sql.query('SELECT enabled,version,connection FROM mcp_servers WHERE id=$1 AND owner_id=$2 AND extension_task_id IS NULL',[server.id,owner])).rows[0];
      if(!row?.enabled)throw new ForbiddenException('MCP 授权已撤销：'+server.name);
      if(publishing&&row.version!==server.version||server.oauth&&mcpAuthorizationIdentity(JSON.parse(this.config.decrypt(row.connection)))!==server.authIdentity)throw new ConflictException('MCP 授权配置已变化：'+server.name);
    }
    if(metadata.execution.kind==='workspace'){
      const row=await requireActiveWorkspace(sql,owner,metadata.execution.workspaceId);
      if(row?.execution_target!=='cloud')throw new ForbiddenException('执行入口已变化');
      if(publishing){const current=(await sql.query('SELECT version FROM workspace_catalog WHERE id=$1 AND owner_id=$2',[metadata.execution.workspaceId,owner])).rows[0];
        if(current?.version!==metadata.execution.version)throw new ConflictException('执行入口发布期间已变化');}
    }
    if(metadata.runtimeImage!==runtimeImage())throw new ConflictException('执行运行时版本已变化，请核对并发布新资源配置');
  }
  watch(owner:string,name:string,abort:()=>void){const listener=(o:string,n:string)=>{if(o===owner&&n===name)abort();};this.listeners.add(listener);return()=>this.listeners.delete(listener);}
  secrets(snapshot:Snapshot){return snapshot.mcp.flatMap(s=>mcpSecrets(s.connection));}
}
