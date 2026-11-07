import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Config } from './config.js';
import type { Database, Sql } from './database.js';
import type { ModelConfig } from './models.js';
import type { SubtaskModelDefault } from './subtask-model.js';

export type ModelBindingMetadata={version:string;profileName:string|null;profileRevision:number|null};
export type ModelSnapshot={model:ModelConfig;subtaskModel:SubtaskModelDefault|null;metadata:ModelBindingMetadata};
export const modelProfileName=(name:string)=>{
  if(!/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(name)||name.length>64)throw new BadRequestException('模型配置名使用小写字母、数字和单连字符，长度 1–64');
  return name;
};
// Pi owns credential resolution and model execution. Host snapshots retain
// connection settings only; CredentialStore methods and OAuth tokens stay live.
function storedModel(value:ModelConfig):ModelConfig {
  const model=value.runtimeBase||value;
  return {provider:model.provider,model:model.model,modelIds:model.modelIds,baseUrl:model.baseUrl,apiKey:model.apiKey,
    headers:model.headers,options:model.options,accountProvider:model.accountProvider,modelSpecifications:model.modelSpecifications};
}
export async function copyTaskModelBinding(sql:Sql,owner:string,source:string,target:string) {
  await sql.query(`INSERT INTO task_model_bindings(task_id,owner_id,payload,metadata)
    SELECT $3,owner_id,payload,metadata FROM task_model_bindings WHERE task_id=$1 AND owner_id=$2`,[source,owner,target]);
}
export class ModelProfiles {
  constructor(private db:Database,private config:Config) {}
  list(owner:string) { return this.db.rows('SELECT name,revision,metadata,is_default,updated FROM model_profiles WHERE owner_id=$1 ORDER BY name',[owner]); }
  async capture(owner:string,name:string,expectedRevision:number,model:ModelConfig,subtaskModel:SubtaskModelDefault|null) {
    modelProfileName(name);
    if(!model.model||!(model.accountProvider?model.credentialVersion:model.apiKey))throw new BadRequestException('请先保存可用的账号模型配置');
    return this.db.transaction(async tx=>{
      await tx.query('SELECT id FROM users WHERE id=$1 FOR UPDATE',[owner]);
      const previous=(await tx.query('SELECT revision FROM model_profiles WHERE owner_id=$1 AND name=$2',[owner,name])).rows[0];
      if((previous?.revision||0)!==expectedRevision)throw new ConflictException('模型配置版本已变化，请刷新后保存');
      const revision=expectedRevision+1,metadata={model:model.model,provider:model.accountProvider||'zelos',protocol:model.provider,thinkingLevel:model.options?.thinkingLevel,subtaskModel};
      await tx.query(`INSERT INTO model_profiles(owner_id,name,revision,payload,metadata) VALUES($1,$2,$3,$4,$5)
        ON CONFLICT(owner_id,name) DO UPDATE SET revision=$3,payload=$4,metadata=$5,updated=now()`,
        [owner,name,revision,this.config.encrypt(JSON.stringify({model:storedModel(model),subtaskModel})),JSON.stringify(metadata)]);
      return {name,revision,metadata};
    });
  }
  async setDefault(owner:string,name:string|null) {
    if(name!==null)modelProfileName(name);
    await this.db.transaction(async tx=>{
      await tx.query('SELECT id FROM users WHERE id=$1 FOR UPDATE',[owner]);
      if(name!==null&&!(await tx.query('SELECT name FROM model_profiles WHERE owner_id=$1 AND name=$2',[owner,name])).rows.length)throw new NotFoundException('模型配置不存在');
      await tx.query('UPDATE model_profiles SET is_default=false WHERE owner_id=$1',[owner]);
      if(name!==null)await tx.query('UPDATE model_profiles SET is_default=true WHERE owner_id=$1 AND name=$2',[owner,name]);
    });
    return this.list(owner);
  }
  async select(owner:string,name?:string):Promise<ModelSnapshot|undefined> {
    if(name)modelProfileName(name);
    const row=name?await this.db.one('SELECT name,revision,payload FROM model_profiles WHERE owner_id=$1 AND name=$2',[owner,name])
      :await this.db.one('SELECT name,revision,payload FROM model_profiles WHERE owner_id=$1 AND is_default=true',[owner]);
    if(!row){if(name)throw new NotFoundException('模型配置不存在');return;}
    return {...JSON.parse(this.config.decrypt(row.payload)),metadata:{version:randomUUID(),profileName:row.name,profileRevision:row.revision}};
  }
  async task(owner:string,id:string):Promise<ModelSnapshot|undefined> {
    const row=await this.db.one('SELECT payload,metadata FROM task_model_bindings WHERE task_id=$1 AND owner_id=$2',[id,owner]);
    return row?{...JSON.parse(this.config.decrypt(row.payload)),metadata:row.metadata}:undefined;
  }
  async bind(sql:Sql,owner:string,id:string,model:ModelConfig,subtaskModel:SubtaskModelDefault|null) {
    const snapshot=model.binding;
    const metadata=snapshot?.metadata||{version:randomUUID(),profileName:null,profileRevision:null};
    await sql.query(`INSERT INTO task_model_bindings(task_id,owner_id,payload,metadata) VALUES($1,$2,$3,$4)`,
      [id,owner,this.config.encrypt(JSON.stringify({model:storedModel(model),subtaskModel:snapshot?snapshot.subtaskModel:model.subtaskDefault!==undefined?model.subtaskDefault:subtaskModel})),JSON.stringify(metadata)]);
  }
}
