import {z} from 'zod';
const digest=z.string().regex(/^[a-f0-9]{64}$/);
const deliveryPath=z.string().min(1).max(220).refine(path=>!path.includes('\\')&&!path.split('/').some(part=>!part||part==='.'||part==='..'||/[:\x00-\x1f]/.test(part)),'数字化路径须使用工作目录内相对路径');
export const digitalReceipt=z.object({id:z.string(),taskId:z.string(),owner:z.uuid(),toolchainChecksum:digest,
  action:z.enum(['inspect','prepare','pipeline']),output:deliveryPath,sourceSha256:digest,
  files:z.record(deliveryPath,digest),inputs:z.record(deliveryPath,digest),
  jobs:z.array(z.object({id:z.uuid(),receiptSha256:digest,sourceSha256:digest}))});
export type DigitalReceipt=z.infer<typeof digitalReceipt>;
