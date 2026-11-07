import {z} from 'zod';

export const callerResultName=z.string().min(1).max(120).regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]*\.json$/)
  .refine(value=>!value.includes('..')&&!/^(con|prn|aux|nul|com[0-9]|lpt[0-9])\./i.test(value));
export const callerScope=z.object({kind:z.enum(['pdf','image','cad']),pageCount:z.number().int().positive().max(1000)}).strict();
// A package supplies the business schema; the host binds actual input identity.
export const callerDeliveryTemplate=z.object({
  format:z.literal('zelos.caller-output.v1'),resultFile:callerResultName.default('caller-result.json'),
  resultSchema:z.record(z.string(),z.unknown()),
}).strict();
