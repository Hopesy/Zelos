// One isolated official MCP client per conversation/server. The parent supplies
// only explicit connection settings and a sanitized environment.
import { lookup } from "node:dns";
import {resolve} from 'node:path';
import { Agent, fetch as httpFetch } from "undici";
import ipaddr from "ipaddr.js";
import { McpClient, McpAuthRequiredError, McpError, JSON_RPC_ERROR_CODES, StdioTransport, StreamableHttpTransport, toLlmContent } from "@earendil-works/pi-mcp";
import { oauthFlow } from './mcp-oauth-flow.mjs';
import { parseWwwAuthenticate } from '@earendil-works/pi-mcp/oauth';
import { mcpToolDigest } from './mcp-catalog.js';
import { redactMcp,resolveMcpConnection } from './mcp-schema.js';
import { resolveDocumentMcp } from './document-mcp-command.mjs';
import { sandboxIsolation } from './sandbox-policy.mjs';
import { executionProcess } from './managed-execution.mjs';
import {createInterface} from 'node:readline';

let client, clientClosing, controller, configuration, dispatcher, guardedFetch, catalog;
let catalogRevision = 0, initialized = false, closing = false;
let accessToken,activeRequest,transportLog='';
const maxMessageBytes = 8 * 1024 * 1024;
const parentStdio=process.env.ZELOS_MCP_PARENT_STDIO==='1';
const send = (value) => {
  if(parentStdio)process.stdout.write(JSON.stringify(value)+'\n');
  else if (process.connected) process.send(value, () => {});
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
  const { cwd, timeoutMs,container } = configuration;
  const connection = container ? configuration.connection : resolveDocumentMcp(configuration.connection, cwd,configuration.documentRuntime,configuration.documentStateDirectory);
  const containerProcess = container ? executionProcess(['run','--rm','-i','--name',container.name,'--label','zelos.mcp='+container.namespace,...sandboxIsolation('mcp'),'--tmpfs','/tmp:rw,size=256m,uid=1000,gid=1000,mode=1777',...container.mounts.flatMap(mount=>['--mount',mount]),'--workdir',container.cwd,'--entrypoint','node',container.image,'/opt/zelos/mcp-command.mjs']) : undefined;
  const transport = connection.transport === "http"
    ? new StreamableHttpTransport({ url: connection.url, headers: connection.headers, fetch: guardedFetch, maxMessageBytes,
        authProvider: { token: async () => accessToken, onUnauthorized: async ({ response }) => { throw new McpAuthRequiredError(response); } } })
    : new StdioTransport({
        command: containerProcess?.command || connection.command,
        args: containerProcess?.args || connection.args,
        cwd:container?undefined:connection.cwd?resolve(cwd,connection.cwd):cwd,
        env: container?process.env:{ ...process.env, ...connection.env,...parentStdio?{TEMP:process.env.TEMP,TMP:process.env.TMP,TMPDIR:process.env.TMPDIR}:{} }, inheritEnv: false,
        maxMessageBytes, closeTimeoutMs: 750,onStderr:chunk=>{transportLog=(transportLog+chunk).slice(-8000);if(activeRequest)send({type:'log',id:activeRequest,result:{level:'stderr',text:chunk.slice(-4000)}});},
      });
  if(container){const start=transport.start.bind(transport);transport.start=async()=>{await start();await transport.send({jsonrpc:'2.0',method:'zelos/bootstrap',params:{command:connection.command,args:connection.args,env:connection.env,cwd:container.cwd,documentStateDirectory:configuration.documentStateDirectory}});};}
  client = new McpClient({ name: "zelos", version: "0.1.0", requestTimeoutMs: timeoutMs });
  clientClosing = undefined;
  client.onNotification("notifications/tools/list_changed", () => { catalog = undefined; catalogRevision++; });
  client.onNotification('notifications/message',message=>{if(activeRequest)send({type:'log',id:activeRequest,result:message.params});});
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
const onParentMessage = async (message) => {
  if (message.type === "close") return close();
  if (message.type === "cancel") { controller?.abort(); return; }
  if (closing) return;
  try {
    if (message.type === "init" && !initialized) {
      initialized = true;
      configuration = message;
      configuration.connection=resolveMcpConnection(message.connection);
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
      activeRequest=message.id;
      try {
        const signal = controller.signal;
        accessToken = message.accessToken;
        if (message.operation.action === 'oauth') {
          const result = await oauthFlow(configuration.connection, message.operation, guardedFetch, signal);
          if (Buffer.byteLength(JSON.stringify(result)) > 1024 * 1024) throw Error('OAuth 元数据过大');
          send({ type: 'result', id: message.id, result });
          return;
        }
        const operation = message.operation;
        // A boundary refresh must never launch/reconnect an external program.
        if (operation.action === 'catalog' && client?.connectionState !== 'connected') {
          send({ type: 'result', id: message.id, result: { connected: false } });
          return;
        }
        await connect(signal);
        let result;
        if (operation.action === "scan" || operation.action === 'catalog') result = {
          connected: true,
          tools: client.serverCapabilities?.tools ? await tools(signal, operation.action === 'scan') : [],
          capabilities: { ...(client.serverCapabilities?.tools ? { tools: {} } : {}), ...(client.serverCapabilities?.resources ? { resources: {} } : {}),...(client.instructions?{instructions:client.instructions}:{}) },
        };
        else if (operation.action === "resources") result = await client.listResourcesPage(operation.cursor, { signal });
        else if (operation.action === "resource_templates") {
          try { result = await client.listResourceTemplatesPage(operation.cursor, { signal }); }
          catch (error) { if (error.code !== -32601) throw error; result = { resourceTemplates: [] }; }
        }
        else if (operation.action === "read_resource") result = await client.readResource(operation.uri, { signal });
        else {
          const catalog = await tools(signal, false);
          const tool = catalog.find(tool => tool.name === operation.tool);
          if (!tool || (operation.toolDigest && mcpToolDigest(redactMcp(tool, configuration.connection, [accessToken || ''])) !== operation.toolDigest))
            throw Object.assign(Error('MCP 工具定义已变化，本次尚未执行；请使用更新后的工具重新调用'), { code: 'MCP_CATALOG_CHANGED' });
          // Never retry a call after transport failure: its effects may already
          // have happened. The parent records an uncertain execution receipt.
          const raw = await client.callTool(message.operation.tool, message.operation.args, {
            signal,
            onProgress: ({ progress, total, message: text }) => send({
              type: "update", id: message.id,
              result: { content: text ? [{ type: "text", text: text.slice(0, 4000) }] : [], details: { progress, total } },
            }),
          }).catch(error => {
            // These protocol responses reject dispatch/arguments before the
            // requested operation executes (e.g. the PDF path allowlist).
            // Preserve them as final error receipts so the agent can correct
            // its input. Transport loss, internal errors and malformed results
            // still require reconciliation of potentially applied effects.
            if (!(error instanceof McpError) || ![JSON_RPC_ERROR_CODES.invalidParams, JSON_RPC_ERROR_CODES.methodNotFound].includes(error.code)) throw error;
            return { isError: true, content: [{ type: 'text', text: error.message }],
              structuredContent: { error: 'request_rejected', code: error.code } };
          });
          const modelContent = toLlmContent(raw);
          // Image-only replies may carry their coordinates and warnings solely
          // in structuredContent (e.g. CAD renderedRegion). PI's fallback only
          // covers empty content, so preserve this evidence beside the image.
          if (raw.structuredContent !== undefined && !modelContent.some(part => part.type === 'text' && part.text.trim()))
            modelContent.push({ type: 'text', text: JSON.stringify(raw.structuredContent, null, 2) });
          let remaining = 100000, truncated = false;
          const content = modelContent.map((part) => {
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
          const { _meta: ignored, ...scriptResult } = raw;
          result = {
            content, isError: !!raw.isError,
            ...(raw.structuredContent !== undefined ? { structuredContent: raw.structuredContent } : {}),
            details: { server: "zelos", tool: message.operation.tool, truncated, mcpResult:scriptResult,
              ...(raw.isError ? { error: "tool_error" } : {}),
            },
          };
        }
        // Transport already bounds the raw response to 8 MiB. The host envelope
        // can contain both model-facing blocks and the complete script result.
        if (Buffer.byteLength(JSON.stringify(result)) > maxMessageBytes*3)
          throw Error("MCP 结果封装过大，请缩小请求范围");
        send({ type: "result", id: message.id, result });
      } finally { controller = undefined; activeRequest=undefined; }
    }
  } catch (error) {
    const authRequired = error instanceof McpAuthRequiredError;
    const challenge = authRequired ? parseWwwAuthenticate(error.wwwAuthenticate) : undefined;
    send({ type: "error", id: message.id, error: authRequired ? 'MCP 服务需要登录，请在 MCP 设置中登录后继续' : (error.message || String(error))+(transportLog?'\n服务日志：'+transportLog:''),
      ...(error.code === 'MCP_CATALOG_CHANGED' ? { code: error.code } : {}),
      ...(authRequired ? { code: 'MCP_AUTH_REQUIRED', authChallenge: {
        resourceMetadataUrl: challenge.resourceMetadataUrl?.href?.slice(0, 3000), scope: challenge.scope?.slice(0, 2000), insufficientScope: challenge.error === 'insufficient_scope',
      } } : {}) });
  }
};
if(parentStdio){
  const lines=createInterface({input:process.stdin});
  lines.on('line',line=>{try{if(Buffer.byteLength(line)>16*1024*1024)throw Error('MCP host request too large');void onParentMessage(JSON.parse(line));}catch{void close();}});
  lines.once('close',()=>void close());
}else process.on('message',onParentMessage);
