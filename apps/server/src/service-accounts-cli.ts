import 'reflect-metadata';
import { parseArgs } from 'node:util';
import { open, realpath, unlink } from 'node:fs/promises';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import type { ServiceCredentialExport } from './service-accounts.js';

const usage=`离线服务账号管理（复用现有账号、模型管理 API 与 A2A Token）
设置 DATA_DIR；PostgreSQL 部署同时设置 DATABASE_URL、ENCRYPTION_KEY。
在维护窗口停止使用同一数据库的 Zelos 进程后运行。

service:accounts ensure <服务名> --out <新凭证文件> [--permission default|full]
service:accounts list [服务名]
service:accounts issue <服务名> --name <凭证名称> --out <新凭证文件> [--permission default|full]
service:accounts revoke <服务名> --credential <凭证ID>

ensure 重复执行保留账号与配置；issue 签发新 Token，验证切换后再 revoke 旧 Token。
凭证文件须位于 DATA_DIR 外的私有目录；使用排他创建，权限 0600（Windows 沿用目录 ACL）。
JSON 输出只含账号/凭证元数据。登录密码仅在首次 ensure 的凭证文件中提供。`;

async function main() {
  const {positionals,values}=parseArgs({allowPositionals:true,options:{
    help:{type:'boolean'},out:{type:'string'},name:{type:'string'},
    permission:{type:'string'},credential:{type:'string'},
  }});
  if (values.help) { console.log(usage);return; }
  const [command,name]=positionals;
  if (!['ensure','list','issue','revoke'].includes(command) || positionals.length>2 || (command!=='list'&&!name)) throw Error(usage);
  const allowed:Record<string,string[]>={ensure:['out','permission'],list:[],issue:['out','permission','name'],revoke:['credential']};
  if (Object.keys(values).some(key=>!allowed[command].includes(key))) throw Error('命令参数不匹配\n'+usage);
  if (['ensure','issue'].includes(command) && !values.out) throw Error('请用 --out 指定新的私有凭证文件');
  if (command==='issue'&&!values.name) throw Error('请用 --name 指定凭证名称');
  if (command==='revoke'&&!values.credential) throw Error('请用 --credential 指定凭证 ID');
  const permission=values.permission||'default';
  if (permission!=='default'&&permission!=='full') throw Error('permission 使用 default 或 full');
  if (!process.env.DATA_DIR?.trim() || !isAbsolute(process.env.DATA_DIR)) throw Error('请显式设置绝对路径 DATA_DIR');
  // Config reads the explicit environment; avoid bootstrap migrations for an admin command.
  const {Config}=await import('./config.js');
  const {Database}=await import('./database.js');
  const {ServiceAccounts,serviceName}=await import('./service-accounts.js');
  if (name) serviceName(name);
  const config=new Config(),db=new Database(config);
  let exported=false,exportPath:string|undefined;
  const output=async(value:ServiceCredentialExport)=>{
    const path=resolve(values.out!),parent=await realpath(dirname(path)),data=await realpath(config.dataDir);
    const target=resolve(parent,relative(dirname(path),path)),within=relative(data,target);
    if (!within || (within!=='..'&&!within.startsWith('..'+sep)&&!isAbsolute(within))) throw Error('凭证文件请保存在 DATA_DIR 外的私有目录');
    const file=await open(target,'wx',0o600);
    try {
      await file.writeFile(JSON.stringify(value,null,2)+'\n','utf8');await file.sync();
      exported=true;exportPath=target;
    } finally {
      await file.close();
      if (!exported) await unlink(target);
    }
  };
  try {
    await db.onModuleInit();
    const accounts=new ServiceAccounts(db);
    let result;
    switch(command) {
      case 'ensure':result=await accounts.ensure(name,output,permission);break;
      case 'list':result=await accounts.list(name);break;
      case 'issue':result=await accounts.issue(name,values.name!,output,permission);break;
      case 'revoke':result=await accounts.revoke(name,values.credential!);break;
    }
    console.log(JSON.stringify({result,...(exported?{credentialsFile:exportPath}:{})}));
  } catch(error) {
    // A failed database commit may be ambiguous after a network loss. Keep the
    // durable export so the operator can verify/revoke by ID without losing it.
    if (exported) console.error('凭证已写入 '+exportPath+'；操作未确认完成，请用 list 核对凭证 ID 并验证认证，再决定使用或撤销');
    throw error;
  } finally { await db.onApplicationShutdown(); }
}
main().catch(error=>{console.error(error instanceof Error?error.message:'服务账号操作失败');process.exitCode=1;});
