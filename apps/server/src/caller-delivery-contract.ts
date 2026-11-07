import {z} from 'zod';
import {callerDeliveryTemplate,callerScope} from './caller-delivery-template.mjs';
export {callerResultName,callerScope} from './caller-delivery-template.mjs';

const hash=z.string().regex(/^[a-f0-9]{64}$/);

/** A caller freezes this declarative contract with the A2A request. Execution
 * and business-specific validation stay in the existing resource/receiver APIs. */
export const callerDeliveryContract=callerDeliveryTemplate.extend({
  sources:z.array(callerScope.extend({fileId:z.uuid(),sha256:hash}).strict()).min(1).max(100),
}).strict().superRefine((value,ctx)=>{
  const ids=new Set<string>(),scopes=new Map<string,string>();
  for(const source of value.sources){
    const scope=JSON.stringify([source.kind,source.pageCount]);
    if(ids.has(source.fileId)||scopes.has(source.sha256)&&scopes.get(source.sha256)!==scope)
      ctx.addIssue({code:'custom',message:'原件引用重复或同一原件的范围声明冲突'});
    ids.add(source.fileId);scopes.set(source.sha256,scope);
  }
});
export type CallerDeliveryContract=z.infer<typeof callerDeliveryContract>;
export const resolvedDeliveryContract=callerDeliveryTemplate.extend({
  scopeBasis:z.literal('scene-preflight-declared').optional(),
  sources:z.array(callerScope.extend({sha256:hash,fileId:z.uuid().optional(),path:z.string().min(1).max(220).optional()})
    .strict().refine(source=>!!source.fileId!==!!source.path,'每项提供 fileId 或 path')).max(100),
}).strict();
export type ResolvedDeliveryContract=z.infer<typeof resolvedDeliveryContract>;

// Portable wire paths have a standalone JSON Schema. Workspace reads additionally
// pass through the normal guarded path resolver and immutable file checks.
const attachmentPath=z.string().min(1).max(220).regex(/^(?!\/)(?!.*(?:^|\/)\.{1,2}(?:\/|$))(?!.*[\\:\x00-\x1f])[^/]+(?:\/[^/]+)*$/);
export const callerOutputDocument=z.object({schemaVersion:z.literal('zelos.caller-output.v1'),sourceId:z.string().regex(/^sha256:[a-f0-9]{64}$/),
  scope:callerScope,data:z.record(z.string(),z.unknown()),
  attachments:z.array(z.object({path:attachmentPath,sha256:hash,bytes:z.number().int().positive()}).strict()).max(1000).default([]),
}).strict();
