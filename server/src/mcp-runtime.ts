import { spawn, type ChildProcess } from "node:child_process";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID, createHash } from "node:crypto";
import {
  mcpConnection,
  mcpOperation,
  redactMcp,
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
};
type AdapterSession = {
  key: string;
  signature: string;
  child: ChildProcess;
  directory: string;
  root: string;
  ready: boolean;
  exited: Promise<void>;
  closing?: Promise<void>;
  idle?: NodeJS.Timeout;
};

/** Each task/run/server owns a process and a private agent directory. Reuse
 * connections within a run so stateful stdio tools (e.g. browsers) keep state. */
export class McpRuntime {
  private sessions = new Map<string, AdapterSession>();
  private busy = new Set<string>();
  async closeMatching(predicate: (key: string) => boolean) {
    await Promise.all(
      [...this.sessions.values()]
        .filter((session) => predicate(session.key))
        .map((session) => this.dispose(session)),
    );
  }
  close() {
    return this.closeMatching(() => true);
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
  private dispose(session: AdapterSession): Promise<void> {
    if (session.closing) return session.closing;
    clearTimeout(session.idle);
    if (this.sessions.get(session.key) === session)
      this.sessions.delete(session.key);
    this.stop(session.child);
    return (session.closing = (async () => {
      await session.exited;
      const rel = relative(session.root, session.directory);
      if (rel.startsWith("session-") && !rel.includes(".."))
        await rm(session.directory, {
          recursive: true,
          force: true,
          maxRetries: 3,
          retryDelay: 100,
        }).catch(() => {});
    })());
  }
  private async create(
    key: string,
    signature: string,
    input: RuntimeInput,
  ): Promise<AdapterSession> {
    if (this.sessions.size >= 16)
      throw Error("MCP 会话较多，请结束部分任务后重试");
    const root = resolve(input.stateDir, "mcp");
    await mkdir(root, { recursive: true });
    const directory = await mkdtemp(join(root, "session-"));
    // Do not inherit provider keys, backend secrets or device credentials.
    const env: NodeJS.ProcessEnv = {};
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
    ])
      if (process.env[key]) env[key] = process.env[key];
    env.PI_CODING_AGENT_DIR = directory;
    if (process.env.NODE_ENV === "test") {
      env.NODE_ENV = "test";
      env.ZELOS_TEST_ALLOW_LOOPBACK = process.env.ZELOS_TEST_ALLOW_LOOPBACK;
    }
    const child = spawn(
      process.execPath,
      [
        "--import",
        import.meta.resolve("tsx"),
        fileURLToPath(new URL("./mcp-runner.mjs", import.meta.url)),
      ],
      {
        cwd: directory,
        env,
        windowsHide: true,
        detached: process.platform !== "win32",
        stdio: ["ignore", "ignore", "ignore", "ipc"],
      },
    );
    child.on("error", () => {});
    const exited = new Promise<void>((done) =>
      child.once("close", () => done()),
    );
    const session: AdapterSession = {
      key,
      signature,
      child,
      directory,
      root,
      ready: false,
      exited,
    };
    this.sessions.set(key, session);
    child.once("close", () => {
      void this.dispose(session);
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
    if (input.cloud && connection.transport !== "http")
      throw Error("云端不允许启动 MCP 命令");
    signal?.throwIfAborted();
    const key = input.sessionKey || randomUUID();
    if (this.busy.has(key))
      throw Error("同一 MCP 会话正在执行，请等待当前调用完成");
    this.busy.add(key);
    let session: AdapterSession | undefined,
      success = false;
    try {
      const signature = createHash("sha256")
        .update(
          JSON.stringify([
            connection,
            input.cwd,
            input.cloud,
            input.timeoutMs,
            resolve(input.stateDir),
          ]),
        )
        .digest("hex");
      session = this.sessions.get(key);
      if (session && session.signature !== signature)
        throw Error("MCP 会话配置已变化，请开始新的执行");
      session ||= await this.create(key, signature, input);
      const active = session,
        child = active.child,
        id = randomUUID();
      clearTimeout(active.idle);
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
        const exit = () => finish(error("MCP 进程已退出，调用结果未确认"));
        const failed = () => finish(error("无法启动或连接 MCP 适配器进程"));
        const send = () => {
          if (!child.connected) return exit();
          child.send({ type: "request", id, operation }, (err) => {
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
          } else if (value.type === "update" && value.id === id)
            update?.(redactMcp(value.result, connection));
          else if (value.type === "result" && value.id === id)
            finish(undefined, redactMcp(value.result, connection));
          else if (value.type === "error" && (!value.id || value.id === id))
            finish(error(redactMcp(String(value.error).slice(0, 4000), connection)));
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
              timeoutMs: input.timeoutMs,
            },
            (err) => {
              if (err) failed();
            },
          );
        else failed();
      });
      success = true;
      return result;
    } finally {
      if (session) {
        if (!input.sessionKey || !success || session.closing)
          await this.dispose(session);
        else {
          session.idle = setTimeout(() => {
            void this.dispose(session!);
          }, 10 * 60_000);
          session.idle.unref();
        }
      }
      this.busy.delete(key);
    }
  }
}
