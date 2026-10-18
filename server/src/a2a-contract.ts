import { createHash } from 'node:crypto';
import { Ajv } from 'ajv';
import { Ajv2020 } from 'ajv/dist/2020.js';
import { z } from 'zod';
import { RequestMalformedError } from '@a2a-js/sdk/errors';

export const contractType='zelos.task.v1';
export const taskOptions=z.object({
  type:z.literal(contractType),
  executionMode:z.enum(['single','project']).default('single'),
  rerunProject:z.object({taskId:z.uuid(),sourceIds:z.array(z.string().regex(/^sha256:[a-f0-9]{64}$/)).min(1).max(100)}).strict().optional(),
  scene:z.object({id:z.string().min(1).max(80),templateId:z.string().min(1).max(80).optional()}).strict().optional(),
  fileIds:z.array(z.uuid()).max(100).default([]),
  model:z.string().min(1).max(200).optional(),
  thinkingLevel:z.enum(['low','medium','high','xhigh','max']).optional(),
  batchId:z.string().max(150).optional(),
  externalTaskId:z.string().max(150).optional(),
  input:z.unknown().optional(),
  resultSchema:z.record(z.string(),z.unknown()).optional(),
  resultFile:z.string().min(1).max(180).regex(/^[^\\/:\x00-\x1f]+\.json$/i).default('structured-result.json'),
  questionId:z.string().min(1).max(150).optional(),
}).strict();
export type TaskOptions=z.infer<typeof taskOptions>;
function canonical(value:any):any {
  if(Array.isArray(value))return value.map(canonical);
  if(value&&typeof value==='object')return Object.fromEntries(Object.keys(value).sort().filter(key=>value[key]!==undefined).map(key=>[key,canonical(value[key])]));
  return value;
}
export const requestHash=(value:unknown)=>createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex');
export function validateSchema(schema:Record<string,unknown>) {
  if(JSON.stringify(schema).length>65536)throw new RequestMalformedError('结果 Schema 不能超过 64 KiB');
  try {
    // Compile locally only. Unresolved/external references are rejected, never fetched.
    const validate=(String(schema.$schema||'').includes('2020-12')
      ? new Ajv2020({strict:false,validateFormats:false})
      : new Ajv({strict:false,validateFormats:false})).compile(schema);
    if('$async' in validate&&validate.$async)throw Error('Async schema is not supported');
    return validate;
  } catch { throw new RequestMalformedError('结果 Schema 无效；支持 draft-07 / 2020-12，引用须在 Schema 内定义'); }
}
