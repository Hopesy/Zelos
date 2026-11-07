import { BadRequestException, Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { Database, type Sql } from './database.js';
import type { PermissionMode } from './tool-permissions.js';

export type A2APrincipal = { id:string; owner_id:string; permission_mode:PermissionMode };
const hash = (value:string) => createHash('sha256').update(value).digest('hex');

@Injectable()
export class A2AAuth {
  constructor(@Inject(Database) private db:Database) {}
  async create(owner:string, name:string, permissionMode:'default'|'full'='default', sql:Sql=this.db) {
    const token=`zelos_a2a_${randomBytes(32).toString('base64url')}`, id=randomUUID();
    const row=(await sql.query(`INSERT INTO a2a_credentials(id,owner_id,name,token_hash,permission_mode)
      VALUES($1,$2,$3,$4,$5) RETURNING id,name,permission_mode,created`,[id,owner,name,hash(token),permissionMode])).rows[0];
    return {...row,token};
  }
  list(owner:string) { return this.db.rows('SELECT id,name,permission_mode,created,revoked FROM a2a_credentials WHERE owner_id=$1 ORDER BY created DESC',[owner]); }
  async revoke(owner:string,id:string) {
    if(!await this.db.one('UPDATE a2a_credentials SET revoked=COALESCE(revoked,now()) WHERE id=$1 AND owner_id=$2 RETURNING id',[id,owner]))
      throw new BadRequestException('服务凭证不存在');
    return {ok:true};
  }
  async authenticate(header?:string):Promise<A2APrincipal> {
    const token=/^Bearer (zelos_a2a_[A-Za-z0-9_-]{43})$/.exec(header||'')?.[1];
    const row=token?await this.db.one<A2APrincipal>('SELECT id,owner_id,permission_mode FROM a2a_credentials WHERE token_hash=$1 AND revoked IS NULL',[hash(token)]):undefined;
    if(!row)throw new UnauthorizedException('A2A 服务凭证无效或已撤销');
    return row;
  }
  async active(id:string) { return !!await this.db.one('SELECT id FROM a2a_credentials WHERE id=$1 AND revoked IS NULL',[id]); }
}
