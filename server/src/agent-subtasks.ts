import { Type } from 'typebox';
import { defineTool } from '@earendil-works/pi-coding-agent';

export type Delegation = {
  mode: 'sequential' | 'parallel';
  tasks: { title: string; prompt: string; readOnly?: boolean }[];
};
export type Delegate = (callId: string, request: Delegation, signal: AbortSignal) => Promise<{id:string;title:string;status:string;[key:string]:unknown}[]>;

export function subtaskTool(delegate: Delegate, parentSignal: AbortSignal) {
  return defineTool({
    name: 'delegate_tasks', label: '委派子任务',
    description: '将可独立完成的工作交给独立上下文的子任务，等待实际结果后汇总。明确提供各自所需背景，子任务不读取父对话。共享当前工作空间、模型和权限；并行模式仅允许只读研究，修改文件使用 sequential。子任务的授权和问题直接呈现在用户消息流中；停止父任务会停止尚未完成的子任务。不创建递归子任务，不将委派本身当作完成证据。',
    parameters: Type.Object({
      mode: Type.Union([Type.Literal('sequential'), Type.Literal('parallel')]),
      tasks: Type.Array(Type.Object({ title: Type.String({ minLength: 1, maxLength: 160 }),
        prompt: Type.String({ minLength: 1 }), readOnly: Type.Optional(Type.Boolean()) }), { minItems: 1 }),
    }),
    execute: async (id, args, signal) => {
      const children=await delegate(id,args,AbortSignal.any([parentSignal,...(signal?[signal]:[])]));
      return {content:[{type:'text',text:JSON.stringify(children)}],isError:children.some(child=>child.status!=='completed'),
        details:{subtasks:{total:children.length,completed:children.filter(child=>child.status==='completed').length}}};
    },
  });
}
