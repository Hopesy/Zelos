type ModelIdentity = {provider:string; model:string};
type DeclaredModel = {provider:string; name:string; role:string};

/** Request events come from the host's Pi observer. Declarations remain part
 * of the immutable result; the delivery proof records their comparison. */
export function deliveryModelProvenance(observations:ModelIdentity[], declared:DeclaredModel[] = []) {
  const key=(value:ModelIdentity)=>JSON.stringify([value.provider,value.model]);
  const observed=[...new Map(observations.filter(value=>typeof value.provider==='string'&&value.provider.length>0&&
    typeof value.model==='string'&&value.model.length>0).map(value=>[key(value),{provider:value.provider,model:value.model}])).values()]
    .sort((a,b)=>key(a).localeCompare(key(b),'en'));
  const identities=new Set(observed.map(key));
  const unobservedDeclarations=declared.filter(value=>!identities.has(key({provider:value.provider,model:value.name})));
  const status=!observed.length?'unavailable':!declared.length?'unreported':unobservedDeclarations.length?'mismatch':'matched';
  const provenance={source:'host-pi-model-request-events' as const,status,observed,declared,unobservedDeclarations};
  const diagnostics=status==='mismatch'?[{code:'model-provenance-mismatch',severity:'warning' as const,scope:'provenance',
    message:'成果声明的模型与本任务 Pi 请求记录存在差异；请按 scope.modelProvenance 核对模型来源。'}]:[];
  return {provenance,diagnostics};
}
