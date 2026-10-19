import type {Extension} from '@earendil-works/pi-coding-agent';
import {minimatch} from 'minimatch';
import {posix} from 'node:path';
type Rule={path:string;hash:string;content:string;paths:string[];base:string};
export function ruleMatches(rule:Rule,tool:string,input:any){
  const paths:string[]=[];
  if(['read','write','edit','view_image','read_file','search_file','render_artifact'].includes(tool)){
    for(const key of ['path','filePath','file'])if(typeof input?.[key]==='string')paths.push(input[key]);
  }
  if(tool==='bash'&&typeof input?.command==='string'){
    const match=/^\s*(?:cat|head|tail)\s+(?:"([^"\n]+)"|'([^'\n]+)'|([^\s;&|<>]+))\s*$/.exec(input.command);
    if(match)paths.push(match[1]||match[2]||match[3]!);
  }
  return paths.some(path=>{
    const normalized=path.replaceAll('\\','/').replace(/^\.\//,'');
    const relative=posix.relative(rule.base||'.',normalized);
    const candidates=[relative,...(relative.startsWith('input/')?[relative.slice(6)]:[])];
    return rule.paths.some(pattern=>candidates.some(value=>minimatch(value,pattern,{dot:true,nobrace:true,optimizationLevel:1})));
  });
}
/** The native tool-call hook stops the first matching operation before any
 * effect. The next model request includes the rule, including after compaction. */
export function workspaceRuleExtension(getRules:()=>Rule[],load:()=>Promise<string[]>,save:(key:string,path:string)=>Promise<void>):Extension{
  let active:Set<string>|undefined;
  let restoring:Promise<Set<string>>|undefined;
  const key=(rule:Rule)=>rule.path+'#'+rule.hash;
  const restore=()=>restoring ||= load().then(keys=>(active=new Set(keys))).catch(error=>{restoring=undefined;throw error;});
  return {path:'<zelos:project-rules>',resolvedPath:'<zelos:project-rules>',sourceInfo:{path:'<zelos:project-rules>',source:'zelos',scope:'temporary',origin:'top-level'},
    tools:new Map(),commands:new Map(),flags:new Map(),shortcuts:new Map(),messageRenderers:new Map(),handlers:new Map([
      ['tool_call',[async(event:any)=>{
        const enabled=await restore(),found=getRules().filter(rule=>!enabled.has(key(rule))&&ruleMatches(rule,event.toolName,event.input));
        if(!found.length)return;
        for(const rule of found){enabled.add(key(rule));try{await save(key(rule),rule.path);}catch(error){enabled.delete(key(rule));throw error;}}
        return {block:true,reason:'操作尚未执行。以下项目路径规则刚被激活，请阅读并按规则重新决定操作：\n'+found.map(rule=>`${rule.path}\n${rule.content}`).join('\n\n')};
      }]],
      ['context',[async(event:any)=>{
        const enabled=await restore(),rules=getRules().filter(rule=>enabled.has(key(rule)));
        if(!rules.length)return;
        return {messages:[...event.messages,{role:'custom',customType:'zelos-project-rules',display:false,timestamp:Date.now(),content:'已激活的项目路径规则（用户当前要求优先）：\n'+rules.map(rule=>`${rule.path}\n${rule.content}`).join('\n\n')}]};
      }]],
    ])};
}
