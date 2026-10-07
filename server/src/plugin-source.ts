import {BadRequestException} from '@nestjs/common';
import {z} from 'zod';

const patterns=z.array(z.string().min(1).max(4096)).max(512);
export const packageFiltersSchema=z.object({autoload:z.boolean().optional(),extensions:patterns.optional(),skills:patterns.optional(),prompts:patterns.optional(),themes:patterns.optional()}).strict();
const url=z.string().url().refine(value=>{const parsed=new URL(value);return ['https:','http:'].includes(parsed.protocol)&&!parsed.username&&!parsed.password&&!parsed.search&&!parsed.hash;},'地址不能包含凭据或查询参数');
export const packageInstallationSchema=z.object({registry:url.optional(),token:z.string().min(1).max(16000).regex(/^[^\r\n]+$/).optional(),username:z.string().min(1).max(200).regex(/^[^:\r\n]+$/).optional(),development:z.boolean().optional()}).strict();
export type PackageInstallation=z.infer<typeof packageInstallationSchema>;
export type PackageFilters=z.infer<typeof packageFiltersSchema>;
export function pluginSource(value:unknown){
 if(typeof value!=='string'||value.length>4096)throw new BadRequestException('请输入 npm、Git 或工作空间内的本地包来源');
 const source=value.trim();
 if(/^npm:(?:@[a-z0-9._-]+\/)?[a-z0-9][a-z0-9._-]*(?:@[a-zA-Z0-9.^~*+_-]+)?$/.test(source))return source;
 if(source.startsWith('git:https://')){try{const raw=source.slice(4),parsed=new URL(raw);if(parsed.protocol==='https:'&&!parsed.username&&!parsed.password&&!parsed.search&&!parsed.hash&&!/[\s\x00-\x1f\\]/.test(raw)&&!raw.split('/').includes('..')&&parsed.pathname!=='/')return source;}catch{}}
 if(source.startsWith('local:')){const path=source.slice(6).replaceAll('\\','/');if(path&&!path.startsWith('/')&&!/[:\x00-\x1f]/.test(path)&&!path.split('/').includes('..'))return 'local:'+path;}
 throw new BadRequestException('来源格式为 npm:包名@版本、git:https://主机/仓库@分支，或 local:工作空间内相对路径');
}
