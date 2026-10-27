import { ref, shallowRef } from "vue";
import { api, ApiError } from "./api.ts";

export async function previewBytes(path:string,signal:AbortSignal) {
  const response=await fetch('/api'+path,{credentials:'same-origin',signal});
  if(!response.ok){const error=await response.json().catch(()=>null);throw new ApiError(response.status,error?.message||`预览请求失败（${response.status}）`);}
  if(Number(response.headers.get('content-length'))>20*1024*1024)throw Error('预览文件超过 20 MiB');
  const bytes=new Uint8Array(await response.arrayBuffer());
  if(bytes.byteLength>20*1024*1024||new TextDecoder().decode(bytes.slice(0,5))!=='%PDF-')throw Error('服务未返回有效的 PDF 预览');
  return bytes;
}

// Account, file version, page and preview mode changes share the same lifetime.
// A late response must never repaint a newer selection.
export function createPreviewRequest<T>(format:'json'|'pdf'='json') {
  const value = shallowRef<T | null>(null), busy = ref(false), error = ref("");
  let epoch = 0, controller: AbortController | undefined;
  function reset() { epoch++; controller?.abort(); controller = undefined; value.value = null; busy.value = false; error.value = ""; }
  async function load(path: string) {
    reset(); const current = epoch; controller = new AbortController(); busy.value = true;
    try {
      const signal=AbortSignal.any([controller.signal, AbortSignal.timeout(125000)]);
      const result = format==='pdf' ? await previewBytes(path,signal) as T : await api<T>(path, { signal });
      if (current === epoch) value.value = result;
    } catch (cause) { if (current === epoch) error.value = (cause as Error).message; }
    finally { if (current === epoch) busy.value = false; }
  }
  return { value, busy, error, load, reset };
}
