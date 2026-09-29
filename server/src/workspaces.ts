import {
  BadRequestException,
  Inject,
  Injectable,
  ServiceUnavailableException,
} from "@nestjs/common";
import { mkdir, realpath, lstat } from "node:fs/promises";
import { resolve, relative, sep, posix } from "node:path";
import { createHash } from "node:crypto";
import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import { Config } from "./config.js";
import { workspacePath } from "./workspace.js";
import { remoteRequest } from "./http.js";
import { taskWorkspaceRoot, type WorkspaceScope } from "./workspace-catalog.js";
import { SandboxService } from "./sandbox.js";
const exec = promisify(execFile);
const docker = (args: string[], timeout = 15000) =>
  exec("docker", args, {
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
  private workspaces = new Map<string, Workspace>();
  private creating = new Map<string, Promise<Workspace>>();
  private cleanup?: NodeJS.Timeout;
  private readonly namespace: string;
  constructor(@Inject(Config) private config: Config, @Inject(SandboxService) private sandbox: SandboxService) {
    this.namespace = createHash("sha256")
      .update(config.dataDir)
      .digest("hex")
      .slice(0, 20);
  }
  async onApplicationBootstrap() {
    // Processes cannot survive application recovery; files live in the scoped data mount.
    try {
      const result = await docker(
        ["ps", "-aq", "--filter", `label=zelos.workspace=${this.namespace}`],
        3000,
      );
      const ids = result.stdout
        .trim()
        .split(/\s+/)
        .filter((id) => /^[a-f0-9]{12,64}$/.test(id));
      if (ids.length) await docker(["rm", "-f", ...ids]);
    } catch {}
    this.cleanup = setInterval(() => {
      for (const state of this.workspaces.values())
        if (!state.busy && Date.now() - state.lastUsed > 30 * 60 * 1000)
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
    return `zelos-work-${this.namespace}-${task.workspace_id || task.id}`;
  }
  private async mount(root: string) {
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
            return `type=volume,source=${mount.Name},volume-subpath=${sub},target=/work`;
          if (mount.Type === "bind")
            return `type=bind,source=${posix.join(mount.Source, sub)},target=/work`;
        }
      } catch {}
    }
    if (process.env.NODE_ENV === "production")
      throw new ServiceUnavailableException(
        "无法定位持久工作空间的数据卷，请检查 Docker socket 与应用数据卷",
      );
    return `type=bind,source=${root},target=/work`;
  }
  private async ensure(task: TaskScope): Promise<Workspace> {
    const name = this.identity(task),
      existing = this.workspaces.get(name);
    if (existing) {
      existing.lastUsed = Date.now();
      return existing;
    }
    if (this.creating.has(name)) return this.creating.get(name)!;
    const creation = (async () => {
      if (this.workspaces.size + this.creating.size >= 4)
        throw new ServiceUnavailableException(
          "持续工作空间已达并发上限，请先停止一个预览或稍后重试",
        );
      const status = await this.sandbox.status();
      if (!status.available) throw new ServiceUnavailableException(`${status.message} ${status.setupHint}`);
      const base = taskWorkspaceRoot(this.config.dataDir, task);
      await mkdir(base, { recursive: true });
      const target = await workspacePath(base, "environment");
      await mkdir(target, { recursive: true });
      const root = await realpath(target);
      if (root !== target)
        throw new BadRequestException("工作空间不能是符号链接");
      const mount = await this.mount(root);
      try {
        await docker(
          [
            "run",
            "-d",
            "--name",
            name,
            "--label",
            `zelos.workspace=${this.namespace}`,
            "--network",
            "none",
            "--read-only",
            "--cap-drop",
            "ALL",
            "--security-opt",
            "no-new-privileges",
            "--pids-limit",
            "256",
            "--memory",
            "1024m",
            "--memory-swap",
            "1024m",
            "--cpus",
            "2",
            "--ulimit",
            "fsize=134217728:134217728",
            "--tmpfs",
            "/tmp:rw,size=256m,uid=1000,gid=1000,mode=1777",
            "--mount",
            mount,
            "--entrypoint",
            "node",
            process.env.SANDBOX_IMAGE || "zelos-runtime:0.1.0",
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
      return state;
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
  ) {
    signal?.throwIfAborted();
    const state = await this.ensure(task);
    if (state.busy)
      throw new ServiceUnavailableException("当前工作空间仍有命令运行");
    state.busy = true;
    state.lastUsed = Date.now();
    const seconds = Math.min(
      900,
      Math.max(5, Number(config.timeoutSeconds) || 120),
    );
    try {
      return await new Promise<any>((done, reject) => {
        const child = spawn(
          "docker",
          ["exec", "-i", state.name, "node", "/opt/zelos/runner.mjs"],
          { windowsHide: true, stdio: ["pipe", "pipe", "pipe"] },
        );
        let buffer = "",
          total = 0,
          finished = false,
          checking = false,
          received = 0,
          requests = 0;
        const network = new AbortController();
        const finish = (error?: Error, value?: any) => {
          if (finished) return;
          finished = true;
          clearTimeout(timeout);
          clearInterval(quota);
          network.abort();
          signal?.removeEventListener("abort", abort);
          child.stdin.destroy();
          child.kill();
          const cleanup = error ? this.stop(state.name) : Promise.resolve();
          void cleanup.then(() => (error ? reject(error) : done(value)), failure => reject(failure));
        };
        const abort = () =>
          finish(new BadRequestException("工作空间执行已停止，文件已保留"));
        const timeout = setTimeout(
          () =>
            finish(
              new BadRequestException(
                `命令超过 ${seconds} 秒，进程已停止，文件已保留`,
              ),
            ),
          seconds * 1000,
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
        if (signal?.aborted) abort();
        child.on("error", () =>
          finish(new ServiceUnavailableException("无法连接执行容器")),
        );
        child.stdin.on("error", () => {});
        child.stdout.on("data", (chunk) => {
          total += chunk.length;
          if (total > 32 * 1024 * 1024) {
            finish(new BadRequestException("命令输出超过限制"));
            return;
          }
          buffer += chunk;
          let split;
          while ((split = buffer.indexOf("\n")) >= 0) {
            const raw = buffer.slice(0, split);
            buffer = buffer.slice(split + 1);
            try {
              const message = JSON.parse(raw);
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
              else if (message.type === "result") finish(undefined, message);
              else if (message.type === "error")
                finish(
                  new BadRequestException(
                    String(message.message).slice(0, 600),
                  ),
                );
            } catch {
              finish(new BadRequestException("工作空间输出协议无效"));
            }
          }
        });
        child.stderr.resume();
        child.on("close", () => {
          if (!finished) finish(new BadRequestException("工作空间进程已退出"));
        });
        child.stdin.write(
          JSON.stringify({ ...config, persistent: true }) + "\n",
        );
      });
    } finally {
      state.busy = false;
      state.lastUsed = Date.now();
    }
  }
  async status(task: TaskScope) {
    const state = this.workspaces.get(this.identity(task));
    return {
      running: !!state,
      busy: state?.busy || false,
      previewPort: state?.preview || null,
      workspace: "environment/",
      idleMinutes: 30,
    };
  }
  async withFrozenFiles<T>(
    task: TaskScope,
    operation: () => Promise<T>,
  ): Promise<T> {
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
    clearInterval(this.cleanup);
    await Promise.allSettled([...this.creating.values()]);
    await Promise.allSettled(
      [...this.workspaces.keys()].map((name) => this.stop(name)),
    );
  }
}
