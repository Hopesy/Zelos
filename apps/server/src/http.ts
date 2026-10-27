import { lookup } from "node:dns/promises";
import http from "node:http";
import https from "node:https";
import ipaddr from "ipaddr.js";
import { BadRequestException } from "@nestjs/common";

export function publicAddress(value: string) {
  try {
    let address = ipaddr.parse(value);
    if (
      address.kind() === "ipv6" &&
      (address as ipaddr.IPv6).isIPv4MappedAddress()
    )
      address = (address as ipaddr.IPv6).toIPv4Address();
    return address.range() === "unicast";
  } catch {
    return false;
  }
}
export function remoteUrl(value: string) {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new BadRequestException("请输入完整的 HTTP(S) 地址");
  }
  if (
    !["https:", "http:"].includes(url.protocol) ||
    url.username ||
    url.password
  )
    throw new BadRequestException("仅允许无内嵌凭据的 HTTP(S) 地址");
  const localTest =
    process.env.NODE_ENV === "test" &&
    process.env.ZELOS_TEST_ALLOW_LOOPBACK === "true";
  if (url.port && !["80", "443"].includes(url.port) && !localTest)
    throw new BadRequestException("出站请求仅支持 80/443 端口");
  if (
    /^(localhost|.*\.localhost|.*\.local|.*\.internal)$/i.test(url.hostname) &&
    !localTest
  )
    throw new BadRequestException("禁止访问内部网络地址");
  url.hash = "";
  return url;
}
export type RemoteResponse = {
  status: number;
  headers: http.IncomingHttpHeaders;
  body: Buffer;
  url: string;
};
const publicDnsCache = new Map<
  string,
  { expires: number; addresses: { address: string; family: number }[] }
>();
// Some desktop proxies return RFC 2544 synthetic addresses. Obtain public DNS
// answers over authenticated HTTPS instead of allowing connections to that
// reserved range. Callers still validate and pin every returned address.
export async function resolveSyntheticAddresses(
  hostname: string,
  addresses: { address: string; family: number }[],
  signal: AbortSignal,
  request = remoteRequest,
): Promise<{ address: string; family: number }[]> {
  signal.throwIfAborted();
  if (!addresses.length || !addresses.every(a => /^198\.(18|19)\./.test(a.address)) || ipaddr.isValid(hostname)) return addresses;
  const cached = publicDnsCache.get(hostname);
  if (cached && cached.expires > Date.now()) return cached.addresses;
  const response = await request(
    `https://1.1.1.1/dns-query?name=${encodeURIComponent(hostname)}&type=A`,
    { headers: { Accept: 'application/dns-json' }, signal, maxBytes: 16000, timeout: 10000 },
  );
  if (response.status !== 200) throw new BadRequestException('公网域名解析失败，请检查网络连接');
  const answer = JSON.parse(response.body.toString());
  const records = (answer.Answer || []).filter((a: any) => a.type === 1);
  if (answer.Status !== 0 || !records.length || records.some((a: any) => !publicAddress(a.data)))
    throw new BadRequestException('域名没有可用的公网地址');
  const resolved = records.map((a: any) => ({ address: a.data as string, family: 4 }));
  publicDnsCache.set(hostname, { addresses: resolved,
    expires: Date.now() + Math.min(300, ...records.map((a: any) => Math.max(1, a.TTL || 1))) * 1000 });
  for (const [name, entry] of publicDnsCache) if (entry.expires <= Date.now()) publicDnsCache.delete(name);
  while (publicDnsCache.size > 512) publicDnsCache.delete(publicDnsCache.keys().next().value!);
  return resolved;
}

// General service requests retain the existing narrow distribution-host
// fallback. The isolated web reader opts into the same public-only resolver.
async function distributionAddresses(
  hostname: string,
  addresses: { address: string; family: number }[],
  signal: AbortSignal,
) {
  return ["registry.npmjs.org", "codeload.github.com"].includes(hostname)
    ? resolveSyntheticAddresses(hostname, addresses, signal) : addresses;
}
type RemoteOptions = {
    method?: string; headers?: Record<string,string>; body?: string | Buffer;
    signal?: AbortSignal; maxBytes?: number; redirects?: number; timeout?: number;
    publicDnsFallback?: boolean;
};
/** Pinned public DNS for each connection, with an idle timeout. The caller owns
 * consumption/cancellation; no whole-response buffer or total stream deadline. */
export async function remoteStream(
  value: string,
  options: RemoteOptions = {},
): Promise<Omit<RemoteResponse,'body'> & {body:http.IncomingMessage}> {
  const url = remoteUrl(value),
    hostname = url.hostname.replace(/^\[|\]$/g, "");
  const controller=new AbortController(),signal = AbortSignal.any([controller.signal,...(options.signal ? [options.signal] : [])]);
  const connectionTimer=setTimeout(()=>controller.abort(Error('远程连接超时')),options.timeout||20000);connectionTimer.unref();
  try {
  signal.throwIfAborted();
  let addresses = await new Promise<{ address: string; family: number }[]>(
    (resolve, reject) => {
      const abort = () => reject(signal.reason);
      signal.addEventListener("abort", abort, { once: true });
      lookup(hostname, { all: true, verbatim: true })
        .then(resolve, reject)
        .finally(() => signal.removeEventListener("abort", abort));
    },
  );
  addresses = await (options.publicDnsFallback ? resolveSyntheticAddresses : distributionAddresses)(hostname, addresses, signal);
  const localTest =
    process.env.NODE_ENV === "test" &&
    process.env.ZELOS_TEST_ALLOW_LOOPBACK === "true";
  if (
    !addresses.length ||
    addresses.some(
      (a) =>
        !publicAddress(a.address) &&
        !(localTest && ["127.0.0.1", "::1"].includes(a.address)),
    )
  )
    throw new BadRequestException("禁止访问内部、保留或特殊网络地址");
  signal.throwIfAborted();
  const result = await new Promise<Omit<RemoteResponse,'body'> & {body:http.IncomingMessage}>((resolve, reject) => {
    const req = (url.protocol === "https:" ? https : http).request(
      url,
      {
        method: options.method || "GET",
        agent: false,
        signal,
        headers: {
          "User-Agent": "Zelos/0.1 (+document-assistant)",
          "Accept-Encoding": "identity",
          ...options.headers,
        },
        lookup: ((_host: any, opts: any, done: any) => {
          const matches = addresses.filter(
            (a) => !opts.family || a.family === opts.family,
          );
          const selected = matches[0] || addresses[0]!;
          if (opts.all) done(null, matches.length ? matches : [selected]);
          else done(null, selected.address, selected.family);
        }) as any,
      },
      (res) => {
        res.on('error',()=>{});
        resolve({
            status: res.statusCode || 0,
            headers: res.headers,
            body: res,
            url: url.toString(),
          });
      },
    );
    req.setTimeout(options.timeout||20000,()=>req.destroy(Error('远程连接空闲超时')));
    req.on("error", reject);
    if (options.body) req.write(options.body);
    req.end();
  });
  if (
    [301, 302, 303, 307, 308].includes(result.status) &&
    result.headers.location &&
    (options.redirects || 0) > 0
  ) {
    result.body.destroy();
    if ((options.method || "GET") !== "GET")
      throw new BadRequestException("带凭据的接口不跟随重定向");
    return remoteStream(new URL(result.headers.location, url).toString(), {
      ...options,
      headers: undefined,
      signal,
      redirects: options.redirects! - 1,
    });
  }
  return result;
  }finally{clearTimeout(connectionTimer);}
}
export async function remoteRequest(value:string,options:RemoteOptions={}):Promise<RemoteResponse>{
 options={...options,signal:AbortSignal.any([AbortSignal.timeout(options.timeout||20000),...(options.signal?[options.signal]:[])])};
 const result=await remoteStream(value,options),chunks:Buffer[]=[];let size=0;
 try{for await(const chunk of result.body){size+=chunk.length;if(size>(options.maxBytes||3*1024*1024))throw Error('远程内容超过大小限制');chunks.push(chunk);}return {...result,body:Buffer.concat(chunks)};}
 finally{result.body.destroy();}
}
export async function remoteJson(
  value: string,
  options: Parameters<typeof remoteRequest>[1] = {},
) {
  const response = await remoteRequest(value, options);
  if (response.status < 200 || response.status >= 300)
    throw new BadRequestException(
      `远程服务返回 HTTP ${response.status}，请检查凭据、权限或额度`,
    );
  try {
    return JSON.parse(response.body.toString("utf8"));
  } catch {
    throw new BadRequestException("远程服务没有返回有效的 JSON");
  }
}
