import type {InjectionKey,ComputedRef} from 'vue';
export type ExtensionDisplay={title?:string;workingMessage?:string;workingVisible?:boolean;workingIndicator?:{frames:string[];interval:number};hiddenThinkingLabel?:string;toolsExpanded?:boolean};
export const extensionDisplayKey:InjectionKey<ComputedRef<ExtensionDisplay>>=Symbol('extension-display');
export function extensionDisplay(events:{type:string;data:any}[],_runId?:string){
 const result:ExtensionDisplay={};
 for(const event of events){if(event.type==='extension_reset')for(const key of Object.keys(result))delete (result as any)[key];if(event.type==='extension_ui'&&['title','workingMessage','workingVisible','workingIndicator','hiddenThinkingLabel','toolsExpanded'].includes(event.data.key)){
  if(event.data.value===null)delete (result as any)[event.data.key];else (result as any)[event.data.key]=event.data.value;
 }
 }return result;
}
