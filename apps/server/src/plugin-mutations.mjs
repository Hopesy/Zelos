// Object lineage crosses the process boundary as paths, never host secrets.
// A plugin can reorder/mutate the view without turning unchanged redactions
// into edits of the authoritative messages.
export function trackMutation(value){
 const origins=new WeakMap();
 const visit=(node,path)=>{if(!node||typeof node!=='object'||origins.has(node))return;origins.set(node,path);for(const [key,child]of Object.entries(node))visit(child,[...path,key]);};visit(value,[]);
 return result=>{const lineage=[];const walk=(node,path)=>{if(!node||typeof node!=='object')return;const source=origins.get(node);if(source)lineage.push({path,source});for(const [key,child]of Object.entries(node))walk(child,[...path,key]);};walk(result,[]);return lineage;};
}
export function restoreMutation(original,sent,result,lineage=[]){
 const at=(value,path)=>path.reduce((node,key)=>node?.[key],value);
 const mapped=new Map(lineage.map(({path,source})=>[JSON.stringify(path),source]));
 const restore=(before,view,next,path)=>{
  const source=mapped.get(JSON.stringify(path));if(source){before=at(original,source);view=at(sent,source);}
  if(JSON.stringify(next)===JSON.stringify(view))return before;
  if(Array.isArray(next))return next.map((item,index)=>{
   // Returned copies have no reference lineage. Match unchanged entries first,
   // then stable IDs; only use position for arrays whose order was preserved.
   let match=Array.isArray(view)?view.findIndex(value=>JSON.stringify(value)===JSON.stringify(item)):-1;
   if(match<0&&item&&typeof item==='object')match=Array.isArray(view)?view.findIndex(value=>value&&(['id','toolCallId'].some(key=>item[key]!==undefined&&item[key]===value[key])||item.role&&item.timestamp!==undefined&&item.role===value.role&&item.timestamp===value.timestamp)):-1;
   // Never borrow redacted fields from a different element merely because it
   // now occupies the same array slot. Reference lineage covers in-place edits.
   return restore(before?.[match],view?.[match],item,[...path,String(index)]);
  });
  if(next&&typeof next==='object')return Object.fromEntries(Object.entries(next).map(([key,item])=>[key,restore(before?.[key],view?.[key],item,[...path,key])]));
  return next;
 };return restore(original,sent,result,[]);
}
