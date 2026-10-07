const drafts=new Map<string,{text:string;files:string[]}>();
export function preservePreparedDraft(owner:string,task:string,text:string,files:string[]){drafts.set(owner+':'+task,{text,files:[...files]});while(drafts.size>20)drafts.delete(drafts.keys().next().value!);}
export function consumePreparedDraft(owner:string,task:string){const key=owner+':'+task,value=drafts.get(key);drafts.delete(key);return value;}
