import {readFileSync} from 'node:fs';
import {readFile,realpath,stat} from './guarded-fs.mjs';
import {resolve,relative,isAbsolute} from 'node:path';
import {fileURLToPath} from 'node:url';
import {z} from 'zod';
import {callerDeliveryTemplate} from './caller-delivery-template.mjs';

const id=z.string().regex(/^[a-z0-9][a-z0-9-]{0,31}$/);
export const sceneDefinition=z.object({
  id,mode:z.enum(['office','code','design']),name:z.string().min(1).max(120),icon:z.string().regex(/^[A-Za-z][A-Za-z0-9]{0,63}$/),
  skills:z.array(z.string().min(1).max(128)).max(32),requiredSkills:z.array(z.string().min(1).max(128)).max(32).optional(),
  connectors:z.array(z.string().min(1).max(128)).max(32).optional(),guidance:z.string().max(24000),
  templates:z.array(z.object({id,title:z.string().min(1).max(120),prompt:z.string().min(1).max(32000)}).strict()).min(1).max(32),
  qualityPolicy:z.literal('zelos.terminal-quality.v1').optional(),connectivityTemplates:z.array(id).max(32).optional(),
  workflow:z.enum(['terminal-recognition','drawing-digitization']).optional(),
  projectDelivery:callerDeliveryTemplate.optional(),deliveryTemplates:z.array(id).max(32).optional(),
}).strict().superRefine((value,ctx)=>{
  if(new Set(value.templates.map(t=>t.id)).size!==value.templates.length)ctx.addIssue({code:'custom',message:'场景模板标识重复'});
  if(value.requiredSkills?.some(s=>!value.skills.includes(s)))ctx.addIssue({code:'custom',message:'必需技能应属于场景技能列表'});
  if(value.connectivityTemplates?.some(id=>!value.templates.some(t=>t.id===id)))ctx.addIssue({code:'custom',message:'场景策略引用未知模板'});
  if(value.deliveryTemplates?.some(id=>!value.templates.some(t=>t.id===id))||value.deliveryTemplates&&!value.projectDelivery)ctx.addIssue({code:'custom',message:'交付模板需要有效场景模板及交付合同'});
});
export const sceneDefinitions=z.array(sceneDefinition).max(64).superRefine((values,ctx)=>{
  if(new Set(values.map(s=>s.id)).size!==values.length)ctx.addIssue({code:'custom',message:'场景标识重复'});
});

// Static host metadata accompanies ordinary Pi packages. Reading it executes no
// extension and leaves package discovery and resource loading with Pi.
export async function readSceneContributions(packageRoot){
  const root=await realpath(packageRoot),manifest=JSON.parse(await readFile(resolve(root,'package.json'),'utf8').catch(error=>{if(error.code==='ENOENT')return '{}';throw error;}));
  const path=manifest.zelos?.scenes;
  if(path===undefined)return {scenes:[]};
  if(typeof path!=='string'||!path.endsWith('.json')||path.includes('\\')||path.split('/').some(p=>!p||p==='.'||p==='..'||p.includes(':')))throw Error('插件场景清单路径无效');
  const file=await realpath(resolve(root,path)),inside=relative(root,file);
  if(inside.startsWith('..')||isAbsolute(inside)||(await stat(file)).size>512*1024)throw Error('插件场景清单超出目录或大小限制');
  const activation=z.enum(['always','on-demand']).parse(manifest.zelos?.activation||'always');
  return {activation,name:typeof manifest.name==='string'?manifest.name.slice(0,200):undefined,version:typeof manifest.version==='string'?manifest.version.slice(0,80):undefined,
    scenes:sceneDefinitions.parse(JSON.parse(await readFile(file,'utf8')))};
}
export function readSceneLibrary(){
  const source=new URL('.',import.meta.url).pathname.endsWith('/src/');
  return sceneDefinitions.parse(JSON.parse(readFileSync(fileURLToPath(new URL(source?'../../../packages/scene-library/scenes.json':'./scenario-packages/scene-library/scenes.json',import.meta.url)),'utf8')));
}
