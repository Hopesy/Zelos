import {
  BadRequestException,
  Injectable,
  ServiceUnavailableException,
} from "@nestjs/common";
import { spawn, execFile } from "node:child_process";
import { promisify } from "node:util";
import { randomUUID, createHash } from "node:crypto";
import { resolve as absolutePath } from "node:path";
import { remoteRequest } from "./http.js";
import { consumeRunnerOutput } from './runner-output.js';
import type { CommandOutputSink } from './command-logs.js';
import { executionTimeoutMs } from './execution-timing.js';
import { createRequire } from 'node:module';
import { transientIsolation, sandboxPolicyIdentity } from './sandbox-policy.mjs';
import { SandboxBrokerClient } from './sandbox-broker-client.mjs';
import { managedExecution } from './managed-execution.mjs';
import type { Readable, Writable } from 'node:stream';
import {executionContext} from './workspace-execution-settings.js';
const runtimeHome = createRequire(import.meta.url)('../runtime-home.cjs');
const exec = promisify(execFile);
export interface SandboxFile {
  name: string;
  data: string;
}
export interface SandboxStatus {
  available: boolean;
  image: string;
  reason?: "docker-missing" | "docker-offline" | "image-missing" | "broker-unavailable";
  message?: string;
  setupHint?: string;
}
@Injectable()
export class SandboxService {
  private active = new Set<string>();
  // Opt-in only. Existing desktop/cloud deployments retain their current path.
  private readonly broker = process.env.ZELOS_SANDBOX_BROKER_SOCKET || managedExecution()
    ? new SandboxBrokerClient(process.env.ZELOS_SANDBOX_BROKER_SOCKET, process.env.ZELOS_SANDBOX_BROKER_TOKEN) : undefined;
  private brokerProcesses = new Set<ReturnType<SandboxBrokerClient['spawn']>>();
  private readonly image = process.env.SANDBOX_IMAGE || "zelos-app:0.1.0";
  private readonly namespace = createHash("sha256")
    .update(runtimeHome.layout().dataDir)
    .digest("hex")
    .slice(0, 20);
  async onApplicationBootstrap() {
    if (this.broker) return;
    try {
      const output = await exec(
        "docker",
        ["ps", "-aq", "--filter", "label=zelos.runtime=" + this.namespace],
        { timeout: 3000, maxBuffer: 10000, windowsHide: true },
      );
      const ids = output.stdout
        .trim()
        .split(/\s+/)
        .filter((id) => /^[a-f0-9]{12,64}$/.test(id));
      if (ids.length)
        await exec("docker", ["rm", "-f", ...ids], {
          timeout: 10000,
          windowsHide: true,
        });
    } catch {
      /* Docker is optional; status reports availability. */
    }
  }
  async status(scope: 'transient' | 'workspace' = 'transient'): Promise<SandboxStatus> {
    if (this.broker && (scope === 'transient' || managedExecution())) {
      try {
        const status = await this.broker.status() as SandboxStatus & { managed?: boolean };
        if (managedExecution() && !status.managed) throw Error('执行服务尚未启用完整执行模式');
        return status;
      }
      catch { return { available: false, image: this.image, reason: 'broker-unavailable', message: '独立执行服务暂不可用', setupHint: '请检查执行服务连接；不会切换到其他执行方式或重放任务' }; }
    }
    try {
      await exec("docker", ["version", "--format", "{{.Server.Version}}"], {
        timeout: 3000, maxBuffer: 10000, windowsHide: true,
      });
    } catch (error) {
      const missing = (error as NodeJS.ErrnoException).code === "ENOENT";
      return {
        available: false, image: this.image,
        reason: missing ? "docker-missing" : "docker-offline",
        message: missing ? "云端代码执行暂不可用：服务端未安装 Docker。" : "云端代码执行暂不可用：服务端 Docker 未启动或无法连接。",
        setupHint: missing ? "在运行 Zelos 后端的机器上安装并启动 Docker，再执行 npm run sandbox:build。" : "在运行 Zelos 后端的机器上启动 Docker；首次使用时执行 npm run sandbox:build。",
      };
    }
    try {
      await exec(
        "docker",
        ["image", "inspect", this.image, "--format", "{{.Id}}"],
        { timeout: 3000, maxBuffer: 10000, windowsHide: true },
      );
      return { available: true, image: this.image };
    } catch {
      return {
        available: false,
        image: this.image,
        reason: "image-missing",
        message: "云端代码执行暂不可用：服务端缺少执行镜像。",
        setupHint: "在运行 Zelos 后端的机器上执行 npm run sandbox:build；如设置了 SANDBOX_IMAGE，请构建对应镜像。",
      };
    }
  }
  async executionCapabilities(scope:'transient'|'workspace'='workspace') {
    const status=await this.status(scope),broker=!!this.broker&&(scope==='transient'||managedExecution());
    return {version:1,source:'execution-service-status',measuredAt:new Date().toISOString(),
      backend:broker?(managedExecution()?'managed-broker':'transient-broker'):'docker',available:status.available,
      ...(status.reason?{reason:status.reason}:{}),
      verification:'service-health-and-image',policy:{source:'configured-launch-policy',version:sandboxPolicyIdentity(),
        runtime:process.env.ZELOS_SANDBOX_RUNTIME||'default',filesystem:'scoped-mounts-and-readonly-inputs',network:'authorized-host-services',
        limits:'role-cpu-memory-pids',storage:'registered-scope-admission'},
      runtimeIsolationVerified:false};
  }
  async run(
    config: {
      kind: "code" | "convert" | "browser" | "review";
      outputDir?: string;
      pages?: number[];
      language?: string;
      code?: string;
      timeoutSeconds?: number;
      path?: string;
      format?: string;
      url?: string;
      actions?: unknown[];
      files?: SandboxFile[];
    },
    signal?: AbortSignal,
    onProgress?: (value: { stdout: string; stderr: string }) => void,
    onOutput?: CommandOutputSink,
  ): Promise<{ result: any; files: SandboxFile[] }> {
    signal?.throwIfAborted();
    const timeoutMs = executionTimeoutMs(config.timeoutSeconds);
    if (this.active.size >= 2)
      throw new ServiceUnavailableException("隔离环境正忙，请稍后重试");
    if (
      (config.code || "").length > 32000 ||
      JSON.stringify(config.files || []).length > 28 * 1024 * 1024
    )
      throw new BadRequestException("代码或输入文件超过执行上限");
    const status = await this.status();
    if (!status.available)
      throw new ServiceUnavailableException(
        `${status.message} ${status.setupHint} 如需操作本机文件，请在新建任务时选择“打开本地文件夹”。`,
      );
    signal?.throwIfAborted();
    if (this.active.size >= 2)
      throw new ServiceUnavailableException("隔离环境正忙，请稍后重试");
    const name = "zelos-run-" + randomUUID();
    this.active.add(name);
    try {
      return await new Promise((resolve, reject) => {
        const args = this.broker ? [] : [
          "run",
          "--rm",
          "--interactive",
          "--name",
          name,
          "--label",
          "zelos.runtime=" + this.namespace,
          ...transientIsolation(config.kind),
          "--ulimit",
          "nofile=256:256",
          "--tmpfs",
          "/work:rw,size=96m,uid=1000,gid=1000,mode=0700",
          "--tmpfs",
          "/tmp:rw,size=192m,uid=1000,gid=1000,mode=1777",
          "--workdir", "/work", "--entrypoint", "node",
          this.image, "/opt/zelos/runner.mjs",
        ];
        const brokerChild = this.broker?.spawn();
        if (brokerChild) this.brokerProcesses.add(brokerChild);
        const child: { stdin: Writable; stdout: Readable; stderr: Readable; kill(): unknown; on(event: string, listener: (...args: any[]) => void): unknown } = brokerChild || spawn("docker", args, {
          stdio: ["pipe", "pipe", "pipe"],
          windowsHide: true,
        });
        let stderr = "",
          received = 0,
          finished = false;
        let reading: Promise<void> = Promise.resolve();
        const finish = (error?: Error, result?: any) => {
          if (finished) return;
          finished = true;
          clearTimeout(timer);
          signal?.removeEventListener("abort", abort);
          child.stdin.destroy();
          child.kill();
          child.stdout.destroy();
          const cleanup = brokerChild ? brokerChild.dispose().finally(() => this.brokerProcesses.delete(brokerChild)) : exec("docker", ["rm", "-f", name], {
            timeout: 10000,
            windowsHide: true,
          }).catch(() => {});
          void Promise.allSettled([reading, cleanup]).then(([, recovered]) => {
              if (brokerChild && recovered.status === 'rejected') error = new ServiceUnavailableException('独立执行服务未确认容器回收，请检查服务状态；任务未自动重放');
              error ? reject(error) : resolve(result);
            });
        };
        const abort = () => finish(new BadRequestException("隔离任务已取消"));
        const timer = timeoutMs === undefined ? undefined : setTimeout(
          () =>
            finish(Object.assign(new BadRequestException(`隔离执行超过指定的 ${config.timeoutSeconds} 秒，容器已回收`), { code: 'COMMAND_TIMEOUT' })),
          timeoutMs,
        );
        signal?.addEventListener("abort", abort, { once: true });
        child.on("error", (error: Error) =>
          finish(new ServiceUnavailableException(brokerChild ? error.message : "无法启动隔离环境")),
        );
        child.stdin.on("error", () => {});
        child.stderr.on("data", (data) => {
          stderr = (stderr + data).slice(0, 2000);
        });
        reading = consumeRunnerOutput(child.stdout, message => {
            if (finished) return false;
            if (message.type === "fetch" && config.kind === "browser") {
              void remoteRequest(message.url, {
                signal,
                publicDnsFallback: true,
                redirects: 3,
                maxBytes: 2 * 1024 * 1024,
                timeout: 10000,
              })
                .then((response) => {
                  received += response.body.length;
                  if (received > 20 * 1024 * 1024)
                    throw Error("网页资源超出限制");
                  if (!finished)
                    child.stdin.write(
                      JSON.stringify({
                        type: "fetch-result",
                        id: message.id,
                        status: response.status,
                        headers: {
                          "content-type": String(
                            response.headers["content-type"] ||
                              "application/octet-stream",
                          ),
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
                        error: "请求被阻止或无法读取",
                      }) + "\n",
                    );
                });
            } else if (message.type === 'progress') {
              try { onProgress?.({ stdout: String(message.stdout || '').slice(0, 60000), stderr: String(message.stderr || '').slice(0, 20000) }); }
              catch { finish(new BadRequestException('执行日志处理失败')); }
            } else if (message.type === "result")
              finish(undefined, {
                result: message.result,
                files: message.files || [],
              });
            else if (message.type === "error")
              finish(
                new BadRequestException(String(message.message).slice(0, 300)),
              );
            return !finished;
        }, onOutput);
        void reading.catch(error => finish(new BadRequestException(error.message || '隔离环境输出协议无效')));
        child.on("close", (code) => {
          void reading.catch(() => {}).then(() => { if (!finished)
            finish(
              new BadRequestException(
                `隔离环境退出（${code}）：${stderr.slice(0, 300)}`,
              ),
            ); });
        });
        if (signal?.aborted) abort();
        child.stdin.write(JSON.stringify({...config,env:executionContext.getStore()?.settings.env}) + "\n");
      });
    } finally {
      this.active.delete(name);
    }
  }
  async onApplicationShutdown() {
    if (this.broker) { await Promise.allSettled([...this.brokerProcesses].map(child => child.dispose())); return; }
    await Promise.all(
      [...this.active].map((name) =>
        exec("docker", ["rm", "-f", name], {
          timeout: 5000,
          windowsHide: true,
        }).catch(() => {}),
      ),
    );
  }
}
