import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  Get,
  Inject,
  Injectable,
  NotFoundException,
  Param,
  Patch,
  Post,
  Req,
  Res,
  type OnModuleDestroy,
} from "@nestjs/common";
import { randomUUID, createHash } from "node:crypto";
import { join } from "node:path";
import { z } from "zod";
import { Type } from "typebox";
import { defineTool } from "@earendil-works/pi-coding-agent";
import { Ajv } from "ajv";
import { Ajv2020 } from "ajv/dist/2020.js";
import type { FastifyReply } from "fastify";
import type { Request } from "./auth.js";
import { Config } from "./config.js";
import { Database } from "./database.js";
import { DeviceExecution } from "./device-execution.js";
import { requireActiveWorkspace } from "./workspace-lifecycle.js";
import {
  mcpInput,
  mcpOperation,
  redactMcp,
  type McpConnection,
  type McpOperation,
} from "./mcp-schema.js";
import { McpRuntime } from "./mcp-runtime.js";

const text = (value: unknown) => ({
  content: [
    {
      type: "text" as const,
      text: typeof value === "string" ? value : JSON.stringify(value),
    },
  ],
  details: {},
});
const parse = <T>(schema: z.ZodType<T>, value: unknown): T => {
  const result = schema.safeParse(value);
  if (!result.success)
    throw new BadRequestException(
      result.error.issues.map((issue) => issue.message).join("；"),
    );
  return result.data;
};
const versionSchema = z
  .object({ version: z.number().int().positive() })
  .strict();

@Injectable()
export class McpService implements OnModuleDestroy {
  private runtime = new McpRuntime();
  private active = new Map<
    string,
    { owner: string; server: string; controller: AbortController }
  >();
  constructor(
    @Inject(Database) private db: Database,
    @Inject(Config) private config: Config,
    @Inject(DeviceExecution) private devices: DeviceExecution,
  ) {}
  async onModuleDestroy() {
    for (const item of this.active.values()) item.controller.abort();
    await this.runtime.close();
  }
  private async cancel(id: string, row?: any) {
    for (const item of this.active.values())
      if (item.server === id) item.controller.abort();
    await this.runtime.closeMatching((key) => key.includes(`:${id}:`));
    if (row?.target === "desktop")
      await this.devices
        .call(row.owner_id, {
          id: randomUUID(),
          taskId: row.id,
          runId: "mcp-config",
          workspaceId: row.workspace_id,
          tool: "mcp_close",
          args: { serverId: id },
          deadline: Date.now() + 5000,
        })
        .catch(() => {});
  }
  async finish(task: any, runId: string) {
    await this.runtime.closeMatching((key) =>
      key.endsWith(`:${task.id}:${runId}`),
    );
    if (task.workspace_id) {
      const row = await this.db.one(
        "SELECT execution_target FROM workspace_catalog WHERE id=$1 AND owner_id=$2",
        [task.workspace_id, task.owner_id],
      );
      if (row?.execution_target === "desktop")
        await this.devices
          .call(task.owner_id, {
            id: randomUUID(),
            taskId: task.id,
            runId,
            workspaceId: task.workspace_id,
            tool: "mcp_close",
            args: {},
            deadline: Date.now() + 5000,
          })
          .catch(() => {});
    }
  }
  private async row(owner: string, id: string) {
    const row = await this.db.one(
      "SELECT * FROM mcp_servers WHERE owner_id=$1 AND id=$2",
      [owner, id],
    );
    if (!row) throw new NotFoundException("MCP 服务不存在");
    return row;
  }
  private public(row: any) {
    const connection: McpConnection = JSON.parse(
      this.config.decrypt(row.connection),
    );
    return {
      id: row.id,
      name: row.name,
      target: row.target,
      workspaceId: row.workspace_id,
      transport: row.transport,
      endpoint:
        connection.transport === "http" ? connection.url : connection.command,
      secretKeys: Object.keys(
        connection.transport === "http" ? connection.headers : connection.env,
      ),
      enabled: row.enabled,
      version: row.version,
      timeoutMs: row.timeout_ms,
      tools: row.catalog,
      checkedAt: row.checked_at,
      error: row.error,
    };
  }
  async list(owner: string) {
    return (
      await this.db.rows(
        "SELECT * FROM mcp_servers WHERE owner_id=$1 ORDER BY created",
        [owner],
      )
    ).map((row) => this.public(row));
  }
  async save(owner: string, body: any, id?: string) {
    const old = id ? await this.row(owner, id) : undefined;
    const version = old
      ? parse(versionSchema, { version: body?.version }).version
      : 0;
    const { version: ignored, ...input } = body || {};
    const value = parse(mcpInput, {
      ...input,
      ...(old && !input.connection
        ? { connection: JSON.parse(this.config.decrypt(old.connection)) }
        : {}),
    });
    const workspace = await requireActiveWorkspace(
      this.db,
      owner,
      value.workspaceId,
    );
    if (value.target === "desktop" && workspace?.execution_target !== "desktop")
      throw new BadRequestException("请选择本机工作空间");
    const serverId = id || randomUUID();
    const row = await this.db.transaction(async (tx) => {
      await tx.query("SELECT id FROM users WHERE id=$1 FOR UPDATE", [owner]);
      if (!old) {
        const count = (
          await tx.query(
            "SELECT count(*) AS n FROM mcp_servers WHERE owner_id=$1",
            [owner],
          )
        ).rows[0];
        if (Number(count.n) >= 30)
          throw new BadRequestException("最多配置 30 个 MCP 服务");
      }
      const values = [
        serverId,
        owner,
        value.name,
        value.target,
        value.workspaceId,
        this.config.encrypt(JSON.stringify(value.connection)),
        value.connection.transport,
        value.timeoutMs,
      ];
      const result = old
        ? await tx.query(
            "UPDATE mcp_servers SET name=$3,target=$4,workspace_id=$5,connection=$6,transport=$7,timeout_ms=$8,enabled=false,catalog='[]',checked_at=NULL,error=NULL,version=version+1,updated=now() WHERE id=$1 AND owner_id=$2 AND version=$9 RETURNING *",
            [...values, version],
          )
        : await tx.query(
            "INSERT INTO mcp_servers(id,owner_id,name,target,workspace_id,connection,transport,timeout_ms) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *",
            values,
          );
      if (!result.rows[0])
        throw new ConflictException("配置已变化，请刷新后重试");
      return result.rows[0];
    });
    await this.cancel(serverId, old || row);
    return this.public(row);
  }
  async enable(owner: string, id: string, body: unknown) {
    const value = parse(
        z
          .object({
            version: z.number().int().positive(),
            enabled: z.boolean(),
          })
          .strict(),
        body,
      ),
      row = await this.row(owner, id);
    if (value.enabled) {
      await requireActiveWorkspace(this.db, owner, row.workspace_id);
      if (!row.checked_at || row.error)
        throw new BadRequestException("请先测试连接并刷新工具列表");
    }
    const changed = await this.db.one(
      "UPDATE mcp_servers SET enabled=$3,version=version+1,updated=now() WHERE id=$1 AND owner_id=$2 AND version=$4 RETURNING *",
      [id, owner, value.enabled, value.version],
    );
    if (!changed) throw new ConflictException("配置已变化，请刷新后重试");
    await this.cancel(id, row);
    return this.public(changed);
  }
  async remove(owner: string, id: string, body: unknown) {
    const { version } = parse(versionSchema, body);
    const row = await this.row(owner, id);
    if (
      !(await this.db.one(
        "DELETE FROM mcp_servers WHERE id=$1 AND owner_id=$2 AND version=$3 RETURNING id",
        [id, owner, version],
      ))
    )
      throw new ConflictException("配置已变化，请刷新后重试");
    await this.cancel(id, row);
    return { ok: true };
  }
  async probe(owner: string, id: string, body: unknown, signal?: AbortSignal) {
    const { version } = parse(versionSchema, body),
      row = await this.row(owner, id);
    if (row.version !== version)
      throw new ConflictException("配置已变化，请刷新后重试");
    try {
      const result = await this.invoke(
        owner,
        row,
        { action: "scan" },
        { id: randomUUID(), runId: "mcp-test", workspaceId: row.workspace_id },
        signal,
      );
      if (
        !Array.isArray(result.tools) ||
        result.tools.length > 500 ||
        Buffer.byteLength(JSON.stringify(result.tools)) > 1024 * 1024
      )
        throw Error("工具目录超过 500 个或 1 MiB，请在 MCP 服务端缩小范围");
      parse(
        z.array(
          z
            .object({
              name: z.string().min(1).max(200),
              description: z.string().max(16000).optional(),
              inputSchema: z.record(z.string(), z.unknown()).optional(),
            })
            .passthrough(),
        ),
        result.tools,
      );
      if (
        new Set(result.tools.map((tool: any) => tool.name)).size !==
        result.tools.length
      )
        throw Error("MCP 返回了重复的工具名称");
      const updated = await this.db.one(
        "UPDATE mcp_servers SET catalog=$4,checked_at=now(),error=NULL,version=version+1,updated=now() WHERE id=$1 AND owner_id=$2 AND version=$3 RETURNING *",
        [id, owner, version, JSON.stringify(result.tools)],
      );
      if (!updated)
        throw new ConflictException("配置在连接期间变化，请重新测试");
      return this.public(updated);
    } catch (error: any) {
      if (error instanceof ConflictException) throw error;
      if (signal?.aborted) throw new BadRequestException("连接测试已取消");
      await this.db.query(
        "UPDATE mcp_servers SET error=$4,enabled=false,version=version+1 WHERE id=$1 AND owner_id=$2 AND version=$3",
        [id, owner, version, String(error.message).slice(0, 1200)],
      );
      throw new BadRequestException(error.message);
    }
  }
  async available(owner: string, workspaceId?: string | null) {
    return this.db.rows(
      "SELECT * FROM mcp_servers WHERE owner_id=$1 AND enabled=true AND (workspace_id IS NULL OR workspace_id=$2) ORDER BY created",
      [owner, workspaceId || null],
    );
  }
  private async invoke(
    owner: string,
    row: any,
    operation: McpOperation,
    context: {
      id: string;
      runId: string;
      workspaceId?: string | null;
      callId?: string;
    },
    signal?: AbortSignal,
    update?: (value: any) => void,
  ) {
    await requireActiveWorkspace(this.db, owner, context.workspaceId);
    if (
      this.active.size >= 16 ||
      [...this.active.values()].filter((item) => item.owner === owner).length >=
        4
    )
      throw Error("MCP 调用较多，请稍后重试");
    const id = randomUUID(),
      controller = new AbortController();
    this.active.set(id, { owner, server: row.id, controller });
    const combined = signal
      ? AbortSignal.any([signal, controller.signal])
      : controller.signal;
    const connection: McpConnection = JSON.parse(
      this.config.decrypt(row.connection),
    );
    try {
      const result =
        row.target === "desktop"
          ? await this.devices.call(
              owner,
              {
                id: context.callId || id,
                taskId: context.id,
                runId: context.runId,
                workspaceId: row.workspace_id,
                tool: "mcp_request",
                // Agent calls pass the shared permission gate; probing is an
                // explicit user action from connector settings.
                authorized: true,
                deadline: Date.now() + row.timeout_ms + 120000,
                args: {
                  name: row.name,
                  serverId: row.id,
                  version: row.version,
                  connection,
                  operation,
                  timeoutMs: row.timeout_ms,
                },
              },
              combined,
              update,
            )
          : await this.runtime.request(
              {
                connection,
                operation,
                stateDir: join(this.config.dataDir, "runtime", owner),
                cloud: true,
                timeoutMs: row.timeout_ms,
                sessionKey:
                  operation.action === "call"
                    ? `${owner}:${row.id}:${row.version}:${context.id}:${context.runId}`
                    : undefined,
              },
              combined,
              update,
            );
      combined.throwIfAborted();
      const current = await this.row(owner, row.id);
      if (current.version !== row.version)
        throw Object.assign(Error("MCP 配置已变化，原调用的执行结果需核对"), {
          code: "EXECUTION_UNCERTAIN",
        });
      return redactMcp(result, connection);
    } catch (error: any) {
      throw Object.assign(
        Error(redactMcp(String(error.message || error), connection)),
        { code: error.code },
      );
    } finally {
      this.active.delete(id);
    }
  }
  tools(task: any, runId: string, halt?: (reason: string) => void) {
    return [
      defineTool({
        name: "mcp_list",
        label: "发现 MCP 工具",
        description:
          "列出当前工作空间已启用的 MCP 服务及工具摘要。query 可筛选；更多工具用 offset 翻页。工具参数需用 mcp_describe 查看。",
        parameters: Type.Object({
          query: Type.Optional(Type.String({ maxLength: 200 })),
          offset: Type.Optional(Type.Integer({ minimum: 0 })),
          limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 50 })),
        }),
        execute: async (_id, args) => {
          const servers = await this.available(
            task.owner_id,
            task.workspace_id,
          );
          const list = servers
            .flatMap((row) =>
              row.catalog.map((tool: any) => ({
                serverId: row.id,
                server: row.name,
                target: row.target,
                name: tool.name,
                description: (tool.description || "").slice(0, 500),
              })),
            )
            .filter(
              (tool) =>
                !args.query ||
                `${tool.server} ${tool.name} ${tool.description}`
                  .toLowerCase()
                  .includes(args.query.toLowerCase()),
            );
          const offset = args.offset || 0,
            limit = args.limit || 20;
          return text({
            tools: list.slice(offset, offset + limit),
            total: list.length,
            nextOffset: offset + limit < list.length ? offset + limit : null,
          });
        },
      }),
      defineTool({
        name: "mcp_describe",
        label: "查看 MCP 参数",
        description:
          "查看 MCP 工具真实的 JSON Schema，再按此填写 mcp_call 的 args。",
        parameters: Type.Object({
          serverId: Type.String(),
          tool: Type.String(),
        }),
        execute: async (_id, args) => {
          const servers = await this.available(
              task.owner_id,
              task.workspace_id,
            ),
            row = servers.find((row) => row.id === args.serverId);
          const tool = row?.catalog.find(
            (tool: any) => tool.name === args.tool,
          );
          if (!tool)
            throw Error("MCP 服务未启用、工具不存在或不属于当前工作空间");
          return text({
            serverId: row.id,
            server: row.name,
            target: row.target,
            ...tool,
          });
        },
      }),
      defineTool({
        name: "mcp_call",
        label: "调用 MCP 工具",
        description:
          "调用已启用 MCP 服务中的工具。先 list/describe 确认真实名称和参数；可能修改外部数据，默认权限需要用户确认。出现执行结果不确定时先核对，不要自动重试。",
        executionMode: "sequential",
        parameters: Type.Object({
          serverId: Type.String(),
          tool: Type.String(),
          args: Type.Record(Type.String(), Type.Unknown()),
        }),
        execute: async (id, args, signal, update) => {
          const servers = await this.available(
              task.owner_id,
              task.workspace_id,
            ),
            row = servers.find((row) => row.id === args.serverId);
          const tool = row?.catalog.find(
            (tool: any) => tool.name === args.tool,
          );
          if (!tool)
            throw Error("MCP 服务未启用、工具不存在或不属于当前工作空间");
          if (Buffer.byteLength(JSON.stringify(args.args)) > 128 * 1024)
            throw Error("MCP 参数超过 128 KiB，请缩小请求范围");
          if (tool.inputSchema?.$async) throw Error("不支持异步 JSON Schema");
          const validator = String(tool.inputSchema?.$schema || "").includes(
            "2020-12",
          )
            ? new Ajv2020({ strict: false, validateFormats: false })
            : new Ajv({ strict: false, validateFormats: false });
          if (
            !validator.validate(
              tool.inputSchema || { type: "object" },
              args.args,
            )
          )
            throw Error("MCP 参数不符合工具 schema：" + validator.errorsText());
          let result;
          try {
            result = await this.invoke(
              task.owner_id,
              row,
              parse(mcpOperation, {
                action: "call",
                tool: args.tool,
                args: args.args,
              }),
              {
                id: task.id,
                runId,
                workspaceId: task.workspace_id,
                callId: createHash("sha256")
                  .update(`${task.id}:${runId}:${id}`)
                  .digest("hex"),
              },
              signal,
              update,
            );
          } catch (error: any) {
            if (error.code === "EXECUTION_UNCERTAIN") halt?.(error.message);
            throw error;
          }
          if (
            result.isError ||
            result.details?.isError ||
            result.details?.error ||
            result.details?.mcpResult?.isError
          )
            throw Error(
              result.content
                ?.filter((part: any) => part.type === "text")
                .map((part: any) => part.text)
                .join("\n") || "MCP 工具执行失败",
            );
          return result;
        },
      }),
    ];
  }
}

@Controller("api/mcp")
export class McpController {
  constructor(@Inject(McpService) private mcp: McpService) {}
  @Get() list(@Req() req: Request) {
    return this.mcp.list(req.user.id);
  }
  @Post() create(@Req() req: Request, @Body() body: unknown) {
    return this.mcp.save(req.user.id, body);
  }
  @Patch(":id") save(
    @Req() req: Request,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    return this.mcp.save(req.user.id, body, id);
  }
  @Patch(":id/enabled") enable(
    @Req() req: Request,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    return this.mcp.enable(req.user.id, id, body);
  }
  @Delete(":id") remove(
    @Req() req: Request,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    return this.mcp.remove(req.user.id, id, body);
  }
  @Post(":id/probe") async probe(
    @Req() req: Request,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    const controller = new AbortController();
    const abort = () => {
      if (!reply.raw.writableFinished) controller.abort();
    };
    reply.raw.once("close", abort);
    try {
      return await this.mcp.probe(req.user.id, id, body, controller.signal);
    } finally {
      reply.raw.removeListener("close", abort);
    }
  }
}
