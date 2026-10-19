import { lstat, readFile } from "./guarded-fs.mjs";
import { imageSize } from "image-size";
import { createCanvas, loadImage } from "@napi-rs/canvas";

export const isVisionImage = (name: string) =>
  /\.(png|jpe?g|webp|gif)$/i.test(name);
/** Decode only bounded raster formats; never forward arbitrary SVG or remote image URLs. */
export async function visionImage(path: string | Buffer, signal?: AbortSignal,options?:{autoResize?:boolean;preserve?:boolean}) {
  signal?.throwIfAborted();
  if (typeof path === 'string') {
    const stat = await lstat(path);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 20 * 1024 * 1024)
      throw Error("图片文件无效或超过 20 MB");
  }
  const bytes = typeof path === 'string' ? await readFile(path) : path;
  if (bytes.length > 20 * 1024 * 1024) throw Error("图片文件无效或超过 20 MB");
  let dimensions;
  try {
    dimensions = imageSize(bytes);
  } catch {
    throw Error("无法识别图片格式");
  }
  if (
    !["png", "jpg", "webp", "gif"].includes(dimensions.type || "") ||
    !dimensions.width ||
    !dimensions.height
  )
    throw Error("视觉输入支持 PNG、JPEG、WebP、GIF（首帧）");
  if (
    dimensions.width > 16384 ||
    dimensions.height > 16384 ||
    dimensions.width * dimensions.height > 25_000_000
  )
    throw Error("图片尺寸过大，请缩小到 2500 万像素以内");
  let decoded;
  try {
    decoded = await loadImage(bytes);
  } catch {
    throw Error("图片解码失败，请检查文件");
  }
  signal?.throwIfAborted();
  if(options?.preserve){
    const mimeType=dimensions.type==='jpg'?'image/jpeg':`image/${dimensions.type}`;
    return {image:{type:'image' as const,mimeType,data:bytes.toString('base64')},width:dimensions.width,height:dimensions.height,originalWidth:dimensions.width,originalHeight:dimensions.height};
  }
  const scale = options?.autoResize===false?1:Math.min(1, 1568 / Math.max(decoded.width, decoded.height));
  const width = Math.max(1, Math.round(decoded.width * scale)),
    height = Math.max(1, Math.round(decoded.height * scale));
  const canvas = createCanvas(width, height),
    context = canvas.getContext("2d");
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, width, height);
  context.drawImage(decoded, 0, 0, width, height);
  const data = canvas.toBuffer("image/jpeg", 88).toString("base64");
  return {
    image: { type: "image" as const, mimeType: "image/jpeg", data },
    width,
    height,
    originalWidth: dimensions.width,
    originalHeight: dimensions.height,
  };
}
