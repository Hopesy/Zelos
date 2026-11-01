import {rm} from 'node:fs/promises';
import {resolve,relative} from 'node:path';
import type {Plugin} from 'vite';

// Originals remain in source control for provenance. Ship the selected variants.
export function releaseResources(manifest: Record<string,{source:string;optimizedFrom?:string}>): Plugin {
  let output: string;
  return {name:'zelos-release-resources',apply:'build',configResolved(config){output=resolve(config.root,config.build.outDir);},
    async closeBundle(){
      const obsolete=['fonts/pingfang',...Object.values(manifest).flatMap(item=>item.optimizedFrom?['assets/'+item.optimizedFrom]:[])];
      for(const file of obsolete){
        const path=resolve(output,file),local=relative(output,path);
        if(!local||local.startsWith('..')||local.includes(':'))throw Error('无效的前端资源输出路径');
        await rm(path,{recursive:true,force:true});
      }
    }};
}
