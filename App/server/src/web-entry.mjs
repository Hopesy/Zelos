// Isolated bootstrap for the third-party MCP CLI. No global Pi config or login.
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Agent, fetch as httpFetch } from "undici";
import { publicAddress, remoteUrl } from "./http.js";
import { installWebLookup } from './web-dns.js';

const directory = process.cwd();
const settings = JSON.parse(process.env.ZELOS_WEB_CONFIG || "{}");
const lookup = installWebLookup();
delete process.env.ZELOS_WEB_CONFIG;
process.env.PI_CODING_AGENT_DIR = directory;
process.env.PI_WEB_ACCESS_CACHE_ROOT = directory;
const temporary = join(directory, "tmp");
await mkdir(temporary, { mode: 0o700 });
process.env.TEMP = process.env.TMP = process.env.TMPDIR = temporary;
await writeFile(join(directory, "web-search.json"), JSON.stringify(settings), { mode: 0o600, flag: "wx" });

// Guard provider endpoints as well as fetched pages, including custom gateways.
const permitted = address => publicAddress(address) || (
  process.env.NODE_ENV === "test" && process.env.ZELOS_TEST_ALLOW_LOOPBACK === "true" && ["127.0.0.1", "::1"].includes(address)
);
const dispatcher = new Agent({ connect: {
  lookup(hostname, options, callback) {
    lookup(hostname, { all: true }).then(records => {
      if (!records.length || records.some(record => !permitted(record.address))) return callback(Error("禁止访问内部、保留或特殊网络地址"));
      if (options.all) callback(null, records);
      else callback(null, records[0].address, records[0].family);
    }, callback);
  },
} });
globalThis.fetch = async (input, init) => {
  let request = new Request(input, init);
  for (let redirects = 0; ; redirects++) {
    const url = remoteUrl(request.url);
    const hostname = url.hostname.replace(/^\[|\]$/g, "");
    // Literal IP connections skip the resolver.
    if ((/^[\d.]+$/.test(hostname) || hostname.includes(":")) && !permitted(hostname)) throw Error("禁止访问内部、保留或特殊网络地址");
    const response = await httpFetch(url, {
      method: request.method, headers: request.headers,
      body: request.body ? await request.arrayBuffer() : undefined,
      signal: request.signal, dispatcher, redirect: "manual",
    });
    if (![301, 302, 303, 307, 308].includes(response.status) || !response.headers.has("location") || request.redirect === "manual") return response;
    await response.body?.cancel();
    if (request.redirect === "error" || redirects >= 5 || !["GET", "HEAD"].includes(request.method)) throw Error("远程接口重定向被拒绝");
    const next = remoteUrl(new URL(response.headers.get("location"), url).href);
    const headers = new Headers(request.headers);
    if (next.origin !== url.origin) for (const key of ["authorization", "cookie", "proxy-authorization", "x-api-key"]) headers.delete(key);
    request = new Request(next, { method: request.method, headers, signal: request.signal });
  }
};

await import("pi-web-access/dist/mcp-cli.js");
