// Windows-only lifetime backend. The owner keeps the sole non-inheritable job
// handle. Commands enter the job while suspended, before any user code runs.
export const windowsProcessOwnerSource=String.raw`
using System;
using System.IO;
using System.Text;
using System.Threading;
using System.Runtime.InteropServices;
using Microsoft.Win32.SafeHandles;
public static class ZelosProcessOwner {
  [StructLayout(LayoutKind.Sequential)] struct Security { public int Length; public IntPtr Descriptor; public int Inherit; }
  [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)] struct Startup {
    public int Size; public string Reserved,Desktop,Title; public int X,Y,XSize,YSize,XChars,YChars,Fill,Flags;
    public short Show,ReservedSize; public IntPtr ReservedBytes,Input,Output,Error;
  }
  [StructLayout(LayoutKind.Sequential)] struct ProcessInfo { public IntPtr Process,Thread; public uint Pid,Tid; }
  [StructLayout(LayoutKind.Sequential)] struct BasicLimits {
    public long ProcessTime,JobTime; public uint Flags; public UIntPtr MinWorking,MaxWorking; public uint ActiveLimit;
    public UIntPtr Affinity; public uint Priority,Scheduling;
  }
  [StructLayout(LayoutKind.Sequential)] struct IoCounters { public ulong ReadOps,WriteOps,OtherOps,ReadBytes,WriteBytes,OtherBytes; }
  [StructLayout(LayoutKind.Sequential)] struct ExtendedLimits {
    public BasicLimits Basic; public IoCounters Io; public UIntPtr ProcessMemory,JobMemory,PeakProcessMemory,PeakJobMemory;
  }
  [StructLayout(LayoutKind.Sequential)] struct Accounting {
    public long User,Kernel,PeriodUser,PeriodKernel; public uint PageFaults,Total,Active,Terminated;
  }
  [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)] static extern IntPtr CreateJobObject(IntPtr attributes,string name);
  [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)] static extern IntPtr OpenJobObject(uint access,bool inherit,string name);
  [DllImport("kernel32.dll",SetLastError=true)] static extern bool SetInformationJobObject(IntPtr job,int kind,ref ExtendedLimits value,uint size);
  [DllImport("kernel32.dll",SetLastError=true)] static extern bool QueryInformationJobObject(IntPtr job,int kind,out Accounting value,uint size,IntPtr length);
  [DllImport("kernel32.dll",SetLastError=true)] static extern bool AssignProcessToJobObject(IntPtr job,IntPtr process);
  [DllImport("kernel32.dll",SetLastError=true)] static extern bool TerminateJobObject(IntPtr job,uint code);
  [DllImport("kernel32.dll",SetLastError=true)] static extern bool CreatePipe(out IntPtr read,out IntPtr write,ref Security attributes,uint size);
  [DllImport("kernel32.dll",SetLastError=true)] static extern bool SetHandleInformation(IntPtr handle,uint mask,uint flags);
  [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)] static extern bool CreateProcess(string application,StringBuilder command,IntPtr processAttrs,IntPtr threadAttrs,bool inherit,uint flags,IntPtr environment,string cwd,ref Startup startup,out ProcessInfo info);
  [DllImport("kernel32.dll",SetLastError=true)] static extern uint ResumeThread(IntPtr thread);
  [DllImport("kernel32.dll",SetLastError=true)] static extern bool TerminateProcess(IntPtr process,uint code);
  [DllImport("kernel32.dll",SetLastError=true)] static extern bool GetExitCodeProcess(IntPtr process,out uint code);
  [DllImport("kernel32.dll",SetLastError=true)] static extern uint WaitForSingleObject(IntPtr handle,uint milliseconds);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
  static readonly object outputLock=new object();
  static volatile bool stopping=false;
  static volatile int terminationError=0;
  static void Check(bool ok){if(!ok)throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error());}
  static void Emit(string value){lock(outputLock){Console.Out.WriteLine(value);Console.Out.Flush();}}
  static string Quote(string value){
    var result=new StringBuilder("\"");int slashes=0;
    foreach(char c in value){if(c=='\\'){slashes++;continue;}if(c=='\"'){result.Append('\\',slashes*2+1);result.Append(c);}else{result.Append('\\',slashes);result.Append(c);}slashes=0;}
    result.Append('\\',slashes*2);result.Append('"');return result.ToString();
  }
  static Thread Relay(IntPtr handle,string kind){
    var stream=new FileStream(new SafeFileHandle(handle,true),FileAccess.Read,4096,false);
    var thread=new Thread(()=>{try{using(stream){var buffer=new byte[4096];int count;while((count=stream.Read(buffer,0,buffer.Length))>0)Emit("{\"type\":\""+kind+"\",\"data\":\""+Convert.ToBase64String(buffer,0,count)+"\"}");}}catch(Exception error){Console.Error.WriteLine(error.GetType().Name);}finally{Emit("{\"type\":\""+kind+"-end\"}");}});
    thread.IsBackground=true;thread.Start();return thread;
  }
  public static int Session(){Emit("{\"type\":\"session\",\"sessionId\":"+System.Diagnostics.Process.GetCurrentProcess().SessionId+"}");return 0;}
  public static int Probe(){
    IntPtr job=IntPtr.Zero;
    try{
      job=CreateJobObject(IntPtr.Zero,null);Check(job!=IntPtr.Zero);
      var limits=new ExtendedLimits();limits.Basic.Flags=0x2000;
      Check(SetInformationJobObject(job,9,ref limits,(uint)Marshal.SizeOf(typeof(ExtendedLimits))));
      Accounting sample;Check(QueryInformationJobObject(job,1,out sample,(uint)Marshal.SizeOf(typeof(Accounting)),IntPtr.Zero));
      Emit("{\"type\":\"capabilities\",\"killOnClose\":true,\"active\":"+sample.Active+"}");return 0;
    }catch(Exception error){Console.Error.WriteLine(error.ToString());return 1;}
    finally{if(job!=IntPtr.Zero)CloseHandle(job);}
  }
  // Recovery uses the immutable random job name, never an unqualified PID.
  // Local named objects are session-scoped, so a different logon session must
  // retain the unknown outcome rather than infer absence in its own namespace.
  public static int Stop(string name,int session){
    IntPtr job=IntPtr.Zero;
    try{
      if(System.Diagnostics.Process.GetCurrentProcess().SessionId!=session)throw new InvalidOperationException("Windows session differs from the recorded owner");
      job=OpenJobObject(0x000c,false,name); // JOB_OBJECT_QUERY | JOB_OBJECT_TERMINATE
      if(job==IntPtr.Zero){
        int error=Marshal.GetLastWin32Error();if(error!=2)throw new System.ComponentModel.Win32Exception(error);
        Emit("{\"type\":\"recovered-stop\",\"active\":0,\"found\":false}");return 0;
      }
      Check(TerminateJobObject(job,1));
      var deadline=System.Diagnostics.Stopwatch.StartNew();
      while(true){
        Accounting sample;Check(QueryInformationJobObject(job,1,out sample,(uint)Marshal.SizeOf(typeof(Accounting)),IntPtr.Zero));
        if(sample.Active==0)break;
        if(deadline.ElapsedMilliseconds>=5000)throw new TimeoutException("Job stop confirmation timed out");Thread.Sleep(25);
      }
      Emit("{\"type\":\"recovered-stop\",\"active\":0,\"found\":true}");return 0;
    }catch(Exception error){Console.Error.WriteLine(error.ToString());return 1;}
    finally{if(job!=IntPtr.Zero)CloseHandle(job);}
  }
  public static int Run(string program,string[] args,string cwd,string name){
    IntPtr job=IntPtr.Zero,inputRead=IntPtr.Zero,inputWrite=IntPtr.Zero,outputRead=IntPtr.Zero,outputWrite=IntPtr.Zero,errorRead=IntPtr.Zero,errorWrite=IntPtr.Zero;
    ProcessInfo child=new ProcessInfo();FileStream input=null;Thread stdout=null,stderr=null;bool assigned=false;
    try{
      job=CreateJobObject(IntPtr.Zero,name);Check(job!=IntPtr.Zero);
      if(Marshal.GetLastWin32Error()==183)throw new InvalidOperationException("Job identity already exists");
      var limits=new ExtendedLimits();limits.Basic.Flags=0x2000; // JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE; no breakaway.
      Check(SetInformationJobObject(job,9,ref limits,(uint)Marshal.SizeOf(typeof(ExtendedLimits))));
      var security=new Security{Length=Marshal.SizeOf(typeof(Security)),Inherit=1};
      Check(CreatePipe(out inputRead,out inputWrite,ref security,0));Check(SetHandleInformation(inputWrite,1,0));
      Check(CreatePipe(out outputRead,out outputWrite,ref security,0));Check(SetHandleInformation(outputRead,1,0));
      Check(CreatePipe(out errorRead,out errorWrite,ref security,0));Check(SetHandleInformation(errorRead,1,0));
      var startup=new Startup{Size=Marshal.SizeOf(typeof(Startup)),Flags=0x100,Input=inputRead,Output=outputWrite,Error=errorWrite};
      var command=new StringBuilder(Quote(program));foreach(string arg in args)command.Append(" ").Append(Quote(arg));
      Check(CreateProcess(program,command,IntPtr.Zero,IntPtr.Zero,true,0x08000004,IntPtr.Zero,cwd,ref startup,out child));
      Check(AssignProcessToJobObject(job,child.Process));assigned=true;
      input=new FileStream(new SafeFileHandle(inputWrite,true),FileAccess.Write,4096,false);inputWrite=IntPtr.Zero;
      stdout=Relay(outputRead,"stdout");outputRead=IntPtr.Zero;stderr=Relay(errorRead,"stderr");errorRead=IntPtr.Zero;
      CloseHandle(inputRead);inputRead=IntPtr.Zero;CloseHandle(outputWrite);outputWrite=IntPtr.Zero;CloseHandle(errorWrite);errorWrite=IntPtr.Zero;
      var control=new Thread(()=>{try{string line;bool started=false;while((line=Console.In.ReadLine())!=null){
        if(line=="STOP")break;
        if(line=="START"){if(started)throw new InvalidOperationException("Already started");started=true;Check(ResumeThread(child.Thread)!=0xffffffff);continue;}
        if(line=="CLOSE_INPUT"){input.Close();continue;}
        if(line.StartsWith("INPUT:")){var bytes=Convert.FromBase64String(line.Substring(6));input.Write(bytes,0,bytes.Length);input.Flush();}
      }}catch(Exception){ }finally{stopping=true;if(!TerminateJobObject(job,1))terminationError=Marshal.GetLastWin32Error();}});control.IsBackground=true;control.Start();
      Emit("{\"type\":\"ready\",\"pid\":"+child.Pid+"}");
      uint prior=uint.MaxValue;bool primaryReported=false;
      while(true){
        if(terminationError!=0)throw new System.ComponentModel.Win32Exception(terminationError);
        Accounting sample;Check(QueryInformationJobObject(job,1,out sample,(uint)Marshal.SizeOf(typeof(Accounting)),IntPtr.Zero));
        if(sample.Active!=prior){prior=sample.Active;Emit("{\"type\":\"members\",\"active\":"+sample.Active+"}");}
        uint state=WaitForSingleObject(child.Process,0);Check(state!=0xffffffff);
        if(state==0&&!primaryReported){uint code;Check(GetExitCodeProcess(child.Process,out code));primaryReported=true;Emit("{\"type\":\"primary-exit\",\"code\":"+code+"}");}
        if(sample.Active==0)break;
        Thread.Sleep(50);
      }
      stdout.Join();stderr.Join();
      Emit("{\"type\":\"stopped\",\"active\":0,\"requested\":"+(stopping?"true":"false")+"}");
      return 0;
    }catch(Exception error){Console.Error.WriteLine(error.ToString());return 1;}
    finally{
      if(child.Process!=IntPtr.Zero&&!assigned)TerminateProcess(child.Process,1);
      if(job!=IntPtr.Zero)CloseHandle(job);
      if(child.Thread!=IntPtr.Zero)CloseHandle(child.Thread);if(child.Process!=IntPtr.Zero)CloseHandle(child.Process);
      foreach(var handle in new[]{inputRead,inputWrite,outputRead,outputWrite,errorRead,errorWrite})if(handle!=IntPtr.Zero)CloseHandle(handle);
      if(input!=null)input.Dispose();
    }
  }
}`;

export const windowsProcessOwnerBootstrap=String.raw`
$ErrorActionPreference='Stop'
$source=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String([Console]::In.ReadLine()))
Import-Module ($PSHOME+'\Modules\Microsoft.PowerShell.Utility\Microsoft.PowerShell.Utility.psd1')
$request=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String([Console]::In.ReadLine())) | ConvertFrom-Json
if($request.operation -eq 'session'){
  [Console]::Out.WriteLine('{"type":"session","sessionId":'+[Diagnostics.Process]::GetCurrentProcess().SessionId+'}')
  exit 0
}
Add-Type -TypeDefinition $source
if($request.operation -eq 'probe'){exit [ZelosProcessOwner]::Probe()}
if($request.operation -eq 'stop'){exit [ZelosProcessOwner]::Stop([string]$request.name,[int]$request.sessionId)}
exit [ZelosProcessOwner]::Run([string]$request.program,[string[]]$request.args,[string]$request.cwd,[string]$request.name)
`;
