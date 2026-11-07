import { defineTool } from '@earendil-works/pi-coding-agent';
import { Type } from 'typebox';
import { isVisionImage, visionImage } from './vision.js';

// Pi owns schema validation and execution. Hosts supply the authorized image
// source; cloud and desktop share the same pixels, coordinates and receipts.
export const imageViewDefinition = {
  name: 'view_image',
  label: '查看图片',
  description: '查看工作空间 PNG/JPEG/WebP/GIF 图片并保留原始像素。可用 region:{x,y,width,height} 按解码后原图整数像素裁剪局部（左上原点，GIF首帧），再用 rotate:0|90|180|270 顺时针旋转，读取竖排或倒置文字。源图上限2500万像素，大页优先使用已提供的高清视图。返回原图摘要、尺寸与坐标回映。codemode 使用 const v=await tools.view_image({path,region,rotate}); text(v.note); image(v)。',
  parameters: Type.Object({
    path: Type.String({minLength: 1, maxLength: 32767}),
    region: Type.Optional(Type.Object({x: Type.Integer({minimum:0}), y: Type.Integer({minimum:0}), width: Type.Integer({minimum:1}), height: Type.Integer({minimum:1})}, {additionalProperties:false})),
    rotate: Type.Optional(Type.Union([Type.Literal(0),Type.Literal(90),Type.Literal(180),Type.Literal(270)])),
  }),
  outputSchema: Type.Object({type:Type.Literal('image'),data:Type.String(),mimeType:Type.String(),note:Type.String(),
    source:Type.Object({sha256:Type.String(),imageSha256:Type.String(),width:Type.Integer(),height:Type.Integer(),
      coordinateSpace:Type.Literal('decoded-image-pixels'),region:Type.Object({x:Type.Integer(),y:Type.Integer(),width:Type.Integer(),height:Type.Integer()}),
      rotation:Type.Integer(),imageToSource:Type.Array(Type.Number(),{minItems:6,maxItems:6})})}),
};

export function imageViewTool(read: (path: string, signal?: AbortSignal) => Promise<string | Buffer>) {
  return defineTool({
    ...imageViewDefinition,
    async execute(_id, args, signal) {
      signal?.throwIfAborted();
      if (!isVisionImage(args.path)) throw Error('请使用 PNG、JPEG、WebP 或 GIF 图片');
      const prepared = await visionImage(await read(args.path, signal), signal, {preserve:true,region:args.region,rotate:args.rotate});
      const source = {sha256:prepared.sourceSha256,imageSha256:prepared.imageSha256,width:prepared.originalWidth,height:prepared.originalHeight,
        coordinateSpace:'decoded-image-pixels' as const,region:prepared.region,rotation:prepared.rotation,imageToSource:prepared.imageToSource};
      const note = `图片 ${args.path}，原始 ${prepared.originalWidth}×${prepared.originalHeight}，发送 ${prepared.width}×${prepared.height}；先裁剪区域 ${JSON.stringify(prepared.region)}（解码后原图像素、左上原点），再顺时针旋转 ${prepared.rotation} 度。输出点(u,v)回原图：imageToSource=${JSON.stringify(prepared.imageToSource)}=[a,b,c,d,e,f]，x=a*u+b*v+c，y=d*u+e*v+f（像素边界坐标，像素中心为u+0.5,v+0.5）；source SHA256=${prepared.sourceSha256}，image SHA256=${prepared.imageSha256}。`;
      return {content:[{type:'text' as const,text:note},prepared.image],structuredContent:{...prepared.image,note,source},
        details:{path:args.path,visualSource:{path:args.path,...source},width:prepared.width,height:prepared.height}};
    },
  });
}
