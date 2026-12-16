import { mkdir, readFile, realpath, stat } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import lockfile from 'proper-lockfile';
import { configSchema, sessionSchema, type Options, type CliSession } from './options.js';
import type { INestApplicationContext } from '@nestjs/common';
import { loadSharedEnvironment, readDesktopConfiguration } from './configuration.js';
import { taskTreeUsage,turnUsage } from '../task-usage.js';
import { taskTreeSql } from '../task-tree.js';
import { ownQuestionSql } from '../task-questions.js';
import { storage, atomicFile } from '../storage.js';
import { cliStorageOwnerId } from '../storage-account-index.mjs';
import { nativeConfiguration } from './native-configuration.js';
import { createObservationContract,bindObservationContract } from '../agent-observation-node.js';

export type CliEvent = { task_id: string; root_task_id:string; parent_task_id:string|null; depth:number; event_id: number; event: string; data: any; timestamp: string };
export type PermissionQuestion = { id: string; kind: 'permission'; tool: string; callId: string; title: string; scope?: string };
export type TurnInput = { prompt: string; images?: { name: string; bytes: Uint8Array }[] };
type TurnHandler = {
  signal: AbortSignal;
  started?: (id: string, selection?: {model: string; thinking_level: string}) => void;
  event: (event: CliEvent) => void;
  permission?: (question: PermissionQuestion) => Promise<string>;
};

/** Owns a single local schema, executor and session lock until close. */
export async function openCliSession(options: Options, id = options.session || randomUUID(), signal?:AbortSignal) {
  const observation=options['observation-schema']?createObservationContract(JSON.parse(await readFile(resolve(options['observation-schema']),'utf8'))):undefined;
  const sharedRuntime = loadSharedEnvironment();
  const home = resolve(options.home || process.env.ZELOS_CLI_HOME || (storage.unified(sharedRuntime.home) ? sharedRuntime.home : join(sharedRuntime.home,'cli')));
  for(const candidate of new Set([home,sharedRuntime.home]))if(await stat(join(candidate,'state','migration-active.json')).catch(()=>null))throw Error('数据迁移尚在执行，请等待完成后启动 CLI');
  if (!storage.unified(home) && !await stat(join(home,'sessions')).catch(()=>null) && !await stat(join(home,'cli')).catch(()=>null))
    await atomicFile(join(home,'state','layout.json'), {version:storage.VERSION,scope:'local',createdAt:new Date().toISOString()});
  const unified = storage.unified(home);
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
  const deadline=Date.now()+options.lockWaitSeconds*1000;
  let unlock:()=>Promise<void>;
  for(;;) {
    signal?.throwIfAborted();
    try { unlock=await lockfile.lock(directory,{retries:0,stale:30000}); break; }
    catch(error:any) {
      const left=deadline-Date.now();
      if(error.code!=='ELOCKED'||left<=0)throw error;
      await delay(Math.min(500,left),undefined,{signal});
    }
  }
  const close = async () => { try { await app?.close(); } finally { await unlock(); } };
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
    if(!options.session)await atomicFile(metadata,session);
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
    const pendingReceipts = () => receipts.pendingTree(session.ownerId,session.taskId!);
    const pendingQuestions = async () => {
      const rows=await db.rows(`${taskTreeSql} SELECT t.id AS task_id,t.status,t.agent_state->'question' AS question
        FROM tasks t JOIN scope s ON s.id=t.id WHERE ${ownQuestionSql}
        AND NOT EXISTS(SELECT 1 FROM tasks r WHERE r.coordination_id=t.coordination_id AND r.subtask_spec->>'retryOf'=t.id)
        ORDER BY s.depth,t.created,t.subtask_index,t.id`,[session.ownerId,session.taskId]);
      return rows.map(row=>({...row.question,task_id:row.task_id,status:row.status}));
    };
    const status = async () => {
      if (!session.taskId) throw Error('该会话尚未创建任务');
      const task = await tasks.get(session.ownerId, session.taskId);
      const questions=await pendingQuestions();
      return { session_id: id, task_id: task.id, cwd: session.cwd, workspace_available: await stat(session.cwd).then(info=>info.isDirectory(),()=>false), status: questions.length?'waiting':task.status, output: await lastOutput(task), error: task.error,
        question: questions[0] || null, questions, pending_receipts: await pendingReceipts(), subtasks: await tasks.subtasks(session.ownerId, task.id), usage: await taskTreeUsage(db, session.ownerId, task.id) };
    };
    if (options.command !== 'status') {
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
        await atomicFile(metadata, session);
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
        storage:{home,ownerId:cliStorageOwnerId(home)},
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
    }
    const files = app.get(FilesService);
    const turn = async ({prompt, images}: TurnInput, handler: TurnHandler) => {
      const {signal} = handler;
      signal.throwIfAborted();
      const baseline=options.command!=='acp' && session.taskId ? await taskTreeUsage(db,session.ownerId,session.taskId) : undefined;
      const fileIds: string[] = [];
      const attach = async (name: string, bytes: Buffer) => {
        if (bytes.length > 20 * 1024 * 1024) throw Error('图片超过 20 MiB');
        const { imageSize } = await import('image-size');
        imageSize(bytes);
        fileIds.push((await files.put(session.ownerId, name, bytes)).id);
      };
      for (const path of options.image || []) {
        const absolute = resolve(path);
        if ((await stat(absolute)).size > 20 * 1024 * 1024) throw Error('图片超过 20 MiB');
        await attach(basename(path), await readFile(absolute));
      }
      for (const image of images || []) await attach(image.name, Buffer.from(image.bytes));
      signal.throwIfAborted();
      if (session.taskId) {
        if(observation)await bindObservationContract(db,await tasks.get(session.ownerId,session.taskId),observation);
        const questions=await pendingQuestions();
        const waiting=options['question-id'] ? questions.find(q=>q.id===options['question-id']) : questions[0];
        const answer = options.command === 'acp' && waiting && waiting.kind !== 'permission' ? prompt : options.answer;
        if(answer!==undefined) {
          if(fileIds.length)throw Error('答复问题时请仅发送文本');
          if(!waiting)throw Error('当前会话没有匹配的待答复问题');
          if(questions.length>1 && !options['question-id'] && options.command!=='acp')throw Error('有多个待答复问题，请用 --question-id 选择问题');
        } else if(prompt.trim() && questions.length)throw Error('请先使用 resume --answer 答复待处理问题');
        if (options.session && !prompt.trim() && (shared || options.model || options.thinking)) {
          // The session lock is held and the headless queue has not started yet.
          // Refresh the root selection before answers/cancelled runs are resumed,
          // just as followup does for a newly submitted prompt.
          const current=await tasks.get(session.ownerId,session.taskId);
          const selected = session.modelOverride || shared?.model.model || current.model;
          const thinking=options.thinking || current.thinking_level;
          await models.require(session.ownerId,selected,thinking,'zelos',session.taskId);
          await db.transaction(async tx => {
            const changed = await tx.query("UPDATE tasks SET model=$3,model_provider='zelos',thinking_level=$4,updated=now() WHERE id=$1 AND owner_id=$2 AND (model IS DISTINCT FROM $3 OR model_provider IS DISTINCT FROM 'zelos' OR thinking_level IS DISTINCT FROM $4) RETURNING id", [session.taskId, session.ownerId, selected,thinking]);
            if (changed.rows.length) await tx.query("INSERT INTO events(task_id,type,data) VALUES($1,'model_selection',$2)", [session.taskId, JSON.stringify({ provider: 'zelos', model: selected, thinkingLevel:thinking,source: options.model||options.thinking?'cli':'shared-configuration' })]);
          });
        }
        if (options['resolve-receipt']) {
          const receipt=(await pendingReceipts()).find(item=>item.eventId===options['resolve-receipt']);
          if(!receipt)throw Error('该会话没有匹配的待核对回执');
          await receipts.resolve(session.ownerId, receipt.task_id, { receiptId: receipt.eventId, outcome: options.outcome as 'applied' | 'partially_applied' | 'not_applied', note: options.note!.trim(), idempotencyKey: randomUUID() });
        }
        const task = await tasks.get(session.ownerId, session.taskId);
        if (answer !== undefined) {
          await tasks.answer(session.ownerId, waiting.task_id, waiting.id, answer);
        } else if (prompt.trim()) await tasks.followup(session.ownerId, task.id, prompt, fileIds, options.permission, options.model || session.modelOverride || shared?.model.model, options.thinking);
        else if (['failed', 'cancelled', 'interrupted', 'blocked'].includes(task.status) && !task.agent_state?.question)
          await tasks.resume(session.ownerId, task.id, randomUUID(), options.permission);
      } else {
        const task = await tasks.create(session.ownerId, { prompt, workspaceId: session.workspaceId, permissionMode: options.permission || 'default', model: options.model, thinkingLevel: options.thinking, fileIds },false,false,undefined,unified?id:undefined);
        if(observation)await bindObservationContract(db,task,observation);
        session.taskId = task.id;
      }
      await atomicFile(metadata, session);
      const taskId = session.taskId!;
      let cancellation: Promise<unknown> | undefined;
      const abort = () => { cancellation = tasks.cancel(session.ownerId, taskId).catch(error => console.error(error.message)); };
      if (signal.aborted) abort();
      else signal.addEventListener('abort', abort, {once:true});
      const drain = async () => {
        for (;;) {
          const events = await db.rows(`${taskTreeSql} SELECT e.id,e.task_id,s.parent_task_id,s.depth,e.type,e.created,
            CASE WHEN e.type='tool_receipt' THEN e.data-'result' ELSE e.data END AS data
            FROM events e JOIN scope s ON e.task_id=s.id WHERE e.id>$3 ORDER BY e.id LIMIT 500`, [session.ownerId,taskId,session.cursor]);
          for (const event of events) {
            session.cursor = Number(event.id);
            handler.event({ task_id: event.task_id, root_task_id:taskId, parent_task_id:event.parent_task_id, depth:Number(event.depth),
              event_id: event.id, event: event.type, data: event.data, timestamp: event.created });
          }
          if (events.length < 500) break;
        }
      };
      try {
        handler.started?.(taskId, session.nativeConfiguration ? await tasks.get(session.ownerId, taskId) : undefined);
        tasks.startQueue();
        for (;;) {
          await drain();
          const task = await tasks.get(session.ownerId, taskId);
          const questions=signal.aborted?[]:await pendingQuestions();
          const permission=questions.find(q=>q.kind==='permission');
          if (permission && handler.permission) {
            await drain();
            if (signal.aborted) continue;
            const answer = await handler.permission(permission);
            if (!signal.aborted) await tasks.answer(session.ownerId,permission.task_id,permission.id,answer);
            continue;
          }
          const live=questions.find(q=>q.status==='running' && ['permission','extension'].includes(q.kind));
          if(live && !signal.aborted) {
            await tasks.suspendInput(session.ownerId,live.task_id);
            continue;
          }
          const coordinating=task.status==='waiting' && task.agent_state?.phase==='coordinating';
          if(coordinating && task.agent_state.waitingDelegation && !questions.length && !signal.aborted &&
              await tasks.resumeWaitingDelegation(session.ownerId,taskId,task.agent_state.waitingDelegation))continue;
          const terminal = !['queued', 'running'].includes(task.status) && !coordinating;
          // Let in-flight tools and the parent's delegation receipt settle before
          // closing the runtime. Sequential siblings may still be queued.
          if (questions.length ? await tasks.pauseForInput() : terminal) {
            await drain(); await atomicFile(metadata, session);
            const usage=options.command==='acp'?undefined:await taskTreeUsage(db,session.ownerId,taskId);
            return {task, question:questions[0], questions, output: await lastOutput(task),usage,turn_usage:usage && turnUsage(usage,baseline)};
          }
          await delay(100);
        }
      } finally {
        signal.removeEventListener('abort', abort);
        await cancellation;
      }
    };
    return {session, status, turn, close, pendingReceipts};
  } catch (error) {
    await close();
    throw error;
  }
}
