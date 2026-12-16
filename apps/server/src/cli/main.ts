import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { Console } from 'node:console';
import { parseOptions, help, type Options } from './options.js';
import { openCliSession } from './session.js';
import {contentDigest} from '../content-digest.js';

// Reserve stdout for the CLI protocol, including diagnostics from dependencies.
globalThis.console = new Console({ stdout: process.stderr, stderr: process.stderr });
let requestedSession:string|undefined;
let json = false, sequence = 0, brokenPipe = false, stopRequested = 0;
const controller = new AbortController();
const emit = (type: string, data: object) => {
  if (json && !brokenPipe) process.stdout.write(JSON.stringify({ version: 1, type, seq: ++sequence, ...data }) + '\n');
};
function stop(code: number) { stopRequested ||= code; controller.abort(); process.stdin.destroy(); }
process.on('SIGINT', () => stop(130));
process.on('SIGTERM', () => stop(130));
process.stdout.on('error', error => { if ((error as NodeJS.ErrnoException).code === 'EPIPE') { brokenPipe = true; stop(130); } else stop(1); });

async function input(options: Options) {
  if (options.answer !== undefined) {
    if (options.prompt !== undefined) throw Error('--answer 与后续提示词请择一使用');
    return '';
  }
  if (options.prompt !== undefined && options.prompt !== '-') return options.prompt;
  if (options.command === 'resume' && options.prompt === undefined) return '';
  if (process.stdin.isTTY) throw Error('请输入提示词，或使用管道传入任务内容');
  const parts: Buffer[] = []; let size = 0;
  for await (const chunk of process.stdin) {
    const bytes = Buffer.from(chunk); size += bytes.length;
    if (size > 4 * 1024 * 1024) throw Error('提示词超过 4 MiB，请通过项目文件提供大型输入');
    parts.push(bytes);
  }
  return new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(parts)).replace(/^\uFEFF/, '');
}
async function run(options: Options): Promise<number> {
  const prompt = options.command === 'status' ? '' : await input(options);
  if (stopRequested) throw Error('CLI 已中断');
  if (options.command === 'exec' && !prompt.trim()) throw Error('提示词为空');
  const local = await openCliSession(options,undefined,controller.signal);
  const {session, pendingReceipts} = local;
  const id = session.id;
  try {
    if (options.command === 'status') {
      const data = await local.status();
      if (json) emit('session.status', data); else process.stdout.write(JSON.stringify(data, null, 2) + '\n');
      return 0;
    }
    const {task, question, questions, output, usage, turn_usage} = await local.turn({prompt}, {
      signal: controller.signal,
      started(taskId, selection) {
        if (session.nativeConfiguration && selection) {
          const binding=session.nativeConfiguration;
          const effective={model:selection.model,thinkingLevel:selection.thinking_level,
            childModel:session.childModelOverride||binding.value.childModel,
            maxOutputTokensOverride:session.maxOutputTokensOverride};
          emit('configuration',{configuration:{version:binding.version,profile:binding.profile,nativeDigest:binding.digest,
            digest:contentDigest({nativeDigest:binding.digest,...effective}),...effective}});
        }
        emit('session.started', { session_id: id, task_id: taskId, cwd: session.cwd, resumed: !!options.session });
        if (!json) console.error(`Zelos 会话：${id}`);
      },
      event: event => emit('task.event', { session_id: id, ...event }),
    });
    const taskId = task.id;
    let code = stopRequested || (question || task.status === 'waiting' ? 3 : task.status === 'completed' ? 0 : 1);
    for (const pending of questions) emit('input.required', {session_id:id,root_task_id:taskId,task_id:pending.task_id,question_id:pending.id,question:pending});
    let exportError:string|undefined;
    if (options['output-last-message']) {
      try { await writeFile(resolve(options['output-last-message']), output, 'utf8'); }
      catch(error:any) {
        exportError=error.message;
        console.error('最终正文导出失败，执行状态已保留。',exportError);
        if(code===0)code=1;
      }
    }
    emit('result', { session_id: id, task_id: taskId, status: question ? 'waiting' : task.status, exit_code: code, output, error: task.error || null,
      ...(task.agent_state?.observationOptions?{request_options:task.agent_state.observationOptions}:{}),
      ...(task.agent_state?.responseIncomplete ? { error_code: 'model_output_truncated' } : task.agent_state?.observationFailure ? {error_code:task.agent_state.observationFailure.code}:{}),
      ...(exportError?{export_error:exportError,...(task.status==='completed'?{error_code:'output_write_failed'}:{})}:{}),
      ...(question?{questions}:{}),pending_receipts: await pendingReceipts(), usage, turn_usage });
    if (!json && !brokenPipe) { if (output) process.stdout.write(output + '\n'); for(const q of questions)console.error(`等待输入：${q.title || JSON.stringify(q)}\n使用 zelos resume ${id} --question-id ${q.id} --answer "答复" 继续。`); if (task.error) console.error(task.error); }
    return code;
  } finally {
    await local.close();
  }
}

try {
  json = process.argv.includes('--json') || process.argv.some(value => ['jsonl', 'stream-json', '--output-format=jsonl', '--output-format=stream-json'].includes(value));
  const options = parseOptions(process.argv.slice(2)); json = !!options.json;
  if(options.command!=='help')requestedSession=options.session;
  if (options.command === 'help') process.stdout.write(help);
  else if (options.command === 'acp') {
    const { runAcp } = await import('./acp.js');
    await runAcp(options, controller.signal);
    process.exitCode = stopRequested;
  } else {
    const timer=options.timeoutSeconds && setTimeout(()=>stop(124),options.timeoutSeconds*1000);
    try { process.exitCode = await run(options); }
    finally { if(timer)clearTimeout(timer); }
  }
} catch (error: any) {
  const locked=error.code==='ELOCKED';
  const message = stopRequested===124?'CLI 超时':locked ? '会话锁仍在使用，可通过 --lock-wait 35 等待释放后恢复' : error.message || String(error);
  emit('error', { message, exit_code: stopRequested || 2, ...(locked?{error_code:'session_locked',session_id:requestedSession,retry_after_ms:1000}:{}) }); console.error(message);
  process.exitCode = stopRequested || 2;
}
