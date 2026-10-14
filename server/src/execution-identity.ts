import {createHash} from 'node:crypto';
import {z} from 'zod';
export const runtimeShellSchema=z.object({shellPath:z.string().min(1).max(4096).optional(),commandPrefix:z.string().max(4096).optional()}).strict();
export type RuntimeShell=z.infer<typeof runtimeShellSchema>;
export function runtimeShell(settings:{shellPath?:string;shellCommandPrefix?:string}):RuntimeShell|undefined{
 return settings.shellPath||settings.shellCommandPrefix?runtimeShellSchema.parse({shellPath:settings.shellPath,commandPrefix:settings.shellCommandPrefix}):undefined;
}
export function executionIdentity(call:{taskId:string;runId:string;workspaceId:string;tool:string;args:unknown;runtimeShell?:RuntimeShell;subtaskInputs?:string[];subtaskRetryOf?:string}){
 const value=[call.taskId,call.runId,call.workspaceId,call.tool,call.args];
 if(call.runtimeShell)value.push(runtimeShellSchema.parse(call.runtimeShell));
 if(call.subtaskInputs)value.push({subtaskInputs:call.subtaskInputs});
 if(call.subtaskRetryOf)value.push({subtaskRetryOf:call.subtaskRetryOf});
 return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}
