import {z} from 'zod';

export const bundleManifestName='bundle-manifest.json';
export const bundleLimits={archive:128*1024**2,manifest:4*1024**2,file:128*1024**2,expanded:512*1024**2,files:10000,total:1024**3,totalFiles:20000};
const digest=z.string().regex(/^[a-f0-9]{64}$/);
export const inputBundleReference=z.object({fileId:z.uuid(),sha256:digest,manifestSha256:digest}).strict();
export const inputBundleReferences=z.array(inputBundleReference).max(99).refine(items=>new Set(items.map(item=>item.fileId)).size===items.length,'输入包 fileId 重复');
export type InputBundleReference=z.infer<typeof inputBundleReference>;
// The final task-relative path stays within the existing workspace path limit.
export const bundlePath=z.string().min(1).max(180).refine(value=>!value.includes('\\')&&!value.split('/').some(part=>
  !part||part==='.'||part==='..'||/[<>:"|?*\x00-\x1f\x7f]/.test(part)||/[. ]$/.test(part)||/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part)),'输入包路径无效');
export const inputBundleManifest=z.object({schemaVersion:z.literal('zelos.input-bundle.v1'),files:z.array(z.object({
  path:bundlePath,sha256:digest,bytes:z.number().int().min(0).max(bundleLimits.file),
}).strict()).min(1).max(bundleLimits.files)}).strict().superRefine((value,ctx)=>{
  const entries=new Set<string>([bundleManifestName]),spellings=new Map<string,string>();let bytes=0;
  for(const file of value.files){
    const key=file.path.normalize('NFC').toLowerCase();
    if(entries.has(key))ctx.addIssue({code:'custom',message:'输入包路径重复或占用清单路径'});
    entries.add(key);bytes+=file.bytes;
    const parts=file.path.split('/');for(let n=1;n<=parts.length;n++){
      const spelling=parts.slice(0,n).join('/'),portable=spelling.normalize('NFC').toLowerCase();
      if(spellings.has(portable)&&spellings.get(portable)!==spelling)ctx.addIssue({code:'custom',message:'输入包路径大小写或 Unicode 形式冲突'});
      spellings.set(portable,spelling);
    }
  }
  for(const key of entries){const parts=key.split('/');for(let n=1;n<parts.length;n++)if(entries.has(parts.slice(0,n).join('/')))ctx.addIssue({code:'custom',message:'输入包文件和目录路径冲突'});}
  if(bytes>bundleLimits.expanded)ctx.addIssue({code:'custom',message:'输入包展开大小超过上限'});
});
