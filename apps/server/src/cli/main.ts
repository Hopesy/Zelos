import { mkdir, readFile, writeFile, rename, realpath, stat } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { Console } from 'node:console';
import lockfile from 'proper-lockfile';
import { parseOptions, help, configSchema, sessionSchema, type Options, type CliSession } from './options.js';
import type { INestApplicationContext } from '@nestjs/common';
import { loadSharedEnvironment, readDesktopConfiguration } from './configuration.js';
import { cliUsage } from './usage.js';
import { storage, atomicFile } from '../storage.js';
import { nativeConfiguration } from './native-configuration.js';
import { createObservationContract,bindObservationContract } from '../agent-observation-node.js';
import {contentDigest} from '../content-digest.js';

// Reserve stdout for the CLI protocol, including diagnostics from dependencies.
globalThis.console = new Console({ stdout: process.stderr, stderr: process.stderr });
let json = false, sequence = 0, brokenPipe = false, stopRequested = 0;
let cancel: (() => Promise<void>) | undefined;
const emit = (type: string, data: object) => {
  if (json && !brokenPipe) process.stdout.write(JSON.stringify({ version: 1, type, seq: ++sequence, ...data }) + '\n');
};
function stop(code: number) { stopRequested ||= code; if (!cancel) process.stdin.destroy(); void cancel?.().catch(error => console.error(error.message)); }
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
async function saveSession(path: string, session: CliSession) {
  const temporary = path + '.tmp';
  await writeFile(temporary, JSON.stringify(session, null, 2) + '\n', { mode: 0o600 });
  await rename(temporary, path);
}
async function run(options: Options): Promise<number> {
  const prompt = options.command === 'status' ? '' : await input(options);
  const observation=options['observation-schema']?createObservationContract(JSON.parse(await readFile(resolve(options['observation-schema']),'utf8'))):undefined;
  if (stopRequested) throw Error('CLI 已中断');
  if (options.command === 'exec' && !prompt.trim()) throw Error('提示词为空');
  const sharedRuntime = loadSharedEnvironment();
  const home = resolve(options.home || process.env.ZELOS_CLI_HOME || (storage.unified(sharedRuntime.home) ? sharedRuntime.home : join(sharedRuntime.home,'cli')));
  for(const candidate of new Set([home,sharedRuntime.home]))if(await stat(join(candidate,'state','migration-active.json')).catch(()=>null))throw Error('数据迁移尚在执行，请等待完成后启动 CLI');
  if (!storage.unified(home) && !await stat(join(home,'sessions')).catch(()=>null) && !await stat(join(home,'cli')).catch(()=>null))
    await atomicFile(join(home,'state','layout.json'), {version:storage.VERSION,scope:'local',createdAt:new Date().toISOString()});
  const unified = storage.unified(home), id = options.session || randomUUID();
  const cwd = options.session ? undefined : await realpath(resolve(options.cwd || process.cwd()));
  const projectHash = cwd && storage.projectKey(cwd);
  const workspaceId = projectHash ? `${projectHash.slice(0,8)}-${projectHash.slice(8,12)}-4${projectHash.slice(13,16)}-8${projectHash.slice(17,20)}-${projectHash.slice(20)}` : undefined;
  const index = join(home,'state','cli-sessions',id+'.json');
  const location = options.session && unified ? JSON.parse(await readFile(index,'utf8')) : undefined;
  const directory = unified ? location ? resolve(home,location.directory) : join(home,'projects',workspaceId!,'sessions',id) : join(home,'sessions',id);
  if (!storage.inside(home,directory)) throw Error('CLI 会话索引路径无效');
  const metadata = join(directory, 'session.json');
  if (options.session) await stat(metadata);
  else await mkdir(directory, { recursive: true, mode: 0o700 });
  // Each CLI session owns its transpiler cache. Separate installations and
  // business processes may run under different ACLs in the Windows temp tree.
  process.env.JITI_FS_CACHE ??= join(directory, 'cache', 'jiti');
  const unlock = await lockfile.lock(directory, { retries: 0, stale: 30000 });
  let app: INestApplicationContext | undefined;
  try {
    const session: CliSession = options.session ? sessionSchema.parse(JSON.parse(await readFile(metadata, 'utf8'))) : {
      version: 1, id, ownerId: randomUUID(), deviceId: randomUUID(), workspaceId: workspaceId || randomUUID(),
      cwd: cwd!, skills: [], userResources: !options['no-user-resources'], cursor: 0, created: new Date().toISOString(),
    };
    if (session.id !== id) throw Error('会话目录与记录 ID 不一致');
    if (options.cwd && await realpath(resolve(options.cwd)) !== session.cwd) throw Error('恢复时请使用该会话原工作目录');
    if (options.command!=='status' && !(await stat(session.cwd)).isDirectory()) throw Error('工作目录无效');
    if (options.skill) session.skills = await Promise.all(options.skill.map(path => realpath(resolve(path))));
    if (options['no-user-resources']) session.userResources = false;
    const resourceRoots = await Promise.all((options.command==='status'?[]:session.skills).map(async path => {
      const info = await stat(path); if (!info.isDirectory() && basename(path) !== 'SKILL.md') throw Error('--skill 请选择目录或 SKILL.md');
      return info.isDirectory() ? path : dirname(path);
    }));
    const configPath = options.config ? resolve(options.config) : session.config;
    let profile: ReturnType<typeof configSchema.parse>['profiles'][string] | undefined;
    if (options.profile && !configPath) throw Error('--profile 请同时指定 --config；默认沿用 Zelos 桌面共享配置');
    if (configPath && options.command!=='status') {
      const binding=await nativeConfiguration(options.config || (session.nativeConfiguration?undefined:configPath),
        options.profile || (session.nativeConfiguration?undefined:session.profile),session.nativeConfiguration);
      if(binding){
        session.nativeConfiguration=binding;profile=binding.value;
        session.config=binding.source;session.profile=binding.profile;
      }
    }
    let profileKey: string | undefined;
    const nativeCredentials=profile?.credentials==='native'&&options.command!=='status'?await readDesktopConfiguration(sharedRuntime):undefined;
    if (profile && options.command !== 'status') {
      if(profile.credentials==='native'&&(!nativeCredentials||nativeCredentials.model.provider!==profile.provider||nativeCredentials.model.baseUrl.replace(/\/$/,'')!==profile.baseUrl.replace(/\/$/,'')))
        throw Error('原生模型连接已变化，请重新应用配置或填写当前服务的凭据');
      profileKey = nativeCredentials?.model.apiKey || (profile.apiKeyFile
        ? (await readFile(resolve(dirname(configPath!), profile.apiKeyFile), 'utf8')).trim()
        : process.env[profile.apiKeyEnv!]);
      if (!profileKey) throw Error(profile.apiKeyEnv ? `请设置环境变量 ${profile.apiKeyEnv}` : '模型凭证文件为空');
    }
    const shared = options.command !== 'status' && !profile && !sharedRuntime.modelOverride ? await readDesktopConfiguration(sharedRuntime) : undefined;
    if (options.command !== 'status' && !profile && !shared && !(process.env.AGENT_MODEL && process.env.AGENT_API_KEY))
      throw Error('运行目录已初始化。请使用 zelos configure --provider <协议> --base-url <地址> --model <模型> --api-key-stdin 配置模型，或使用 --config / 共享 .env');
    if (options.model) session.modelOverride = options.model;
    if (options['child-model']) session.childModelOverride = options['child-model'];
    if (options.maxOutputTokens !== undefined) session.maxOutputTokensOverride = options.maxOutputTokens;
    if(options.command!=='status')await saveSession(metadata, session);
    if (unified && options.command!=='status') {
      await atomicFile(index, {...location,version:2,directory:directory.slice(home.length+1),schema:'cli_'+id.replaceAll('-','')});
      await atomicFile(join(home,'projects',session.workspaceId,'project.json'),{version:1,id:session.workspaceId,path:session.cwd,name:basename(session.cwd),source:'local'});
    }
    // One local engine, with a schema lease for each CLI session. Recovery and
    // queue scans stay within that session while physical storage is shared.
    Object.assign(process.env, { DATA_DIR: unified ? home : join(directory, 'data'), DATABASE_URL: '', NODE_ENV: 'cli', PI_OFFLINE: '1',
      ZELOS_LOCAL_SCHEMA: unified ? 'cli_'+id.replaceAll('-','') : '' });
    delete process.env.ENCRYPTION_KEY;
    const [{ createCliRuntime }, { Database }, { TasksService }, { DeviceExecution }, { LocalExecutor }, { ModelsService }, { FilesService }, { defaultModelOptions }] = await Promise.all([
      import('./runtime.js'), import('../database.js'), import('../tasks.js'), import('../device-execution.js'), import('../executor/local.js'), import('../models.js'), import('../files.js'), import('../agent-policy.js'),
    ]);
    app = await createCliRuntime();
    const db = app.get(Database), tasks = app.get(TasksService), devices = app.get(DeviceExecution), models = app.get(ModelsService);
    const { TaskReceipts } = await import('../task-receipts.js'), receipts = app.get(TaskReceipts);
    const lastOutput = async (task: any) => {
      const frame = await db.one("SELECT data FROM events WHERE task_id=$1 AND type='message_frame' AND data->>'role'='assistant' AND data->>'final'='true' AND data->>'runId'=$2 ORDER BY id DESC LIMIT 1", [task.id, task.agent_state?.runId || '']);
      return frame ? (frame.data.blocks || []).filter((block: any) => block.type === 'text').map((block: any) => block.text || '').join('\n') : task.output || '';
    };
    const pendingReceipts = async () => {
      const items: any[] = []; let offset: number | null = 0;
      if (!session.taskId) return items;
      while (offset !== null) { const page = await receipts.list(session.ownerId, session.taskId, offset); items.push(...page.items.filter(item => item.status === 'started')); offset = page.nextOffset; }
      return items;
    };
    if (options.command === 'status') {
      if (!session.taskId) throw Error('该会话尚未创建任务');
      const task = await tasks.get(session.ownerId, session.taskId);
      const data = { session_id: id, task_id: task.id, cwd: session.cwd, workspace_available: await stat(session.cwd).then(info=>info.isDirectory(),()=>false), status: task.status, output: await lastOutput(task), error: task.error,
        question: task.agent_state?.question || null, pending_receipts: await pendingReceipts(), subtasks: await tasks.subtasks(session.ownerId, task.id), usage: await cliUsage(db, session.ownerId, task.id) };
      if (json) emit('session.status', data); else process.stdout.write(JSON.stringify(data, null, 2) + '\n');
      return 0;
    }
    await db.query('INSERT INTO users(id,email,name,password_hash) VALUES($1,$2,$3,$4) ON CONFLICT(id) DO NOTHING', [session.ownerId, id + '@cli.local', 'Local CLI', '!local-cli']);
    // Validate the effective native selection before registering workspace resources.
    const previous = await models.resolve(session.ownerId), changedProfile = !!options.config || !!options.profile;
    const settings = await db.one('SELECT settings FROM users WHERE id=$1', [session.ownerId]);
    const childModel = options['child-model'] || session.childModelOverride || (shared ? shared.subtaskModel?.model : (options.session && !changedProfile ? settings?.settings?.subtaskModel?.model : undefined) || profile?.childModel);
    if (!options.session || shared || profile || options.model || childModel || session.maxOutputTokensOverride !== undefined) {
      const model = options.model || session.modelOverride || (shared ? shared.model.model : (options.session && !changedProfile ? previous.model : undefined) || profile?.model || previous.model);
      const config = { ...previous, ...shared?.model, ...nativeCredentials?.model, model, ...(profile ? { provider: profile.provider, baseUrl: profile.baseUrl, apiKey: profileKey!, headers: profile.headers || nativeCredentials?.model.headers || {}, options: { ...defaultModelOptions, ...previous.options, ...profile.options, vision: profile.vision ?? profile.options?.vision ?? previous.options?.vision ?? true } } : {}),
        modelIds: [...new Set([...(shared?.model.modelIds || profile?.modelIds || previous.modelIds || []), model, ...(childModel ? [childModel] : [])])],
      };
      if (session.maxOutputTokensOverride !== undefined)
        config.options = { ...defaultModelOptions, ...config.options, outputLimit: 'custom', maxOutputTokens: session.maxOutputTokensOverride };
      if (!config.model || !config.apiKey) throw Error('请使用 zelos configure 配置模型与凭证，或填写共享 .env');
      await models.save(session.ownerId, config,{restoringNativeSession:!!session.taskId&&!!session.nativeConfiguration&&!options.model&&!options.thinking,thinkingLevel:options.thinking});
    }
    if (childModel) await db.query("UPDATE users SET settings=settings||$2::jsonb WHERE id=$1", [session.ownerId, JSON.stringify({ subtaskModel: { provider: 'zelos', model: childModel } })]);
    else if (shared) await db.query("UPDATE users SET settings=settings-'subtaskModel' WHERE id=$1", [session.ownerId]);
    if (!await db.one('SELECT id FROM execution_devices WHERE id=$1', [session.deviceId])) {
      const registered = await devices.register(session.ownerId, { name: 'Zelos CLI', platform: process.platform }); session.deviceId = registered.id;
      await saveSession(metadata, session);
    }
    if (!await db.one('SELECT id FROM workspace_catalog WHERE id=$1', [session.workspaceId]))
      await devices.bind(session.ownerId, session.deviceId, { id: session.workspaceId, name: basename(session.cwd) || 'CLI' });
    // Preserve old session paths on resume. New sessions in the same granted
    // directory share immutable resource storage, while DBs and task receipts
    // retain their independent identities.
    const legacyExecutor = join(directory, 'executor');
    const executorDirectory = options.session && await stat(legacyExecutor).then(() => true, () => false)
      ? legacyExecutor : unified ? location?.executorDirectory ? resolve(home,location.executorDirectory) : storage.localPath(home,'executor','cli-'+session.workspaceId) : join(home, 'executors', createHash('sha256').update(process.platform === 'win32' ? session.cwd.toLowerCase() : session.cwd).digest('hex'));
    if(!storage.inside(home,executorDirectory))throw Error('CLI 执行器索引路径无效');
    const executor = new LocalExecutor(executorDirectory, [
      { id: session.workspaceId, root: session.cwd, name: 'CLI' },
      ...resourceRoots.map((root, index) => ({ id: 'cli-resource-' + index, root, name: 'Skill resource' })),
    ], async (call, _grant, signal) => !signal.aborted && call.authorized === true, {
      userHome: session.userResources ? sharedRuntime.home : undefined,
      // CLI schemas have per-session synthetic users, while one local home is
      // the storage principal for their shared executor and resource directories.
      storage:{home,ownerId:'cli-'+createHash('sha256').update(process.platform==='win32'?home.toLowerCase():home).digest('hex')},
      executionOwnerId:session.ownerId,
      explicitSkills: session.skills,
    });
    await devices.attachEmbedded(session.ownerId, session.deviceId, executor);
    if (session.skills.length) {
      const snapshot = await executor.execute({ version: 2, id: randomUUID(), taskId: randomUUID(), runId: randomUUID(), workspaceId: session.workspaceId, tool: 'workspace_resources', args: {}, deadline: Date.now() + 30000 });
      if (snapshot.error) throw Error(snapshot.error.message);
      const { compileWorkspaceResources } = await import('../workspace-resources.js');
      compileWorkspaceResources(snapshot.result, 'desktop');
      for (const root of resourceRoots) {
        const canonical = process.platform === 'win32' ? resolve(root).toLowerCase() : resolve(root);
        const prefix = '$PROJECT_RESOURCES/' + createHash('sha256').update(canonical).digest('hex').slice(0, 16) + '/' + basename(root) + '/';
        if (!snapshot.result.skills?.some((skill: any) => skill.path.startsWith(prefix)))
          throw Error(`指定 Skill 加载失败：${root}。${snapshot.result.diagnostics.map((item: any) => item.message).join('；')}`);
      }
    }
    const fileIds: string[] = [];
    for (const path of options.image || []) {
      const absolute = resolve(path), info = await stat(absolute);
      if (info.size > 20 * 1024 * 1024) throw Error('图片超过 20 MiB');
      const bytes = await readFile(absolute);
      const { imageSize } = await import('image-size'); imageSize(bytes);
      fileIds.push((await app.get(FilesService).put(session.ownerId, basename(path), bytes)).id);
    }
    if (session.taskId) {
      if(observation)await bindObservationContract(db,await tasks.get(session.ownerId,session.taskId),observation);
      if (shared) {
        // The session lock is held and the headless queue has not started yet.
        // Refresh the root selection before answers/cancelled runs are resumed,
        // just as followup does for a newly submitted prompt.
        const selected = session.modelOverride || shared.model.model;
        await db.transaction(async tx => {
          const changed = await tx.query("UPDATE tasks SET model=$3,model_provider='zelos',updated=now() WHERE id=$1 AND owner_id=$2 AND (model IS DISTINCT FROM $3 OR model_provider IS DISTINCT FROM 'zelos') RETURNING id", [session.taskId, session.ownerId, selected]);
          if (changed.rows.length) await tx.query("INSERT INTO events(task_id,type,data) VALUES($1,'model_selection',$2)", [session.taskId, JSON.stringify({ provider: 'zelos', model: selected, source: 'shared-configuration' })]);
        });
      }
      if (options['resolve-receipt']) await receipts.resolve(session.ownerId, session.taskId, { receiptId: options['resolve-receipt'], outcome: options.outcome as 'applied' | 'partially_applied' | 'not_applied', note: options.note!.trim(), idempotencyKey: randomUUID() });
      const task = await tasks.get(session.ownerId, session.taskId);
      if (options.answer !== undefined) {
        const question = task.agent_state?.question;
        if (!question?.id) throw Error('当前会话没有待答复的问题');
        await tasks.answer(session.ownerId, task.id, question.id, options.answer);
      } else if (prompt.trim()) await tasks.followup(session.ownerId, task.id, prompt, fileIds, options.permission, options.model || session.modelOverride || shared?.model.model, options.thinking);
      else if (['failed', 'cancelled', 'interrupted', 'blocked'].includes(task.status) && !task.agent_state?.question)
        await tasks.resume(session.ownerId, task.id, randomUUID(), options.permission);
    } else {
      const task = await tasks.create(session.ownerId, { prompt, workspaceId: session.workspaceId, permissionMode: options.permission || 'default', model: options.model, thinkingLevel: options.thinking, fileIds },false,false,undefined,unified?id:undefined);
      if(observation)await bindObservationContract(db,task,observation);
      session.taskId = task.id;
    }
    await saveSession(metadata, session);
    const taskId = session.taskId!;
    if(session.nativeConfiguration){
      const binding=session.nativeConfiguration,task=await tasks.get(session.ownerId,taskId);
      const effective={model:task.model,thinkingLevel:task.thinking_level,
        childModel:session.childModelOverride||binding.value.childModel,
        maxOutputTokensOverride:session.maxOutputTokensOverride};
      emit('configuration',{configuration:{version:binding.version,profile:binding.profile,nativeDigest:binding.digest,
        digest:contentDigest({nativeDigest:binding.digest,...effective}),...effective}});
    }
    emit('session.started', { session_id: id, task_id: taskId, cwd: session.cwd, resumed: !!options.session });
    if (!json) console.error(`Zelos 会话：${id}`);
    cancel = async () => { await tasks.cancel(session.ownerId, taskId); };
    const timer = options.timeoutSeconds ? setTimeout(() => stop(124), options.timeoutSeconds * 1000) : undefined;
    if (stopRequested) await cancel();
    tasks.startQueue();
    const drain = async () => {
      for (;;) {
        const events = await db.rows(`SELECT id,task_id,type,created,CASE WHEN type='tool_receipt' THEN data-'result' ELSE data END AS data FROM events
          WHERE id>$1 AND (task_id=$2 OR task_id IN (SELECT id FROM tasks WHERE parent_task_id=$2)) ORDER BY id LIMIT 500`, [session.cursor, taskId]);
        for (const event of events) { session.cursor = Number(event.id); emit('task.event', { session_id: id, task_id: event.task_id, event_id: event.id, event: event.type, data: event.data, timestamp: event.created }); }
        if (events.length < 500) break;
      }
    };
    try {
      for (;;) {
        await drain();
        const task = await tasks.get(session.ownerId, taskId), question = task.agent_state?.question;
        const terminal = !['queued', 'running'].includes(task.status) && !(task.status === 'waiting' && task.agent_state?.phase === 'coordinating' && !question);
        if (question || terminal) {
          if (question) await tasks.suspendInput(session.ownerId, taskId);
          await drain(); await saveSession(metadata, session);
          const code = stopRequested || (question || task.status === 'waiting' ? 3 : task.status === 'completed' ? 0 : 1);
          if (question) emit('input.required', { session_id: id, task_id: taskId, question });
          const output = await lastOutput(task);
          if (options['output-last-message']) await writeFile(resolve(options['output-last-message']), output, 'utf8');
          emit('result', { session_id: id, task_id: taskId, status: question ? 'waiting' : task.status, exit_code: code, output, error: task.error || null,
            ...(task.agent_state?.observationOptions?{request_options:task.agent_state.observationOptions}:{}),
            ...(task.agent_state?.responseIncomplete ? { error_code: 'model_output_truncated' } : task.agent_state?.observationFailure ? {error_code:task.agent_state.observationFailure.code}:{}), pending_receipts: await pendingReceipts(), usage: await cliUsage(db, session.ownerId, taskId) });
          if (!json && !brokenPipe) { if (output) process.stdout.write(output + '\n'); if (question) console.error(`等待输入：${question.title || JSON.stringify(question)}\n使用 zelos resume ${id} --answer "答复" 继续。`); if (task.error) console.error(task.error); }
          return code;
        }
        await delay(100);
      }
    } finally { clearTimeout(timer); cancel = undefined; }
  } finally { try { await app?.close(); } finally { await unlock(); } }
}

try {
  json = process.argv.includes('--json') || process.argv.some(value => ['jsonl', 'stream-json', '--output-format=jsonl', '--output-format=stream-json'].includes(value));
  const options = parseOptions(process.argv.slice(2)); json = !!options.json;
  if (options.command === 'help') process.stdout.write(help);
  else process.exitCode = await run(options);
} catch (error: any) {
  const message = error.code === 'ELOCKED' ? '该会话已有 CLI 进程运行，请等待结束后恢复' : error.message || String(error);
  emit('error', { message, exit_code: stopRequested || 2 }); console.error(message);
  process.exitCode = stopRequested || 2;
}
