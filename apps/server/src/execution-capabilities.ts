import { z } from 'zod';
import { probeProcessOwner } from './native-process-owner.mjs';
import {probeWindowsSandbox} from './windows-sandbox.mjs';

const schema=z.object({
  version:z.literal(1),source:z.literal('executor-capability-probe'),platform:z.enum(['win32','linux','darwin']),measuredAt:z.iso.datetime(),
  contractVersion:z.literal(1),
  shell:z.object({backend:z.enum(['windows-job-object','pi-native']),status:z.enum(['available','unavailable','unsupported']),probe:z.enum(['create-configure-query-close','no-native-owner-backend']),code:z.string().max(80).optional()}),
  shellSandbox:z.object({backend:z.literal('windows-mxc'),status:z.enum(['available','unavailable','unsupported']),version:z.string().max(32),probe:z.literal('native-request'),filesystem:z.literal('allowlist-and-deny').optional(),network:z.literal('deny-all').optional(),supportedShells:z.array(z.literal('powershell')).max(1).optional(),supportedTools:z.array(z.enum(['powershell','grep','find','run_skill','mcp_stdio'])).max(5).optional(),code:z.string().max(80).optional()}).optional(),
  filesystem:z.object({fileTools:z.literal('workspace-path-guard'),isolatedInputs:z.literal('read-only-file-tools'),nativeShell:z.literal('host-user')}),
  network:z.object({nativeShell:z.literal('host-network'),browser:z.literal('authorized-tunnel'),httpMcp:z.literal('configured-service')}),
  resources:z.object({budget:z.literal('registered-scope-admission'),nativeWrites:z.enum(['windows-process-sampling','tool-dependent']),leases:z.literal('consumer-lifetime')}),
  lifecycle:z.object({receipts:z.literal('durable-call-identity'),release:z.literal('verified-run-release')}),
});
export type ExecutionCapabilities=z.infer<typeof schema>;
export const normalizeExecutionCapabilities=(value:unknown):ExecutionCapabilities=>schema.parse(value);
export async function localExecutionCapabilities(cache?:string):Promise<ExecutionCapabilities>{
  const [shell,shellSandbox]=await Promise.all([probeProcessOwner(),probeWindowsSandbox(cache)]);
  return normalizeExecutionCapabilities({version:1,source:'executor-capability-probe',platform:process.platform,measuredAt:new Date().toISOString(),contractVersion:1,
    shell,shellSandbox,filesystem:{fileTools:'workspace-path-guard',isolatedInputs:'read-only-file-tools',nativeShell:'host-user'},
    network:{nativeShell:'host-network',browser:'authorized-tunnel',httpMcp:'configured-service'},
    resources:{budget:'registered-scope-admission',nativeWrites:process.platform==='win32'?'windows-process-sampling':'tool-dependent',leases:'consumer-lifetime'},lifecycle:{receipts:'durable-call-identity',release:'verified-run-release'}});
}
