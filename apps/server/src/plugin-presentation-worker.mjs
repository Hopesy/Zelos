// Terminal components remain in the isolated worker. Only rendered plain text,
// Markdown and declarative state cross to the browser; never HTML or executable JS.
export const portableTheme=new Proxy({name:'zelos'},{get:(target,name)=>name in target?target[name]:['fg','bg'].includes(name)?(_color,text)=>text:text=>text});
const strip=value=>String(value).replace(/\x1b\][^\x07]*(?:\x07|\x1b\\)/g,'').replace(/\x1b\[[0-?]*[ -/]*[@-~]/g,'');
export function renderComponent(component,width=96,dispose=true){
 if(component===undefined)return undefined;
 if(typeof component?.render!=='function')throw Error('组件未提供可移植的 render(width) 输出');
 try{const lines=component.render(width);if(!Array.isArray(lines)||lines.some(line=>typeof line!=='string'))throw Error('组件输出必须是文字行');return lines.map(strip).join('\n');}
 finally{if(dispose)component.dispose?.();}
}
export function presentMessage(extensions,message,streaming){
 if(message.role==='entry')return {card:presentEntry(extensions,message.entry)};
 if(message.role==='toolResult')return presentTool(extensions,message);
 const width=Math.max(24,Math.min(240,Math.floor(message.presentationWidth||96)));
 const parts=typeof message.content==='string'?[{type:'text',text:message.content}]:message.content||[],blocks=[],errors=[];
 for(const [index,part]of parts.entries()){
  if(!['text','thinking'].includes(part.type)||part.redacted)continue;
  let text=part.type==='text'?part.text:part.thinking;
  const messageType=part.type==='thinking'?'assistant-thinking':message.role==='user'?'user':message.role==='custom'?'custom':'assistant';
  for(const extension of extensions)try{
   const registration=extension.markdownTransformer;
   if(!registration?.messageTypes.has(messageType))continue;
   const next=registration.transformer(text,{messageType,isStreaming:streaming,availableWidth:width});
   if(typeof next!=='string')throw Error('Markdown 转换器必须返回字符串');text=next;
  }catch(error){errors.push(`${extension.path}：${error.message}`);}
  blocks.push({index,type:part.type,text});
 }
 let card;
 if(message.role==='custom')for(const extension of extensions){const render=extension.messageRenderers.get(message.customType);if(!render)continue;
  try{card={title:message.customType,text:renderComponent(render(message,{expanded:false,outputPad:0},portableTheme),width),expanded:renderComponent(render(message,{expanded:true,outputPad:0},portableTheme),width)};}
  catch(error){errors.push(`${extension.path}：${error.message}`);}
 }
 return {blocks,card,errors};
}
const toolStates=new Map();
export function clearToolPresentation(){for(const value of toolStates.values())for(const component of new Set(value.components.values()))component?.dispose?.();toolStates.clear();}
function presentTool(extensions,message){
 let renderer;for(const extension of extensions){const definition=extension.tools.get(message.toolName)?.definition;if(definition){renderer=definition;break;}}
 const resolvers=extensions.flatMap(extension=>extension.toolRenderers||[]);
 const resolve=index=>index>=resolvers.length?renderer:resolvers[index](message.toolName,()=>resolve(index+1));
 const selected=resolve(0);if(!selected?.renderCall&&!selected?.renderResult)return {};
 const width=Math.max(24,Math.min(240,Math.floor(message.presentationWidth||96))),cache=toolStates.get(message.id)||{state:{},components:new Map()};toolStates.set(message.id,cache);
 const context={args:message.args||{},toolCallId:message.id,cwd:message.cwd,executionStarted:true,argsComplete:true,isPartial:!!message.partial,showImages:false,isError:!!message.result?.isError,state:cache.state,invalidate(){},lastComponent:undefined};
 const render=(key,factory)=>{const previous=cache.components.get(key),component=factory(previous);if(previous&&previous!==component)previous.dispose?.();cache.components.set(key,component);return renderComponent(component,width,false);};
 try{const call=selected.renderCall?render('call',lastComponent=>selected.renderCall(context.args,portableTheme,{...context,expanded:false,lastComponent})):undefined;
 const result=expanded=>selected.renderResult?render('result-'+expanded,lastComponent=>selected.renderResult(message.result,{expanded,isPartial:context.isPartial},portableTheme,{...context,expanded,lastComponent})):undefined;
 return {card:{title:call,text:result(false),expanded:result(true),shell:selected.renderShell||'default'}};
 }finally{if(!message.partial){for(const component of new Set(cache.components.values()))component?.dispose?.();toolStates.delete(message.id);}}
}
export function presentEntry(extensions,entry){
 for(const extension of [...extensions].reverse()){const render=extension.entryRenderers?.get(entry.customType);if(render)return {title:entry.customType,text:renderComponent(render(entry,{expanded:false},portableTheme)),expanded:renderComponent(render(entry,{expanded:true},portableTheme))};}
}
