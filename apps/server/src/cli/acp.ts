import { randomUUID } from 'node:crypto';
import { on } from 'node:events';
import { realpath, stat } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { isAbsolute } from 'node:path';
import { Readable, Writable } from 'node:stream';
import { Worker } from 'node:worker_threads';
import {
  agent, ndJsonStream, PROTOCOL_VERSION, RequestError,
  type AgentContext, type ContentBlock, type PermissionOption, type PromptResponse,
} from '@agentclientprotocol/sdk';
import type { WorkerReply, WorkerRequest } from './acp-worker.js';
import type { Options } from './options.js';
import type { PermissionQuestion, TurnInput } from './session.js';

const version: string = createRequire(import.meta.url)('../../package.json').version;

function turnInput(blocks: ContentBlock[]): TurnInput {
  const parts: string[] = [], images: NonNullable<TurnInput['images']> = [];
  for (const block of blocks) {
    if (block.type === 'text') parts.push(block.text);
    else if (block.type === 'resource_link') parts.push(block.uri);
    else if (block.type === 'resource' && 'text' in block.resource)
      parts.push(block.resource.uri + '\n' + block.resource.text);
    else if (block.type === 'image') {
      const extension = /^image\/(png|jpeg|jpg|webp|gif)$/i.exec(block.mimeType)?.[1];
      if (!extension) throw RequestError.invalidParams(undefined, '图片支持 PNG、JPEG、WebP、GIF');
      images.push({name:'input-' + (images.length + 1) + '.' + extension, bytes:Buffer.from(block.data, 'base64')});
    } else throw RequestError.invalidParams(undefined, '请发送文本、资源链接或内联图片');
  }
  const prompt = parts.join('\n');
  if (!prompt.trim() && !images.length) throw RequestError.invalidParams(undefined, '提示词为空');
  return {prompt:prompt.trim() ? prompt : '请查看附图。', images};
}

async function requestPermission(client: AgentContext, sessionId: string, question: PermissionQuestion, signal: AbortSignal) {
  const options: PermissionOption[] = [
    {optionId:'allow', kind:'allow_once', name:'允许本次操作'},
    {optionId:'reject', kind:'reject_once', name:'拒绝本次操作'},
  ];
  if (question.scope) options.push({optionId:'always', kind:'allow_always', name:'总是允许'});
  const {outcome} = await client.request('session/request_permission', {
    sessionId, options, toolCall:{toolCallId:question.callId, title:question.title, status:'pending'},
  }, {cancellationSignal:signal, stopWaitingOnCancel:true});
  return outcome.outcome === 'selected' ? options.find(item => item.optionId === outcome.optionId)?.name : undefined;
}

// Local CLI runtime configuration (including the database schema) is process-scoped.
// A worker gets its own environment and keeps the same runtime for successive prompts.
class AcpSession {
  private worker?: Worker;
  private exited?: Promise<void>;
  private current?: AbortController;
  constructor(readonly id: string, private options: Options) {}

  private start() {
    const worker = new Worker(new URL('./acp-worker.js', import.meta.url), {
      workerData:{options:this.options, sessionId:this.id}, stdout:true,
    });
    worker.stdout.pipe(process.stderr, {end:false});
    this.exited = new Promise(resolve => worker.once('exit', () => resolve()));
    worker.on('error', error => console.error(error));
    return worker;
  }

  cancel() { this.current?.abort(); }

  async close() {
    this.cancel();
    this.worker?.postMessage({type:'close'} satisfies WorkerRequest);
    await this.exited;
  }

  async prompt(client: AgentContext, blocks: ContentBlock[], requestSignal: AbortSignal): Promise<PromptResponse> {
    if (this.current) throw RequestError.invalidRequest(undefined, '请等待本轮结束或取消后再发送');
    if (this.worker?.threadId === -1) throw RequestError.sessionNotFound(this.id);
    if (requestSignal.aborted) return {stopReason:'cancelled'};
    const input = turnInput(blocks);
    const worker = this.worker ??= this.start();
    this.current = new AbortController();
    const signal = AbortSignal.any([this.current.signal, requestSignal]);
    const post = (request: WorkerRequest) => worker.postMessage(request);
    const cancel = () => post({type:'cancel'});
    const messages = on(worker, 'message', {close:['exit']});
    signal.addEventListener('abort', cancel, {once:true});
    try {
      post({type:'prompt', input});
      for await (const [value] of messages) {
        const message: WorkerReply = value;
        if (message.type === 'result') return {stopReason:signal.aborted ? 'cancelled' : message.stopReason};
        if (message.type === 'error') throw RequestError.internalError(undefined, message.message);
        if (signal.aborted) continue;
        if (message.type === 'permission') {
          const answer = await requestPermission(client, this.id, message.question, signal).catch(() => undefined);
          if (!signal.aborted) post({type:'permission', id:message.question.id, answer:answer || '拒绝本次操作'});
        } else await client.notify('session/update', {sessionId:this.id, update:message.update});
      }
      throw RequestError.internalError(undefined, 'Zelos 本机会话已退出');
    } finally {
      signal.removeEventListener('abort', cancel);
      this.current = undefined;
    }
  }
}

export async function runAcp(options: Options, signal: AbortSignal) {
  const sessions = new Map<string, AcpSession>();
  const stream = ndJsonStream(Writable.toWeb(process.stdout), Readable.toWeb(process.stdin) as ReadableStream<Uint8Array>);
  const connection = agent()
    .onRequest('initialize', ({params}) => {
      if (params.protocolVersion < PROTOCOL_VERSION)
        throw RequestError.unsupportedProtocolVersion(params.protocolVersion, [PROTOCOL_VERSION]);
      return {
        protocolVersion:PROTOCOL_VERSION, authMethods:[], agentInfo:{name:'zelos', title:'Zelos', version},
        agentCapabilities:{promptCapabilities:{image:true, embeddedContext:true}, sessionCapabilities:{close:{}}},
      };
    })
    .onRequest('session/new', async ({params}) => {
      if (params.mcpServers.length || params.additionalDirectories?.length || params.systemPrompt)
        throw RequestError.invalidParams(undefined, '请使用单个项目目录和 Zelos 本机项目资源配置');
      const cwd = isAbsolute(params.cwd) && await realpath(params.cwd).catch(() => undefined);
      if (!cwd || !(await stat(cwd)).isDirectory()) throw RequestError.invalidParams(undefined, 'cwd 需要有效的绝对目录');
      const sessionId = randomUUID();
      sessions.set(sessionId, new AcpSession(sessionId, {...options, cwd}));
      return {sessionId};
    })
    .onRequest('session/prompt', ({params, client, signal}) => {
      const session = sessions.get(params.sessionId);
      if (!session) throw RequestError.sessionNotFound(params.sessionId);
      return session.prompt(client, params.prompt, signal);
    })
    .onNotification('session/cancel', ({params}) => sessions.get(params.sessionId)?.cancel())
    .onRequest('session/close', async ({params}) => {
      const session = sessions.get(params.sessionId);
      sessions.delete(params.sessionId);
      await session?.close();
    })
    .connect(stream);
  const stop = () => connection.close();
  signal.addEventListener('abort', stop, {once:true});
  try { await connection.closed; }
  finally {
    signal.removeEventListener('abort', stop);
    await Promise.all([...sessions.values()].map(session => session.close()));
  }
}
