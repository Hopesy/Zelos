import {z} from 'zod';
import {verificationDiagnostic} from './project-contracts.js';
import {digitalReceipt} from './digitization.js';
import {deliveryPath} from './delivery-path.js';
import {resolvedDeliveryContract} from './caller-delivery-contract.js';

export const missingDeliveryContract = '项目交付缺少核验合同：请由场景声明 projectDelivery 或由调用方提交固定合同；数字化使用 zelos.digitized-drawing.v1';

export const verificationRequest = z.object({directory:deliveryPath,sourcePath:deliveryPath,
  callerContract:resolvedDeliveryContract.optional(),contract:z.literal('zelos.digitized-drawing.v1').optional(),
  sha256:z.string().regex(/^[a-f0-9]{64}$/),bytes:z.number().int().nonnegative(),
  hostReceipts:z.array(digitalReceipt).max(2000).optional(),
  visualImageHashes:z.array(z.string().regex(/^[a-f0-9]{64}$/)).max(10000).optional(),
}).strict().refine(value=>!!value.callerContract!==!!value.contract,missingDeliveryContract);
export type VerificationRequest = z.infer<typeof verificationRequest>;

export const verificationReport = z.object({schema_version:z.literal('zelos.drawing-delivery.v1'),
  source_id:z.string(),delivery_valid:z.boolean(),recognition_accuracy_verified:z.literal(false),
  result_json_sha256:z.string().regex(/^[a-f0-9]{64}$/),errors:z.array(z.string()),warnings:z.array(z.string()),
  diagnostics:z.array(verificationDiagnostic).default([]),
  declaredModels:z.array(z.object({provider:z.string(),name:z.string(),role:z.string()}).strict()).optional(),
  scope:z.object({kind:z.enum(['pdf','image','cad']),pageCount:z.number().int().positive()}).passthrough(),
  files:z.array(z.object({path:deliveryPath,size_bytes:z.number().int().positive(),sha256:z.string().regex(/^[a-f0-9]{64}$/)})).min(1).max(10000),
}).passthrough();
