import { createHash } from 'node:crypto';
import { mkdir, writeFile } from './guarded-fs.mjs';
import { dirname } from 'node:path';

/** Preserve the exact MCP image bytes for downstream crops, exports and audits. */
export async function saveDocumentImages(result: any, callId: string, path: (relative: string) => Promise<string>, absolutePaths=false) {
  const images = (result.content || []).filter((part: any) => part.type === 'image');
  if (!images.length) return result;
  const saved: { path: string; sha256: string; mimeType: string }[] = [];
  const scope = createHash('sha256').update(callId).digest('hex').slice(0, 24);
  for (const [index, image] of images.entries()) {
    const ext = ({ 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' } as Record<string, string>)[image.mimeType];
    if (!ext) continue;
    const relative = `.zelos/runtime/mcp/${scope}/view-${index + 1}.${ext}`, target = await path(relative);
    const bytes = Buffer.from(image.data, 'base64');
    if (!bytes.length || bytes.length > 8 * 1024 * 1024) throw Error('MCP 图片大小无效');
    await mkdir(dirname(target), { recursive: true });
    await writeFile(await path(relative), bytes, { flag: 'wx' });
    saved.push({ path: absolutePaths ? target : relative, sha256: createHash('sha256').update(bytes).digest('hex'), mimeType: image.mimeType });
  }
  return { ...result, content: [...result.content, { type: 'text', text: `图片原始字节已保存在应用运行目录，可读取或裁剪；正式交付时请复制所需证据到成果包：\n${JSON.stringify(saved)}` }], details: { ...result.details, images: saved } };
}
