import {mkdir,writeFile} from 'node:fs/promises';import {join} from 'node:path';
export async function pluginFixture(base){
 const root=join(base,'work'),directory=join(base,'packages'),fixture=join(directory,'fixture');await mkdir(root,{recursive:true});await mkdir(fixture,{recursive:true});
 await mkdir(join(fixture,'skills','fixture-skill'),{recursive:true});await mkdir(join(fixture,'prompts'));
 await writeFile(join(fixture,'skills','fixture-skill','SKILL.md'),'---\nname: fixture-skill\ndescription: PACKAGE_SKILL_DESCRIPTION\n---\nPACKAGE_SKILL_BODY');
 await writeFile(join(fixture,'prompts','fixture-template.md'),'---\ndescription: PACKAGE_TEMPLATE_DESCRIPTION\n---\nPACKAGE_TEMPLATE_BODY $1');
 await mkdir(join(fixture,'dynamic-skills'),{recursive:true});await writeFile(join(fixture,'dynamic-skills','SKILL.md'),'---\nname: dynamic-skill\ndescription: DISCOVERED_SKILL_DESCRIPTION\n---\nDISCOVERED_SKILL_BODY');
 await writeFile(join(fixture,'package.json'),JSON.stringify({name:'zelos-plugin-fixture',version:'1.0.0',type:'module',pi:{extensions:['index.ts'],skills:['skills'],prompts:['prompts']}}));
 await writeFile(join(directory,'settings.json'),JSON.stringify({packages:[fixture]}));
 await writeFile(join(fixture,'index.ts'),`import {writeFile,readFile} from 'node:fs/promises';import {join} from 'node:path';
export default function(pi){let calls=0;pi.on('session_start',async(event,ctx)=>{ctx.ui.setStatus('fixture','已加载插件');pi.appendEntry('fixture-start',{reason:event.reason});pi.registerTool({name:'fixture_dynamic',label:'动态工具',description:'dynamic fixture',parameters:{type:'object',properties:{}},execute:async()=>({content:[{type:'text',text:'dynamic'}],details:{}})});});
pi.on('resources_discover',()=>({skillPaths:['dynamic-skills']}));
pi.registerTool({name:'fixture_tool',label:'测试插件',description:'fixture tool',parameters:{type:'object',properties:{text:{type:'string'},nested:{type:'boolean'}},required:['text']},execute:async(id,args,signal,update,ctx)=>{calls++;update({content:[{type:'text',text:'processing'}],details:{}});await writeFile(join(ctx.cwd,'plugin-output.txt'),args.text);if(args.nested){const nested=await ctx.executeTool('read',{path:'plugin-output.txt'},{signal,onUpdate:()=>ctx.ui.notify('NESTED_PROGRESS')});if(nested.isError)throw Error('NESTED_READ_FAILED');}return {content:[{type:'text',text:args.text}],details:{calls,secret:process.env.AGENT_API_KEY||null}};}});
pi.on('session_start',()=>{pi.registerCommand('dynamic-command',{description:'动态命令',handler:async(args,ctx)=>ctx.ui.notify('DYNAMIC_COMMAND_OK')});});
pi.registerTool({name:'fixture_wait',label:'取消测试',description:'nested cancellation',parameters:{type:'object',properties:{}},execute:async(id,args,signal,update,ctx)=>ctx.executeTool('wait',{}, {signal:AbortSignal.timeout(100),onUpdate:()=>ctx.ui.notify('NESTED_PROGRESS')})});
pi.on('before_agent_start',event=>{event.systemPromptOptions.appendSystemPrompt=Array.isArray(event.systemPromptOptions.appendSystemPrompt)?[...event.systemPromptOptions.appendSystemPrompt,'PLUGIN_PROMPT_MUTATION']:['PLUGIN_PROMPT_MUTATION'];});
pi.registerCommand('fixture',{description:'测试插件命令',getArgumentCompletions:prefix=>[{value:prefix+' one',label:'one'}],handler:async(args,ctx)=>{
 if(args==='wait')return new Promise(()=>{});
 if(args==='cooperative'){await new Promise(done=>ctx.signal.addEventListener('abort',done,{once:true}));return 'cancelled';}
 if(args==='background'){setTimeout(()=>ctx.ui.notify('BACKGROUND_CALLBACK_OK'),500);return;}
 if(args==='selection'){await pi.setModel(ctx.modelRegistry.find('zelos','fixture-two'));pi.setThinkingLevel('low');return;}
 if(args==='reload')return ctx.reload();
 if(args==='binary'){const response=await fetch('https://fixture.test/binary',{method:'POST',body:new Uint8Array([0,255,128,65])});return Array.from(new Uint8Array(await response.arrayBuffer()));}
 if(args==='compact'){ctx.compact({customInstructions:'KEEP_FIXTURE',onComplete:result=>ctx.ui.notify(result.summary)});return;}
 if(args==='new')return ctx.newSession({setup:manager=>manager.appendCustomEntry('setup',{test:true}),withSession:async fresh=>{try{pi.appendEntry('MUST_NOT_WRITE',{});throw Error('STALE_PI_ALLOWED');}catch(error){if(error.message==='STALE_PI_ALLOWED')throw error;}await fresh.sendUserMessage('FROM_PLUGIN_NEW');}});
 const result=await ctx.ui.select('请选择插件方案',['方案一','方案二']);ctx.ui.setEditorText(result);ctx.ui.notify('选择完成');}});
}`);
 return {root,directory,fixture};
}
