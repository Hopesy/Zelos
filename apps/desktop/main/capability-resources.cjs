const {join}=require('node:path');
const {pathToFileURL}=require('node:url');

function createCapabilityResources({dataRoot,service,dialog,win,changed}){
  const cache=join(dataRoot,'cache','capabilities');let active,progress;
  const api=()=>import(pathToFileURL(join(service,'dist','capability-artifacts.mjs')).href);
  const report=value=>{progress=value;changed?.(value);};
  return {
    async status(){return {active:!!active,progress,items:await (await api()).listCapabilities(cache)};},
    cancel(){active?.abort();return {cancelled:!!active};},
    async import(){
      if(active)throw Error('运行环境正在准备，请稍候');
      const controller=active=new AbortController();
      try{
        const selected=await dialog.showOpenDialog(win(),{title:'导入运行环境（清单与 ZIP 归档放在同一目录）',properties:['openFile'],filters:[{name:'能力资源清单',extensions:['capability.json']}]});
        if(selected.canceled||!selected.filePaths[0])return {cancelled:true};
        controller.signal.throwIfAborted();report({phase:'importing'});
        const result=await (await api()).importCapability(selected.filePaths[0],cache,controller.signal,report);
        return {name:result.name,ready:true};
      }catch(error){if(controller.signal.aborted)return {cancelled:true};throw error;}
      finally{active=undefined;report(undefined);}
    },
  };
}
module.exports={createCapabilityResources};
