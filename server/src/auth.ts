import {
  Inject,
  Injectable,
  UnauthorizedException,
  ForbiddenException,
  ConflictException,
  BadRequestException,
  ServiceUnavailableException,
  SetMetadata,
  type CanActivate,
  type ExecutionContext,
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import {
  randomBytes,
  randomUUID,
  scrypt,
  timingSafeEqual,
  createHash,
} from "node:crypto";
import { promisify } from "node:util";
import type { FastifyRequest, FastifyReply } from "fastify";
import { Database } from "./database.js";
import { Config } from "./config.js";
import { ensureDefaultWorkspace } from "./workspace-lifecycle.js";
import { revokeAssistantAuthorization } from './assistant-authorization.js';
import { AuthEmail } from './auth-email.js';

const derive = promisify(scrypt),
  hash = (s: string) => createHash("sha256").update(s).digest("hex");
export type User = {
  id: string;
  email: string;
  name: string;
  settings: Record<string, any>;
};
export type Request = FastifyRequest & { user: User };
export const Public = () => SetMetadata("public", true);

@Injectable()
export class AuthService {
  // Keep the credential revision out of API responses. A password reset between
  // authentication and cookie issuance must not resurrect an old login.
  private authenticatedPasswords = new WeakMap<User,string>();
  private revoked=new Set<(owner:string,reason:'logout'|'security')=>Promise<void>>();
  onRevoked(listener:(owner:string,reason:'logout'|'security')=>Promise<void>){this.revoked.add(listener);return()=>this.revoked.delete(listener);}
  private async revoke(owner:string,reason:'logout'|'security'='security'){
    if(reason==='security')await this.db.transaction(tx=>revokeAssistantAuthorization(tx,owner));
    await Promise.allSettled([...this.revoked].map(listener=>listener(owner,reason)));
  }
  constructor(
    @Inject(Database) private db: Database,
    @Inject(Config) private config: Config,
    @Inject(AuthEmail) private email: AuthEmail,
  ) {}
  async status() {
    return {
      setupRequired:
        Number((await this.db.one("SELECT count(*) AS n FROM users")).n) === 0,
      registrationAllowed: this.config.registration && (this.email.enabled || !this.config.production),
      emailVerificationRequired: this.email.enabled,
      emailRecoveryAvailable: this.email.enabled,
    };
  }
  async register(
    email: string,
    password: string,
    name: string,
    code = '',
  ) {
    const salt = randomBytes(16).toString("hex");
    const passwordHash =
      salt +
      ":" +
      ((await derive(password, salt, 64)) as Buffer).toString("hex");
    const registered = await this.db.transaction(async (tx) => {
      await tx.query("SELECT pg_advisory_xact_lock(739127)");
      const count = Number(
        (await tx.query("SELECT count(*) AS n FROM users")).rows[0].n,
      );
      if (count && !this.config.registration)
        throw new ForbiddenException("注册已关闭，请联系管理员");
      if (count && this.config.production && !this.email.enabled)
        throw new ServiceUnavailableException('注册暂不可用，请稍后再试');
      if (
        (await tx.query("SELECT id FROM users WHERE email=$1", [email])).rows
          .length
      )
        throw new ConflictException("该邮箱已注册");
      if (this.email.enabled && !await this.email.consume(tx,email,'register',code)) return null;
      const user = (
        await tx.query(
          "INSERT INTO users(id,email,name,password_hash,email_verified_at) VALUES($1,$2,$3,$4,$5) RETURNING id,email,name,settings",
          [randomUUID(), email, name, passwordHash, this.email.enabled ? new Date() : null],
        )
      ).rows[0] as User;
      await ensureDefaultWorkspace(tx, user.id);
      return user;
    });
    if (!registered) throw new BadRequestException('验证码不正确或已失效，请重新获取');
    this.authenticatedPasswords.set(registered,passwordHash);
    return registered;
  }
  async requestEmailCode(email: string, purpose: 'register'|'recover', ip: string) {
    if (purpose === 'register') {
      const status = await this.status();
      if (!status.setupRequired && !status.registrationAllowed) throw new ForbiddenException('注册已关闭，请联系管理员');
    }
    const user = await this.db.one('SELECT id,password_hash,email_verified_at FROM users WHERE email=$1', [email]);
    return this.email.issue(email,purpose,ip,this.email.subject(purpose === 'recover' ? user : undefined),
      purpose === 'register' ? !user : !!user?.email_verified_at);
  }
  async emailStatus(user: User) {
    const row = await this.db.one('SELECT email_verified_at FROM users WHERE id=$1',[user.id]);
    return {available:this.email.enabled,verified:!!row?.email_verified_at,email:user.email};
  }
  async requestEmailVerification(user: User, ip: string) {
    const row = await this.db.one('SELECT id,password_hash,email_verified_at FROM users WHERE id=$1',[user.id]);
    if (row?.email_verified_at) return {ok:true,retryAfter:60};
    return this.email.issue(user.email,'verify',ip,this.email.subject(row));
  }
  async verifyEmail(user: User, code: string) {
    const verified = await this.db.transaction(async tx => {
      const row = (await tx.query('SELECT id,password_hash FROM users WHERE id=$1 FOR UPDATE',[user.id])).rows[0];
      if (!await this.email.consume(tx,user.email,'verify',code,this.email.subject(row))) return false;
      await tx.query('UPDATE users SET email_verified_at=now() WHERE id=$1',[user.id]);
      return true;
    });
    if (!verified) throw new BadRequestException('验证码不正确或已失效，请重新获取');
    return {ok:true};
  }
  async recoverByEmail(email: string, code: string, password: string) {
    const salt = randomBytes(16).toString('hex');
    const passwordHash = salt+':'+((await derive(password,salt,64)) as Buffer).toString('hex');
    const recovered = await this.db.transaction(async tx => {
      const user = (await tx.query('SELECT id,password_hash,email_verified_at FROM users WHERE email=$1 FOR UPDATE',[email])).rows[0];
      if (!user?.email_verified_at || !await this.email.consume(tx,email,'recover',code,this.email.subject(user))) return null;
      await tx.query('UPDATE users SET password_hash=$2,recovery_hash=NULL WHERE id=$1',[user.id,passwordHash]);
      await tx.query('DELETE FROM sessions WHERE user_id=$1',[user.id]);
      await revokeAssistantAuthorization(tx,user.id);
      return user.id;
    });
    if (!recovered) throw new BadRequestException('验证码不正确或已失效，请重新获取');
    await this.revoke(recovered);
    return {ok:true};
  }
  async login(email: string, password: string) {
    const user = await this.db.one("SELECT * FROM users WHERE email=$1", [
      email,
    ]);
    // Perform the same expensive operation for unknown accounts.
    const [salt, expected] = (
      user?.password_hash || "invalid:" + "00".repeat(64)
    ).split(":");
    const actual = (await derive(password, salt, 64)) as Buffer;
    if (!user || !timingSafeEqual(actual, Buffer.from(expected, "hex")))
      throw new UnauthorizedException("邮箱或密码不正确");
    const authenticated = {
      id: user.id,
      email: user.email,
      name: user.name,
      settings: user.settings,
    } as User;
    this.authenticatedPasswords.set(authenticated,user.password_hash);
    return authenticated;
  }
  async issue(user: User, reply: FastifyReply) {
    const token = randomBytes(32).toString("base64url");
    await this.db.transaction(async tx => {
      const current = (await tx.query('SELECT password_hash FROM users WHERE id=$1 FOR UPDATE',[user.id])).rows[0];
      const authenticated = this.authenticatedPasswords.get(user);
      if (!current || (authenticated && authenticated !== current.password_hash)) throw new UnauthorizedException('登录状态已变化，请使用当前密码重新登录');
      await tx.query('INSERT INTO sessions(token_hash,user_id,expires) VALUES($1,$2,$3)',[hash(token),user.id,new Date(Date.now()+7*86400000)]);
    });
    reply.setCookie("zelos_session", token, {
      path: "/",
      httpOnly: true,
      sameSite: "strict",
      secure: this.config.production,
      maxAge: 7 * 86400,
    });
    return user;
  }
  async current(token?: string) {
    if (!token) return undefined;
    return this.db.one<User>(
      "SELECT u.id,u.email,u.name,u.settings FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=$1 AND s.expires>now()",
      [hash(token)],
    );
  }
  async changePassword(
    user: User,
    oldPassword: string,
    newPassword: string,
    reply: FastifyReply,
  ) {
    const authenticated = await this.login(user.email, oldPassword);
    const salt = randomBytes(16).toString("hex");
    const passwordHash =
      salt +
      ":" +
      ((await derive(newPassword, salt, 64)) as Buffer).toString("hex");
    await this.db.transaction(async (tx) => {
      const current = (await tx.query('SELECT password_hash FROM users WHERE id=$1 FOR UPDATE',[user.id])).rows[0];
      if (!current || current.password_hash !== this.authenticatedPasswords.get(authenticated)) throw new UnauthorizedException('密码已变化，请使用当前密码重试');
      await tx.query("UPDATE users SET password_hash=$2 WHERE id=$1", [
        user.id,
        passwordHash,
      ]);
      await tx.query("DELETE FROM sessions WHERE user_id=$1", [user.id]);
      await revokeAssistantAuthorization(tx,user.id);
    });
    await this.revoke(user.id);
    this.authenticatedPasswords.set(user,passwordHash);
    return this.issue(user, reply);
  }
  async logout(token: string | undefined, reply: FastifyReply) {
    if(token){const owner=await this.db.transaction(async tx=>{
      const row=(await tx.query('SELECT user_id FROM sessions WHERE token_hash=$1',[hash(token)])).rows[0];if(!row)return;
      await tx.query('SELECT id FROM users WHERE id=$1 FOR UPDATE',[row.user_id]);
      await tx.query('DELETE FROM sessions WHERE token_hash=$1',[hash(token)]);
      if(!(await tx.query('SELECT token_hash FROM sessions WHERE user_id=$1 AND expires>now() LIMIT 1',[row.user_id])).rows.length)return row.user_id;
    });if(owner)await this.revoke(owner,'logout');}
    reply.clearCookie("zelos_session", { path: "/" });
    return { ok: true };
  }
  async recoveryStatus(user: User) {
    const row = await this.db.one("SELECT recovery_hash IS NOT NULL AS configured FROM users WHERE id=$1", [user.id]);
    return { configured: Boolean(row?.configured) };
  }
  async recoveryCode(user: User, password: string) {
    const code = randomBytes(24).toString("hex").match(/.{1,8}/g)!.join("-");
    await this.db.transaction(async tx => {
      const row = (await tx.query("SELECT password_hash FROM users WHERE id=$1 FOR UPDATE", [user.id])).rows[0];
      const [salt, expected] = row.password_hash.split(":");
      if (!timingSafeEqual((await derive(password, salt, 64)) as Buffer, Buffer.from(expected, "hex"))) throw new UnauthorizedException("当前密码不正确");
      await tx.query("UPDATE users SET recovery_hash=$2 WHERE id=$1", [user.id, hash(code.replaceAll("-", ""))]);
    });
    return { code };
  }
  async recover(email: string, code: string, password: string) {
    const salt = randomBytes(16).toString("hex");
    const passwordHash = salt + ":" + ((await derive(password, salt, 64)) as Buffer).toString("hex");
    const candidate = hash(code.replace(/[\s-]/g, "").toLowerCase());
    const recovered=await this.db.transaction(async tx => {
      const user = (await tx.query("SELECT id,recovery_hash FROM users WHERE email=$1 FOR UPDATE", [email])).rows[0];
      const expected = user?.recovery_hash || "0".repeat(64);
      if (!timingSafeEqual(Buffer.from(candidate, "hex"), Buffer.from(expected, "hex")) || !user?.recovery_hash) throw new UnauthorizedException("邮箱或恢复码不正确");
      await tx.query("UPDATE users SET password_hash=$2,recovery_hash=NULL WHERE id=$1", [user.id, passwordHash]);
      await tx.query("DELETE FROM sessions WHERE user_id=$1", [user.id]);
      await revokeAssistantAuthorization(tx,user.id);
      return user.id;
    });
    await this.revoke(recovered);
    return { ok: true };
  }
}

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    @Inject(AuthService) private auth: AuthService,
    @Inject(Reflector) private reflector: Reflector,
  ) {}
  async canActivate(context: ExecutionContext) {
    if (
      this.reflector.getAllAndOverride("public", [
        context.getHandler(),
        context.getClass(),
      ])
    )
      return true;
    const req = context.switchToHttp().getRequest<Request>();
    const user = await this.auth.current(req.cookies.zelos_session);
    if (!user) throw new UnauthorizedException("请先登录");
    req.user = user;
    return true;
  }
}
