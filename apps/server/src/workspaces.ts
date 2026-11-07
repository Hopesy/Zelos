import {
  BadRequestException,
  Inject,
  Injectable,
  Optional,
  ServiceUnavailableException,
} from "@nestjs/common";
import { mkdir, realpath, lstat } from "./guarded-fs.mjs";
import { resolve, relative, sep, posix } from "node:path";
import { createHash } from "node:crypto";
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
const docker = (args: string[], timeout = 15000) =>
  executionDocker(args, {
    timeout,
    maxBuffer: 8 * 1024 * 1024,
    windowsHide: true,
  });
type TaskScope = WorkspaceScope;
type Workspace = {
  name: string;
  root: string;
  lastUsed: number;
  busy: boolean;
  preview?: number;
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
  async onApplicationBootstrap() {
    if (process.env.NODE_ENV === 'cli') return;
    // Reconnect registered, idle environments. A crashed command has unknown
    // process state, so only its compute is replaced; durable files remain.
    try {
      const result = await docker(
        ["ps", "-aq", "--filter", `label=zelos.workspace=${this.namespace}`],
        3000,
      );
      const ids = result.stdout
        .trim()
        .split(/\s+/)
        .filter((id) => /^[a-f0-9]{12,64}$/.test(id));
      for(const id of ids){
        const inspected=JSON.parse((await docker(['inspect',id])).stdout)[0],name=String(inspected.Name||'').replace(/^\//,'');
        const registered=await this.db?.one('SELECT * FROM cloud_environments WHERE name=$1',[name]);
        if(!registered||registered.busy||!inspected.State.Running||inspected.HostConfig.NetworkMode!=='none'||!inspected.HostConfig.ReadonlyRootfs||inspected.Image!==registered.image||inspected.Config.User!=='1000:1000'||inspected.Config.Labels?.[sandboxPolicyLabel]!==sandboxPolicyIdentity()||(process.env.ZELOS_SANDBOX_RUNTIME&&inspected.HostConfig.Runtime!==process.env.ZELOS_SANDBOX_RUNTIME)){
          await docker(['rm','-f',id]);
          if(registered)await this.db!.query("UPDATE cloud_environments SET state='sleeping',busy=false,preview_port=NULL,updated=now() WHERE name=$1",[name]);
          continue;
        }
        const root=await realpath(registered.root).catch(()=>null);
        if(!root||root!==registered.root){await docker(['rm','-f',id]);continue;}
        if(inspected.State.Paused)await docker(['unpause',id]);
        this.workspaces.set(name,{name,root,lastUsed:Date.now(),busy:false,preview:registered.preview_port||undefined});this.capacity.restore(name);
      }
    } catch {}
    this.cleanup = setInterval(() => {
      for (const state of this.workspaces.values())
        if (!state.busy && !state.preview && Date.now() - state.lastUsed > 30 * 60 * 1000)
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
        const result = await docker(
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
    const name = this.identity(task),
      existing = this.workspaces.get(name);
    if (existing) {
      existing.lastUsed = Date.now();
      return existing;
    }
    if (this.creating.has(name)) return this.creating.get(name)!;
    const creation = (async () => {
      if(this.workspaces.size>=this.capacity.limit){
        const idle=[...this.workspaces.values()].filter(s=>!s.busy&&!s.preview).sort((a,b)=>a.lastUsed-b.lastUsed)[0];
        if(idle)await this.stop(idle.name);
        else update?.({type:'progress',message:'正在等待可用的云端环境，当前进度已保留'});
      }
      await this.capacity.acquire(name,signal);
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
      const image=JSON.parse((await docker(['image','inspect',process.env.SANDBOX_IMAGE||'zelos-app:0.1.0'])).stdout)[0].Id;
      if(this.db)await this.db.query(`INSERT INTO cloud_environments(name,owner_id,task_id,workspace_id,root,image,state) VALUES($1,$2,$3,$4,$5,$6,'starting')
        ON CONFLICT(name) DO UPDATE SET root=$5,image=$6,state='starting',busy=false,preview_port=NULL,updated=now()`,[name,task.owner_id,task.id,task.workspace_id||null,root,image]);
      try {
        await docker(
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
      const state = { name, root, lastUsed: Date.now(), busy: false };
      this.workspaces.set(name, state);
      await this.db?.query("UPDATE cloud_environments SET state='running',updated=now() WHERE name=$1",[name]);
      return state;
      }catch(error){this.capacity.release(name);throw error;}
    })();
    this.creating.set(name, creation);
    try {
      return await creation;
    } finally {
      this.creating.delete(name);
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
    if (state.busy)
      throw new ServiceUnavailableException("当前工作空间仍有命令运行");
    state.busy = true;
    state.lastUsed = Date.now();
    try {
      await this.db?.query('UPDATE cloud_environments SET busy=true,updated=now() WHERE name=$1',[state.name]);
      signal?.throwIfAborted();
      return await new Promise<any>((done, reject) => {
        const child = executionSpawn(
          ["exec", "-i", state.name, "node", "/opt/zelos/runner.mjs"],
          { windowsHide: true, stdio: ["pipe", "pipe", "pipe"] },
        );
        let finished = false,
          checking = false,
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
          clearInterval(quota);
          network.abort();
          signal?.removeEventListener("abort", abort);
          child.stdin.destroy();
          child.kill();
          child.stdout.destroy();
          const cleanup = error ? this.stop(state.name) : Promise.resolve();
          void Promise.all([reading.catch(() => {}), cleanup]).then(() => (error ? reject(error) : done(value)), failure => reject(failure));
        };
        const abort = () =>
          finish(new BadRequestException("工作空间执行已停止，文件已保留"));
        const timeout = timeoutMs === undefined ? undefined : setTimeout(
          () =>
            finish(
              Object.assign(new BadRequestException(
                `命令超过指定的 ${config.timeoutSeconds} 秒，进程已停止，文件已保留`,
              ), { code: 'COMMAND_TIMEOUT' }),
            ),
          timeoutMs,
        );
        const quota = setInterval(() => {
          if (checking || finished) return;
          checking = true;
          void docker(["exec", state.name, "du", "-sk", "/work"], 3000)
            .then((result) => {
              if (Number(result.stdout.split(/\s/)[0]) > 512 * 1024)
                finish(
                  new BadRequestException(
                    "工作空间超过 512 MB，请清理不需要的构建文件",
                  ),
                );
            })
            .catch(() => {})
            .finally(() => {
              checking = false;
            });
        }, 2000);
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
      await docker(["pause", state.name]);
      paused = true;
      return await operation();
    } finally {
      if (paused) await docker(["unpause", state.name]).catch(() => {});
      state.busy = false;
      state.lastUsed = Date.now();
    }
  }
  async stopTask(task: TaskScope) {
    await this.stop(this.identity(task));
    return { ok: true };
  }
  private async stop(name: string) {
    const state = this.workspaces.get(name);
    if (state) state.busy = true;
    try {
      await docker(["rm", "-f", name]);
      this.workspaces.delete(name);
      this.capacity.release(name);
      await this.db?.withoutExecution(()=>this.db!.query("UPDATE cloud_environments SET state='sleeping',busy=false,preview_port=NULL,updated=now() WHERE name=$1",[name]));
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
    this.workspaces.get(this.identity(task))!.preview = port;
    await this.db?.query('UPDATE cloud_environments SET preview_port=$2 WHERE name=$1',[this.identity(task),port]);
    return value;
  }
  async preview(task: TaskScope, path: string) {
    const state = this.workspaces.get(this.identity(task));
    if (!state?.preview)
      throw new BadRequestException("预览服务未启动或已休眠");
    state.lastUsed = Date.now();
    const result = await docker(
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
      [...this.workspaces.values()].filter(state=>!this.db||state.busy).map(state=>this.stop(state.name)),
    );
  }
}
