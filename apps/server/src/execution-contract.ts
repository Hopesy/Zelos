import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { executionIdentity } from './execution-identity.js';
import type { DeviceCall } from './device-execution.js';

export type ExecutionAuthority = { ownerId: string; deviceId: string };
export type ExecutionContract = ReturnType<typeof executionContract>;
export type ExecutionEvidence = {
  version: 1; contractDigest: string; backend: 'local-executor' | 'legacy-receipt';
  status: 'started' | 'completed' | 'failed';
};
const invalid = () => Object.assign(Error('执行合同与已认证的调用归属或权限配置不一致'), { code: 'EXECUTION_CONTRACT_INVALID' });
export function executionAuthority(value: ExecutionAuthority): ExecutionAuthority {
  if (!value || ![value.ownerId, value.deviceId].every(id => typeof id === 'string' && /^[a-f0-9-]{36}$/i.test(id))) throw invalid();
  return { ownerId: value.ownerId, deviceId: value.deviceId };
}

/** A host-derived view of existing authority. Paths and environment values stay
 * on their owning device; settingsVersion addresses the pinned policy snapshot. */
export function executionContract(call: DeviceCall, authority: ExecutionAuthority) {
  const scope = call.accountScope ? 'account-connector' : call.subtaskInputs ? 'isolated-task' : 'workspace';
  return {
    version: 1 as const,
    authority: executionAuthority(authority),
    invocation: { callId: call.id, taskId: call.taskId, runId: call.runId, workspaceId: call.workspaceId, identity: executionIdentity(call) },
    policy: {
      scope, settingsVersion: call.settingsVersion || null, authorized: call.authorized === true,
      paths: { anchor: scope, fileToolGuard: 'granted-paths', inputs: call.subtaskInputs ? 'read-only' : 'workspace-policy' },
      environment: { source: 'pinned-workspace-settings', version: call.settingsVersion || null },
      network: { source: 'tool-specific-policy', nativeShell: call.shellSandbox ? 'deny-all' : 'host-network' },
      ...(call.shellSandbox?(['bash','powershell'].includes(call.tool)
        ?{nativeShell:{backend:call.shellSandbox,filesystem:'workspace-and-runtime-allowlist',network:'deny-all',fallback:'reject'}}
        :{nativeProcess:{backend:call.shellSandbox,tool:call.tool,filesystem:'workspace-and-runtime-allowlist',network:'deny-all',fallback:'reject'}}):{}),
    },
    resources: { budget: 'registered-owner-workspace-task', leases: 'existing-consumer-lifecycle' },
    lifecycle: { deadline: call.deadline, cancellation: 'call-and-run', receipts: 'durable-call-identity' },
  };
}

export function validateExecutionContract(call: DeviceCall, authority?: ExecutionAuthority) {
  if(call.shellSandbox&&!call.executionContract)throw invalid();
  if (call.executionContract === undefined) return; // Explicit v1/v2 legacy adapter.
  if (!authority || call.accountScope && call.accountScope !== authority.ownerId || !isDeepStrictEqual(call.executionContract, executionContract(call, authority))) throw invalid();
}

export function executionEvidence(call: DeviceCall, status: string, legacy = false): ExecutionEvidence | undefined {
  if (!call.executionContract) return;
  if (!['started','completed','failed'].includes(status)) throw invalid();
  // Deadlines may be renewed while retrieving a completed receipt. They do not
  // change the effect identity or the pinned policy of that effect.
  const { lifecycle: { deadline, ...lifecycle }, ...contract } = call.executionContract;
  return { version: 1, contractDigest: createHash('sha256').update(JSON.stringify({ ...contract, lifecycle })).digest('hex'),
    backend: legacy ? 'legacy-receipt' : 'local-executor', status: status as ExecutionEvidence['status'] };
}

export function confirmedExecutionEvidence(call: DeviceCall, value: unknown, failed: boolean): ExecutionEvidence | undefined {
  if (!call.executionContract) return;
  const expected = executionEvidence(call, failed ? 'failed' : 'completed')!;
  const evidence = value as ExecutionEvidence | undefined;
  if (!evidence || !['local-executor', 'legacy-receipt'].includes(evidence.backend) ||
      !isDeepStrictEqual(evidence, { ...expected, backend: evidence.backend }))
    throw Object.assign(Error('执行端返回的合同回执尚未核实，请核对原调用结果'), { code: 'EXECUTION_UNCERTAIN' });
  return { ...evidence };
}
