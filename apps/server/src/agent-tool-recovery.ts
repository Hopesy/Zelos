import type { AgentSession, Extension, ExtensionContext, TurnEndEvent } from '@earendil-works/pi-coding-agent';
import type { AgentExecution } from './agent-execution.js';

export type ToolRecoveryState = { consecutive: number; status: 'observing' | 'requested' | 'recovered' | 'exhausted'; names: string[] };

/** Pi owns validation and continuation. This host guard bounds turns that only
 * call absent tools; ordinary tool errors and mixed batches keep their semantics. */
export function toolRecoveryExtension(execution: AgentExecution, session: () => AgentSession,
  emit: (type: string, data: unknown) => Promise<void>): Extension {
  return {
    path: '<zelos:tool-recovery>', resolvedPath: '<zelos:tool-recovery>',
    sourceInfo: { path: '<zelos:tool-recovery>', source: 'zelos', scope: 'temporary', origin: 'top-level' },
    tools: new Map(), commands: new Map(), flags: new Map(), shortcuts: new Map(), messageRenderers: new Map(),
    handlers: new Map([['turn_end', [async (raw: unknown, rawContext: unknown) => {
      const event = raw as TurnEndEvent, ctx = rawContext as ExtensionContext;
      if (event.outcome !== 'completed' || ctx.signal?.aborted || execution.failure || execution.state.outcome || execution.state.termination) return;
      try {
        const current = session();
        const calls = event.message.role === 'assistant' ? event.message.content.filter(part => part.type === 'toolCall') : [];
        const unknownOnly = calls.length > 0 && calls.length === event.toolResults.length && calls.every(call => {
          const result = event.toolResults.find(item => item.toolCallId === call.id && item.toolName === call.name);
          return !current.getToolDefinition(call.name) && result?.isError && result.content.length === 1 &&
            result.content[0]?.type === 'text' && result.content[0].text === `Tool ${call.name} not found`;
        });
        const previous = execution.state.toolRecovery;
        if (!unknownOnly) {
          if (previous?.consecutive) {
            execution.state.toolRecovery = { consecutive: 0, status: 'recovered', names: [] };
            await execution.save();
            if (previous.status === 'requested') await emit('tool_recovery', { runId: execution.state.runId, ...execution.state.toolRecovery, source: 'pi:turn_end' });
          }
          return;
        }
        const consecutive = (previous?.consecutive || 0) + 1;
        const state: ToolRecoveryState = { consecutive, status: consecutive >= 6 ? 'exhausted' : consecutive >= 3 ? 'requested' : 'observing',
          names: [...new Set(calls.map(call => call.name.slice(0, 120)))].slice(0, 12) };
        execution.state.toolRecovery = state;
        await execution.save();
        if (consecutive === 3 || state.status === 'exhausted') await emit('tool_recovery', { runId: execution.state.runId, ...state, source: 'pi:turn_end' });
        if (state.status === 'exhausted') return execution.stop('工具调用连续 6 轮仅命中未注册名称；当前执行已停止，原生会话和已有成果已保留，可沿原任务核对工具配置后恢复。');
        if (consecutive === 3) {
          const active = current.getActiveToolNames();
          return { entries: [{ type: 'custom_message' as const, customType: 'zelos-tool-recovery', display: false,
            content: '[ZELOS_TOOL_RECOVERY] 连续 3 轮工具调用均返回未注册名称。请根据本轮实际工具 schema 选择调用，并保留已有成功操作和成果。当前直接工具名称：' + JSON.stringify(active.slice(0, 80)) +
              (active.includes('tool_search') ? '；按需使用 tool_search 发现工具。' : '') +
              (active.includes('codemode') ? '；codemode 内使用 searchTools 和 describeTool 获取实际名称与参数，再调用 tools[name](args)。' : ''),
            details: { consecutive, names: state.names, source: 'pi:turn_end' },
          }] };
        }
      } catch (error) {
        if (execution.failure) throw error;
        return execution.stop('工具恢复状态读取或保存失败，当前执行已停止；请核对会话和已有成果后恢复。');
      }
    }]]]),
  };
}
