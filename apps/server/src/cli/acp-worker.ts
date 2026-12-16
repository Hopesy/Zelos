import { parentPort, workerData } from 'node:worker_threads';
import type { SessionUpdate, StopReason, ToolKind } from '@agentclientprotocol/sdk';
import { openCliSession, type PermissionQuestion, type TurnInput } from './session.js';
import type { Options } from './options.js';

export type WorkerRequest = { type: 'prompt'; input: TurnInput } | { type: 'cancel' | 'close' }
  | { type: 'permission'; id: string; answer: string };
export type WorkerReply = { type: 'update'; update: SessionUpdate } | { type: 'permission'; question: PermissionQuestion }
  | { type: 'result'; stopReason: StopReason } | { type: 'error'; message: string };

const kinds: Record<string, ToolKind> = {
  read: 'read', write: 'edit', edit: 'edit', grep: 'search', find: 'search', ls: 'search',
  bash: 'execute', powershell: 'execute', workspace_exec: 'execute', run_code: 'execute', web_fetch: 'fetch',
};
const port = parentPort!;
const send = (message: WorkerReply) => port.postMessage(message);
const update = (value: SessionUpdate) => send({type: 'update', update: value});
const text = (text: string) => update({sessionUpdate:'agent_message_chunk', content:{type:'text', text}});

const {options, sessionId}: {options: Options; sessionId: string} = workerData;
let local: Awaited<ReturnType<typeof openCliSession>> | undefined;
let active: Promise<void> | undefined;
let controller: AbortController | undefined;
let pending: {id: string; resolve: (answer: string) => void} | undefined;

async function prompt(input: TurnInput, signal: AbortSignal): Promise<StopReason> {
  local ??= await openCliSession(options, sessionId);
  const session = local.session;
  let streamed = false;
  const {task, question, output} = await local.turn(input, {
    signal,
    event({task_id, event, data}) {
      if (signal.aborted || task_id !== session.taskId) return;
      if (event === 'delta' && data.text) {
        streamed = true;
        text(data.text);
      } else if (event === 'tool_start') {
        update({sessionUpdate:'tool_call', toolCallId:data.id, title:data.label || data.name,
          kind:kinds[data.name] || 'other', status:'in_progress', rawInput:data.args});
      } else if (event === 'tool_update' || event === 'tool_end') {
        const result = data.summary || data.output?.text;
        update({sessionUpdate:'tool_call_update', toolCallId:data.id,
          status:event === 'tool_update' ? 'in_progress' : data.error ? 'failed' : 'completed',
          ...(typeof result === 'string' && result ? {content:[{type:'content',content:{type:'text',text:result}}]} : {})});
      }
    },
    permission: question => new Promise(resolve => {
      pending = {id:question.id, resolve};
      send({type:'permission', question});
    }),
  });
  if (signal.aborted || task.status === 'cancelled') return 'cancelled';
  if (question) {
    text([question.title, ...(question.options || [])].filter(Boolean).join('\n'));
    return 'end_turn';
  }
  if (!streamed && output) text(output);
  if (task.agent_state?.responseIncomplete) return 'max_tokens';
  if (task.status !== 'completed') throw Error(task.error || 'Zelos 任务中止：' + task.status);
  return 'end_turn';
}

// The host serializes turns. Keep receiving decisions and cancellations during a live tool call.
port.on('message', async (request: WorkerRequest) => {
  if (request.type === 'prompt') {
    const turn = controller = new AbortController();
    active = prompt(request.input, turn.signal).then(
      stopReason => send({type:'result', stopReason}),
      error => send(turn.signal.aborted ? {type:'result',stopReason:'cancelled'} : {type:'error', message:error.message}),
    );
  } else if (request.type === 'permission') {
    if (pending?.id === request.id) {
      pending.resolve(request.answer);
      pending = undefined;
    }
  } else {
    controller?.abort();
    pending?.resolve('拒绝本次操作');
    pending = undefined;
    if (request.type === 'close') {
      await active;
      await local?.close();
      port.close();
    }
  }
});
