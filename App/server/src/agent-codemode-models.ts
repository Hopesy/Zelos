import type { ToolDefinition } from '@earendil-works/pi-coding-agent';
import { Type } from 'typebox';
import { AgentExecution, ToolExecutionUncertainError } from './agent-execution.js';
import { diagnostic } from './agent-observation.js';

type Host = {
  execution: AgentExecution;
  emit: (type: string, data: unknown) => Promise<void>;
  clean: (text: string) => string;
  saveImage: (name: string, data: Buffer) => Promise<string>;
  readImage: (id: string) => Promise<Buffer>;
  recordUsage: (id: string, model: any, usage: any, purpose: string) => Promise<void>;
  saveResult: (id: string, name: string, result: unknown) => Promise<unknown>;
};

/** Pi supplies the sandbox API and canonical model lookup. The host adds the
 * same approval, durable receipts and ownership boundary as other tools. */
export function guardedCodemodeModels(tool: ToolDefinition, host: Host): ToolDefinition {
  return { ...tool, execute: async (parentId, input, signal, update, ctx) => {
    const pending = new Set<Promise<unknown>>(), controller = new AbortController();
    const combined = AbortSignal.any([controller.signal, ...(signal ? [signal] : [])]);
    let sequence = 0;
    const registry = new Proxy(ctx.modelRegistry, { get(target, key) {
      if (key !== 'classify' && key !== 'generateImages') {
        const value = Reflect.get(target, key); return typeof value === 'function' ? value.bind(target) : value;
      }
      return (requested: any, context: any, options: any = {}) => {
        const method = key, type = method === 'classify' ? 'classifier' : 'image';
        const id = `${parentId}/models.${method}/${++sequence}`;
        const model = target.getModelOfType(type, requested.provider, requested.id);
        if (!model) throw Error('模型已不可用，请重新读取模型目录');
        const name = method === 'classify' ? 'model_classify' : 'model_generate_images';
        const label = method === 'classify' ? '模型分类' : '生成图像';
        const childSignal = AbortSignal.any([combined, ...(options.signal ? [options.signal] : [])]);
        const operation = (async () => {
          const startedAt = Date.now(), runId = host.execution.state.runId;
          await host.emit('tool_start', { id, name, label, parentToolCallId: parentId, startedAt, runId, args: { model: `${model.provider}/${model.id}` }, executionTarget: 'cloud' });
          try {
            const definition: ToolDefinition = { name, label, description: label, parameters: Type.Object({}), execute: async () => {
              childSignal.throwIfAborted();
              // No automatic retries for potentially billed model requests.
              const value: any = await (target[method] as any).call(target, model, context, { signal: childSignal, maxRetries: 0 });
              if (value.errorMessage) value.errorMessage = host.clean(value.errorMessage);
              if (value.usage) { try { await host.recordUsage(id, model, value.usage, name); } catch { throw new ToolExecutionUncertainError('模型已返回结果，但用量记录未完成，请先核对执行记录'); } }
              if (value.stopReason === 'aborted' || value.stopReason === 'error' && /timeout|network|fetch failed|connection/i.test(value.errorMessage || ''))
                throw new ToolExecutionUncertainError('模型请求已发送，但结果未确认，请核对供应商记录后再继续');
              const result = JSON.parse(JSON.stringify(value), (key, value) => key !== 'data' && typeof value === 'string' ? host.clean(value) : value);
              try {
                for (const [index, block] of (result.output || []).entries()) if (block.type === 'image') {
                  const extension = ({'image/png':'png','image/jpeg':'jpg','image/webp':'webp','image/gif':'gif'} as Record<string,string>)[block.mimeType];
                  if (!extension || typeof block.data !== 'string' || block.data.length > 28_000_000) throw Error('模型返回了不支持或过大的图片');
                  block.fileId = await host.saveImage(`generated-${id.replace(/[^A-Za-z0-9_-]/g,'_')}-${index + 1}.${extension}`, Buffer.from(block.data, 'base64'));
                  delete block.data;
                }
              } catch { throw new ToolExecutionUncertainError('模型已返回结果，但图片保存未完成，请核对已有成果，不能自动重复生成'); }
              return { content: [{type:'text',text: value.stopReason === 'stop' ? `${label}完成` : value.errorMessage || '模型请求失败'}], details: { modelResult: result }, isError: value.stopReason !== 'stop' };
            } };
            // The shared scheduler serializes permission prompts, including
            // concurrent models.* and tools.* calls in one script.
            const receipt = await host.execution.wrap(definition, false, true).execute(id, { provider:model.provider, model:model.id, context }, childSignal, undefined, ctx);
            const value = structuredClone((receipt.details as any)?.modelResult);
            if (!value) throw Error('模型调用尚未完成，请先处理授权或核对已有记录');
            for (const block of value.output || []) if (block.type === 'image' && block.fileId) block.data = (await host.readImage(block.fileId)).toString('base64');
            const result = await host.saveResult(id, name, receipt);
            await host.emit('tool_end', { id, name, parentToolCallId:parentId, runId, args: { model: `${model.provider}/${model.id}` }, durationMs:Date.now()-startedAt, error:!!receipt.isError, summary:receipt.isError ? value.errorMessage : `${label}完成`, output:diagnostic(receipt, [], 64000, true), result, executionTarget:'cloud' });
            return value;
          } catch (error) {
            await host.emit('tool_end', { id, name, parentToolCallId:parentId, runId, args: { model: `${model.provider}/${model.id}` }, durationMs:Date.now()-startedAt, error:true, summary:host.clean(error instanceof Error ? error.message : '模型请求失败'), executionTarget:'cloud' });
            throw error;
          }
        })();
        pending.add(operation); void operation.then(()=>pending.delete(operation),()=>pending.delete(operation)); return operation;
      };
    } });
    const context = new Proxy(ctx, { get(target, key) { return key === 'modelRegistry' ? registry : Reflect.get(target, key); } });
    try { return await tool.execute(parentId, input, combined, update, context); }
    finally { controller.abort(); await Promise.allSettled([...pending]); }
  } };
}
