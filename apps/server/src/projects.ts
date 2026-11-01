import {
  Inject,
  Injectable,
  NotFoundException,
  ConflictException,
} from "@nestjs/common";
import { randomUUID, createHash } from "node:crypto";
import { mkdir, writeFile, readFile } from './guarded-fs.mjs';
import { join } from 'node:path';
import { Config } from './config.js';
import { projectAccess } from "./access.js";
import { Database } from "./database.js";
import { storage, putObject } from './storage.js';

@Injectable()
export class ProjectsService {
  constructor(
    @Inject(Database) private db: Database,
    @Inject(Config) private config:Config,
  ) {}
  async onApplicationBootstrap(){
    const projects=await this.db.rows("SELECT id FROM projects WHERE legacy_document_id IS NULL AND (plan<>'[]'::jsonb OR notes<>'[]'::jsonb)");
    for(const {id} of projects)await this.db.transaction(async tx=>{
      const row=(await tx.query('SELECT * FROM projects WHERE id=$1 FOR UPDATE',[id])).rows[0];
      if(!row||row.legacy_document_id)return;
      const hash=createHash('sha256').update('project-notes:'+id).digest('hex');
      const fileId=`${hash.slice(0,8)}-${hash.slice(8,12)}-${hash.slice(12,16)}-${hash.slice(16,20)}-${hash.slice(20,32)}`;
      const content=[`# ${row.title} · 工作记录`,...(row.plan.length?['\n## 原计划',...row.plan.map((item:any)=>`- [${item.status==='已完成'?'x':' '}] ${item.title}（${item.status}）${item.owner?' · '+item.owner:''}`)]:[]),...(row.notes.length?['\n## 原笔记',...row.notes.map((item:any)=>`\n${item.created||''}${item.author?' · '+item.author:''}\n\n${item.text}`)]:[])].join('\n');
      const bytes=Buffer.from(content),path=storage.unified(this.config.dataDir)?(await putObject(this.config.dataDir,row.owner_id,bytes)).path:join(this.config.dataDir,'uploads',row.owner_id,fileId);
      await mkdir(join(path,'..'),{recursive:true});
      try{await writeFile(path,bytes,{flag:'wx',mode:0o600});}catch(error:any){if(error.code!=='EEXIST'||!bytes.equals(await readFile(path)))throw error;}
      await tx.query("INSERT INTO files(id,owner_id,project_id,name,path,size,kind,content_hash) VALUES($1,$2,$3,$4,$5,$6,'document',$7) ON CONFLICT(id) DO NOTHING",[fileId,row.owner_id,row.id,'工作记录.md',path,bytes.length,createHash('sha256').update(bytes).digest('hex')]);
      await tx.query('UPDATE projects SET legacy_document_id=$2 WHERE id=$1',[id,fileId]);
    });
  }
  list(owner: string) {
    return this.db.rows(
      `SELECT p.*,'owner' AS role FROM projects p WHERE ${projectAccess("p", "$1")} ORDER BY created DESC`,
      [owner],
    );
  }
  async get(
    owner: string,
    id: string,
    mode: "read" | "write" | "manage" = "read",
  ) {
    const project = await this.db.one(
      `SELECT p.*,'owner' AS role FROM projects p WHERE p.id=$1 AND ${projectAccess("p", "$2")}`,
      [id, owner],
    );
    if (!project) throw new NotFoundException("项目不存在");
    return project;
  }
  async create(
    owner: string,
    value: { title: string; description: string },
  ) {
    return this.db.one(
      "INSERT INTO projects(id,owner_id,title,description) VALUES($1,$2,$3,$4) RETURNING *",
      [
        randomUUID(),
        owner,
        value.title,
        value.description,
      ],
    );
  }
  async update(owner: string, id: string, value: Record<string, any>) {
    const old = await this.get(owner, id, "write");
    if (value.version !== undefined && value.version !== old.version)
      throw new ConflictException("项目已有更新，请刷新后重新编辑");
    const updated = await this.db.one(
      "UPDATE projects SET title=$3,description=$4,instructions=$5,plan=$6,notes=$7,version=version+1 WHERE id=$1 AND owner_id=$2 AND version=$8 RETURNING *",
      [
        id,
        old.owner_id,
        value.title ?? old.title,
        value.description ?? old.description,
        value.instructions ?? old.instructions,
        JSON.stringify(old.plan),
        JSON.stringify(old.notes),
        old.version,
      ],
    );
    if (!updated)
      throw new ConflictException("项目同时被更新，请刷新后重新编辑");
    return this.get(owner, id);
  }
  async remove(owner: string, id: string) {
    const old = await this.get(owner, id, "manage");
    await this.db.query("DELETE FROM projects WHERE id=$1 AND owner_id=$2", [
      id,
      old.owner_id,
    ]);
    return { ok: true };
  }
}
