import { BadRequestException } from "@nestjs/common";

// Header values are credentials: never return them to the browser or interpolate
// them as Pi shell commands/environment expressions.
export function modelHeaders(value: unknown): Record<string, string> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new BadRequestException("请求头必须是名称与字符串值的对象");
  const entries = Object.entries(value);
  if (entries.length > 16 || JSON.stringify(value).length > 16384)
    throw new BadRequestException("最多配置 16 个请求头，总长度不能超过 16 KB");
  const result: Record<string, string> = Object.create(null);
  for (const [raw, content] of entries) {
    const name = raw.toLowerCase();
    if (
      !/^[a-z0-9][a-z0-9!#$%&'*+.^_`|~-]{0,99}$/.test(name) ||
      /^(host|connection|content-length|transfer-encoding|content-type|accept-encoding|upgrade|trailer|te|cookie|set-cookie|origin|referer|forwarded|expect)$/.test(
        name,
      ) ||
      /^(proxy-|sec-|x-forwarded-)/.test(name)
    )
      throw new BadRequestException(
        "请求头名称无效，或属于连接、浏览器与代理保留字段",
      );
    if (Object.hasOwn(result, name))
      throw new BadRequestException("请求头名称不能重复（不区分大小写）");
    if (
      typeof content !== "string" ||
      content.length > 4096 ||
      /[^\x20-\x7e]/.test(content)
    )
      throw new BadRequestException(
        "请求头值仅支持不含换行的可打印 ASCII，单项最多 4096 字符",
      );
    result[name] = content.trim();
  }
  return result;
}

export function literalModelHeaders(headers: Record<string, string> = {}) {
  return Object.fromEntries(
    Object.entries(headers).map(([name, value]) => [
      name,
      value.replace(/\$/g, () => "$$").replace(/^!/, "$!"),
    ]),
  );
}

export function modelSecrets(config: {
  apiKey: string;
  headers?: Record<string, string>;
  runtimeSecrets?: string[];
}) {
  const secrets = config.runtimeSecrets || [];
  for (const value of [config.apiKey, ...Object.values(config.headers || {})]) if (value && !secrets.includes(value)) secrets.push(value);
  return secrets.sort((a,b) => b.length-a.length);
}

export function redactModelSecrets(text: string, secrets: string[]) {
  for (const secret of secrets.filter(Boolean)) text = text.replaceAll(secret, "[REDACTED]");
  return text;
}

/** JSON transport redaction must not rewrite base64 bytes inside media. */
export function redactModelValue(value:any,secrets:string[]){
 return JSON.parse(JSON.stringify(value,function(key,item){
  if(typeof item!=='string')return item;
  if(key==='data'&&['image','audio'].includes(this?.type)||key==='blob'&&typeof this?.uri==='string')return item;
  return redactModelSecrets(item,secrets);
 }));
}

export function modelTextRedactor(secrets: string[]) {
  let pending = "";
  return {
    reset() {
      pending = "";
    },
    push(chunk: string, final = false) {
      pending += chunk;
      let output = "",
        index = 0;
      while (index < pending.length) {
        const tail = pending.slice(index);
        if (!final && secrets.some((secret) => secret.startsWith(tail))) break;
        const matched = secrets.find((secret) => tail.startsWith(secret));
        if (matched) {
          output += "[REDACTED]";
          index += matched.length;
        } else {
          output += pending[index];
          index++;
        }
      }
      pending = pending.slice(index);
      return output;
    },
  };
}
