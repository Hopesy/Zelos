import { createHash } from 'node:crypto';
import { mkdir, writeFile } from './guarded-fs.mjs';
import { dirname } from 'node:path';

/** Preserve the exact MCP image bytes for downstream crops, exports and audits. */
export async function saveDocumentImages(result: any, callId: string, path: (relative: string) => Promise<string>) {
  const images = (result.content || []).filter((part: any) => part.type === 'image');
  if (!images.length) return result;
  const saved: { path: string; sha256: string; mimeType: string }[] = [];
  const scope = createHash('sha256').update(callId).digest('hex').slice(0, 24);
  for (const [index, image] of images.entries()) {
    const ext = ({ 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' } as Record<string, string>)[image.mimeType];
    if (!ext) continue;
    const relative = `output/mcp/${scope}/view-${index + 1}.${ext}`, target = await path(relative);
    const bytes = Buffer.from(image.data, 'base64');
    if (!bytes.length || bytes.length > 8 * 1024 * 1024) throw Error('MCP 图片大小无效');
    await mkdir(dirname(target), { recursive: true });
    await writeFile(await path(relative), bytes, { flag: 'wx' });
    saved.push({ path: relative, sha256: createHash('sha256').update(bytes).digest('hex'), mimeType: image.mimeType });
  }
  return { ...result, content: [...result.content, { type: 'text', text: `图片已保存到当前工作目录，可直接读取、裁剪或导出：\n${JSON.stringify(saved)}` }], details: { ...result.details, images: saved } };
}
