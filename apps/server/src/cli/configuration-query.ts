import {parseArgs} from 'node:util';
import {z} from 'zod';
import {configuredThinkingLevels} from '../model-capabilities.js';
import {resolveModelOptions} from '../agent-policy.js';
import {profileSchema} from './options.js';
import {createRequire} from 'node:module';
import {loadSharedEnvironment} from './configuration.js';
const localModels=createRequire(import.meta.url)('../../model-configuration.cjs');

/** Read-only public capability contract, shared by host forms and CLI execution. */
export async function configurationQuery(argv:string[]){
  const {values}=parseArgs({args:argv,options:{model:{type:'string'},provider:{type:'string'},show:{type:'boolean'}}});
  if(values.show){
    const runtime=loadSharedEnvironment({initialize:false}),saved=runtime.modelOverride?undefined:localModels.read(runtime.home,{create:false});
    const model=saved?.model||{model:process.env.AGENT_MODEL||'',provider:process.env.AGENT_PROVIDER||'openai-completions',baseUrl:process.env.AGENT_BASE_URL||'',options:undefined};
    return {model:model.model,provider:model.provider,baseUrl:model.baseUrl,modelIds:model.modelIds,options:model.options,credentialSource:saved?'native':'environment'};
  }
  const model=z.string().min(1).max(200).parse(values.model),provider=profileSchema.shape.provider.parse(values.provider||'anthropic-messages');
  const thinkingLevels=await configuredThinkingLevels({provider,model,baseUrl:'',apiKey:'',options:resolveModelOptions()});
  return {thinkingLevels,outputPolicies:['native','auto','custom'],outputRange:{min:256,max:65536},protocols:profileSchema.shape.provider.options,source:'zelos-native'};
}
