import {spawn} from 'node:child_process';
import {join,resolve} from 'node:path';

// Chromium's network sandbox uses a breakaway job. Keep that native sandbox;
// recovery uses Windows handles, creation times and the exact user-data path.
const source=String.raw`
using System;
using System.Text;
using System.Runtime.InteropServices;
public static class BrowserProcessProof {
  [DllImport("kernel32.dll",SetLastError=true)] static extern IntPtr OpenProcess(uint access,bool inherit,uint pid);
  [DllImport("kernel32.dll",SetLastError=true)] static extern bool GetProcessTimes(IntPtr h,out long born,out long exit,out long kernel,out long user);
  [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)] static extern bool QueryFullProcessImageName(IntPtr h,uint flags,StringBuilder name,ref int size);
  [DllImport("kernel32.dll",SetLastError=true)] static extern uint WaitForSingleObject(IntPtr h,uint ms);
  [DllImport("kernel32.dll",SetLastError=true)] static extern bool TerminateProcess(IntPtr h,uint code);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
  [DllImport("shell32.dll",CharSet=CharSet.Unicode,SetLastError=true)] static extern IntPtr CommandLineToArgvW(string command,out int count);
  [DllImport("kernel32.dll")] static extern IntPtr LocalFree(IntPtr memory);
  static void Check(bool ok){if(!ok)throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error());}
  public static string[] Args(string command){int count;var memory=CommandLineToArgvW(command,out count);Check(memory!=IntPtr.Zero);try{var result=new string[count];for(int i=0;i<count;i++)result[i]=Marshal.PtrToStringUni(Marshal.ReadIntPtr(memory,i*IntPtr.Size));return result;}finally{LocalFree(memory);}}
  public static string[] Identity(uint pid){
    var h=OpenProcess(0x00101000,false,pid);if(h==IntPtr.Zero){if(Marshal.GetLastWin32Error()==87)return null;Check(false);}
    try{if(WaitForSingleObject(h,0)==0)return null;long born,exit,kernel,user;Check(GetProcessTimes(h,out born,out exit,out kernel,out user));var image=new StringBuilder(32768);int size=image.Capacity;Check(QueryFullProcessImageName(h,0,image,ref size));return new[]{born.ToString(),image.ToString()};}finally{CloseHandle(h);}
  }
  public static void Stop(uint pid,string expectedBorn,string expectedImage){
    var h=OpenProcess(0x00101001,false,pid);if(h==IntPtr.Zero){if(Marshal.GetLastWin32Error()==87)return;Check(false);}
    try{if(WaitForSingleObject(h,0)==0)return;long born,exit,kernel,user;Check(GetProcessTimes(h,out born,out exit,out kernel,out user));var image=new StringBuilder(32768);int size=image.Capacity;Check(QueryFullProcessImageName(h,0,image,ref size));
      if(born.ToString()!=expectedBorn||!String.Equals(image.ToString(),expectedImage,StringComparison.OrdinalIgnoreCase))throw new InvalidOperationException("Process identity changed");
      Check(TerminateProcess(h,1));Check(WaitForSingleObject(h,5000)==0);
    }finally{CloseHandle(h);}
  }
}`;
const script=String.raw`
$ErrorActionPreference='Stop';$ProgressPreference='SilentlyContinue';[Console]::OutputEncoding=[Text.UTF8Encoding]::new()
Add-Type -TypeDefinition ([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String([Console]::In.ReadLine())))
$request=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String([Console]::In.ReadLine()))|ConvertFrom-Json
$current=[BrowserProcessProof]::Identity([uint32]$request.currentPid)
if(!$current){throw 'Current host exited'}
if($request.operation -eq 'identity'){
 @{pid=$request.currentPid;started=$current[0];executable=$current[1];sessionId=(Get-Process -Id $request.currentPid).SessionId}|ConvertTo-Json -Compress;exit
}
$old=$request.context
if((Get-Process -Id $request.currentPid).SessionId -ne $old.sessionId){throw 'Windows session changed'}
$prior=[BrowserProcessProof]::Identity([uint32]$old.pid)
if($prior -and $prior[0] -eq $old.started){throw 'Original browser host is alive'}
$deadline=[Diagnostics.Stopwatch]::StartNew();$stopped=0
while($true){
 $processes=@(Get-CimInstance Win32_Process)
 $own=[Collections.Generic.HashSet[uint32]]::new();[void]$own.Add([uint32]$request.currentPid)
 for($pass=0;$pass -lt 64;$pass++){$added=$false;foreach($item in $processes){if($own.Contains([uint32]$item.ParentProcessId)-and $item.CreationDate.ToFileTimeUtc() -ge [long]$current[0]){if($own.Add([uint32]$item.ProcessId)){$added=$true}}};if(!$added){break}}
 $candidates=@();foreach($item in $processes){
  if($own.Contains([uint32]$item.ProcessId) -or $item.SessionId -ne $old.sessionId -or $item.Name -ine [IO.Path]::GetFileName($old.executable)){continue}
  if(!$item.CommandLine -or !$item.ExecutablePath){throw 'Chromium process metadata unavailable'}
  if($item.ExecutablePath -ine $old.executable){continue}
  $args=[BrowserProcessProof]::Args($item.CommandLine);$path=$null
  for($i=0;$i -lt $args.Length;$i++){if($args[$i].StartsWith('--user-data-dir=')){$path=$args[$i].Substring(16)}elseif($args[$i] -eq '--user-data-dir' -and $i+1 -lt $args.Length){$path=$args[$i+1]}}
  if($path -and [IO.Path]::GetFullPath($path).TrimEnd('\') -ieq $old.userData.TrimEnd('\')){
   $actual=[BrowserProcessProof]::Identity([uint32]$item.ProcessId);if(!$actual){continue}
   # CIM rounds creation timestamps to microseconds; retain the exact handle
   # timestamp only when both observations describe the same microsecond.
   if([Math]::Abs([long]$actual[0]-$item.CreationDate.ToFileTimeUtc()) -ge 10){throw 'Process creation changed'}
   $candidates+=@{pid=$item.ProcessId;started=$actual[0];image=$actual[1]}
  }
 }
 if(!$candidates.Count){@{stopped=$true;activeProcesses=0;terminated=$stopped}|ConvertTo-Json -Compress;exit}
 foreach($item in $candidates){[BrowserProcessProof]::Stop([uint32]$item.pid,$item.started,$item.image);$stopped++}
 if($deadline.ElapsedMilliseconds -gt 10000){throw 'Chromium exit confirmation timed out'}
}
`;
async function request(input){
  if(process.platform!=='win32')throw Object.assign(Error('浏览器进程退出证明后端待配置'),{code:'EXECUTION_OWNER_UNAVAILABLE'});
  const child=spawn(join(process.env.SystemRoot||'C:/Windows','System32/WindowsPowerShell/v1.0/powershell.exe'),
    ['-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from(script,'utf16le').toString('base64')],{windowsHide:true,stdio:['pipe','pipe','pipe']});
  let output='',errors='';const result=new Promise((resolve,reject)=>{
    const timeout=setTimeout(()=>child.kill(),20000);timeout.unref();child.on('error',reject);child.stdin.on('error',()=>{});
    child.stdout.on('data',bytes=>{output+=bytes.toString();if(output.length>8192)child.kill();});child.stderr.on('data',bytes=>{errors=(errors+bytes.toString()).slice(-2000);});
    child.on('close',code=>{clearTimeout(timeout);try{if(code!==0)throw Error(errors||'进程退出证明超时');resolve(JSON.parse(output));}catch(error){reject(Object.assign(error,{code:'EXECUTION_OWNER_UNCONFIRMED'}));}});
  });
  child.stdin.end(Buffer.from(source).toString('base64')+'\n'+Buffer.from(JSON.stringify({...input,currentPid:process.pid})).toString('base64')+'\n');return result;
}
export async function browserProcessOwner(userData){
  const identity=await request({operation:'identity'});return {context:{backend:'windows-chromium-processes',...identity,userData:resolve(userData)}};
}
export async function recoverBrowserProcesses(context,userData){
  if(context?.backend!=='windows-chromium-processes'||!Number.isSafeInteger(context.pid)||!/^\d+$/.test(context.started)||!Number.isSafeInteger(context.sessionId)||
    typeof context.executable!=='string'||typeof context.userData!=='string'||resolve(context.userData).toLowerCase()!==resolve(userData).toLowerCase())throw Object.assign(Error('浏览器进程恢复归属无效'),{code:'STORAGE_ROOT_CHANGED'});
  const proof=await request({operation:'recover',context});if(proof.stopped!==true||proof.activeProcesses!==0)throw Object.assign(Error('浏览器残留进程退出待确认'),{code:'EXECUTION_OWNER_UNCONFIRMED'});return proof;
}
