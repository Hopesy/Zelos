import { spawn } from 'node:child_process';
import { open } from 'node:fs/promises';
import { join } from 'node:path';
import { createHash } from 'node:crypto';

const fail=message=>Object.assign(Error(message),{code:'STORAGE_ROOT_CHANGED'});

// Sequential requests share one PowerShell process per migration. EOF also
// retires the helper if its parent exits in the middle of a copy.
const script=`$ErrorActionPreference='Stop'; $ProgressPreference='SilentlyContinue'; $env:PSModulePath=$PSHOME+'\\Modules'; [Console]::OutputEncoding=[Text.UTF8Encoding]::new(); [Console]::InputEncoding=[Text.UTF8Encoding]::new();
while ($null -ne ($line = [Console]::In.ReadLine())) {
 $v=ConvertFrom-Json -InputObject $line; $out=foreach($e in $v.entries){
  $p=Join-Path $v.root $e.path; if($e.path -eq ''){$p=$v.root}
  if($v.restore){
   $acl=Get-Acl -LiteralPath $p; $acl.SetSecurityDescriptorSddlForm($e.acl); Set-Acl -LiteralPath $p -AclObject $acl;
   $type=if($e.kind -eq 'directory'){[IO.Directory]}else{[IO.File]}
   for($attempt=0;;$attempt++){
    try{
     $type::SetCreationTimeUtc($p,[DateTime]::Parse($e.created))
     $type::SetLastWriteTimeUtc($p,[DateTime]::Parse($e.modified))
     [IO.File]::SetAttributes($p,[IO.FileAttributes]$e.attributes)
     break
    }catch{
     if($attempt -ge 5 -or ($_.Exception.GetBaseException().HResult -band 65535) -notin 32,33){throw}
     Start-Sleep -Milliseconds (25*($attempt+1))
    }
   }
  }
  $item=Get-Item -LiteralPath $p -Force; $streams=@();
  if($e.kind -eq 'file'){foreach($s in Get-Item -LiteralPath $p -Stream * | Where-Object {$_.Stream -ne ':$DATA'}){
   $streams+=@{name=$s.Stream;bytes=$s.Length}
  }}
  @{path=$e.path;acl=(Get-Acl -LiteralPath $p).Sddl;attributes=[int]$item.Attributes;created=$item.CreationTimeUtc.ToString('o');modified=$item.LastWriteTimeUtc.ToString('o');streams=@($streams|Sort-Object name)}
 }
 [Console]::WriteLine((ConvertTo-Json -InputObject @($out) -Depth 8 -Compress))
}`;
export class WindowsTransferMetadata {
  #child;
  #closed;
  #error;
  #pending;

  #start(){
    const child=this.#child=spawn('powershell.exe',[
      '-NoLogo','-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from(script,'utf16le').toString('base64')
    ],{windowsHide:true,stdio:['pipe','pipe','pipe']});
    let stderr='';
    const failed=error=>{this.#error=error;this.#pending?.reject(error);};
    child.on('error',failed);
    child.stdin.on('error',failed);
    child.stderr.setEncoding('utf8').on('data',chunk=>{stderr=(stderr+chunk).slice(0,1500);});
    this.#closed=new Promise(resolve=>child.once('close',()=>{
      failed(fail('Windows迁移元数据核验失败: '+stderr));
      resolve();
    }));
  }

  async #request(request){
    if(!this.#child)this.#start();
    if(this.#error)throw this.#error;
    const child=this.#child;
    let output='';
    const pending=this.#pending=Promise.withResolvers();
    const receive=chunk=>{
      output+=chunk;
      if(output.length>16*1024*1024)pending.reject(fail('Windows迁移元数据达到上限'));
      else if(output.endsWith('\n'))pending.resolve(output);
    };
    const timer=setTimeout(()=>pending.reject(Object.assign(Error('Windows迁移元数据读取超时'),{code:'STORAGE_MIGRATION_LIMIT'})),30000);
    child.stdout.setEncoding('utf8').on('data',receive);
    try{
      child.stdin.write(JSON.stringify(request)+'\n');
      return JSON.parse(await pending.promise);
    }catch(error){
      child.kill();
      throw error;
    }finally{
      clearTimeout(timer);
      child.stdout.off('data',receive);
      this.#pending=undefined;
    }
  }

  async close(){
    this.#child?.stdin.end();
    await this.#closed;
  }

  async read(root,entries,{source,restore=false}={}){
    if(process.platform!=='win32')return entries;
    if(restore)for(const e of entries)for(const stream of e.streams||[])
      await streamData(join(source,e.path)+':'+stream.name,join(root,e.path)+':'+stream.name);
    const rows=await this.#request({root,entries,restore});
    if(rows.length!==entries.length||rows.some((row,i)=>row.path!==entries[i].path))throw fail('Windows迁移元数据与目录清单不匹配');
    for(const row of rows)for(const stream of row.streams){if(/[\\/:]/.test(stream.name))throw fail('备用数据流名称无效');stream.hash=await streamData(join(root,row.path)+':'+stream.name);}
    return entries.map((entry,i)=>({...entry,...rows[i]}));
  }
}
async function streamData(source,target){
 const input=await open(source,'r');let output;try{if(target)output=await open(target,'w',0o600);const hash=createHash('sha256'),buffer=Buffer.alloc(256*1024);let offset=0;
  for(;;){const {bytesRead}=await input.read(buffer,0,buffer.length,offset);if(!bytesRead)break;hash.update(buffer.subarray(0,bytesRead));if(output)for(let written=0;written<bytesRead;){const part=await output.write(buffer,written,bytesRead-written,offset+written);if(!part.bytesWritten)throw fail('备用数据流复制停止');written+=part.bytesWritten;}offset+=bytesRead;}
  await output?.sync();return hash.digest('hex');
 }finally{await input.close();await output?.close();}
}
