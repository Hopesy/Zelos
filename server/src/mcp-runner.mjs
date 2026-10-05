// One isolated official MCP client per task/run/server. The parent supplies
// only explicit connection settings and a sanitized environment.
import { lookup } from "node:dns";
import { Agent, fetch as httpFetch } from "undici";
import ipaddr from "ipaddr.js";
import { McpClient, StdioTransport, StreamableHttpTransport, toLlmContent } from "@earendil-works/pi-mcp";

let client, clientClosing, controller, configuration, dispatcher, guardedFetch, catalog;
let catalogRevision = 0, initialized = false, closing = false;
const maxMessageBytes = 8 * 1024 * 1024;
const send = (value) => {
  if (process.connected) process.send(value, () => {});
};
function closeClient() {
  // Cancellation during initialize and host shutdown may both request closure.
  // Await the same cleanup, or the runner could exit before stdio is terminated.
  return clientClosing ||= client?.close();
}
async function close() {
  if (closing) return;
  closing = true;
  controller?.abort();
  const timer = setTimeout(() => process.exit(), 2000);
  timer.unref();
  try {
    await closeClient();
    await dispatcher?.destroy();
  } finally {
    process.exit();
  }
}
async function connect(signal) {
  signal.throwIfAborted();
  if (client?.connectionState === "connected") return;
  await closeClient();
  catalog = undefined;
  const { connection, cwd, timeoutMs } = configuration;
  const transport = connection.transport === "http"
    ? new StreamableHttpTransport({ url: connection.url, headers: connection.headers, fetch: guardedFetch, maxMessageBytes })
    : new StdioTransport({
        command: connection.command, args: connection.args, cwd,
        env: { ...process.env, ...connection.env }, inheritEnv: false,
        maxMessageBytes, closeTimeoutMs: 750,
      });
  client = new McpClient({ name: "zelos", version: "0.1.0", requestTimeoutMs: timeoutMs });
  clientClosing = undefined;
  client.onNotification("notifications/tools/list_changed", () => { catalog = undefined; catalogRevision++; });
  // Connecting has no signal argument; closing the transport interrupts it.
  const abort = () => { void closeClient()?.catch(() => {}); };
  signal.addEventListener("abort", abort, { once: true });
  try { signal.throwIfAborted(); await client.connect(transport); signal.throwIfAborted(); }
  finally { signal.removeEventListener("abort", abort); }
}
async function tools(signal, refresh) {
  if (refresh || !catalog) {
    const revision = catalogRevision;
    const result = await client.listTools({ signal });
    // A notification received during discovery also invalidates that snapshot.
    if (revision === catalogRevision) catalog = result;
    return result;
  }
  return catalog;
}
process.on("disconnect", close);
process.on("message", async (message) => {
  if (message.type === "close") return close();
  if (message.type === "cancel") { controller?.abort(); return; }
  if (closing) return;
  try {
    if (message.type === "init" && !initialized) {
      initialized = true;
      configuration = message;
      const { cloud } = message;
      if (cloud) {
        dispatcher = new Agent({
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
        guardedFetch = (input, init = {}) => {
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
      send({ type: "ready" });
    } else if (message.type === "request" && initialized && !controller) {
      controller = new AbortController();
      try {
        const signal = controller.signal;
        await connect(signal);
        const catalog = await tools(signal, message.operation.action === "scan");
        let result;
        if (message.operation.action === "scan") result = { tools: catalog };
        else {
          if (!catalog.some((tool) => tool.name === message.operation.tool))
            throw Error("MCP 工具不存在，请刷新工具列表");
          // Never retry a call after transport failure: its effects may already
          // have happened. The parent records an uncertain execution receipt.
          const raw = await client.callTool(message.operation.tool, message.operation.args, {
            signal,
            onProgress: ({ progress, total, message: text }) => send({
              type: "update", id: message.id,
              result: { content: text ? [{ type: "text", text: text.slice(0, 4000) }] : [], details: { progress, total } },
            }),
          });
          let remaining = 100000, truncated = false;
          const content = toLlmContent(raw).map((part) => {
            if (part.type !== "text") return part;
            const text = part.text.slice(0, remaining);
            remaining -= text.length;
            if (text.length < part.text.length) truncated = true;
            return { type: "text", text };
          });
          if (truncated) content.push({
            type: "text",
            text: "[MCP 返回内容超过 100,000 字符，已截断。请用服务提供的查询或分页参数缩小读取范围；不要因此重复执行写入操作。]",
          });
          result = {
            content, isError: !!raw.isError,
            details: { server: "zelos", tool: message.operation.tool, truncated,
              ...(raw.isError ? { error: "tool_error" } : {}),
            },
          };
        }
        if (Buffer.byteLength(JSON.stringify(result)) > maxMessageBytes)
          throw Error("MCP 结果超过 8 MiB，请缩小请求范围");
        send({ type: "result", id: message.id, result });
      } finally { controller = undefined; }
    }
  } catch (error) {
    send({ type: "error", id: message.id, error: error.message || String(error) });
  }
});
