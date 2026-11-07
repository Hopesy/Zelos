import { lstat, readFile } from "./guarded-fs.mjs";
import { imageSize } from "image-size";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { createHash } from "node:crypto";

export type ImageRegion = {x:number;y:number;width:number;height:number};
export type ImageRotation = 0 | 90 | 180 | 270;

export const isVisionImage = (name: string) =>
  /\.(png|jpe?g|webp|gif)$/i.test(name);
/** Decode only bounded raster formats; never forward arbitrary SVG or remote image URLs. */
export async function visionImage(path: string | Buffer, signal?: AbortSignal,options?:{autoResize?:boolean;preserve?:boolean;region?:ImageRegion;rotate?:ImageRotation}) {
  signal?.throwIfAborted();
  const rotation=options?.rotate===undefined?0:options.rotate;
  if(![0,90,180,270].includes(rotation))throw Error('旋转角度须为顺时针 0、90、180 或 270 度');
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
  const sourceSha256=createHash('sha256').update(bytes).digest('hex');
  // Crop coordinates belong to the decoded, display-oriented raster. This also
  // gives JPEG EXIF orientation a single coordinate frame for every crop.
  const whole={x:0,y:0,width:decoded.width,height:decoded.height};
  const result=(imageBytes:Buffer,mimeType:string,width:number,height:number,region:ImageRegion=whole,imageToSource=[region.width/width,0,region.x,0,region.height/height,region.y])=>({
    image:{type:'image' as const,mimeType,data:imageBytes.toString('base64')},width,height,
    originalWidth:decoded.width,originalHeight:decoded.height,sourceSha256,
    imageSha256:imageBytes===bytes?sourceSha256:createHash('sha256').update(imageBytes).digest('hex'),region,
    imageToSource,rotation,
  });
  if(options?.region!==undefined||rotation!==0){
    const {x,y,width,height}=(options?.region===undefined?whole:options.region)||{};
    if(![x,y,width,height].every(Number.isSafeInteger)||x<0||y<0||width<1||height<1||
      width>decoded.width-x||height>decoded.height-y)throw Error('裁剪区域须为原图范围内的整数像素框 {x,y,width,height}');
    const swapped=rotation===90||rotation===270,outputWidth=swapped?height:width,outputHeight=swapped?width:height;
    const canvas=createCanvas(outputWidth,outputHeight),context=canvas.getContext('2d');
    // Integer quarter-turn transforms preserve pixel centers and avoid interpolation.
    if(rotation===90)context.setTransform(0,1,-1,0,height,0);
    else if(rotation===180)context.setTransform(-1,0,0,-1,width,height);
    else if(rotation===270)context.setTransform(0,-1,1,0,0,width);
    context.imageSmoothingEnabled=false;
    context.drawImage(decoded,x,y,width,height,0,0,width,height);
    signal?.throwIfAborted();
    const cropped=canvas.toBuffer('image/png');
    if(cropped.length>20*1024*1024)throw Error('裁剪图片超过 20 MB，请选择更小区域');
    signal?.throwIfAborted();
    // Affine coordinates describe pixel boundaries; pixel centers use u+0.5,v+0.5.
    const imageToSource=rotation===90?[0,1,x,-1,0,y+height]:rotation===180?[-1,0,x+width,0,-1,y+height]:rotation===270?[0,-1,x+width,1,0,y]:[1,0,x,0,1,y];
    return result(cropped,'image/png',outputWidth,outputHeight,{x,y,width,height},imageToSource);
  }
  if(options?.preserve){
    const mimeType=dimensions.type==='jpg'?'image/jpeg':`image/${dimensions.type}`;
    return result(bytes,mimeType,decoded.width,decoded.height);
  }
  const scale = options?.autoResize===false?1:Math.min(1, 1568 / Math.max(decoded.width, decoded.height));
  const width = Math.max(1, Math.round(decoded.width * scale)),
    height = Math.max(1, Math.round(decoded.height * scale));
  const canvas = createCanvas(width, height),
    context = canvas.getContext("2d");
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, width, height);
  context.drawImage(decoded, 0, 0, width, height);
  const resized=canvas.toBuffer("image/jpeg",88);
  signal?.throwIfAborted();
  return result(resized,'image/jpeg',width,height);
}
