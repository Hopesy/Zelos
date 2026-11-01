import { storage } from './storage.js';
import { BadRequestException, ConflictException, Controller, Get, Post, Param, Query, Req, Res, Inject, Injectable } from '@nestjs/common';
import { randomUUID, createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, writeFile, rm, open, rename } from './guarded-fs.mjs';
import { join } from 'node:path';
import { SessionManager, type FileEntry } from '@earendil-works/pi-coding-agent';
import { z } from 'zod';
import { Database } from './database.js';
import { Config } from './config.js';
import { TasksService } from './tasks.js';
import { ModelsService } from './models.js';
import { ToolResults } from './tool-results.js';
import { workspacePath } from './workspace.js';
import { ensureDefaultWorkspace, requireActiveWorkspace } from './workspace-lifecycle.js';
import { requireContextIdle } from './agent-context-state.js';
import { conversationSnapshot, conversationTree } from './conversation-tree.js';
import { archiveRuntime, parseArchive, exportArchiveEntries } from './conversation-archive-native.js';
import { navigationPresentation } from './conversation-presentation.js';
import { modelSecrets } from './model-headers.js';
import { diagnostic } from './agent-observation.js';
import { contextHash } from './agent-context-native.js';
import { readSessionJsonl } from './session-jsonl.js';
import { resolveScene } from './task-scenes.js';
import { defaultThinkingLevel } from './agent-policy.js';

@Injectable()
export class ConversationArchive {
  constructor(@Inject(Database) private db: Database, @Inject(Config) private config: Config,
    @Inject(TasksService) private tasks: TasksService, @Inject(ModelsService) private models: ModelsService,
    @Inject(ToolResults) private results: ToolResults) {}

  async export(owner: string, id: string, format: 'jsonl' | 'html', theme: 'light' | 'dark') {
    const task = await this.tasks.get(owner, id), model = await this.models.resolve(task.owner_id);
    const snapshot = await this.db.transaction(async tx => {
      await tx.query('SELECT id FROM users WHERE id=$1 FOR UPDATE', [task.owner_id]);
      await requireContextIdle(tx, id);
      const row = (await tx.query('SELECT * FROM tasks WHERE id=$1 FOR UPDATE', [id])).rows[0];
      if (!row || ['queued', 'running', 'waiting'].includes(row.status)) throw new ConflictException('请等待本轮结束或先停止，再导出会话');
      const value = await conversationSnapshot(this.config.dataDir, row);
      if (!value) throw new BadRequestException('会话尚无原生记录，请先完成一次回复');
      conversationTree(value.manager, []); return { ...value, scene: row.scene_context };
    });
    const root = storage.session(this.config.dataDir, task);
    const directory = await mkdtemp(join(root, 'export-'));
    let runtime;
    try {
      // Copy first: SDK setup must never mutate the live transcript or discover
      // its resources. HTML intentionally includes all branches, as Pi does.
      const source = join(directory, 'session.jsonl');
      const entries = exportArchiveEntries([snapshot.manager.getHeader()!, ...snapshot.manager.getEntries()], modelSecrets(model), format === 'html');
      await writeFile(source, entries.map(entry => JSON.stringify(entry)).join('\n') + '\n', { mode: 0o600, flag: 'wx' });
      const manager = SessionManager.open(source, directory, directory);
      runtime = await archiveRuntime(directory, model, manager);
      const path = join(directory, `conversation.${format}`);
      if (format === 'html') await runtime.session.exportToHtml(path, { themeName: theme });
      else {
        runtime.session.exportToJsonl(path);
        const exported = (await readFile(path, 'utf8')).trimEnd().split('\n');
        // Retain the source cwd metadata, never a soon-to-be-deleted export temp.
        const header = { ...JSON.parse(exported[0]!), cwd: snapshot.manager.getCwd() };
        delete header.zelosScene;
        if (snapshot.scene) header.zelosScene = { id: snapshot.scene.id, ...(snapshot.scene.templateId ? { templateId: snapshot.scene.templateId } : {}) };
        exported[0] = JSON.stringify(header);
        await writeFile(path, exported.join('\n') + '\n');
      }
      return { bytes: await readFile(path), filename: (task.title.replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').slice(0, 100) || 'conversation') + '.' + format };
    } finally { await runtime?.dispose(); await rm(directory, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }); }
  }

  async importStream(owner:string,stream:AsyncIterable<Buffer>,value:{idempotencyKey:string;workspaceId?:string;title?:string}) {
    const root=storage.userPath(this.config.dataDir,owner,'runtime','imports');await mkdir(root,{recursive:true});
    const directory=await mkdtemp(join(root,'upload-')),path=join(directory,'source.jsonl');
    try{const file=await open(path,'wx',0o600);try{for await(const chunk of stream)await file.writeFile(chunk);await file.sync();}finally{await file.close();}
      const snapshot=await readSessionJsonl(path).catch(error=>{throw new BadRequestException(`无法导入会话：${error.message}`);});
      return await this.import(owner,{entries:snapshot.entries,hash:snapshot.version},value);
    }finally{await rm(directory,{recursive:true,force:true,maxRetries:3,retryDelay:100});}
  }
  async import(owner: string, bytes: Buffer | {entries:FileEntry[];hash:string}, value: { idempotencyKey: string; workspaceId?: string; title?: string }) {
    const entries = parseArchive(Buffer.isBuffer(bytes)?bytes:bytes.entries), hash = contextHash(JSON.stringify([Buffer.isBuffer(bytes)?contextHash(bytes):bytes.hash, value.workspaceId || null, value.title || null]));
    // Only a catalog identity crosses the archive boundary. Instructions and
    // required skill names are resolved by this installation, never imported.
    const selection = z.object({ id: z.string().max(80), templateId: z.string().max(80).optional() }).safeParse((entries[0] as any).zelosScene);
    let scene = null;
    if (selection.success) { try { scene = resolveScene(selection.data); } catch { /* Removed scenes cannot prevent reading old history. */ } }
    const model = await this.models.resolve(owner), secrets = modelSecrets(model), id = randomUUID();
    const directory = storage.session(this.config.dataDir, {id,owner_id:owner,workspace_id:value.workspaceId}), uploads: string[] = [];
    let committed = false, runtime: Awaited<ReturnType<typeof archiveRuntime>> | undefined;
    try {
      const result = await this.db.transaction(async tx => {
        await tx.query('SELECT id FROM users WHERE id=$1 FOR UPDATE', [owner]);
        const duplicate = (await tx.query("SELECT t.id,e.data FROM tasks t LEFT JOIN events e ON e.task_id=t.id AND e.type='conversation_import' WHERE t.owner_id=$1 AND t.idempotency_key=$2", [owner, value.idempotencyKey])).rows[0];
        if (duplicate) {
          if (duplicate.data?.hash !== hash) throw new ConflictException('这个导入标识已用于其他文件或操作，请重新选择文件');
          return { id: duplicate.id, duplicate: true };
        }
        const workspaceId = value.workspaceId || (await ensureDefaultWorkspace(tx, owner)).id;
        await requireActiveWorkspace(tx, owner, workspaceId);
        await mkdir(directory, { recursive: true });
        // The native import copy owns its cwd and identity. No path, authorization,
        // extension config or execution receipt from the file grants host access.
        const header = entries[0] as any; header.id = randomUUID(); header.cwd = directory; delete header.parentSession;
        const source = join(directory, 'import.jsonl');
        await writeFile(source, entries.map(entry => JSON.stringify(entry)).join('\n') + '\n', { flag: 'wx', mode: 0o600 });
        runtime = await archiveRuntime(directory, model);
        await runtime.importFromJsonl(source, directory);
        const manager = runtime.session.sessionManager;
        conversationTree(manager, secrets);
        // Move only our private upload copy; the user's original stays untouched.
        const sessionPath = join(directory, 'session.jsonl'); await rename(source, sessionPath);
        const final = SessionManager.open(sessionPath, directory, directory);
        const titleEntry = final.getEntries().filter(entry => entry.type === 'session_info').at(-1);
        const visibleText = (entry: any) => typeof entry.message?.content === 'string' ? entry.message.content : (entry.message?.content || []).filter((part: any) => part.type === 'text').map((part: any) => part.text).join('\n');
        const first = final.getBranch().find(entry => entry.type === 'message' && entry.message.role === 'user');
        const sqlText = (text: string) => text.replaceAll('\0', '\\u0000').replace(/[\ud800-\udfff]/gu, '\uFFFD');
        const prompt = sqlText(diagnostic(first ? visibleText(first) : '已导入会话', secrets, 32000).text);
        const title = sqlText(diagnostic(value.title || titleEntry?.name || prompt || '导入的会话', secrets, 200).text);
        await tx.query("INSERT INTO tasks(id,owner_id,workspace_id,title,prompt,status,session_path,source,permission_mode,model,thinking_level,idempotency_key,scene_context) VALUES($1,$2,$3,$4,$5,'completed',$6,'import','default',$7,$8,$9,$10)",
          [id, owner, workspaceId, title, prompt, sessionPath, model.model || null, model.options?.thinkingLevel || defaultThinkingLevel, value.idempotencyKey, scene ? JSON.stringify(scene) : null]);
        const rows: any[] = [], events: any[] = [];
        const event = async (type: string, data: any, created?: string) => {
          const record = (await tx.query('INSERT INTO events(task_id,type,data,created) VALUES($1,$2,$3,COALESCE($4::timestamptz,now())) RETURNING id,type,data,created', [id, type, JSON.stringify(data), created || null])).rows[0];
          events.push(record);
        };
        const runByEntry = new Map<string, string>(),messageByEntry=new Map<string,string>();
        for (const entry of final.getEntries()) {
          let runId = (entry.parentId && runByEntry.get(entry.parentId)) || `import-${id}`;
          if (entry.type === 'message' && entry.message.role === 'user') runId = `import-${entry.id}`;
          runByEntry.set(entry.id, runId);
          if (entry.type !== 'message'&&!(entry.type==='custom_message'&&entry.display)) continue;
          const message:any = entry.type==='message'?entry.message:{role:'custom',content:(entry as any).content,display:true};
          if (message.role === 'user' || message.role === 'assistant'||message.role==='custom'&&message.display===true) {
            const messageId = randomUUID(), content = diagnostic(visibleText({message}), secrets, Number.MAX_SAFE_INTEGER).text.replaceAll('\0', '\\u0000').replace(/[\ud800-\udfff]/gu, '\uFFFD');
            const row = { id: messageId, role: message.role, content, created: entry.timestamp }; rows.push(row);
            if(message.role!=='custom')await tx.query('INSERT INTO messages(id,task_id,role,content,created) VALUES($1,$2,$3,$4,$5)', [messageId, id, row.role, content, row.created]);
            await event('message_link', { messageId, entryId: entry.id, role: message.role, runId }, entry.timestamp);
            messageByEntry.set(entry.id,messageId);
            if (Array.isArray(message.content)) {
              const files: any[] = [],blocks:any[]=[];
              for (const [index,part] of message.content.entries()) if (part.type === 'image') {
                const ext = ({ 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif' } as Record<string, string>)[part.mimeType];
                if (!ext) continue;
                const fileId = randomUUID(), data = Buffer.from(part.data, 'base64');
                const path = await workspacePath(this.config.dataDir, `uploads/${owner}/${fileId}`); await mkdir(join(path, '..'), { recursive: true });
                await writeFile(path, data, { flag: 'wx', mode: 0o600 }); uploads.push(path);
                const file = { id: fileId, task_id: id, name: `image-${files.length + 1}.${ext}`, size: data.length, mime: part.mimeType, kind: 'upload' };
                await tx.query('INSERT INTO files(id,owner_id,task_id,name,path,size,mime,kind,content_hash) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)', [fileId, owner, id, file.name, path, data.length, file.mime, file.kind, createHash('sha256').update(data).digest('hex')]); files.push(file);
                blocks.push({index,type:'image',fileId,mimeType:part.mimeType});
              }
              if (files.length&&message.role==='user') await event('message_attachments', { messageId, files, fileIds:files.map(file=>file.id) }, entry.timestamp);
              if(blocks.length&&message.role!=='user')await event('message_presentation',{id:messageId,runId,version:1,blocks},entry.timestamp);
            }
          } else if (message.role === 'toolResult') {
            let parent = entry.parentId && final.getEntry(entry.parentId);
            while (parent) {
              if (parent.type === 'message' && parent.message.role === 'assistant' && parent.message.content.some(part => part.type === 'toolCall' && part.id === message.toolCallId)) { runId = runByEntry.get(parent.id)!; break; }
              parent = parent.parentId && final.getEntry(parent.parentId);
            }
            const callId=parent&&messageByEntry.has(parent.id)?`${messageByEntry.get(parent.id)}:${message.toolCallId}`:message.toolCallId;
            const result = await this.results.save(id, runId, callId, message.toolName, message, secrets, tx);
            await event('tool_end', { id: callId,providerCallId:message.toolCallId, name: message.toolName, runId, error: message.isError, result, output: diagnostic(message.content, secrets) }, entry.timestamp);
          }
        }
        await event('conversation_import', { hash, format: 'pi-jsonl', entries: final.getEntries().length });
        const viewId = randomUUID(), view = navigationPresentation(id, final, rows, events, '', secrets);
        await tx.query('INSERT INTO conversation_views(id,task_id,anchor_id,cutoff,messages,events,draft) VALUES($1,$2,$3,$4,$5,$6,NULL)', [viewId, id, final.getLeafId() || '', view.cutoff, JSON.stringify(view.messages), JSON.stringify(view.events)]);
        await tx.query('UPDATE tasks SET conversation_view_id=$2 WHERE id=$1', [id, viewId]);
        const handle = await open(sessionPath, 'r+'); try { await handle.sync(); } finally { await handle.close(); }
        return { id, duplicate: false };
      });
      committed = !result.duplicate;
      return { task: await this.tasks.get(owner, result.id), duplicate: result.duplicate };
    } catch (error) {
      // A lost commit acknowledgement must never remove files belonging to an
      // already committed import. If the DB is unreachable, leave them for retry.
      try { committed ||= !!await this.db.one('SELECT id FROM tasks WHERE id=$1 AND owner_id=$2', [id, owner]); }
      catch { committed = true; }
      throw error;
    } finally {
      await runtime?.dispose();
      if (!committed) {
        for (const path of uploads) await rm(path, { force: true });
        await rm(directory, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
      }
    }
  }
}

@Controller('api/conversations')
export class ConversationArchiveController {
  constructor(@Inject(ConversationArchive) private archive: ConversationArchive) {}
  @Get(':id/export') async export(@Req() req: any, @Param('id') id: string, @Query() query: unknown, @Res() reply: any) {
    const parsed = z.object({ format: z.enum(['jsonl', 'html']), theme: z.enum(['light', 'dark']).default('light') }).strict().safeParse(query);
    if (!z.uuid().safeParse(id).success || !parsed.success) throw new BadRequestException('导出格式无效');
    const value = await this.archive.export(req.user.id, id, parsed.data.format, parsed.data.theme);
    return reply.header('Content-Type', parsed.data.format === 'html' ? 'text/html; charset=utf-8' : 'application/x-ndjson; charset=utf-8')
      .header('Cache-Control', 'no-store').header('Content-Disposition', `attachment; filename="conversation.${parsed.data.format}"; filename*=UTF-8''${encodeURIComponent(value.filename)}`).send(value.bytes);
  }
  @Post('import') async import(@Req() req: any, @Query() query: unknown) {
    const parsed = z.object({ idempotencyKey: z.uuid(), workspaceId: z.uuid().optional(), title: z.string().trim().min(1).max(200).optional() }).strict().safeParse(query);
    if (!parsed.success) throw new BadRequestException('导入请求无效');
    const file = await req.file({ limits: { fileSize: Infinity, files: 1, fields: 0 } });
    if (!file) throw new BadRequestException('请选择已导出的 JSONL 会话文件');
    return this.archive.importStream(req.user.id, file.file, parsed.data);
  }
}
