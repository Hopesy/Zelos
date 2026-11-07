import {z} from 'zod';
import {callerDeliveryContract,callerOutputDocument,callerScope} from './caller-delivery-contract.js';
export const verificationDiagnostic=z.object({code:z.string(),severity:z.enum(['blocking','warning','info']),scope:z.string(),message:z.string()}).passthrough();

const hash=z.string().regex(/^[a-f0-9]{64}$/),sourceId=z.string().regex(/^sha256:[a-f0-9]{64}$/),id=z.uuid();
const path=z.string().min(1).max(320).regex(/^(?!\/)(?!.*(?:^|\/)\.{1,2}(?:\/|$))(?!.*[\\:\x00-\x1f])[^/]+(?:\/[^/]+)*$/);
const status=z.enum(['queued','running','waiting','completed','failed','blocked','cancelled','interrupted','not_started']);
const reference=z.union([z.object({path}).strict(),z.object({fileId:id}).strict()]);
export const sourceSchema=z.object({sourceId,sha256:hash,bytes:z.number().int().nonnegative(),scope:z.literal('whole-original'),
  references:z.array(reference).min(1),disposition:z.enum(['pending','process','excluded','reference']),reason:z.string().max(2000).optional(),document:callerScope.optional()}).strict();
export const sourcesSchema=z.object({schemaVersion:z.literal('zelos.project-sources.v1'),revision:z.number().int().positive(),sources:z.array(sourceSchema).min(1).max(100),inputDirectory:path.optional()}).strict();
export const drawingDeliverySchema=z.object({schemaVersion:z.literal('zelos.drawing-delivery.v1'),sourceId,taskId:id,executionEpoch:z.number().int().nonnegative(),
  deliveryStatus:z.literal('verified'),reviewStatus:z.literal('pending'),recognitionAccuracyVerified:z.literal(false),resultSha256:hash,
  scope:z.object({kind:z.enum(['image','pdf','cad']),pageCount:z.number().int().positive()}).passthrough(),verifierChecksum:hash,
  files:z.array(z.object({id,path,name:z.string(),version:z.number().int().positive(),sha256:hash,bytes:z.number().int().nonnegative()}).strict()).min(1),
  warnings:z.array(z.string()),diagnostics:z.array(verificationDiagnostic).optional(),verifiedAt:z.iso.datetime()}).strict();
const runLink=z.object({previousTaskId:id,rootTaskId:id,selectedSourceIds:z.array(sourceId).min(1)}).strict();
export const runSchema=runLink.extend({schemaVersion:z.literal('zelos.project-run.v1'),
  reused:z.array(z.object({sourceId,projectTaskId:id,delivery:drawingDeliverySchema}).strict()),requestDigest:hash,createdAt:z.iso.datetime()}).strict();
const entry=sourceSchema.extend({taskId:id.optional(),executionStatus:status,reviewStatus:z.literal('pending'),reusedFromTaskId:id.optional(),error:z.string().optional(),
  verification:z.object({status:z.enum(['verifying','failed']),attemptId:id,startedAt:z.iso.datetime(),finishedAt:z.iso.datetime().optional(),
    errors:z.array(z.string()),warnings:z.array(z.string()),diagnostics:z.array(verificationDiagnostic)}).strict().optional()});
export const entrySchema=z.discriminatedUnion('deliveryStatus',[
  entry.extend({deliveryStatus:z.literal('verified'),delivery:drawingDeliverySchema}).strict(),
  entry.extend({deliveryStatus:z.enum(['excluded','unverified','missing']),delivery:z.never().optional()}).strict(),
]);
export const relationSchema=z.object({id:z.string().min(1).max(100),type:z.enum(['connection','same-equipment','reference','other']),description:z.string().min(1).max(2000),
  ends:z.array(z.object({sourceId,label:z.string().min(1).max(300),entityId:z.string().max(150).optional()}).strict()).min(2).max(20),
  evidence:z.array(z.object({sourceId,fileId:id,page:z.number().int().positive().optional(),note:z.string().max(1000).optional()}).strict()).min(2).max(100)}).strict();
export const relationsSchema=z.object({schemaVersion:z.literal('zelos.project-relations.v1'),revision:z.number().int().nonnegative(),reviewStatus:z.literal('pending'),
  relations:z.array(relationSchema).max(500)}).strict();
export const projectDeliverySchema=z.object({schemaVersion:z.literal('zelos.project-delivery.v1'),projectTaskId:id,sourceRevision:z.number().int().positive(),
  executionStatus:status,deliveryStatus:z.enum(['complete','incomplete']),reviewStatus:z.literal('pending'),recognitionAccuracyVerified:z.literal(false),
  run:runLink.optional(),entries:z.array(entrySchema),relations:relationsSchema.optional(),version:z.number().int().positive(),digest:hash,createdAt:z.iso.datetime()}).strict();
export const archiveSchema=z.object({schemaVersion:z.literal('zelos.project-archive.v1'),projectTaskId:id,executionStatus:status,deliveryStatus:z.enum(['complete','incomplete']),
  reviewStatus:z.literal('pending'),recognitionAccuracyVerified:z.literal(false),sourceManifest:sourcesSchema,run:runLink.nullable(),entries:z.array(entrySchema),relations:relationsSchema.optional(),
  files:z.array(z.object({path,fileId:id,sourceId,taskId:id,version:z.number().int().positive(),sha256:hash,bytes:z.number().int().nonnegative(),role:z.enum(['result','evidence']),reusedFromTaskId:id.optional()}).strict())}).strict();
export const outputSchema=archiveSchema.omit({schemaVersion:true,files:true}).extend({
  schemaVersion:z.literal('zelos.project-output.v1'),rootDirectory:path,revisionDirectory:path,manifestPath:path,
  revision:hash,version:z.number().int().positive(),
  relations:relationsSchema,
  files:z.array(archiveSchema.shape.files.element.extend({originalPath:path}).strict()),
  drawings:z.array(z.union([
    z.object({sourceId,directory:path,result:path,spreadsheet:path}).strict(),
    z.object({sourceId,directory:path,result:path,format:z.literal('zelos.digitized-drawing.v1')}).strict(),
    z.object({sourceId,directory:path,result:path,format:z.literal('zelos.caller-output.v1')}).strict(),
  ])),
}).strict();
const count=z.number().int().nonnegative();
export const outputSummarySchema=outputSchema.pick({projectTaskId:true,revision:true,version:true,executionStatus:true,deliveryStatus:true,reviewStatus:true,recognitionAccuracyVerified:true}).extend({
  schemaVersion:z.literal('zelos.project-summary.v1'),
  totals:z.object({sources:count,selected:count,verified:count,excluded:count,references:count,pending:count,unverified:count}).strict(),
  drawings:z.array(entry.extend({deliveryStatus:z.enum(['verified','excluded','unverified','missing']),output:outputSchema.shape.drawings.element.nullable()}).strict()),
}).strict();
export const projectContracts={sources:sourcesSchema,drawingDelivery:drawingDeliverySchema,run:runSchema,relations:relationsSchema,delivery:projectDeliverySchema,archive:archiveSchema,output:outputSchema,summary:outputSummarySchema,'caller-contract':callerDeliveryContract,'caller-output':callerOutputDocument};
export function projectJsonSchemas(){
  const annotate=(value:any)=>{
    if(!value||typeof value!=='object')return;
    if(value.properties?.disposition&&value.properties?.reason)value.allOf=[{if:{properties:{disposition:{enum:['excluded','reference']}},required:['disposition']},then:{required:['reason'],properties:{reason:{minLength:1}}}}];
    for(const child of Object.values(value))if(Array.isArray(child))child.forEach(annotate);else annotate(child);
  };
  return Object.fromEntries(Object.entries(projectContracts).map(([name,schema])=>{const json=z.toJSONSchema(schema,{target:'draft-2020-12'});annotate(json);return [name,json];}));
}
