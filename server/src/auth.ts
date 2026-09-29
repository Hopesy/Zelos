import {
  Inject,
  Injectable,
  UnauthorizedException,
  ForbiddenException,
  ConflictException,
  BadRequestException,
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
  constructor(
    @Inject(Database) private db: Database,
    @Inject(Config) private config: Config,
  ) {}
  async status() {
    return {
      setupRequired:
        Number((await this.db.one("SELECT count(*) AS n FROM users")).n) === 0,
      registrationAllowed: this.config.registration,
    };
  }
  async register(
    email: string,
    password: string,
    name: string,
    inviteToken?: string,
  ) {
    const salt = randomBytes(16).toString("hex");
    const passwordHash =
      salt +
      ":" +
      ((await derive(password, salt, 64)) as Buffer).toString("hex");
    return this.db.transaction(async (tx) => {
      await tx.query("SELECT pg_advisory_xact_lock(739127)");
      const count = Number(
        (await tx.query("SELECT count(*) AS n FROM users")).rows[0].n,
      );
      const invite = inviteToken
        ? (
            await tx.query(
              "SELECT * FROM team_invites WHERE token_hash=$1 AND used_at IS NULL AND expires>now() FOR UPDATE",
              [hash(inviteToken)],
            )
          ).rows[0]
        : undefined;
      if (inviteToken && (!invite || invite.email !== email.toLowerCase()))
        throw new BadRequestException("邀请无效、已过期或与注册邮箱不匹配");
      if (count && !this.config.registration && !invite)
        throw new ForbiddenException("注册已关闭，请联系管理员");
      if (
        (await tx.query("SELECT id FROM users WHERE email=$1", [email])).rows
          .length
      )
        throw new ConflictException("该邮箱已注册");
      const user = (
        await tx.query(
          "INSERT INTO users(id,email,name,password_hash) VALUES($1,$2,$3,$4) RETURNING id,email,name,settings",
          [randomUUID(), email, name, passwordHash],
        )
      ).rows[0] as User;
      await ensureDefaultWorkspace(tx, user.id);
      if (invite) {
        await tx.query(
          "INSERT INTO team_members(team_id,user_id,role) VALUES($1,$2,$3)",
          [invite.team_id, user.id, invite.role],
        );
        await tx.query("UPDATE team_invites SET used_at=now() WHERE id=$1", [
          invite.id,
        ]);
        await tx.query(
          "INSERT INTO audit_log(owner_id,action,resource_id) VALUES($1,'team.join',$2)",
          [user.id, invite.team_id],
        );
      }
      return user;
    });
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
    return {
      id: user.id,
      email: user.email,
      name: user.name,
      settings: user.settings,
    } as User;
  }
  async issue(user: User, reply: FastifyReply) {
    const token = randomBytes(32).toString("base64url");
    await this.db.query(
      "INSERT INTO sessions(token_hash,user_id,expires) VALUES($1,$2,$3)",
      [hash(token), user.id, new Date(Date.now() + 7 * 86400000)],
    );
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
    await this.login(user.email, oldPassword);
    const salt = randomBytes(16).toString("hex");
    const passwordHash =
      salt +
      ":" +
      ((await derive(newPassword, salt, 64)) as Buffer).toString("hex");
    await this.db.transaction(async (tx) => {
      await tx.query("UPDATE users SET password_hash=$2 WHERE id=$1", [
        user.id,
        passwordHash,
      ]);
      await tx.query("DELETE FROM sessions WHERE user_id=$1", [user.id]);
    });
    return this.issue(user, reply);
  }
  async logout(token: string | undefined, reply: FastifyReply) {
    if (token)
      await this.db.query("DELETE FROM sessions WHERE token_hash=$1", [
        hash(token),
      ]);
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
    await this.db.transaction(async tx => {
      const user = (await tx.query("SELECT id,recovery_hash FROM users WHERE email=$1 FOR UPDATE", [email])).rows[0];
      const expected = user?.recovery_hash || "0".repeat(64);
      if (!timingSafeEqual(Buffer.from(candidate, "hex"), Buffer.from(expected, "hex")) || !user?.recovery_hash) throw new UnauthorizedException("邮箱或恢复码不正确");
      await tx.query("UPDATE users SET password_hash=$2,recovery_hash=NULL WHERE id=$1", [user.id, passwordHash]);
      await tx.query("DELETE FROM sessions WHERE user_id=$1", [user.id]);
      await tx.query("INSERT INTO audit_log(owner_id,action) VALUES($1,'account.recovered')", [user.id]);
    });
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
