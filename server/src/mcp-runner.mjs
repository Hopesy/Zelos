// Only this dedicated process loads the third-party Pi extension. It has no
// model credentials and never prompts a model. Pi supplies its extension lifecycle.
import { join } from "node:path";
import { lookup } from "node:dns";
import { Agent, fetch as httpFetch } from "undici";
import ipaddr from "ipaddr.js";

let session,
  gateway,
  controller,
  initialized = false;
// Resolve the source-only package at runtime, outside the host's tsc graph.
const load = (specifier) => import(specifier);
const send = (value) => {
  if (process.connected) process.send(value);
};
let closing = false,
  serverConnected = false;
async function close() {
  if (closing) return;
  closing = true;
  controller?.abort();
  const timer = setTimeout(() => process.exit(), 2000);
  timer.unref();
  try {
    await session?.extensionRunner.emit({
      type: "session_shutdown",
      reason: "quit",
    });
    session?.dispose();
  } finally {
    process.exit();
  }
}
process.on("disconnect", close);
process.on("message", async (message) => {
  if (message.type === "close") return close();
  if (message.type === "cancel") {
    controller?.abort();
    return;
  }
  try {
    if (message.type === "init" && !initialized) {
      initialized = true;
      const { connection, directory, cwd, cloud, timeoutMs } = message;
      if (cloud) {
        const dispatcher = new Agent({
          connect: {
            lookup(hostname, options, callback) {
              lookup(hostname, { all: true }, (error, records) => {
                if (error) return callback(error);
                const allowed = records.filter((record) => {
                  let ip = ipaddr.parse(record.address);
                  if (ip.kind() === "ipv6" && ip.isIPv4MappedAddress())
                    ip = ip.toIPv4Address();
                  return (
                    ip.range() === "unicast" ||
                    (process.env.NODE_ENV === "test" &&
                      process.env.ZELOS_TEST_ALLOW_LOOPBACK === "true" &&
                      ip.range() === "loopback")
                  );
                });
                if (!allowed.length || allowed.length !== records.length)
                  return callback(
                    Error("云端 MCP 不允许访问内部网络，请改用本机连接"),
                  );
                if (options.all) callback(null, allowed);
                else callback(null, allowed[0].address, allowed[0].family);
              });
            },
          },
        });
        globalThis.fetch = (input, init = {}) => {
          const url = new URL(
            typeof input === "string" || input instanceof URL
              ? input
              : input.url,
          );
          let ip;
          try {
            ip = ipaddr.parse(url.hostname.replace(/^\[|\]$/g, ""));
          } catch {}
          if (ip?.kind() === "ipv6" && ip.isIPv4MappedAddress())
            ip = ip.toIPv4Address();
          const test =
            process.env.NODE_ENV === "test" &&
            process.env.ZELOS_TEST_ALLOW_LOOPBACK === "true";
          if (
            !["https:", "http:"].includes(url.protocol) ||
            url.username ||
            url.password ||
            (ip &&
              ip.range() !== "unicast" &&
              !(test && ip.range() === "loopback"))
          )
            throw Error("云端 MCP 不允许访问内部网络或凭据 URL");
          return httpFetch(input, { ...init, dispatcher, redirect: "error" });
        };
      }
      const { createMcpAdapter } = await load("pi-mcp-adapter");
      const {
        createAgentSession,
        DefaultResourceLoader,
        SettingsManager,
        SessionManager,
        ModelRuntime,
      } = await import("@earendil-works/pi-coding-agent");
      const definition =
        connection.transport === "http"
          ? { url: connection.url, headers: connection.headers }
          : {
              command: connection.command,
              args: connection.args,
              env: connection.env,
              cwd,
              inheritEnv: false,
              literalEnv: true,
            };
      const factory = createMcpAdapter({
        config: {
          mcpServers: {
            zelos: {
              ...definition,
              auth: false,
              oauth: false,
              lifecycle: "lazy",
              requestTimeoutMs: timeoutMs,
            },
          },
          settings: {
            hostConfigDiscovery: "off",
            directTools: false,
            namespaceProxyTools: false,
            scriptMode: false,
            exposeResources: false,
            autoAuth: false,
            sampling: false,
            elicitation: false,
            jev: false,
            approveTools: false,
            deferWithMissingMetadata: true,
            outputGuard: false,
          },
        },
      });
      const settingsManager = SettingsManager.inMemory({
        packages: [],
        compaction: { enabled: false },
      });
      const loader = new DefaultResourceLoader({
        cwd,
        agentDir: directory,
        settingsManager,
        noExtensions: true,
        noSkills: true,
        noPromptTemplates: true,
        noThemes: true,
        noContextFiles: true,
        extensionFactories: [factory],
      });
      await loader.reload();
      if (loader.getExtensions().errors.length)
        throw Error(loader.getExtensions().errors[0].error);
      const modelRuntime = await ModelRuntime.create({
        authPath: join(directory, "auth.json"),
        modelsPath: null,
        modelsStorePath: join(directory, "models-cache.json"),
        allowModelNetwork: false,
      });
      ({ session } = await createAgentSession({
        cwd,
        agentDir: directory,
        modelRuntime,
        resourceLoader: loader,
        settingsManager,
        sessionManager: SessionManager.inMemory(cwd),
        noTools: "builtin",
        tools: ["mcp"],
      }));
      await session.bindExtensions({ mode: "rpc" });
      gateway = session.extensionRunner.getToolDefinition("mcp");
      if (!gateway) throw Error("MCP 适配器没有注册工具");
      send({ type: "ready" });
    } else if (message.type === "request" && gateway && !controller) {
      controller = new AbortController();
      try {
        const context = session.extensionRunner.createContext();
        const connected = serverConnected
          ? undefined
          : await gateway.execute(
              message.id,
              { connect: "zelos" },
              controller.signal,
              undefined,
              context,
            );
        const { loadMetadataCache } =
          await import("pi-mcp-adapter/metadata-cache");
        const catalog = loadMetadataCache()?.servers?.zelos?.tools;
        if (!catalog || connected?.details?.error)
          throw Error(
            connected?.content
              ?.filter((c) => c.type === "text")
              .map((c) => c.text)
              .join("\n") || "未获得 MCP 工具列表",
          );
        serverConnected = true;
        let result;
        if (message.operation.action === "scan") result = { tools: catalog };
        else {
          if (!catalog.some((tool) => tool.name === message.operation.tool))
            throw Error("MCP 工具不存在，请刷新工具列表");
          result = await gateway.execute(
            message.id,
            {
              server: "zelos",
              tool: message.operation.tool,
              args: message.operation.args,
            },
            controller.signal,
            (value) => send({ type: "update", id: message.id, result: value }),
            context,
          );
          // Do not expose upstream spill-file paths: the isolated directory is
          // deliberately removed at shutdown. Keep the result explicitly bounded.
          const failed = !!(
            result.isError ||
            result.details?.error ||
            result.details?.mcpResult?.isError
          );
          let remaining = 100000,
            truncated = false;
          const content = (result.content || []).map((part) => {
            if (part.type !== "text") return part;
            const text = part.text.slice(0, remaining);
            remaining -= text.length;
            if (text.length < part.text.length) truncated = true;
            return { type: "text", text };
          });
          if (truncated)
            content.push({
              type: "text",
              text: "[MCP 返回内容超过 100,000 字符，已截断。请用服务提供的查询或分页参数缩小读取范围；不要因此重复执行写入操作。]",
            });
          result = {
            content,
            isError: failed,
            details: {
              server: "zelos",
              tool: message.operation.tool,
              truncated,
              ...(failed ? { error: "tool_error" } : {}),
            },
          };
        }
        if (Buffer.byteLength(JSON.stringify(result)) > 8 * 1024 * 1024)
          throw Error("MCP 结果超过 8 MiB，请缩小请求范围");
        send({ type: "result", id: message.id, result });
      } finally {
        controller = undefined;
      }
    }
  } catch (error) {
    send({
      type: "error",
      id: message.id,
      error: error.message || String(error),
    });
  }
});
