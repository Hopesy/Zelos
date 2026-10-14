import { Type } from 'typebox';
import { defineTool } from '@earendil-works/pi-coding-agent';
import type { CoordinationHost } from './agent-coordination.js';
import { setTimeout as delay } from 'node:timers/promises';

export type Delegation = {
  mode: 'sequential' | 'parallel';
  background?: boolean;
  tasks: { title: string; prompt: string; readOnly?: boolean; workspace?: 'shared' | 'isolated'; inputFiles?: string[]; inputFileIds?: string[]; retryOf?: string }[];
};
export type Delegate = (callId: string, request: Delegation, signal: AbortSignal) => Promise<{id:string;title:string;status:string;[key:string]:unknown}[]>;

export function subtaskTool(delegate: Delegate, parentSignal: AbortSignal, background = false) {
  return defineTool({
    name: background ? 'spawn_agents' : 'delegate_tasks', label: background ? '派发子任务' : '委派子任务',
    description: (background ? '异步派发并立即返回子任务 ID，不等待完成。所有任务必须 workspace=isolated；服务负责排队、完成通知和主任务唤醒。' : '委派独立子任务，等待整组实际结果后返回。') + '继承模型、权限、场景及所选技能/连接器，不读取父对话。inputFiles 是父目录内明确选择的文件路径，复制到子目录 input/；inputFileIds 是明确选择的父附件 ID，不默认继承其他附件。每份原图及同源全部页/视图保持在一个任务内，提供清晰范围与来源索引。技能单独加载，所有成果留在子目录。共享目录写入只能 sequential。停止父任务会停止子任务，不递归委派。',
    parameters: Type.Object({
      mode: Type.Union([Type.Literal('sequential'), Type.Literal('parallel')]),
      tasks: Type.Array(Type.Object({ title: Type.String({ minLength: 1, maxLength: 160 }),
        prompt: Type.String({ minLength: 1 }), readOnly: Type.Optional(Type.Boolean()),
        workspace: Type.Optional(Type.Union([Type.Literal('shared'), Type.Literal('isolated')])),
        inputFiles: Type.Optional(Type.Array(Type.String({ minLength: 1, maxLength: 220 }), { maxItems: 100 })),
        inputFileIds: Type.Optional(Type.Array(Type.String(), { maxItems: 100 })),
        retryOf: Type.Optional(Type.String({ description: '明确补跑已失败/中断的子任务时填写其 ID；沿用相同输入，新建目录和任务，旧结果保留。有未确认工具副作用时禁止补跑。' })) }), { minItems: 1, maxItems: 100 }),
    }),
    execute: async (id, args, signal) => {
      const children=await delegate(id,{...args,...(background?{background:true}:{})},AbortSignal.any([parentSignal,...(signal?[signal]:[])]));
      return {content:[{type:'text',text:JSON.stringify(background?{children,notice:'已持久化派发；独立执行，完成或问题会自动唤醒主任务。可用 wait_for_agents 查看/等待进度，也可以结束本轮正文让协调器挂起。派发不代表识别完成。'}:children)}],isError:!background&&children.some(child=>child.status!=='completed'),
        details:{subtasks:{total:children.length,completed:children.filter(child=>child.status==='completed').length,background}}};
    },
  });
}

export function coordinationTools(host: CoordinationHost, parentSignal: AbortSignal, child: boolean, suspend: () => Promise<void>) {
  const output = (value: unknown) => ({ content: [{ type: 'text' as const, text: JSON.stringify(value) }], details: {} });
  return [
    ...(!child ? [defineTool({
      name: 'wait_for_agents', label: '查看子任务进度',
      description: '读取直属子任务的持久状态、校验摘要与成果引用。timeoutMs 最多 30000，等待状态变化或超时；不重复派发、不修改状态。结束本轮后服务仍会自动处理子任务消息。',
      parameters: Type.Object({ timeoutMs: Type.Optional(Type.Integer({ minimum: 0, maximum: 30000 })) }),
      execute: async (_id, args, signal) => {
        const abort = AbortSignal.any([parentSignal,...(signal?[signal]:[])]);
        const initial = await host.list(), deadline = Date.now() + (args.timeoutMs || 0);
        let current = initial;
        while (Date.now() < deadline && current.some(row=>!row.superseded_by&&['queued','running','waiting'].includes(row.status))) {
          await delay(Math.min(500,deadline-Date.now()), undefined, { signal: abort });
          current = await host.list();
          if (JSON.stringify(current) !== JSON.stringify(initial)) break;
        }
        return output({ children: current, allCompleted: current.length > 0 && current.filter(row=>!row.superseded_by).every(row=>row.status==='completed') });
      },
    })] : []),
    defineTool({
      name: 'send_agent_message', label: '发送协作消息',
      description: '向直属主/子任务发送业务信息。子任务使用 to=parent。question 向主任务提问并挂起当前子任务；answer 必须带原 question 的 requestId。progress 只保存进度，不唤醒空闲任务。不会重开已结束任务，不代替用户授权，不允许兄弟互发。',
      parameters: Type.Object({ to: Type.String(), kind: Type.Union([Type.Literal('information'),Type.Literal('question'),Type.Literal('answer'),Type.Literal('progress')]),
        content: Type.String({ minLength: 1, maxLength: 12000 }), requestId: Type.Optional(Type.String()) }),
      execute: async (id, args) => {
        parentSignal.throwIfAborted();
        const result = await host.send(id, args);
        if (args.kind === 'question') await suspend();
        return output(result);
      },
    }),
    defineTool({
      name: 'ack_agent_message', label: '确认协作消息',
      description: '处理一条已经注入本会话的协作消息后记录处理回执。确认不代表图纸成果验收；请单独核验交付。',
      parameters: Type.Object({ messageId: Type.String() }),
      execute: async (_id, args) => output(await host.acknowledge(args.messageId)),
    }),
  ];
}
