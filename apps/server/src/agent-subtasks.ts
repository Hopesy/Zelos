import { Type } from 'typebox';
import { defineTool } from '@earendil-works/pi-coding-agent';
import type { CoordinationHost } from './agent-coordination.js';
import { setTimeout as delay } from 'node:timers/promises';

export type Delegation = {
  mode: 'sequential' | 'parallel';
  background?: boolean;
  tasks: { title: string; prompt: string; model?: string; provider?: string; readOnly?: boolean; workspace?: 'shared' | 'isolated'; inputFiles?: string[]; inputFileIds?: string[]; sourceId?: string; source?: import('./project-sources.js').ProjectSource; retryOf?: string; revisionReason?: string; replaceFailedStartup?: boolean;workspaceLayout?:number;agent?:string;agentDefinition?:import('./workspace-agent-definitions.js').AgentDefinition }[];
};
type StoredSpec = Delegation['tasks'][number] & { depth?:number; rootTaskId?:string };
export function dispatchSpec({workspaceLayout,source,depth,rootTaskId,...spec}: StoredSpec) {
  return spec;
}

export type Delegate = (callId: string, request: Delegation, signal: AbortSignal) => Promise<{id:string;title:string;status:string;[key:string]:unknown}[]>;

export function subtaskTool(delegate: Delegate, parentSignal: AbortSignal, background = false) {
  return defineTool({
    name: background ? 'spawn_agents' : 'delegate_tasks', label: background ? '派发子任务' : '委派子任务',
    description: (background ? '异步派发并立即返回子任务 ID，不等待完成。所有任务必须 workspace=isolated；服务负责排队、完成通知和主任务唤醒。' : '委派独立子任务，等待整组实际结果后返回。') + '每项可独立指定 provider 和 model，使用当前账号已配置的供应商凭证；选择顺序为派发参数、Agent 定义、账号子任务默认配置、父任务。默认继承权限、场景及所选技能/连接器，不读取父对话。inputFiles 是父目录内明确选择的文件路径，复制到子目录 input/；inputFileIds 是明确选择的父附件 ID，不默认继承其他附件。每份原图及同源全部页/视图保持在一个任务内，提供清晰范围与来源索引。技能单独加载，所有成果留在子目录。共享目录写入只能 sequential。停止父任务会停止子任务，数量和深度由宿主统一控制。',
    parameters: Type.Object({
      mode: Type.Union([Type.Literal('sequential'), Type.Literal('parallel')]),
      tasks: Type.Array(Type.Object({ title: Type.String({ minLength: 1, maxLength: 160 }),
        prompt: Type.String({ minLength: 1 }), readOnly: Type.Optional(Type.Boolean({description:'true 创建只读分析任务；需要交付文件的原图任务使用 false 或省略，执行前的输入检查在主任务完成。恢复保持原权限。'})),
        agent:Type.Optional(Type.String({description:'可选的已加载 Agent 定义名称。其角色说明、工具限制、技能与版本由宿主固定；不要把 AGENTS.md 当作角色名称。'})),
        provider:Type.Optional(Type.String({minLength:1,maxLength:200,description:'已配置并认证的供应商 ID，跨供应商时与 model 一起指定；inherit 显式沿用父任务供应商。恢复任务保持原选择。'})),
        model:Type.Optional(Type.String({minLength:1,maxLength:200,description:'所选供应商下的模型 ID；inherit 显式沿用父任务模型。凭证由宿主解析，参数中只填写模型 ID。恢复任务保持原选择。'})),
        workspace: Type.Optional(Type.Union([Type.Literal('shared'), Type.Literal('isolated')])),
        inputFiles: Type.Optional(Type.Array(Type.String({ minLength: 1, maxLength: 220 }), { maxItems: 100,description:'父目录文件的已登记 references.path。已按 fileId 登记的附件使用 inputFileIds；其 input/ 物化路径用于读取。Skill/连接器由固定资源快照继承，直接在子任务加载。' })),
        inputFileIds: Type.Optional(Type.Array(Type.String(), { maxItems: 100,description:'父附件的已登记 references.fileId；包含本原件与关联的参考证据包，宿主负责物化到子任务。' })),
        sourceId: Type.Optional(Type.String({ description: 'register_project_sources 返回的原图身份；一份原图及同源全部页/视图只派发一次，必须包含完整原件输入。' })),
        retryOf: Type.Optional(Type.String({ description: '恢复本项目失败/停止/中断或当前交付核验失败的子任务 ID。默认继续原任务，保留 ID、名称、目录、原输入和会话；不要新建普通任务或加补跑/重发后缀。有未确认工具操作时先核对回执。' })),
        revisionReason: Type.Optional(Type.String({ minLength: 4, maxLength: 2000, description: '已核验通过的子任务经原图复核发现遗漏或语义错误时，与 retryOf 一起说明具体问题及证据。宿主保留旧交付审计记录、撤回当前核验状态并继续原子任务修订；原图与输入清单保持一致。' })),
        replaceFailedStartup: Type.Optional(Type.Boolean({ description: '仅在任务启动即失败、没有实际执行且必须纠正输入等初始化条件时与 retryOf 一起使用。宿主核验后原子移除旧任务并以原名创建替代任务；允许纠正输入路径。已有会话、工具操作或成果时禁止替换。' })) }), { minItems: 1, maxItems: 100 }),
    }),
    execute: async (id, args, signal) => {
      const children=await delegate(id,{...args,...(background?{background:true}:{})},AbortSignal.any([parentSignal,...(signal?[signal]:[])]));
      return {content:[{type:'text',text:JSON.stringify(background?{children,notice:'已持久化派发；独立执行，完成或问题会自动唤醒主任务。可用 wait_for_agents 查看/等待进度，也可以结束本轮正文让协调器挂起。派发不代表识别完成。'}:children)}],isError:!background&&children.some(child=>['blocked','failed','cancelled','interrupted'].includes(child.status)),
        details:{subtasks:{total:children.length,completed:children.filter(child=>child.status==='completed').length,background}}};
    },
  });
}

export function coordinationTools(host: CoordinationHost, parentSignal: AbortSignal, child: boolean, suspend: () => Promise<void>, canWait = !child) {
  const output = (value: unknown) => ({ content: [{ type: 'text' as const, text: JSON.stringify(value) }], details: {} });
  return [
    ...(!child ? [defineTool({name:'get_project_delivery',label:'读取项目交付',description:'分页读取逐图交付、沿用来源和跨图证据。先不传 sourceId 读取原图列表，再指定 sourceId 查询完整文件 ID/哈希/版本。offset 从 0 开始；使用 nextOffset 继续。',
      parameters:Type.Object({sourceId:Type.Optional(Type.String()),offset:Type.Optional(Type.Integer({minimum:0})),limit:Type.Optional(Type.Integer({minimum:1,maximum:100}))}),
      execute:async(_id,args)=>output(await host.projectState(args)),
    })] : []),
    ...(!child ? [defineTool({
      name:'record_project_relations',label:'登记跨图关系',
      description:'逐图交付核验后登记项目关系证据附表。每条关系至少涉及两份原图，每份均提供当前已校验交付中的 fileId；page 不得超出已校验页数。这里只核对证据引用，关系准确性仍待人工复核。完整替换本项目附表，空数组表示清空。',
      parameters:Type.Object({relations:Type.Array(Type.Object({id:Type.String(),type:Type.Union(['connection','same-equipment','reference','other'].map(value=>Type.Literal(value))),description:Type.String(),
        ends:Type.Array(Type.Object({sourceId:Type.String(),label:Type.String(),entityId:Type.Optional(Type.String())}),{minItems:2,maxItems:20}),
        evidence:Type.Array(Type.Object({sourceId:Type.String(),fileId:Type.String(),page:Type.Optional(Type.Integer({minimum:1})),note:Type.Optional(Type.String())}),{minItems:2,maxItems:100})}),{maxItems:500})}),
      execute:async(_id,args,signal)=>output(await host.recordRelations(args,AbortSignal.any([parentSignal,...(signal?[signal]:[])]))),
    })] : []),
    ...(!child ? [defineTool({
      name:'verify_project_delivery', label:'核验原图交付',
      description:'子任务 completed 后逐图调用。宿主按场景或提交时固定的 projectDelivery 合同读取 resultFile，核验原件、完整页范围、业务数据 Schema 与附件哈希并固定文件版本；业务脚本校验由场景 Skill 和接收端执行。数字化图纸场景读取 digitization-result.json，检查逐页 DXF/MCDESIGN、CAD 报告、视觉验收与看图回执。directory 相对子任务目录。通过核验后登记交付，人工准确性保持待复核。',
      parameters:Type.Object({taskId:Type.String(),directory:Type.Optional(Type.String({description:'默认 deliverables；继续历史任务时可传原有结果目录。'}))}),
      execute:async(_id,args,signal)=>output(await host.verifyDelivery(args,AbortSignal.any([parentSignal,...(signal?[signal]:[])]))),
    })] : []),
    ...(!child ? [defineTool({
      name: 'register_project_sources', label: '登记项目原图',
      description: '先登记项目全部原件与参考资料，宿主读取真实文件哈希并返回稳定 sourceId。每项提供父目录 path 或显式附件 fileId；必须覆盖全部父附件。process 需要逐图交付，excluded/reference 需要 reason，pending 阻止项目完成。同内容引用合并为一个原件。首个子任务派发后不能更换清单；排除分类仍需人工复核。',
      parameters: Type.Object({inputDirectory:Type.Optional(Type.String({description:'明确选择的输入文件夹相对路径；宿主递归枚举全部普通文件，未分类项自动登记 pending。禁止符号链接，不静默截断。'})),sources: Type.Array(Type.Object({ path: Type.Optional(Type.String({ minLength:1,maxLength:220 })), fileId: Type.Optional(Type.String()),
        disposition: Type.Union([Type.Literal('pending'),Type.Literal('process'),Type.Literal('excluded'),Type.Literal('reference')]), reason: Type.Optional(Type.String({ maxLength:2000 })),
        document:Type.Optional(Type.Object({kind:Type.Union(['pdf','image','cad'].map(value=>Type.Literal(value))),pageCount:Type.Integer({minimum:1,maximum:1000})},{description:'场景交付合同需要通过文档 MCP 预检得到的类型和完整原件页/视图数；派发后保持固定。'})) }),{maxItems:100}) }),
      execute: async (_id,args,signal) => output(await host.registerSources(args,AbortSignal.any([parentSignal,...(signal?[signal]:[])]))),
    })] : []),
    defineTool({
      name: 'list_agent_messages', label: '查询协作消息',
      description: '分页查询本会话的父子协作消息及完整问题答复。questionsOnly 查询问题线程，unresolvedOnly 找全部未答问题；用 nextCursor 作为 before 继续。question_status 区分 awaiting_answer、answered、processed、invalidated。injected 只表示进入接收会话，processed_at 才是处理回执；消息不构成用户授权。',
      parameters: Type.Object({ before: Type.Optional(Type.String()), limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 100 })),
        questionsOnly: Type.Optional(Type.Boolean()), unresolvedOnly: Type.Optional(Type.Boolean()) }),
      execute: async (_id, args) => output(await host.messages(args)),
    }),
    ...(canWait ? [defineTool({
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
