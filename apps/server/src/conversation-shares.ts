import { BadRequestException, Body, ConflictException, Controller, Delete, Get, GoneException, Inject, Injectable, NotFoundException, Param, Post, Req, Res } from '@nestjs/common';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { FastifyReply } from 'fastify';
import { z } from 'zod';
import { Public, type Request } from './auth.js';
import { Database } from './database.js';
import { Config } from './config.js';
import { TasksService } from './tasks.js';
import { ModelsService } from './models.js';
import { shareOrigin } from './share-origin.js';
import { requireContextIdle } from './agent-context-state.js';
import { conversationSnapshot } from './conversation-tree.js';
import { appendConversationView } from './conversation-presentation.js';
import { modelSecrets } from './model-headers.js';
import { diagnostic } from './agent-observation.js';

const digest = (token: string) => createHash('sha256').update(token).digest('hex');
const fields = 'id,created,expires,revoked';
type SharedMessage = { role: 'user' | 'assistant'; content: string };
function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) throw new BadRequestException('分享参数无效');
  return result.data;
}

@Injectable()
export class ConversationShares {
  constructor(@Inject(Database) private db: Database, @Inject(Config) private config: Config,
    @Inject(TasksService) private tasks: TasksService, @Inject(ModelsService) private models: ModelsService) {}

  async list(owner: string, id: string) {
    await this.tasks.get(owner, id, true);
    const origin = shareOrigin();
    const rows = await this.db.rows(`SELECT ${fields},token_encrypted FROM conversation_shares WHERE task_id=$1 AND owner_id=$2 ORDER BY created DESC`, [id,owner]);
    return { available: !!origin, reason: origin ? '' : '当前服务尚未启用公开分享，可以下载会话副本后发送给他人。',
      shares: rows.map(({token_encrypted,...row}) => ({...row,url: origin ? `${origin}/#/share/conversation/${this.config.decrypt(token_encrypted)}` : null})) };
  }

  async snapshot(owner: string, id: string) {
    await this.tasks.get(owner,id,true);
    const secrets = modelSecrets(await this.models.resolveTask(owner,id));
    const safe = (text: string) => diagnostic(text,secrets,Number.MAX_SAFE_INTEGER).text.replaceAll('\0','\\u0000').replace(/[\ud800-\udfff]/gu,'\uFFFD');
    return this.db.transaction(async tx => {
      await tx.query('SELECT id FROM users WHERE id=$1 FOR UPDATE',[owner]);
      await requireContextIdle(tx,id);
      const row = (await tx.query('SELECT * FROM tasks WHERE id=$1 AND owner_id=$2 FOR UPDATE',[id,owner])).rows[0];
      if (!row) throw new NotFoundException('会话不存在');
      if (['queued','running','waiting'].includes(row.status)) throw new ConflictException('请等待本轮结束或先停止，再分享会话');
      const native = await conversationSnapshot(this.config.dataDir,row);
      let source: {role:string;content:unknown}[];
      if (native) {
        // Read the historical branch, not the compacted model context or full tree.
        source = native.manager.getBranch().flatMap(entry => entry.type === 'message'
          && (entry.message.role==='user' || entry.message.role==='assistant') && !(entry.message as any).zelosContinuation ? [{role:entry.message.role,content:entry.message.content}] : []);
      } else {
        const messages = (await tx.query('SELECT id,role,content,created FROM messages WHERE task_id=$1 ORDER BY created,id',[id])).rows;
        if (row.conversation_view_id) {
          const view = (await tx.query('SELECT * FROM conversation_views WHERE id=$1 AND task_id=$2',[row.conversation_view_id,id])).rows[0];
          if (!view) throw new ConflictException('会话分支记录缺失，暂时无法分享');
          source = appendConversationView(view,messages,[]).messages;
        } else source = messages;
      }
      const messages: SharedMessage[] = source.flatMap(message => {
        if (message.role !== 'user' && message.role !== 'assistant') return [];
        const text = typeof message.content === 'string' ? message.content : Array.isArray(message.content)
          ? message.content.filter(part=>part.type==='text').map(part=>part.text).join('\n\n') : '';
        const content = safe(text);
        return content.trim() ? [{role:message.role,content}] : [];
      });
      if (!messages.length) throw new BadRequestException('这条会话还没有可分享的文字内容');
      return {title:safe(row.title),messages};
    });
  }

  async create(owner: string, id: string, days: number) {
    const origin = shareOrigin();
    if (!origin) throw new BadRequestException('当前服务尚未启用公开分享');
    const snapshot = await this.snapshot(owner,id), token = randomBytes(32).toString('base64url');
    // Deletion racing publication must not leave an orphaned public snapshot.
    const row = await this.db.one(`INSERT INTO conversation_shares(id,task_id,owner_id,token_hash,token_encrypted,snapshot,expires)
      SELECT $1,id,owner_id,$4,$5,$6,$7 FROM tasks WHERE id=$2 AND owner_id=$3 RETURNING ${fields}`,
      [randomUUID(),id,owner,digest(token),this.config.encrypt(token),JSON.stringify(snapshot),new Date(Date.now()+days*86400000)]);
    if (!row) throw new NotFoundException('会话不存在');
    return {...row,url:`${origin}/#/share/conversation/${token}`};
  }

  async revoke(owner: string, id: string) {
    const row = await this.db.one("UPDATE conversation_shares SET revoked=COALESCE(revoked,now()),snapshot='{}'::jsonb WHERE id=$1 AND owner_id=$2 RETURNING id",[id,owner]);
    if (!row) throw new NotFoundException('分享不存在');
    return {ok:true};
  }

  async resolve(token: string) {
    if (!/^[\w-]{43}$/.test(token)) throw new NotFoundException('分享不存在');
    const row = await this.db.one('SELECT snapshot,created,expires,revoked FROM conversation_shares WHERE token_hash=$1',[digest(token)]);
    if (!row) throw new NotFoundException('分享不存在');
    if (row.revoked || new Date(row.expires).getTime()<=Date.now()) throw new GoneException('分享已到期或已撤销');
    return {...row.snapshot,created:row.created,expires:row.expires};
  }
}

@Controller('api')
export class ConversationSharesController {
  constructor(@Inject(ConversationShares) private shares: ConversationShares) {}
  @Get('conversations/:id/shares') list(@Req() req: Request,@Param('id') id: string) { return this.shares.list(req.user.id,parse(z.uuid(),id)); }
  @Get('conversations/:id/share-preview') preview(@Req() req: Request,@Param('id') id: string,@Res({passthrough:true}) reply: FastifyReply) {
    reply.header('Cache-Control','no-store'); return this.shares.snapshot(req.user.id,parse(z.uuid(),id));
  }
  @Post('conversations/:id/shares') create(@Req() req: Request,@Param('id') id: string,@Body() body: unknown) {
    const input = parse(z.object({days:z.union([z.literal(1),z.literal(7),z.literal(30)]),publish:z.literal(true)}).strict(),body);
    return this.shares.create(req.user.id,parse(z.uuid(),id),input.days);
  }
  @Delete('conversation-shares/:id') revoke(@Req() req: Request,@Param('id') id: string) { return this.shares.revoke(req.user.id,parse(z.uuid(),id)); }
  @Public() @Get('shared-conversations/:token') shared(@Param('token') token: string,@Res({passthrough:true}) reply: FastifyReply) {
    reply.header('Cache-Control','no-store').header('Referrer-Policy','no-referrer').header('X-Robots-Tag','noindex, nofollow');
    return this.shares.resolve(token);
  }
}
