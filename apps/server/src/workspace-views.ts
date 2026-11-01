import { randomUUID } from 'node:crypto';
import type {AgentSession} from '@earendil-works/pi-coding-agent';

export const workspaceProtocol = 1;
export const workspaceRequestChannel = 'zelos.workspace.request';
export const workspaceResponseChannel = 'zelos.workspace.response';
export type ViewRenderer = 'file' | 'html' | 'project' | 'diff' | 'subtasks' | 'subtask' | 'native-browser';
export type ViewResource = { fileId?: string; changeId?: string; taskId?: string; pageId?:string };
export type WorkspaceView = { id: string; title: string; renderer: ViewRenderer; owner: string; generation: string; instance: 'singleton'|'resource'; resource?: ViewResource };
export type WorkspaceBinding = {
  start(generation: string): Promise<void>;
  request(owner: string, generation: string, request: unknown): Promise<unknown>;
  dispose(generation: string): Promise<void>;
};
const renderers: ViewRenderer[] = ['file', 'html', 'project', 'diff', 'subtasks', 'subtask','native-browser'];
function identifier(value: unknown, name: string): string {
  if (typeof value !== 'string' || !/^[\w.:-]{1,128}$/.test(value)) throw Error(`${name} 格式无效`);
  return value;
}
function resource(value: any): ViewResource {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('视图资源格式无效');
  return Object.fromEntries(['fileId', 'changeId', 'taskId','pageId'].filter(key => value[key] !== undefined).map(key => [key, identifier(value[key], key)]));
}
function viewResource(renderer: ViewRenderer, value: unknown): ViewResource {
  const raw=value as any,keys=renderer==='file'||renderer==='html'?['fileId']:renderer==='diff'?['changeId']:renderer==='subtask'?['taskId']:renderer==='native-browser'?['pageId']:[];
  const parsed=resource(raw);
  if(Object.keys(raw).some(key=>!keys.includes(key))||keys.some(key=>!parsed[key as keyof ViewResource]))throw Error('视图资源与 renderer 不匹配');
  return parsed;
}

/** Presentation is host state. Pi continues to own execution and extension events. */
export class WorkspaceViews implements WorkspaceBinding {
  private generation = '';
  private views = new Map<string, WorkspaceView>();
  private replies = new Map<string, { fingerprint: string; result: Promise<unknown> }>();
  private queue: Promise<unknown> = Promise.resolve();
  constructor(private options: {
    taskId: string; runId: () => string; signal: AbortSignal;
    emit: (type: string, value: any) => Promise<void>;
    authorize: (renderer: ViewRenderer, resource: ViewResource) => Promise<void>;
  }) {}
  catalog() { return [...this.views.values()].map(view => ({ ...view, resource: view.resource && { ...view.resource } })); }
  rebind(next: WorkspaceViews) { this.options=next.options;this.replies.clear();this.queue=Promise.resolve();return this; }
  private publish() { return this.options.emit('workspace_catalog', { version: workspaceProtocol, generation: this.generation, views: this.catalog(), taskId: this.options.taskId, runId: this.options.runId() }); }
  async start(generation: string) {
    if (generation === this.generation) return;
    this.generation = generation; this.views.clear(); this.replies.clear();
    await this.publish();
  }
  async dispose(generation: string) {
    if (generation !== this.generation) return;
    this.generation = ''; this.views.clear(); this.replies.clear();
    await this.options.emit('workspace_catalog',{version:workspaceProtocol,generation:'',retiredGeneration:generation,views:[],taskId:this.options.taskId,runId:this.options.runId()});
  }
  async request(owner: string, generation: string, input: unknown): Promise<unknown> {
    const scope=this.options;
    const value = input as any;
    const response = (data: any) => ({ version: workspaceProtocol, requestId: typeof value?.requestId === 'string' ? value.requestId.slice(0, 128) : '', owner, ...data });
    try {
      this.options.signal.throwIfAborted();
      if (JSON.stringify(input)?.length > 32768) throw Error('工作区请求超过 32 KiB');
      if (value?.version !== workspaceProtocol) throw Error('工作区协议版本需为 1');
      const requestId = identifier(value.requestId, 'requestId');
      if (!generation || generation !== this.generation) throw Error('插件视图版本已失效');
      const key = `${owner}:${requestId}`, fingerprint = JSON.stringify(value), prior = this.replies.get(key);
      if (prior) { if (prior.fingerprint !== fingerprint) throw Error('requestId 已用于其他请求'); return prior.result; }
      if (this.replies.size >= 2048) throw Error('本次插件加载的视图请求已达到上限');
      const pending = this.queue.catch(() => {}).then(async () => {
        if(scope!==this.options)throw Error('插件运行上下文已更新');
        this.options.signal.throwIfAborted();
        if (generation !== this.generation) throw Error('插件视图版本已失效');
        if (value.action === 'capabilities') return { status: 'accepted', renderers, pageActions:['draft'], taskId: this.options.taskId, runId: this.options.runId(), generation };
        const id = identifier(value.viewId, 'viewId'), viewKey = `${owner}/${id}`;
        if (value.action === 'register') {
          if (!renderers.includes(value.renderer)) throw Error('视图 renderer 尚未提供');
          if(value.instance!==undefined&&!['singleton','resource'].includes(value.instance))throw Error('视图实例策略无效');
          if (typeof value.title !== 'string' || !value.title.trim() || value.title.length > 120) throw Error('视图标题需为 1–120 字符');
          if (!this.views.has(viewKey) && this.views.size >= 64) throw Error('会话视图数量已达到上限');
          const target = value.resource === undefined ? undefined : viewResource(value.renderer,value.resource);
          if (target) await this.options.authorize(value.renderer, target);
          if (generation !== this.generation||scope!==this.options) throw Error('插件视图版本已失效');
          const previous=this.views.get(viewKey),next:WorkspaceView={ id, title: value.title.trim(), renderer: value.renderer, owner, generation, instance:value.instance||'resource', ...(target ? { resource: target } : {}) };
          this.views.set(viewKey,next);
          try{await this.publish();}catch(error){if(this.views.get(viewKey)===next){if(previous)this.views.set(viewKey,previous);else this.views.delete(viewKey);}throw error;}
          return { status: 'accepted', viewKey };
        }
        const view = this.views.get(viewKey);
        if (!view) throw Error('请先声明当前插件的视图');
        if (value.action === 'unregister') { this.views.delete(viewKey); try{await this.publish();}catch(error){if(generation===this.generation&&!this.views.has(viewKey))this.views.set(viewKey,view);throw error;} return { status: 'accepted', viewKey }; }
        if (value.action !== 'reveal') throw Error('工作区操作无效');
        const target = viewResource(view.renderer,value.resource ?? view.resource ?? {});
        await this.options.authorize(view.renderer, target);
        this.options.signal.throwIfAborted();
        if (generation !== this.generation || scope!==this.options || this.views.get(viewKey) !== view) throw Error('插件视图版本已失效');
        const timing = value.timing ?? 'immediate';
        if (!['immediate', 'delivery', 'passive'].includes(timing)) throw Error('展示时机无效');
        view.resource=target;
        await this.options.emit('workspace_present', { version: workspaceProtocol, requestId: `${owner}:${requestId}`, presentationId: randomUUID(),
          taskId: this.options.taskId, runId: this.options.runId(), generation, view: { ...view, resource: target }, timing });
        return { status: timing === 'delivery' ? 'queued' : 'accepted', viewKey, resource: target, presentation: 'requested' };
      }).then(result => response(result), error => response({ status: 'error', error: String(error.message).slice(0, 1000) }));
      this.queue = pending; this.replies.set(key, { fingerprint, result: pending }); return pending;
    } catch (error) { return response({ status: 'error', error: String((error as Error).message).slice(0, 1000) }); }
  }
}
const sessions=new WeakMap<AgentSession,WorkspaceViews>();
export function bindWorkspaceViews(session:AgentSession,next:WorkspaceViews){
  const prior=sessions.get(session);if(prior)return prior.rebind(next);sessions.set(session,next);return next;
}
