import {createHash} from 'node:crypto';
import {z} from 'zod';
export const runtimeShellSchema=z.object({shellPath:z.string().min(1).max(4096).optional(),commandPrefix:z.string().max(4096).optional()}).strict();
export type RuntimeShell=z.infer<typeof runtimeShellSchema>;
export function runtimeShell(settings:{shellPath?:string;shellCommandPrefix?:string}):RuntimeShell|undefined{
 return settings.shellPath||settings.shellCommandPrefix?runtimeShellSchema.parse({shellPath:settings.shellPath,commandPrefix:settings.shellCommandPrefix}):undefined;
}
export function executionIdentity(call:{taskId:string;runId:string;workspaceId:string;tool:string;args:unknown;runtimeShell?:RuntimeShell;settingsVersion?:string;shellSandbox?:'windows-mxc';subtaskInputs?:string[];subtaskRetryOf?:string;subtaskSource?:unknown;subtaskLayout?:number}){
 const value=[call.taskId,call.runId,call.workspaceId,call.tool,call.args];
 if(call.runtimeShell)value.push(runtimeShellSchema.parse(call.runtimeShell));
 if(call.settingsVersion)value.push({settingsVersion:call.settingsVersion});
 if(call.subtaskInputs)value.push({subtaskInputs:call.subtaskInputs});
 if(call.subtaskRetryOf)value.push({subtaskRetryOf:call.subtaskRetryOf});
 if(call.subtaskSource)value.push({subtaskSource:call.subtaskSource});
 if(call.subtaskLayout)value.push({subtaskLayout:call.subtaskLayout});
 if(call.shellSandbox)value.push({shellSandbox:call.shellSandbox});
 return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}
