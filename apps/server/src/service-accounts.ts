import { randomBytes, randomUUID } from 'node:crypto';
import { A2AAuth } from './a2a-auth.js';
import { hashPassword } from './auth-password.js';
import { Database, type Sql } from './database.js';
import { ensureDefaultWorkspace } from './workspace-lifecycle.js';

export type ServiceIdentity = { name:string; owner_id:string; email:string; created:string };
export type ServiceCredentialExport = {
  version:1; service:string; ownerId:string; email:string; password?:string;
  credential:{id:string; name:string; permissionMode:'default'|'full'; token:string};
};
type ExportCredential = (value:ServiceCredentialExport)=>Promise<void>;

export function serviceName(name:string):string {
  if (!/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(name) || name.length>64)
    throw Error('服务名使用小写字母、数字和单连字符，长度 1–64，以字母开头');
  return name;
}

/** Operator-only provisioning. Kept outside the HTTP dependency graph. */
export class ServiceAccounts {
  private auth:A2AAuth;
  constructor(private db:Database) { this.auth=new A2AAuth(db); }

  private async find(name:string,sql:Sql=this.db):Promise<ServiceIdentity|undefined> {
    return (await sql.query(`SELECT s.name,s.owner_id,u.email,s.created FROM service_accounts s
      JOIN users u ON u.id=s.owner_id WHERE s.name=$1`,[serviceName(name)])).rows[0];
  }
  async list(name?:string) {
    if (name) {
      const account=await this.find(name);
      if (!account) throw Error('服务账号尚未初始化');
      return [{...account,credentials:await this.auth.list(account.owner_id)}];
    }
    return this.db.rows(`SELECT s.name,s.owner_id,u.email,s.created FROM service_accounts s
      JOIN users u ON u.id=s.owner_id ORDER BY s.name`);
  }
  async ensure(name:string,output:ExportCredential,permissionMode:'default'|'full'='default') {
    serviceName(name);
    return this.db.transaction(async tx=>{
      // Share the registration lock: account creation and email uniqueness agree.
      await tx.query('SELECT pg_advisory_xact_lock(739127)');
      const existing=await this.find(name,tx);
      if (existing) return {...existing,createdNow:false};
      const email=name+'@service.zelos.invalid';
      if ((await tx.query('SELECT id FROM users WHERE email=$1',[email])).rows.length)
        throw Error('服务邮箱已由现有账号使用，请选择新的服务名');
      const owner=randomUUID(),password=randomBytes(32).toString('base64url');
      await tx.query('INSERT INTO users(id,email,name,password_hash) VALUES($1,$2,$3,$4)',
        [owner,email,name,await hashPassword(password)]);
      await ensureDefaultWorkspace(tx,owner);
      await tx.query('INSERT INTO service_accounts(name,owner_id) VALUES($1,$2)',[name,owner]);
      const credential=await this.auth.create(owner,'initial',permissionMode,tx);
      // Durable export precedes commit. Export failure rolls back all new rows.
      await output({version:1,service:name,ownerId:owner,email,password,
        credential:{id:credential.id,name:credential.name,permissionMode,token:credential.token}});
      return {...(await this.find(name,tx))!,createdNow:true,credentialId:credential.id};
    });
  }
  async issue(name:string,label:string,output:ExportCredential,permissionMode:'default'|'full'='default') {
    if (!label.trim() || label.length>100) throw Error('凭证名称长度为 1–100');
    return this.db.transaction(async tx=>{
      const account=await this.find(name,tx);
      if (!account) throw Error('服务账号尚未初始化');
      const credential=await this.auth.create(account.owner_id,label,permissionMode,tx);
      await output({version:1,service:name,ownerId:account.owner_id,email:account.email,
        credential:{id:credential.id,name:credential.name,permissionMode,token:credential.token}});
      return {service:name,ownerId:account.owner_id,credentialId:credential.id,permissionMode};
    });
  }
  async revoke(name:string,id:string) {
    const account=await this.find(name);
    if (!account) throw Error('服务账号尚未初始化');
    return this.auth.revoke(account.owner_id,id);
  }
}
