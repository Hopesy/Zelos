import { spawn, type ChildProcess } from "node:child_process";
import {executionDocker, managedExecution} from './managed-execution.mjs';
import { mkdir, mkdtemp, rm } from "./guarded-fs.mjs";
import { join, relative, resolve, posix } from "node:path";
import { randomUUID, createHash } from "node:crypto";
import { nodeWorkerArgs } from './node-worker.js';
import {prepareBuiltinCapability} from './builtin-capabilities.mjs';
import {capabilityCache} from './capability-artifacts.mjs';
import {preparationUpdate} from './resource-preparation.mjs';
import {ProcessStorage} from './storage-process.mjs';
import {createOwnedMcpProcess} from './mcp-owned-process.js';
import {nativeSandboxFilesystem,nativeExecutable,sandboxEnvironment,verifySandboxFiles} from './native-sandbox-policy.js';
import {
  mcpConnection,
  mcpOperation,
  redactMcp,
  resolveMcpConnection,
  type McpConnection,
  type McpOperation,
} from "./mcp-schema.js";

type RuntimeInput = {
  connection: McpConnection;
  operation: McpOperation;
  cwd?: string;
  stateDir: string;
  cloud: boolean;
  timeoutMs: number;
  sessionKey?: string;
  accessToken?: string;
  container?:{image:string;mounts:string[];cwd:string;namespace:string};
  scope?:{taskId?:string;workspaceId?:string;runId?:string};
  documentDirectory?:string;
  nativeSandbox?:{settingsVersion:string};
};
type McpSession = {
  key: string;
  signature: string;
  child: {
    pid?:number;connected:boolean;closed?:boolean;exitCode:number|null;signalCode:NodeJS.Signals|null;stderr:ChildProcess['stderr'];
    on(event:string,listener:(...args:any[])=>void):unknown;once(event:string,listener:(...args:any[])=>void):unknown;off(event:string,listener:(...args:any[])=>void):unknown;
    send(message:any,callback?:(error:Error|null)=>void):boolean;kill(signal?:NodeJS.Signals):boolean;
  };
  budget?:Awaited<ReturnType<ProcessStorage['prepare']>>;
  directory: string;
  root: string;
  ready: boolean;
  exited: Promise<void>;
  closing?: Promise<void>;
  idle?: NodeJS.Timeout;
  containerName?:string;
  stderr: string;
  scope?:RuntimeInput['scope'];
  nativeSandbox?:RuntimeInput['nativeSandbox'];
  documentRuntime?:string|null;
};

/** Each conversation/server owns a process and a private runtime directory.
 * Keep stateful stdio tools across turns until idle eviction or invalidation. */
export class McpRuntime {
  private sessions = new Map<string, McpSession>();
  private closingSessions = new Set<McpSession>();
  private busy = new Set<string>();
  private creation: Promise<unknown> = Promise.resolve();
  private closing = false;
  private localProcesses=new Map<string,ProcessStorage>();
  constructor(private maxSessions = 16,private processes?:ProcessStorage) {}
  async closeMatching(predicate: (key: string,scope?:RuntimeInput['scope']) => boolean) {
    await Promise.all(
      [...new Set([...this.sessions.values(), ...this.closingSessions])]
        .filter((session) => predicate(session.key,session.scope))
        .map((session) => this.dispose(session)),
    );
  }
  async close() {
    this.closing = true;
    await this.creation;
    await this.closeMatching(() => true);
  }
  private stop(child: ChildProcess) {
    if (child.connected) child.send({ type: "close" }, () => {});
    const timer = setTimeout(() => {
      if (!child.pid || child.exitCode !== null || child.signalCode !== null)
        return;
      if (process.platform === "win32") {
        const killer = spawn(
          "taskkill",
          ["/PID", String(child.pid), "/T", "/F"],
          { windowsHide: true, stdio: "ignore" },
        );
        killer.on("error", () => child.kill());
      } else {
        try {
          process.kill(-child.pid, "SIGKILL");
        } catch {
          child.kill("SIGKILL");
        }
      }
    }, 2500);
    timer.unref();
    child.once("exit", () => clearTimeout(timer));
  }
  private dispose(session: McpSession): Promise<void> {
    if (session.closing) return session.closing;
    clearTimeout(session.idle);
    if (this.sessions.get(session.key) === session)
      this.sessions.delete(session.key);
    this.closingSessions.add(session);
    if(!session.budget)this.stop(session.child as ChildProcess);
    return (session.closing = (async () => {
      if(session.budget){
        // Let Pi close stdio first so durable services release their own locks.
        // The Job remains the final bounded stop proof and lease owner.
        if(session.child.connected){
          session.child.send({type:'close'},()=>{});
          await new Promise<void>(resolve=>{const timer=setTimeout(resolve,2500);session.exited.then(()=>{clearTimeout(timer);resolve();});});
        }
        await session.budget.finish();
      }
      await session.exited;
      if(session.containerName)await executionDocker(['rm','-f',session.containerName],{windowsHide:true,timeout:10000}).catch(error=>{if(managedExecution())throw error;});
      const rel = relative(session.root, session.directory);
      if (rel.startsWith("session-") && !rel.includes(".."))
        await rm(session.directory, {
          recursive: true,
          force: true,
          maxRetries: 3,
          retryDelay: 100,
        }).catch(() => {});
    })().then(()=>{this.closingSessions.delete(session);},error=>{session.closing=undefined;throw error;}));
  }
  private create(key: string, signature: string, input: RuntimeInput) {
    // Serialize allocation so simultaneous conversations cannot overrun the
    // process pool while their private directories are being created.
    const created = this.creation.then(() => this.createSession(key, signature, input));
    this.creation = created.catch(() => {});
    return created;
  }
  private async createSession(
    key: string,
    signature: string,
    input: RuntimeInput,
  ): Promise<McpSession> {
    if (this.closing) throw Error("MCP 正在关闭");
    if (this.sessions.size >= this.maxSessions) {
      const idle = [...this.sessions.values()].find(session => !this.busy.has(session.key) && !session.closing);
      if (!idle) throw Error("MCP 正在处理其他调用，请稍后重试");
      await this.dispose(idle);
    }
    const root = resolve(input.stateDir, "mcp");
    await mkdir(root, { recursive: true });
    let processes=this.processes||this.localProcesses.get(resolve(input.stateDir));
    if(!processes){processes=new ProcessStorage(input.stateDir);this.localProcesses.set(resolve(input.stateDir),processes);}
    const budget=process.platform==='win32'&&!input.cloud?await processes.prepare({...input.scope,project:input.cwd,
      paths:input.documentDirectory?[input.documentDirectory]:[],category:'mcp'}):undefined;
    const directory = budget?(input.nativeSandbox?join(budget.privateRoot,'work'):budget.privateRoot):await mkdtemp(join(root, "session-"));
    // Do not inherit provider keys, backend secrets or device credentials.
    let env: NodeJS.ProcessEnv = {};
    for (const key of [
      "PATH",
      "Path",
      "SystemRoot",
      "SYSTEMROOT",
      "WINDIR",
      "COMSPEC",
      "PATHEXT",
      "TEMP",
      "TMP",
      "TMPDIR",
      "LANG",
      "ZELOS_SANDBOX_RUNTIME",
    ])
      if (process.env[key]) env[key] = process.env[key];
    // Only the trusted host transport gets service credentials. The MCP
    // program receives its explicitly configured env through bootstrap stdin.
    if (input.container && managedExecution()) for (const key of ['ZELOS_SANDBOX_BROKER_MODE', 'ZELOS_SANDBOX_BROKER_SOCKET', 'ZELOS_SANDBOX_BROKER_TOKEN']) env[key] = process.env[key];
    if (process.env.NODE_ENV === "test") {
      env.NODE_ENV = "test";
      env.ZELOS_TEST_ALLOW_LOOPBACK = process.env.ZELOS_TEST_ALLOW_LOOPBACK;
    }
    let child:McpSession['child'];
    let documentRuntime:string|null|undefined;
    try {
      const kind=input.connection.transport==='stdio'&&input.connection.command==='zelos-document-mcp'?input.connection.args?.[0]:undefined;
      if(input.nativeSandbox){
        if(!budget||!input.cwd)throw Object.assign(Error('当前 MCP 执行平台尚未配置所请求的原生沙箱'),{code:'EXECUTION_SANDBOX_PLATFORM'});
        await mkdir(directory);await verifySandboxFiles(input.cwd);
        if(['cad','pdf'].includes(kind||''))documentRuntime=await prepareBuiltinCapability(kind==='cad'?'cad':'pdf-connector',{cache:capabilityCache(input.stateDir),use:budget.resources,signal:budget.signal});
        if(input.documentDirectory)await mkdir(input.documentDirectory,{recursive:true});
        env=sandboxEnvironment(process.env,env,budget.temporary);
      }
      const configured=input.nativeSandbox?resolveMcpConnection(input.connection):input.connection;
      const executable=input.nativeSandbox&&configured.transport==='stdio'&&configured.command!=='zelos-document-mcp'
        ?await nativeExecutable(configured.command,input.cwd!,{...env,...configured.env}):undefined;
      const filesystem=input.nativeSandbox?await nativeSandboxFilesystem({root:input.cwd!,state:input.stateDir,temporary:budget!.temporary,
        readonly:[...documentRuntime?[documentRuntime]:[],...executable?[executable]:[]],writable:[directory,...input.documentDirectory?[input.documentDirectory]:[]]}):undefined;
      child = budget?await createOwnedMcpProcess(budget,env,filesystem,directory):spawn(
      process.execPath,
      nodeWorkerArgs(new URL("./mcp-runner.mjs", import.meta.url)),
      {
        cwd: directory,
        env,
        windowsHide: true,
        detached: process.platform !== "win32",
        stdio: ["ignore", "ignore", "pipe", "ipc"],
      },
    ); }catch(error){if(budget)await budget.finish();else await rm(directory,{recursive:true,force:true});throw error;}
    child.on("error", () => {});
    const exited = child.closed?Promise.resolve():new Promise<void>(done=>child.once('close',()=>done()));
    const session: McpSession = {
      key,
      signature,
      child,
      directory,
      root,
      ready: false,
      exited,
      containerName:input.container?'zelos-mcp-'+randomUUID():undefined,
      stderr: '',
      budget,
      scope:input.scope,
      nativeSandbox:input.nativeSandbox,documentRuntime,
    };
    child.stderr?.setEncoding('utf8');
    child.stderr?.on('data', chunk => { session.stderr = (session.stderr + chunk).slice(-4000); });
    this.sessions.set(key, session);
    child.once("close", () => {
      void this.dispose(session).catch(()=>{});
    });
    return session;
  }
  async request(
    input: RuntimeInput,
    signal?: AbortSignal,
    update?: (value: any) => void,
  ) {
    const connection = mcpConnection.parse(input.connection),
      operation = mcpOperation.parse(input.operation);
    if(input.nativeSandbox&&(input.cloud||connection.transport!=='stdio'||process.platform!=='win32'))throw Object.assign(Error('当前 MCP 入口尚未配置所请求的原生沙箱'),{code:'EXECUTION_SANDBOX_PLATFORM'});
    if (input.cloud && connection.transport === "stdio"&&!input.container)
      throw Error("云端 MCP 命令必须在所属工作空间容器内执行");
    if (this.closing) throw Error("MCP 正在关闭");
    signal?.throwIfAborted();
    const key = input.sessionKey || randomUUID();
    if (this.busy.has(key))
      throw Error("同一 MCP 会话正在执行，请等待当前调用完成");
    this.busy.add(key);
    let session: McpSession | undefined,
      success = false;
    try {
      const identity=[
            connection,
            input.cwd,
            input.cloud,
            input.timeoutMs,
            input.container,
            resolve(input.stateDir),
          ];
      const dataSignature=createHash('sha256').update(JSON.stringify(identity)).digest('hex');
      const signature=input.nativeSandbox?createHash('sha256').update(JSON.stringify([...identity,input.nativeSandbox])).digest('hex'):dataSignature;
      session = this.sessions.get(key);
      if(session&&JSON.stringify(session.nativeSandbox)!==JSON.stringify(input.nativeSandbox)){await this.dispose(session);session=undefined;}
      // Conversations retain their MCP state across turns. Remember the latest
      // run for release fencing while preserving the existing client process.
      if(session)session.scope=input.scope;
      if (operation.action === 'catalog' && !session) return { connected: false };
      if (session && session.signature !== signature)
        throw Error("MCP 会话配置已变化，请开始新的执行");
      const documentKind=connection.transport==='stdio'&&connection.command==='zelos-document-mcp'?connection.args?.[0]:undefined;
      const preparing=!session;
      const persistentDocumentDirectory=input.sessionKey&&!input.container&&['cad','pdf'].includes(documentKind||'')
        ?join(resolve(input.stateDir),'mcp','document-services',createHash('sha256').update(JSON.stringify([key,dataSignature])).digest('hex')):undefined;
      session ||= await this.create(key, signature, {...input,documentDirectory:persistentDocumentDirectory});
      const documentRuntime = session.documentRuntime ?? (preparing && !input.container && ['cad','pdf'].includes(documentKind || '')
        ? await prepareBuiltinCapability(documentKind==='cad'?'cad':'pdf-connector',{signal:session.budget?AbortSignal.any([session.budget.signal,...signal?[signal]:[]]):signal,cache:capabilityCache(input.stateDir),use:session.budget?.resources,progress:(value:any)=>update?.(preparationUpdate(value))}) : undefined);
      signal?.throwIfAborted();
      // The engine owns durable documents/jobs. Its data survives transport
      // eviction and host restart, while probes remain disposable. Scope by the
      // authenticated task/connection identity and its filesystem authority.
      const documentScope = createHash('sha256').update(JSON.stringify([key,dataSignature])).digest('hex');
      const documentStateDirectory = input.sessionKey
        ? input.container
          ? posix.join(input.container.cwd,'.zelos','document-services',documentScope)
          : join(resolve(input.stateDir),'mcp','document-services',documentScope)
        : input.container ? '/tmp/zelos-document-services' : session.directory;
      const active = session,
        child = active.child,
        id = randomUUID();
      clearTimeout(active.idle);
      if(active.budget)signal=signal?AbortSignal.any([signal,active.budget.signal]):active.budget.signal;
      const result = await new Promise<any>((resolveResult, reject) => {
        let settled = false;
        const finish = (error?: Error, result?: any) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          signal?.removeEventListener("abort", abort);
          child.off("message", message);
          child.off("exit", exit);
          child.off("error", failed);
          error ? reject(error) : resolveResult(result);
        };
        const error = (message: string) =>
          Object.assign(Error(message), {
            code:
              operation.action === "call" ? "EXECUTION_UNCERTAIN" : "MCP_ERROR",
          });
        const abort = () => {
          if (child.connected) child.send({ type: "cancel" }, () => {});
          finish(
            error(
              operation.action === "call"
                ? "MCP 调用已取消或超时，操作可能已生效，请先核对结果"
                : "MCP 连接已取消或超时",
            ),
          );
        };
        const startupError = () => Object.assign(Error('MCP 客户端启动失败' + (active.stderr ? '\n' + redactMcp(active.stderr, connection, [input.accessToken || '']) : '')), { code: 'MCP_START_FAILED' });
        const exit = () => finish(active.ready ? error("MCP 进程已退出，调用结果未确认") : startupError());
        const failed = () => finish(active.ready ? error("无法连接 MCP 客户端进程") : startupError());
        const send = () => {
          if (!child.connected) return exit();
          child.send({ type: "request", id, operation, accessToken: input.accessToken }, (err) => {
            if (err) failed();
          });
        };
        const message = (raw: any) => {
          // IDs are protocol routing data. Redact payloads only: short env values
          // (e.g. "1") must never alter the correlation ID and strand a request.
          const value = raw;
          if (value.type === "ready") {
            active.ready = true;
            send();
          } else if (value.type === "update" && value.id === id) {
            timer.refresh();
            update?.(redactMcp(value.result, connection, [input.accessToken || '']));
          } else if(value.type==='log'&&value.id===id){
            const log=redactMcp(value.result,connection,[input.accessToken||'']);
            update?.({content:[{type:'text',text:String(log.text||log.data||'').slice(-4000)}],details:{mcpLog:log}});
          } else if (value.type === "result" && value.id === id)
            finish(undefined, operation.action === 'oauth' ? value.result : redactMcp(value.result, connection, [input.accessToken || '']));
          else if (value.type === "error" && (!value.id || value.id === id))
            finish(value.code === 'MCP_CATALOG_CHANGED' ? Object.assign(Error('MCP 工具定义已变化，本次尚未执行；请使用更新后的工具重新调用'), { code: value.code })
              : value.code === 'MCP_AUTH_REQUIRED' ? Object.assign(Error('MCP 服务需要登录，请在 MCP 设置中登录后继续'), { code: value.code, authChallenge: redactMcp(value.authChallenge || {}, connection, [input.accessToken || '']) })
              : error(operation.action === 'oauth' ? 'MCP 登录未完成，请检查服务的 OAuth 配置后重试' : redactMcp(String(value.error).slice(0, 4000), connection, [input.accessToken || ''])));
        };
        const timer = setTimeout(abort, input.timeoutMs + 15000);
        signal?.addEventListener("abort", abort, { once: true });
        child.on("message", message);
        child.once("exit", exit);
        child.once("error", failed);
        if (signal?.aborted) abort();
        else if (active.ready) send();
        else if (child.connected)
          child.send(
            {
              type: "init",
              connection,
              directory: active.directory,
              cwd: input.cwd || active.directory,
              cloud: input.cloud,
              container:input.container?{...input.container,name:active.containerName}:undefined,
              timeoutMs: input.timeoutMs,
              documentRuntime,
              documentStateDirectory,
            },
            (err) => {
              if (err) failed();
            },
          );
        else failed();
      });
      await active.budget?.check();
      success = true;
      return result;
    } catch (error: any) {
      // This rejection proves tools/call was not sent. Keep the live catalog and
      // stdio state so the next safe boundary can load its replacement schema.
      if (error.code === 'MCP_CATALOG_CHANGED') success = true;
      throw error;
    } finally {
      try { if (session) {
        if (!input.sessionKey || !success || session.closing)
          await this.dispose(session);
        else {
          // Map order tracks recent use; only idle sessions can be evicted.
          this.sessions.delete(session.key);
          this.sessions.set(session.key, session);
          session.idle = setTimeout(() => {
            void this.dispose(session!).catch(()=>{});
          }, 10 * 60_000);
          session.idle.unref();
        }
      } } finally { this.busy.delete(key); }
    }
  }
}
