import { Type } from 'typebox';
import { defineTool } from '@earendil-works/pi-coding-agent';

export type Delegation = {
  mode: 'sequential' | 'parallel';
  tasks: { title: string; prompt: string; readOnly?: boolean; workspace?: 'shared' | 'isolated'; inputFiles?: string[] }[];
};
export type Delegate = (callId: string, request: Delegation, signal: AbortSignal) => Promise<{id:string;title:string;status:string;[key:string]:unknown}[]>;

export function subtaskTool(delegate: Delegate, parentSignal: AbortSignal) {
  return defineTool({
    name: 'delegate_tasks', label: '委派子任务',
    description: '将独立工作交给独立上下文的子任务，等待实际结果后核验汇总。继承模型、权限、场景及所选技能/连接器，不读取父对话。parallel 可只读研究，也可用 workspace=isolated 并行生成成果：inputFiles 指定父工作空间相对文件路径，复制到各子任务 input/ 并保留相对目录，各自在 .zelos-tasks/<子任务ID>/ 执行；提供清晰背景与来源关系，不可修改父目录或兄弟任务。技能会单独加载到子任务；不要在 prompt 传递父任务的技能绝对路径或临时目录，子任务使用自身资源目录。共享目录写入只能 sequential。结果返回目录和成果文件。停止父任务会停止子任务，不递归委派。',
    parameters: Type.Object({
      mode: Type.Union([Type.Literal('sequential'), Type.Literal('parallel')]),
      tasks: Type.Array(Type.Object({ title: Type.String({ minLength: 1, maxLength: 160 }),
        prompt: Type.String({ minLength: 1 }), readOnly: Type.Optional(Type.Boolean()),
        workspace: Type.Optional(Type.Union([Type.Literal('shared'), Type.Literal('isolated')])),
        inputFiles: Type.Optional(Type.Array(Type.String({ minLength: 1, maxLength: 220 }), { maxItems: 100 })) }), { minItems: 1 }),
    }),
    execute: async (id, args, signal) => {
      const children=await delegate(id,args,AbortSignal.any([parentSignal,...(signal?[signal]:[])]));
      return {content:[{type:'text',text:JSON.stringify(children)}],isError:children.some(child=>child.status!=='completed'),
        details:{subtasks:{total:children.length,completed:children.filter(child=>child.status==='completed').length}}};
    },
  });
}
