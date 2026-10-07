import { randomUUID } from 'node:crypto';
import type { AgentSession, AgentSessionEvent, ToolDefinition } from '@earendil-works/pi-coding-agent';

export function userCommand(prompt: string) {
  const match = /^\s*(!{1,2})(?![!])([\s\S]*)$/.exec(prompt);
  return match ? { command: match[2]!.trim(), excludeFromContext: match[1] === '!!' } : undefined;
}

/** User commands use the same guarded transport and receipts as model tools.
 * Never use executeBash's default operations on the business server. */
export async function runUserCommand(input: NonNullable<ReturnType<typeof userCommand>>, options: {
  session: AgentSession; tool: ToolDefinition; signal: AbortSignal;
  observe: (event: AgentSessionEvent) => void; clean: (text: string) => string;
  wrap?: (tool:ToolDefinition)=>ToolDefinition;
}) {
  if (!input.command) throw Error('请输入 ! 或 !! 后面的命令');
  if (input.command.length > 32000) throw Error('命令过长，请保存为脚本后执行');
  const { session, tool, signal, observe, clean } = options;
  const id = `user-command-${randomUUID()}`, args = { command: input.command };
  const text = (result: any) => (result?.content || []).filter((item: any) => item.type === 'text').map((item: any) => item.text).join('\n');
  let partial = '', result: any, failure: unknown;
  const intercepted=await session.extensionRunner.emitUserBash({type:'user_bash',command:input.command,excludeFromContext:input.excludeFromContext,cwd:session.sessionManager.getCwd()});
  let recorded=false;
  const selected=intercepted? (options.wrap||((value:ToolDefinition)=>value))({...tool,execute:async()=>{
    const abort=()=>session.abortBash();signal.addEventListener('abort',abort,{once:true});
    try{
      const value=intercepted.result||await session.executeBash(input.command,chunk=>{
        partial+=chunk;observe({type:'tool_execution_update',toolCallId:id,toolName:tool.name,args,partialResult:{content:[{type:'text',text:clean(partial)}],details:{}}});
      },{operations:intercepted.operations,excludeFromContext:input.excludeFromContext});
      recorded='operations' in intercepted;
      return {content:[{type:'text',text:clean(value.output)}],isError:value.exitCode!==0,details:{fullOutputPath:value.fullOutputPath},structuredContent:{exit_code:value.exitCode??null,truncated:value.truncated}};
    }finally{signal.removeEventListener('abort',abort);}
  }}):tool;
  observe({ type: 'tool_execution_start', toolCallId: id, toolName: tool.name, args });
  try {
    result = await selected.execute(id, args, signal, value => {
      partial = text(value);
      observe({ type: 'tool_execution_update', toolCallId: id, toolName: tool.name, args, partialResult: value });
    }, session.extensionRunner.createToolContext(id, signal));
  } catch (error) {
    failure = error;
    result = { content: [{ type: 'text', text: clean([partial, error instanceof Error ? error.message : String(error)].filter(Boolean).join('\n')) }], isError: true, details: {} };
  }
  observe({ type: 'tool_execution_end', toolCallId: id, toolName: tool.name, result, isError: !!result.isError });
  const code = result?.structuredContent?.exit_code;
  const exitCode = Number.isInteger(code) ? code : undefined;
  // Persist the native role (including !! exclusion) instead of fabricating an
  // assistant tool call. Only bounded model-facing output goes into the context;
  // the complete output remains available through the existing log viewer.
  if(!recorded)session.recordBashResult(clean(input.command), { output: clean(text(result)), exitCode,
    cancelled: signal.aborted, truncated: !!result.details?.truncation || !!result.structuredContent?.truncated,
    fullOutputPath: result.details?.fullOutputPath || result.structuredContent?.full_output_path,
  }, { excludeFromContext: input.excludeFromContext });
  if (failure) throw failure;
  signal.throwIfAborted();
  if (exitCode === undefined) throw Error('命令没有返回确定的退出码，请核对执行记录后继续');
  return { exitCode, failed: !!result.isError || exitCode !== 0 };
}
