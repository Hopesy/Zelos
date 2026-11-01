import { randomUUID } from 'node:crypto';
import { createModels, getCurrentSystemMessage, getCurrentTools, lazyStream, type Api, type Model, type TranscriptContext, type SimpleStreamOptions, type AssistantMessageEventStream } from '@earendil-works/pi-ai';
import { estimateContextTokens, estimateMessageTokens, estimateTextTokens, estimateTextAndImageContentTokens } from '@earendil-works/pi-ai/utils/estimate';

type Stream = (model: Model<Api>, context: TranscriptContext, options?: SimpleStreamOptions) => AssistantMessageEventStream | Promise<AssistantMessageEventStream>;
type ParentSpan = NonNullable<SimpleStreamOptions['telemetry']>;
const elapsed = (start: number) => Math.max(0, Math.round((performance.now() - start) * 100) / 100);
const finite = (value: unknown) => typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined;

/** Counts only. Pi owns transcript replay and the token/image heuristic. Component
 * estimates describe the current prompt; provider usage remains authoritative. */
export function requestBreakdown(context: TranscriptContext) {
  const system = getCurrentSystemMessage(context.messages), tools = getCurrentTools(context.messages);
  const categories = { system: 0, toolSchema: 0, skillCatalog: 0, skillContent: 0, history: 0, images: 0 };
  const splitSkills=(text:string)=>text.replace(/<skill\s+name="[^"]*"[^>]*>[\s\S]*?<\/skill>/g,body=>{categories.skillContent+=estimateTextTokens(body);return '';});
  const splitSystem=(text:string)=>splitSkills(text.replace(/<available_skills>[\s\S]*?<\/available_skills>/g,body=>{categories.skillCatalog+=estimateTextTokens(body);return '';}));
  if (system) {
    categories.system = estimateTextTokens(splitSystem(typeof system.content==='string'?system.content:system.content.map(block=>block.text).join('\n')));
    for (const [name, text] of Object.entries(system.sections || {}))
      categories[name === 'skills' ? 'skillCatalog' : 'system'] += estimateTextTokens(name==='skills'?text||'':splitSystem(text||''));
  }
  categories.toolSchema = tools.length ? estimateTextTokens(JSON.stringify(tools)) : 0;
  const skillCalls = new Set<string>();
  let imageCount = 0;
  for (const message of context.messages) {
    if (message.role === 'system') continue;
    if (message.role === 'assistant') for (const block of message.content) {
      if (block.type === 'toolCall' && ['read', 'read_file'].includes(block.name) && /(?:^|[/\\])SKILL\.md$/i.test(String(block.arguments.path ?? block.arguments.file_path ?? '')))
        skillCalls.add(block.id);
    }
    const isSkill = message.role === 'toolResult' && skillCalls.has(message.toolCallId);
    const content = message.content;
    if (Array.isArray(content)) {
      const images = content.filter(block => block.type === 'image');
      imageCount += images.length;
      categories.images += estimateTextAndImageContentTokens(images as any);
      categories[isSkill ? 'skillContent' : 'history'] += estimateMessageTokens({ ...message, content: content.filter(block => block.type !== 'image').map(block=>message.role==='user'&&block.type==='text'?{...block,text:splitSkills(block.text)}:block) } as any);
    } else categories[isSkill ? 'skillContent' : 'history'] += estimateMessageTokens(message.role==='user'?{...message,content:splitSkills(content)}:message);
  }
  return { source: 'pi-sdk-estimate' as const, method: 'replayed-prompt-character-image-heuristic', categories, imageCount, toolCount: tools.length,
    estimatedTokens: Object.values(categories).reduce((sum, value) => sum + value, 0), context: estimateContextTokens(context) };
}

export type RequestObservation = {
  version: 1; requestId: string; runId: string; purpose: string; provider: string; model: string; startedAt: string;
  input: ReturnType<typeof requestBreakdown>;
  timing: { source: 'host-monotonic'; durationMs: number; firstEventMs?: number; nativeFirstEventMs?: number; firstContentMs?: number; firstTextMs?: number };
  native: { source: 'pi.ai.request'; schemaVersion: 1; blocks: Record<string, number> };
  outcome: string;
  usage?: { source: 'provider-reported'; input: number; output: number; cacheRead: number; cacheWrite: number; cacheHitRatio?: number };
  cost?: { source: 'pi-sdk-pricing'; total: number };
};

/** Pi 1.4 ModelRuntime omits the public Models request observer. This keyless
 * facade delegates exactly once with the original arguments to ModelRuntime.
 * Its synthetic auth/header preparation never reaches the real provider. No
 * credentials, prompt text, argument values or provider error text are saved. */
export function observeModelRequest(stream: Stream, model: Model<Api>, context: TranscriptContext, options: SimpleStreamOptions | undefined,
  identity: { runId: string; purpose: string }, record: (value: RequestObservation) => void): AssistantMessageEventStream {
  const start = performance.now();
  const value: RequestObservation = { version: 1, requestId: randomUUID(), ...identity, provider: model.provider, model: model.id,
    startedAt: new Date().toISOString(), input: requestBreakdown(context), timing: { source: 'host-monotonic', durationMs: 0 },
    native: { source: 'pi.ai.request', schemaVersion: 1, blocks: {} }, outcome: 'error' };
  let saved = false;
  let observationError:unknown,settle!:()=>void;
  const observed=new Promise<void>(resolve=>{settle=resolve;});
  let nativeFinished!:()=>void,sourceFinished!:()=>void,dispatched=false;
  const nativeDone=new Promise<void>(resolve=>{nativeFinished=resolve;}),sourceDone=new Promise<void>(resolve=>{sourceFinished=resolve;});
  const save=()=>{
    if(saved)return;saved=true;value.timing.durationMs=elapsed(start);
    try{record(value);}catch(error){observationError=error;}finally{settle();}
  };
  const telemetry: ParentSpan = {
    async startSpan(_options, callback) { try{return await callback(telemetry);}finally{nativeFinished();} },
    addEvent(name, attrs) {
      if (name === 'pi.ai.first_chunk') value.timing.nativeFirstEventMs ??= elapsed(start);
      if (name === 'pi.ai.block' && ['text', 'thinking', 'tool_call'].includes(String(attrs?.type))) {
        const key = String(attrs!.type); value.native.blocks[key] = (value.native.blocks[key] || 0) + 1;
      }
    },
    addLink() {}, setStatus() {},
    setAttributes(attrs) {
      if (typeof attrs.stop === 'string') value.outcome = options?.signal?.aborted ? 'aborted' : attrs.stop;
      const input = finite(attrs['usage.input']), output = finite(attrs['usage.output']), cacheRead = finite(attrs['usage.cache_read']), cacheWrite = finite(attrs['usage.cache_write']);
      if (input !== undefined && output !== undefined && cacheRead !== undefined && cacheWrite !== undefined &&
          input + output + cacheRead + cacheWrite > 0) {
        const total = input + cacheRead + cacheWrite;
        value.usage = { source: 'provider-reported', input, output, cacheRead, cacheWrite, cacheHitRatio: total ? cacheRead / total : undefined };
      }
      const cost = finite(attrs['cost.total']); if (cost !== undefined && value.usage) value.cost = { source: 'pi-sdk-pricing', total: cost };
      if (typeof attrs.stop === 'string') nativeFinished();
    },
  };
  const dispatch = () => {dispatched=true;return lazyStream(model, async () => stream(model, context, options), {
    onResult(){sourceFinished();},
    onEvent(event) {
      value.timing.firstEventMs ??= elapsed(start);
      if ((event.type === 'text_delta' || event.type === 'thinking_delta' || event.type === 'toolcall_delta') && event.delta.length) {
        value.timing.firstContentMs ??= elapsed(start);
        if (event.type === 'text_delta') value.timing.firstTextMs ??= elapsed(start);
      }
      // Some transports deliver a completed block without deltas.
      if ((event.type === 'text_end' || event.type === 'thinking_end') && event.content.length) {
        value.timing.firstContentMs ??= elapsed(start);
        if (event.type === 'text_end') value.timing.firstTextMs ??= elapsed(start);
      }
      if(event.type==='toolcall_end')value.timing.firstContentMs??=elapsed(start);
      if(event.type==='done'){
        if(event.message.content.length)value.timing.firstContentMs??=elapsed(start);
        if(event.message.content.some(block=>block.type==='text'&&block.text.length))value.timing.firstTextMs??=elapsed(start);
      }
    },
  });};
  const models = createModels({ authContext: { env: async () => undefined, fileExists: async () => false } });
  models.setProvider({ id: model.provider, name: model.provider, auth: { apiKey: { name: 'Runtime delegation', resolve: async () => ({ auth: {} }) } },
    getModels: () => [model], stream: dispatch, streamSimple: dispatch });
  const response=models.streamSimple(model, context, { telemetry, reasoning: options?.reasoning });
  void nativeDone.then(async()=>{if(dispatched)await sourceDone;save();});
  const recorded=async()=>{await observed;if(observationError)throw observationError;};
  // Pi resolves result() as soon as a terminal event is pushed. Its request
  // observer settles after the source iterator/result cleanup; join that point
  // before exposing completion so persistence always precedes task settlement.
  return new Proxy(response,{get(target,key){
    if(key==='result')return async()=>{const message=await target.result();await recorded();return message;};
    if(key===Symbol.asyncIterator)return async function*(){for await(const event of target){if(event.type==='done'||event.type==='error')await recorded();yield event;}};
    const member=Reflect.get(target,key,target);return typeof member==='function'?member.bind(target):member;
  }});
}
