import {
  BadRequestException,
  Inject,
  Injectable,
  Optional,
  ServiceUnavailableException,
} from "@nestjs/common";
import { mkdir, realpath, lstat } from "./guarded-fs.mjs";
import { resolve, relative, sep, posix } from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { executionDocker, executionSpawn, managedExecution } from './managed-execution.mjs';
import { logicalMount, relativeExecutionPath } from './execution-layout.mjs';
import { Config } from "./config.js";
import { workspacePath } from "./workspace.js";
import { remoteRequest } from "./http.js";
import { taskWorkspaceRoot, type WorkspaceScope } from "./workspace-catalog.js";
import { SandboxService } from "./sandbox.js";
import { consumeRunnerOutput } from './runner-output.js';
import type { CommandOutputSink } from './command-logs.js';
import { executionTimeoutMs } from './execution-timing.js';
import { Database } from './database.js';
import { RuntimeCapacity } from './runtime-capacity.js';
import { isolatedSubtask } from './subtask-workspace.js';
import { sandboxIsolation, sandboxPolicyIdentity, sandboxPolicyLabel } from './sandbox-policy.mjs';
import {executionContext} from './workspace-execution-settings.js';
import { createExecutionStorage, listExecutionStorage } from './storage-execution.mjs';
const docker = (args: string[], timeout = 15000) =>
  executionDocker(args, {
    timeout,
    maxBuffer: 8 * 1024 * 1024,
    windowsHide: true,
  });
type TaskScope = WorkspaceScope;
type Workspace = {
  key: string;
  name: string;
  root: string;
  storage: Awaited<ReturnType<typeof createExecutionStorage>>;
  lastUsed: number;
  busy: boolean;
  preview?: number;
  retiring?: boolean;
};
@Injectable()
export class WorkspacesService {
  private fileOperations = new Map<string, Promise<unknown>>();
  private workspaces = new Map<string, Workspace>();
  private creating = new Map<string, Promise<Workspace>>();
  private cleanup?: NodeJS.Timeout;
  private readonly namespace: string;
  private readonly capacity=new RuntimeCapacity(Math.max(1,Math.min(64,Number(process.env.CLOUD_ENVIRONMENT_CAPACITY)||4)));
  private closing=false;
  constructor(@Inject(Config) private config: Config, @Inject(SandboxService) private sandbox: SandboxService,@Optional() @Inject(Database) private db?:Database) {
    this.namespace = createHash("sha256")
      .update(config.dataDir)
      .digest("hex")
      .slice(0, 20);
  }
  /** Directory as seen by the execution transport, shared with the Pi tool description. */
  shellWorkingDirectory(_task: TaskScope): string {
    return '/work';
  }
  private control(args:string[],timeout=15000) { return docker(args,timeout); }
  private spawnCommand(name:string) { return executionSpawn(["exec", "-i", name, "node", "/opt/zelos/runner.mjs"], { windowsHide:true,stdio:["pipe","pipe","pipe"] }); }
  private async removeEnvironment(name:string) {
    try { await this.control(['rm','-f',name]); }
    catch(error) {
      // A successful complete listing confirms an already removed generation.
      const result=await this.control(['ps','-aq','--filter',`label=zelos.workspace=${this.namespace}`]);
      for(const id of result.stdout.trim().split(/\s+/).filter(Boolean)) {
        const item=JSON.parse((await this.control(['inspect',id])).stdout)[0];
        if(String(item.Name).replace(/^\//,'')===name)throw error;
      }
    }
  }
  private monitor(state:Workspace) {
    state.storage.start(async()=>{await this.stop(state.name,'failed');});
  }
  async onApplicationBootstrap() {
    if (process.env.NODE_ENV === 'cli') return;
    // Reconnect registered, idle environments. A crashed command has unknown
    // process state, so only its compute is replaced; durable files remain.
    try {
      const result = await this.control(
        ["ps", "-aq", "--filter", `label=zelos.workspace=${this.namespace}`],
        3000,
      );
      const ids = result.stdout
        .trim()
        .split(/\s+/)
        .filter((id) => /^[a-f0-9]{12,64}$/.test(id));
      const environments=new Map<string,any>();
      for(const id of ids){const item=JSON.parse((await this.control(['inspect',id])).stdout)[0];environments.set(String(item.Name||'').replace(/^\//,''),item);}
      const records=(await listExecutionStorage(this.config.dataDir)).filter(row=>row.external.key.startsWith(`zelos-work-${this.namespace}-`));
      for(const record of records) {
        const {name,key,path:root}=record.external;
        // Every recorded generation is protected from the legacy cleanup, including
        // another live host's generation or an unavailable coordination record.
        const inspected=environments.get(name);environments.delete(name);
        let storage:Workspace['storage']|undefined;
        try {
          storage=await createExecutionStorage(this.config.dataDir,{key,name,root,scope:record.scope},{record});
          const registered=await this.db?.one('SELECT * FROM cloud_environments WHERE name=$1',[name]);
          const valid=registered&&!registered.busy&&registered.root===root&&inspected?.State.Running&&inspected.HostConfig.NetworkMode==='none'&&inspected.HostConfig.ReadonlyRootfs&&inspected.Image===registered.image&&inspected.Config.User==='1000:1000'&&inspected.Config.Labels?.[sandboxPolicyLabel]===sandboxPolicyIdentity()&&(!process.env.ZELOS_SANDBOX_RUNTIME||inspected.HostConfig.Runtime===process.env.ZELOS_SANDBOX_RUNTIME);
          if(!valid){await storage.stop(()=>this.removeEnvironment(name),'cancelled');await this.db?.query('DELETE FROM cloud_environments WHERE name=$1',[name]);continue;}
          if(!inspected.State.Paused)await this.control(['pause',name]);
          await storage.check();
          const state:Workspace={key,name,root,storage,lastUsed:Date.now(),busy:false,preview:registered.preview_port||undefined};
          this.workspaces.set(key,state);this.capacity.restore(key);
          await this.control(['unpause',name]);this.monitor(state);
        } catch(error) {
          if(storage){
            try {await storage.stop(()=>this.removeEnvironment(name),'failed');this.workspaces.delete(key);this.capacity.release(key);await this.db?.query('DELETE FROM cloud_environments WHERE name=$1',[name]);}
            catch {this.workspaces.set(key,{key,name,root,storage,lastUsed:Date.now(),busy:true,retiring:true});this.capacity.restore(key);}
          }
        }
      }
      for(const name of environments.keys()) {
        await this.removeEnvironment(name);
        await this.db?.query("UPDATE cloud_environments SET state='sleeping',busy=false,preview_port=NULL,updated=now() WHERE name=$1",[name]);
      }
    } catch {}
    this.cleanup = setInterval(() => {
      for (const state of this.workspaces.values())
        if (state.retiring || !state.busy && !state.preview && Date.now() - state.lastUsed > 30 * 60 * 1000)
          void this.stop(state.name).catch(() => {});
    }, 60000);
    this.cleanup.unref();
  }
  private identity(task: TaskScope) {
    if (
      !/^[a-f0-9-]{36}$/.test(task.id) ||
      !/^[a-f0-9-]{36}$/.test(task.owner_id)
      || (task.workspace_id && !/^[a-f0-9-]{36}$/.test(task.workspace_id))
    )
      throw new BadRequestException("工作空间标识无效");
    return `zelos-work-${this.namespace}-${isolatedSubtask(task) ? task.id : task.workspace_id || task.id}`;
  }
  async mount(root: string, target = '/work', readOnly = false) {
    if (managedExecution()) {
      const path = relativeExecutionPath(this.config.dataDir, root);
      if (!path) throw new BadRequestException('执行目录不在允许的数据范围内');
      return logicalMount(path, target, readOnly);
    }
    if (/[\n\r,]/.test(root))
      throw new BadRequestException("工作空间路径包含不支持的字符");
    if (process.env.HOSTNAME) {
      try {
        const result = await this.control(
          ["inspect", "--format", "{{json .Mounts}}", process.env.HOSTNAME],
          3000,
        );
        const mounts = JSON.parse(result.stdout)
          .filter(
            (m: any) =>
              root === m.Destination || root.startsWith(m.Destination + "/"),
          )
          .sort(
            (a: any, b: any) => b.Destination.length - a.Destination.length,
          );
        const mount = mounts[0];
        if (mount) {
          const sub = relative(mount.Destination, root).replaceAll("\\", "/");
          if (mount.Type === "volume")
            return `type=volume,source=${mount.Name},volume-subpath=${sub},target=${target}${readOnly ? ',readonly' : ''}`;
          if (mount.Type === "bind")
            return `type=bind,source=${posix.join(mount.Source, sub)},target=${target}${readOnly ? ',readonly' : ''}`;
        }
      } catch {}
    }
    if (process.env.NODE_ENV === "production")
      throw new ServiceUnavailableException(
        "无法定位持久工作空间的数据卷，请检查 Docker socket 与应用数据卷",
      );
    return `type=bind,source=${root},target=${target}${readOnly ? ',readonly' : ''}`;
  }
  private async ensure(task: TaskScope,signal?:AbortSignal,update?:(value:any)=>void): Promise<Workspace> {
    if(this.closing)throw new ServiceUnavailableException('云端服务正在重启');
    const key = this.identity(task),
      existing = this.workspaces.get(key);
    if (existing) {
      existing.lastUsed = Date.now();
      return existing;
    }
    if (this.creating.has(key)) return this.creating.get(key)!;
    const creation = (async () => {
      const name=key+'-'+randomUUID().replaceAll('-','');
      let storage:Workspace['storage']|undefined,started=false;
      if(this.workspaces.size>=this.capacity.limit){
        const idle=[...this.workspaces.values()].filter(s=>!s.busy&&!s.preview).sort((a,b)=>a.lastUsed-b.lastUsed)[0];
        if(idle)await this.stop(idle.name);
        else update?.({type:'progress',message:'正在等待可用的云端环境，当前进度已保留'});
      }
      await this.capacity.acquire(key,signal);
      try{
      // Only all-mode workspaces depend on the independent service.
      const status = await this.sandbox.status('workspace');
      if (!status.available) throw new ServiceUnavailableException(`${status.message} ${status.setupHint}`);
      const base = taskWorkspaceRoot(this.config.dataDir, task);
      await mkdir(base, { recursive: true });
      const root = await realpath(base);
      if (root !== base)
        throw new BadRequestException("工作空间不能是符号链接");
      const mount = await this.mount(root);
      const input = await workspacePath(root, 'input');
      await mkdir(input, { recursive: true });
      const inputMount = await this.mount(input, '/work/input', true);
      const image=JSON.parse((await this.control(['image','inspect',process.env.SANDBOX_IMAGE||'zelos-app:0.1.0'])).stdout)[0].Id;
      const scope={ownerId:task.owner_id,workspaceId:task.workspace_id||(isolatedSubtask(task)?task.parent_task_id!:task.id),...(isolatedSubtask(task)||!task.workspace_id?{taskId:task.id}:{})};
      storage=await createExecutionStorage(this.config.dataDir,{key,name,root,scope});
      signal?.throwIfAborted();await storage.check();
      if(this.db)await this.db.query(`INSERT INTO cloud_environments(name,owner_id,task_id,workspace_id,root,image,state) VALUES($1,$2,$3,$4,$5,$6,'starting')
        ON CONFLICT(name) DO UPDATE SET root=$5,image=$6,state='starting',busy=false,preview_port=NULL,updated=now()`,[name,task.owner_id,task.id,task.workspace_id||null,root,image]);
      try {
        started=true;
        await this.control(
          [
            "run",
            "-d",
            "--name",
            name,
            "--label",
            `zelos.workspace=${this.namespace}`,
            ...sandboxIsolation('workspace'),
            "--ulimit",
            "fsize=134217728:134217728",
            "--tmpfs",
            "/tmp:rw,size=256m,uid=1000,gid=1000,mode=1777",
            "--mount",
            mount,
            '--mount', inputMount,
            "--entrypoint",
            "node",
            image,
            "-e",
            "setInterval(()=>{},60000)",
          ],
          30000,
        );
      } catch {
        throw new ServiceUnavailableException(
          "无法创建持续工作空间，请确认 Docker 和执行镜像已就绪",
        );
      }
      const state:Workspace = { key, name, root, storage, lastUsed: Date.now(), busy: false };
      this.workspaces.set(key, state);
      await this.db?.query("UPDATE cloud_environments SET state='running',updated=now() WHERE name=$1",[name]);
      this.monitor(state);
      return state;
      }catch(error){
        let retained=false;
        if(storage)try {await storage.stop(()=>started?this.removeEnvironment(name):Promise.resolve(),'failed');}
        catch {retained=true;this.workspaces.set(key,{key,name,root:storage.external.path,storage,lastUsed:Date.now(),busy:true,retiring:true});}
        if(!retained){this.workspaces.delete(key);this.capacity.release(key);await this.db?.query('DELETE FROM cloud_environments WHERE name=$1',[name]).catch(()=>{});}throw error;
      }
    })();
    this.creating.set(key, creation);
    try {
      return await creation;
    } finally {
      this.creating.delete(key);
    }
  }
  async run(
    task: TaskScope,
    config: any,
    signal?: AbortSignal,
    update?: (value: any) => void,
    onOutput?: CommandOutputSink,
  ) {
    signal?.throwIfAborted();
    const timeoutMs = executionTimeoutMs(config.timeoutSeconds);
    const state = await this.ensure(task,signal,update);
    signal?.throwIfAborted();
    signal=signal?AbortSignal.any([signal,state.storage.signal]):state.storage.signal;
    signal?.throwIfAborted();
    if (state.busy)
      throw new ServiceUnavailableException("当前工作空间仍有命令运行");
    state.busy = true;
    state.lastUsed = Date.now();
    try {
      await this.db?.query('UPDATE cloud_environments SET busy=true,updated=now() WHERE name=$1',[state.name]);
      signal?.throwIfAborted();
      return await new Promise<any>((done, reject) => {
        const child = this.spawnCommand(state.name);
        let finished = false,
          received = 0,
          requests = 0;
        let reading: Promise<void> = Promise.resolve();
        let pendingResult: any;
        const network = new AbortController();
        const finish = (error?: Error, value?: any) => {
          if (finished) return;
          finished = true;
          if(!error&&config.kind==='preview')state.preview=config.port;
          clearTimeout(timeout);
          network.abort();
          signal?.removeEventListener("abort", abort);
          child.stdin.destroy();
          child.kill();
          child.stdout.destroy();
          const cleanup = error ? this.stop(state.name) : Promise.resolve();
          void Promise.all([reading.catch(() => {}), cleanup]).then(() => (error ? reject(error) : done(value)), failure => reject(failure));
        };
        const abort = () =>
          finish(state.storage.signal.aborted ? state.storage.signal.reason : new BadRequestException("工作空间执行已停止，文件已保留"));
        const timeout = timeoutMs === undefined ? undefined : setTimeout(
          () =>
            finish(
              Object.assign(new BadRequestException(
                `命令超过指定的 ${config.timeoutSeconds} 秒，进程已停止，文件已保留`,
              ), { code: 'COMMAND_TIMEOUT' }),
            ),
          timeoutMs,
        );
        signal?.addEventListener("abort", abort, { once: true });
        child.on("error", () =>
          finish(new ServiceUnavailableException("无法连接执行容器")),
        );
        child.stdin.on("error", () => {});
        reading = consumeRunnerOutput(child.stdout, message => {
              if (finished) return false;
              if (message.type === "fetch" && config.kind === "install") {
                const url = new URL(message.url);
                if (
                  url.protocol !== "https:" ||
                  url.hostname !== "registry.npmjs.org" ||
                  url.port ||
                  url.username ||
                  url.password ||
                  ++requests > 350
                )
                  throw Error("Registry request rejected");
                void remoteRequest(url.href, {
                  signal: network.signal,
                  maxBytes: 20 * 1024 * 1024,
                  redirects: 0,
                  timeout: 30000,
                })
                  .then((response) => {
                    received += response.body.length;
                    if (received > 160 * 1024 * 1024)
                      throw Error("依赖下载合计超过 160 MB");
                    if (!finished)
                      child.stdin.write(
                        JSON.stringify({
                          type: "fetch-result",
                          id: message.id,
                          status: response.status,
                          headers: {
                            "content-type":
                              response.headers["content-type"] ||
                              "application/octet-stream",
                          },
                          body: response.body.toString("base64"),
                        }) + "\n",
                      );
                  })
                  .catch(() => {
                    if (!finished)
                      child.stdin.write(
                        JSON.stringify({
                          type: "fetch-result",
                          id: message.id,
                          error: "公共依赖下载失败或超过限制",
                        }) + "\n",
                      );
                  });
              } else if (message.type === "progress") update?.(message);
              else if (message.type === "result") {
                if (managedExecution()) pendingResult = message;
                else finish(undefined, message);
              }
              else if (message.type === "error")
                finish(
                  new BadRequestException(
                    String(message.message).slice(0, 600),
                  ),
                );
              return !finished;
        }, onOutput);
        void reading.catch(error => finish(new BadRequestException(error.message || '工作空间输出协议无效')));
        child.stderr.resume();
        child.on("close", code => {
          void reading.catch(() => {}).then(() => {
            if (!finished) {
              if (managedExecution() && code === 0 && pendingResult) finish(undefined, pendingResult);
              else finish(new BadRequestException("工作空间进程已退出或执行确认失败，未重放任务"));
            }
          });
        });
        if (signal?.aborted) abort();
        child.stdin.write(
          JSON.stringify({ ...config, env:{...executionContext.getStore()?.settings.env,...config.env},persistent: true }) + "\n",
        );
      });
    } finally {
      state.busy = false;
      state.lastUsed = Date.now();
      await this.db?.withoutExecution(()=>this.db!.query('UPDATE cloud_environments SET busy=false,updated=now() WHERE name=$1',[state.name]));
      if(this.capacity.waiting&&!state.preview&&config.kind!=='preview')await this.stop(state.name);
    }
  }
  async status(task: TaskScope) {
    const state = this.workspaces.get(this.identity(task));
    return {
      running: !!state,
      busy: state?.busy || false,
      previewPort: state?.preview || null,
      workspace: "/work",
      idleMinutes: 30,
    };
  }
  async withFrozenFiles<T>(
    task: TaskScope,
    operation: () => Promise<T>,
  ): Promise<T> {
    const key=this.identity(task),preceding=this.fileOperations.get(key);
    const pending=(preceding||Promise.resolve()).catch(()=>{}).then(()=>this.freezeFiles(task,operation));
    this.fileOperations.set(key,pending);
    try {return await pending;} finally {if(this.fileOperations.get(key)===pending)this.fileOperations.delete(key);}
  }
  private async freezeFiles<T>(task:TaskScope,operation:()=>Promise<T>):Promise<T> {
    const state = this.workspaces.get(this.identity(task));
    if (!state) return operation();
    if (state.busy)
      throw new ServiceUnavailableException(
        "工作空间仍在执行命令，请等待结束后读取或修改文件",
      );
    state.busy = true;
    let paused = false;
    try {
      await this.control(["pause", state.name]);
      paused = true;
      return await operation();
    } finally {
      if (paused) await this.control(["unpause", state.name]).catch(() => {});
      state.busy = false;
      state.lastUsed = Date.now();
    }
  }
  async stopTask(task: TaskScope) {
    await this.stop(this.identity(task));
    return { ok: true };
  }
  private async stop(name: string,outcome='completed') {
    const state = this.workspaces.get(name)||[...this.workspaces.values()].find(value=>value.name===name);
    if(!state)return;
    if (state) {state.busy = true;state.retiring=true;}
    try {
      await state.storage.stop(()=>this.removeEnvironment(state.name),outcome);
      if(this.workspaces.get(state.key)===state){this.workspaces.delete(state.key);this.capacity.release(state.key);}
      await this.db?.withoutExecution(()=>this.db!.query('DELETE FROM cloud_environments WHERE name=$1',[state.name]));
    } catch {
      if (state)
        throw new ServiceUnavailableException(
          "无法停止工作空间，请检查 Docker 后重试",
        );
    }
  }
  async startPreview(
    task: TaskScope,
    command: string,
    port: number,
    signal?: AbortSignal,
  ) {
    if (!Number.isInteger(port) || port < 1024 || port > 65535)
      throw new BadRequestException("请选择 1024–65535 的预览端口");
    const value = await this.run(
      task,
      { kind: "preview", command, port },
      signal,
    );
    const state=this.workspaces.get(this.identity(task));
    if(!state)throw new ServiceUnavailableException('预览环境已停止，请检查存储预算后重试');
    state.preview = port;
    await this.db?.query('UPDATE cloud_environments SET preview_port=$2 WHERE name=$1',[state.name,port]);
    return value;
  }
  async preview(task: TaskScope, path: string) {
    const state = this.workspaces.get(this.identity(task));
    if (!state?.preview)
      throw new BadRequestException("预览服务未启动或已休眠");
    state.lastUsed = Date.now();
    const result = await this.control(
      [
        "exec",
        state.name,
        "node",
        "/opt/zelos/preview-fetch.mjs",
        String(state.preview),
        path,
      ],
      10000,
    );
    try {
      return JSON.parse(result.stdout);
    } catch {
      throw new BadRequestException("预览服务响应无效");
    }
  }
  async inspect(task: TaskScope, outputDir: string, signal?: AbortSignal) {
    const state = this.workspaces.get(this.identity(task));
    if (!state?.preview) throw new BadRequestException("请先启动项目预览");
    return this.run(
      task,
      {
        kind: "review",
        previewPort: state.preview,
        outputDir,
        timeoutSeconds: 60,
      },
      signal,
    );
  }
  async onApplicationShutdown() {
    this.closing=true;this.capacity.close();
    clearInterval(this.cleanup);
    await Promise.allSettled([...this.creating.values()]);
    await Promise.allSettled(
      [...this.workspaces.values()].map(async state=>{
        if(!this.db||state.busy)return this.stop(state.name,'cancelled');
        try {await state.storage.detach(()=>this.control(['pause',state.name]));this.workspaces.delete(state.key);this.capacity.release(state.key);}
        catch {await this.stop(state.name,'failed');}
      }),
    );
  }
}
