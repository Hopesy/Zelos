import { BadRequestException, ConflictException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import type { McpOAuthState } from '@earendil-works/pi-mcp/oauth';
import { stepUpScope } from '@earendil-works/pi-mcp/oauth';
import type { Database } from './database.js';
import type { Config } from './config.js';
import type { McpConnection, McpOperation } from './mcp-schema.js';

type AuthOperation = Extract<McpOperation, { action: 'oauth' }>;
type Grant = { state?: McpOAuthState; redirectUrl: string; authorizationUrl?: string; challenge?: AuthOperation['challenge'] };
type Stored = { secret: string; revision: number; status: string; expires_at?: Date | string; state_hash?: string };
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const required = () => Object.assign(Error('MCP 服务需要登录，请在 MCP 设置中登录后继续'), { code: 'MCP_AUTH_REQUIRED' });

/** One owner-checked server owns one encrypted OAuth grant. Network work stays
 * outside DB transactions; revision checks reject stale writes. Refreshes are
 * serialized across all conversations so rotating refresh tokens are used once. */
export class McpOAuth {
  private queues = new Map<string, Promise<unknown>>();
  constructor(private db: Database, private config: Config,
    private request: (row: any, input: AuthOperation, signal?: AbortSignal) => Promise<any>) {}
  private serial<T>(id: string, fn: () => Promise<T>): Promise<T> {
    const value = (this.queues.get(id) || Promise.resolve()).catch(() => {}).then(fn);
    this.queues.set(id, value);
    void value.finally(() => { if (this.queues.get(id) === value) this.queues.delete(id); }).catch(() => {});
    return value;
  }
  supported(row: any) {
    const connection: McpConnection = JSON.parse(this.config.decrypt(row.connection));
    return connection.transport === 'http' && !Object.keys(connection.headers).some(key => key.toLowerCase() === 'authorization');
  }
  private read(id: string): Promise<Stored | undefined> { return this.db.one('SELECT * FROM mcp_oauth WHERE server_id=$1', [id]); }
  private grant(stored?: Stored): Grant { return stored ? JSON.parse(this.config.decrypt(stored.secret)) : { redirectUrl: '' }; }
  private async save(row: any, previous: Stored | undefined, value: Grant, status: string, stateHash: string | null = null, expires: Date | null = null) {
    const changed = await this.db.one(`INSERT INTO mcp_oauth(server_id,secret,status,state_hash,expires_at)
      SELECT id,$2,$3,$4,$5 FROM mcp_servers WHERE id=$1 AND connection=$7
      ON CONFLICT(server_id) DO UPDATE SET secret=$2,status=$3,state_hash=$4,expires_at=$5,revision=mcp_oauth.revision+1,updated=now()
      WHERE mcp_oauth.revision=$6 RETURNING *`,
    [row.id, this.config.encrypt(JSON.stringify(value)), status, stateHash, expires, previous?.revision || 0, row.connection]);
    if (!changed) throw new ConflictException('MCP 登录配置已变化，请重新登录');
    return changed as Stored;
  }
  async status(row: any) {
    const supported = this.supported(row), stored = supported ? await this.read(row.id) : undefined;
    const expired = stored?.expires_at && new Date(stored.expires_at).getTime() <= Date.now();
    const status = !stored ? 'signed_out' : expired && ['pending','finishing'].includes(stored.status) ? 'expired' : stored.status;
    const connection: McpConnection = JSON.parse(this.config.decrypt(row.connection));
    return { supported, status, ...(connection.transport === 'http' ? { clientRegistration: connection.oauth?.clientRegistration || 'dcr', clientMetadataUrl: connection.oauth?.clientMetadataUrl,
      callbackPath: '/api/mcp/oauth/callback' + (connection.oauth?.clientRegistration === 'cimd' ? '/' + row.id : '') } : {}),
      ...(status === 'pending' ? { authorizationUrl: this.grant(stored).authorizationUrl, expiresAt: stored!.expires_at } : {}) };
  }
  async start(row: any, redirectUrl: string, signal?: AbortSignal) {
    if (!this.supported(row)) throw new BadRequestException('此连接使用请求头认证，无需 OAuth 登录');
    const connection: McpConnection = JSON.parse(this.config.decrypt(row.connection));
    // A distinct callback identifies the server even when its AS omits `iss`.
    if (connection.transport === 'http' && connection.oauth?.clientRegistration === 'cimd') redirectUrl += '/' + row.id;
    return this.serial(row.id, async () => {
      signal?.throwIfAborted();
      const previous = await this.read(row.id), before = this.grant(previous);
      const state = before.redirectUrl === redirectUrl ? before.state : undefined;
      const result = await this.request(row, { action: 'oauth', phase: 'start', redirectUrl, state: state as any, challenge: before.challenge }, signal);
      const url = new URL(result.authorizationUrl);
      if ((url.protocol !== 'https:' && !(url.protocol === 'http:' && /^(localhost|127\.\d+\.\d+\.\d+|\[::1\])$/.test(url.hostname))) || url.username || url.password || !result.state?.oauthState)
        throw Error('服务返回了无效的登录地址');
      signal?.throwIfAborted();
      await this.save(row, previous, { state: result.state, redirectUrl, authorizationUrl: url.href, challenge: result.challenge || before.challenge }, 'pending', hash(result.state.oauthState), new Date(Date.now() + 10 * 60_000));
      return this.status(row);
    });
  }
  async complete(query: { state: string; code?: string; iss?: string; error?: string }, signal?: AbortSignal, callbackServer?: string) {
    const pending = await this.db.one('SELECT s.* FROM mcp_servers s JOIN mcp_oauth a ON a.server_id=s.id WHERE a.state_hash=$1', [hash(query.state)]);
    if (!pending) throw new BadRequestException('登录请求已失效，请返回 Zelos 重新登录');
    const connection: McpConnection = JSON.parse(this.config.decrypt(pending.connection));
    const expected = connection.transport === 'http' && connection.oauth?.clientRegistration === 'cimd' ? pending.id : undefined;
    if (callbackServer !== expected) throw new BadRequestException('授权回调与 MCP 服务不匹配');
    return this.serial(pending.id, async () => {
      let stored = await this.read(pending.id);
      if (!stored || stored.state_hash !== hash(query.state) || stored.status !== 'pending' || !stored.expires_at || new Date(stored.expires_at).getTime() <= Date.now())
        throw new BadRequestException('登录请求已失效，请返回 Zelos 重新登录');
      const value = this.grant(stored);
      // Consume state before exchanging a code. A replay, cancellation or a
      // process restart cannot execute the same exchange a second time.
      stored = await this.save(pending, stored, value, 'finishing', null, new Date(stored.expires_at));
      try {
        if (query.error || !query.code) throw new BadRequestException('登录已取消或未获授权');
        const result = await this.request(pending, { action: 'oauth', phase: 'finish', redirectUrl: value.redirectUrl, state: value.state as any, code: query.code, iss: query.iss, challenge: value.challenge }, signal);
        if (!result.authorized || !result.state?.tokens?.access_token) throw required();
        signal?.throwIfAborted();
        await this.save(pending, stored, { state: result.state, redirectUrl: value.redirectUrl }, 'verifying');
        return pending;
      } catch (error) {
        const state = value.state;
        if (state) { delete state.codeVerifier; delete state.oauthState; delete state.tokens; delete state.tokensExpireAt; }
        await this.save(pending, stored, { state, redirectUrl: value.redirectUrl }, 'required');
        throw error;
      }
    });
  }
  async token(row: any, signal?: AbortSignal, rejectedToken?: string) {
    if (!this.supported(row)) return undefined;
    return this.serial(row.id, async () => {
      signal?.throwIfAborted();
      const stored = await this.read(row.id);
      if (!stored) return undefined;
      const value = this.grant(stored), token = value.state?.tokens?.access_token;
      if (!['connected', 'verifying'].includes(stored.status) || !token) throw required();
      if (rejectedToken && rejectedToken !== token) return token;
      if (!rejectedToken && (!value.state?.tokensExpireAt || value.state.tokensExpireAt > Date.now() + 30000)) return token;
      const result = await this.request(row, { action: 'oauth', phase: 'refresh', redirectUrl: value.redirectUrl, state: value.state as any }, signal);
      signal?.throwIfAborted();
      const authorized = !result.required && result.state?.tokens?.access_token;
      await this.save(row, stored, { state: result.state, redirectUrl: value.redirectUrl }, authorized ? 'connected' : 'required');
      if (!authorized) throw required();
      return result.state.tokens.access_token as string;
    });
  }
  async requireLogin(row: any, challenge?: AuthOperation['challenge']) {
    if (!this.supported(row)) return;
    await this.serial(row.id, async () => {
      const stored = await this.read(row.id);
      if (stored && ['pending', 'finishing'].includes(stored.status)) return;
      const value = this.grant(stored);
      if (challenge) value.challenge = { ...challenge, scope: stepUpScope(value.state?.tokens?.scope, challenge.scope) };
      if (value.state) { delete value.state.tokens; delete value.state.tokensExpireAt; }
      await this.save(row, stored, value, 'required');
    });
  }
  clear(id: string) { return this.serial(id, () => this.db.query('DELETE FROM mcp_oauth WHERE server_id=$1', [id])); }
  verified(row: any) { return this.serial(row.id, async () => {
    const stored = await this.read(row.id);
    if (stored?.status === 'verifying') await this.save(row, stored, this.grant(stored), 'connected');
  }); }
  async recover() {
    // A committed token survives restart; a consumed authorization code cannot
    // be exchanged again. Pending browser authorizations remain usable.
    await this.db.query("UPDATE mcp_oauth SET status=CASE WHEN status='verifying' THEN 'connected' ELSE 'required' END,state_hash=NULL,expires_at=NULL,revision=revision+1 WHERE status IN ('finishing','verifying')");
  }
}
