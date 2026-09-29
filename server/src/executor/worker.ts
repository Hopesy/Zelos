import { WebSocket } from "ws";
import { LocalExecutor, type LocalGrant } from "./local.js";
import type { DeviceCall } from "../device-execution.js";
import { randomUUID } from "node:crypto";
import type { PreviewRender } from "./previews.js";

let socket: WebSocket | undefined, executor: LocalExecutor | undefined, closing = false;
let reconnect: NodeJS.Timeout | undefined, disconnectTimeout: NodeJS.Timeout | undefined;
const approvals = new Map<string, (allowed: boolean) => void>();
const renders = new Map<string, (value: any) => void>();
const render: PreviewRender = (request, signal) => new Promise((resolve, reject) => {
  const id = randomUUID();
  const finish = (message: any) => { clearTimeout(timer); renders.delete(id); signal.removeEventListener("abort", abort); message.error ? reject(Error(message.error)) : resolve(message.result); };
  const abort = () => { process.send?.({ type: "preview-cancel", id }); finish({ error: "网页截图已取消或超时" }); };
  const timer = setTimeout(abort, 55000);
  renders.set(id, finish); signal.addEventListener("abort", abort, { once: true });
  if (signal.aborted) abort(); else process.send?.({ type: "preview-render", id, request });
});
let settings: { origin: string; token: string; stateDir: string; grants: LocalGrant[]; officeRoot?: string };
let activeCalls = 0;
const send = (value: any) => {
  if (socket?.readyState !== WebSocket.OPEN) return;
  let data = JSON.stringify(value);
  if (Buffer.byteLength(data) > 32 * 1024 * 1024) {
    if (value.type !== "result") return;
    data = JSON.stringify({ type: "result", id: value.id, error: { code: "EXECUTION_UNCERTAIN", message: "本机执行已结束，但结果超过传输上限；请核对本机文件，不要重复执行修改。" } });
  }
  if (socket.bufferedAmount > 32 * 1024 * 1024) { socket.terminate(); return; }
  socket.send(data);
};
function connect() {
  if (closing) return;
  const url = new URL("/api/devices/connect", settings.origin);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  const current = socket = new WebSocket(url, { headers: { Authorization: "Bearer " + settings.token }, maxPayload: 32 * 1024 * 1024, perMessageDeflate: false, handshakeTimeout: 10000 });
  current.on("error", () => { if (!closing) process.send?.({ type: "status", online: false, phase: "reconnecting", error: "无法建立设备通道，请检查网络、HTTPS 证书及服务的 WebSocket 转发" }); });
  current.on("close", code => {
    process.send?.({ type: "status", online: false, phase: code === 4003 ? "revoked" : code === 4002 ? "error" : "reconnecting", error: code === 4003 ? "设备凭据已更新或授权已撤销，请重新连接并核对授权" : code === 4002 ? "设备连接被另一连接替代" : "设备通道已断开，正在自动重连" });
    if (code === 4003 || code === 4002) { closing = true; executor?.cancelAll(); setTimeout(() => process.exit(), 1500); return; }
    disconnectTimeout ??= setTimeout(() => { executor?.cancelAll(); disconnectTimeout = undefined; }, 30000);
    if (!closing) reconnect = setTimeout(connect, 1500);
  });
  current.on("unexpected-response", (_req, response) => { response.resume(); current.terminate(); });
  current.on("message", async data => {
    let message: any; try { message = JSON.parse(data.toString()); } catch { current.close(1007); return; }
    if (message.type === "ready") { clearTimeout(disconnectTimeout); disconnectTimeout = undefined; process.send?.({ type: "status", online: true, deviceId: message.deviceId }); return; }
    if (message.type === "cancel") { executor?.cancel(message.id); return; }
    if (message.type === "revoke-workspace" && typeof message.workspaceId === "string") { executor?.revokeGrant(message.workspaceId); process.send?.({ type: "grant-revoked", workspaceId: message.workspaceId }); return; }
    if (message.type !== "call" || !executor) return;
    const call: DeviceCall = message.call;
    let seq = 0;
    activeCalls++; process.send?.({ type: "activity", activeCalls });
    try {
      const receipt = await executor.execute(call, result => send({ type: "update", id: call.id, seq: Date.now() * 1000 + seq++, result }));
      send({ type: "result", id: call.id, result: receipt.result, error: receipt.error });
    } catch (error: any) { send({ type: "result", id: call?.id, error: { code: "EXECUTION_UNCERTAIN", message: error.message } }); }
    finally { activeCalls--; process.send?.({ type: "activity", activeCalls }); }
  });
}
process.on("message", (message: any) => {
  if (message?.type === "start" && !settings) {
    settings = message.settings;
    executor = new LocalExecutor(settings.stateDir, settings.grants, (call, grant, signal) => new Promise(resolve => {
      const finish = (allowed: boolean) => { approvals.delete(call.id); signal.removeEventListener("abort", abort); resolve(allowed); };
      const abort = () => finish(false);
      approvals.set(call.id, finish);
      signal.addEventListener("abort", abort, { once: true });
      if (signal.aborted) abort(); else process.send?.({ type: "approval", id: call.id, command: call.args.command, shell: call.tool, workspace: grant.name, root: grant.root });
    }), { officeRoot: settings.officeRoot, render });
    connect();
  } else if (message?.type === "grants") executor?.setGrants(message.grants);
  else if (message?.type === "approval") approvals.get(message.id)?.(message.allowed === true);
  else if (message?.type === "preview-result") renders.get(message.id)?.(message);
  else if (message?.type === "shutdown") {
    closing = true; clearTimeout(reconnect); executor?.close(); socket?.close();
    setTimeout(() => process.exit(), 1500);
  }
});
process.on("disconnect", () => { closing = true; executor?.close(); socket?.close(); setTimeout(() => process.exit(), 1500); });
