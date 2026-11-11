import { createHash } from 'node:crypto';

/** Preserve the exact MCP image bytes for downstream crops, exports and audits. */
export async function saveDocumentImages(result:any,callId:string,path:(relative:string)=>Promise<string>,
  {absolutePaths=false,signal,publish}:{absolutePaths?:boolean;signal?:AbortSignal;publish:(target:string,bytes:Buffer)=>Promise<unknown>}) {
  const images = (result.content || []).filter((part: any) => part.type === 'image');
  if (!images.length) return result;
  const saved: { path: string; sha256: string; mimeType: string }[] = [];
  const scope = createHash('sha256').update(callId).digest('hex').slice(0, 24);
  let total=0;
  const prepared:{relative:string;bytes:Buffer;mimeType:string}[]=[];
  for (const [index, image] of images.entries()) {
    const ext = ({ 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' } as Record<string, string>)[image.mimeType];
    if (!ext) continue;
    signal?.throwIfAborted();
    if(typeof image.data!=='string'||image.data.length>Math.ceil(8*1024*1024/3)*4)throw Error('MCP 图片大小无效');
    const relative = `.zelos/runtime/mcp/${scope}/view-${index + 1}.${ext}`;
    const bytes = Buffer.from(image.data, 'base64');
    if (!bytes.length || bytes.length > 8 * 1024 * 1024) throw Error('MCP 图片大小无效');
    total+=bytes.length;if(total>32*1024*1024||prepared.length>=32)throw Error('单次 MCP 图片保存上限为 32 MiB / 32 张');
    prepared.push({relative,bytes,mimeType:image.mimeType});
  }
  for(const {relative,bytes,mimeType} of prepared){
    signal?.throwIfAborted();const target=await path(relative);
    await publish(target,bytes);
    saved.push({ path: absolutePaths ? target : relative, sha256: createHash('sha256').update(bytes).digest('hex'), mimeType });
  }
  return { ...result, content: [...result.content, { type: 'text', text: `图片原始字节已保存在应用运行目录，可读取或裁剪；正式交付时请复制所需证据到成果包：\n${JSON.stringify(saved)}` }], details: { ...result.details, images: saved } };
}
