const privateHeader = /^(?:authorization|proxy-authorization|cookie|set-cookie|x-api-key|api-key|x-goog-api-key)$/i;

/** Plugins may add tracing or their own auth, but shared account credentials
 * never leave the host. Unchanged redactions retain the original payload. */
export function portableProviderEvent(event:any,clean:(value:any)=>any) {
 const value=clean(event);
 if(event.type==='before_provider_headers')value.headers=Object.fromEntries(Object.entries(event.headers).map(([key,item])=>[key,privateHeader.test(key)?'[REDACTED]':clean(item)]));
 return value;
}
export function restoreProviderPayload(original:any,sent:any,result:any):any {
 if(result===sent)return original;
 if(Array.isArray(result))return result.map((item,index)=>restoreProviderPayload(original?.[index],sent?.[index],item));
 if(result&&typeof result==='object')return Object.fromEntries(Object.entries(result).map(([key,item])=>[key,restoreProviderPayload(original?.[key],sent?.[key],item)]));
 return result;
}
export function applyProviderHeaders(headers:Record<string,string|null>,sent:Record<string,string|null>,next:Record<string,string|null>){
 for(const key of Object.keys(sent))if(!(key in next))delete headers[key];
 for(const [key,value]of Object.entries(next)){
  if(value===sent[key])continue;
  if(value!==null&&typeof value!=='string')throw Error('插件请求头必须是文字或 null');
  if(value==='[REDACTED]')throw Error('插件不能把隐藏凭据复制到其他请求头');
  headers[key]=value;
 }
}
