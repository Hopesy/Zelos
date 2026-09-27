import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { Database, type Sql } from "./database.js";
const hash = (s: string) => createHash("sha256").update(s).digest("hex");
@Injectable()
export class TeamsService {
  constructor(@Inject(Database) private db: Database) {}
  list(user: string) {
    return this.db.rows(
      "SELECT t.*,m.role,(SELECT count(*) FROM team_members WHERE team_id=t.id) AS member_count FROM teams t JOIN team_members m ON m.team_id=t.id WHERE m.user_id=$1 ORDER BY t.created",
      [user],
    );
  }
  async member(
    user: string,
    team: string,
    roles?: string[],
    tx: Sql = this.db,
  ) {
    const member = (
      await tx.query(
        "SELECT role FROM team_members WHERE team_id=$1 AND user_id=$2",
        [team, user],
      )
    ).rows[0];
    if (!member) throw new NotFoundException("团队不存在");
    if (roles && !roles.includes(member.role))
      throw new ForbiddenException("当前角色没有此权限");
    return member;
  }
  async audit(
    user: string,
    action: string,
    id: string,
    details: Record<string, unknown> = {},
    tx: Sql = this.db,
  ) {
    await tx.query(
      "INSERT INTO audit_log(owner_id,action,resource_id,details) VALUES($1,$2,$3,$4)",
      [user, action, id, JSON.stringify(details)],
    );
  }
  async create(user: string, name: string) {
    return this.db.transaction(async (tx) => {
      const id = randomUUID();
      await tx.query("SELECT id FROM users WHERE id=$1 FOR UPDATE", [user]);
      const count = (
        await tx.query(
          "SELECT count(*) AS n FROM team_members WHERE user_id=$1 AND role='owner'",
          [user],
        )
      ).rows[0];
      if (Number(count.n) >= 10)
        throw new BadRequestException("每个账号最多创建 10 个团队");
      await tx.query("INSERT INTO teams(id,name) VALUES($1,$2)", [id, name]);
      await tx.query(
        "INSERT INTO team_members(team_id,user_id,role) VALUES($1,$2,'owner')",
        [id, user],
      );
      await this.audit(user, "team.create", id, { name }, tx);
      return { id, name, role: "owner" };
    });
  }
  async detail(user: string, id: string) {
    const member = await this.member(user, id);
    const team = await this.db.one("SELECT * FROM teams WHERE id=$1", [id]);
    const members = await this.db.rows(
      "SELECT m.user_id,m.role,u.name,u.email,m.created FROM team_members m JOIN users u ON u.id=m.user_id WHERE m.team_id=$1 ORDER BY m.created",
      [id],
    );
    const invites = ["owner", "admin"].includes(member.role)
      ? await this.db.rows(
          "SELECT id,email,role,expires,used_at FROM team_invites WHERE team_id=$1 AND used_at IS NULL AND expires>now() ORDER BY created DESC",
          [id],
        )
      : [];
    return { ...team, ...member, members, invites };
  }
  async invite(user: string, id: string, email: string, role: string) {
    const member = await this.member(user, id, ["owner", "admin"]);
    if (role === "admin" && member.role !== "owner")
      throw new ForbiddenException("仅所有者可以邀请管理员");
    const token = randomBytes(32).toString("base64url");
    await this.db.query(
      "INSERT INTO team_invites(id,team_id,email,role,token_hash,created_by,expires) VALUES($1,$2,$3,$4,$5,$6,$7)",
      [
        randomUUID(),
        id,
        email.toLowerCase(),
        role,
        hash(token),
        user,
        new Date(Date.now() + 7 * 86400000),
      ],
    );
    await this.audit(user, "team.invite", id, { email, role });
    return { token, expiresIn: 7 * 86400 };
  }
  async accept(user: string, email: string, token: string) {
    return this.db.transaction(async (tx) => {
      const invite = (
        await tx.query(
          "SELECT * FROM team_invites WHERE token_hash=$1 AND used_at IS NULL AND expires>now() FOR UPDATE",
          [hash(token)],
        )
      ).rows[0];
      if (!invite || invite.email !== email.toLowerCase())
        throw new BadRequestException("邀请无效、已过期或与当前账号邮箱不匹配");
      await tx.query(
        "INSERT INTO team_members(team_id,user_id,role) VALUES($1,$2,$3) ON CONFLICT(team_id,user_id) DO NOTHING",
        [invite.team_id, user, invite.role],
      );
      await tx.query("UPDATE team_invites SET used_at=now() WHERE id=$1", [
        invite.id,
      ]);
      await this.audit(user, "team.join", invite.team_id, {}, tx);
      return { id: invite.team_id };
    });
  }
  async revoke(user: string, team: string, id: string) {
    await this.member(user, team, ["owner", "admin"]);
    await this.db.query("DELETE FROM team_invites WHERE id=$1 AND team_id=$2", [
      id,
      team,
    ]);
    return { ok: true };
  }
  async role(user: string, team: string, target: string, role: string) {
    await this.db.transaction(async (tx) => {
      await tx.query("SELECT id FROM teams WHERE id=$1 FOR UPDATE", [team]);
      await this.member(user, team, ["owner"], tx);
      const member = (
        await tx.query(
          "SELECT role FROM team_members WHERE team_id=$1 AND user_id=$2",
          [team, target],
        )
      ).rows[0];
      if (!member) throw new NotFoundException("成员不存在");
      if (member.role === "owner")
        throw new BadRequestException("请先转移团队所有权");
      await tx.query(
        "UPDATE team_members SET role=$3 WHERE team_id=$1 AND user_id=$2",
        [team, target, role],
      );
      await this.audit(user, "team.role", team, { target, role }, tx);
    });
    return this.detail(user, team);
  }
  async transfer(user: string, team: string, target: string) {
    if (user === target) throw new BadRequestException("请选择其他成员");
    return this.db.transaction(async (tx) => {
      await tx.query("SELECT id FROM teams WHERE id=$1 FOR UPDATE", [team]);
      const rows = (
        await tx.query(
          "SELECT user_id,role FROM team_members WHERE team_id=$1 AND user_id IN ($2,$3)",
          [team, user, target],
        )
      ).rows;
      if (
        rows.find((m) => m.user_id === user)?.role !== "owner" ||
        !rows.some((m) => m.user_id === target)
      )
        throw new ForbiddenException("仅所有者可以转移给现有成员");
      await tx.query(
        "UPDATE team_members SET role=CASE WHEN user_id=$2 THEN 'admin' ELSE 'owner' END WHERE team_id=$1 AND user_id IN ($2,$3)",
        [team, user, target],
      );
      await this.audit(user, "team.transfer", team, { target }, tx);
      return { ok: true };
    });
  }
  async removeMember(user: string, team: string, target: string) {
    return this.db.transaction(async (tx) => {
      await tx.query("SELECT id FROM teams WHERE id=$1 FOR UPDATE", [team]);
      const actor = await this.member(user, team, undefined, tx),
        member = await this.member(target, team, undefined, tx);
      if (member.role === "owner")
        throw new BadRequestException("所有者需要先转移团队");
      if (
        user !== target &&
        actor.role !== "owner" &&
        !(actor.role === "admin" && ["member", "viewer"].includes(member.role))
      )
        throw new ForbiddenException("没有移除此成员的权限");
      await tx.query(
        "DELETE FROM team_members WHERE team_id=$1 AND user_id=$2",
        [team, target],
      );
      await tx.query(
        "DELETE FROM team_invites WHERE team_id=$1 AND used_at IS NULL AND email=(SELECT email FROM users WHERE id=$2)",
        [team, target],
      );
      await this.audit(user, "team.remove-member", team, { target }, tx);
      return { ok: true };
    });
  }
  async rename(user: string, team: string, name: string) {
    await this.member(user, team, ["owner", "admin"]);
    await this.db.query("UPDATE teams SET name=$2 WHERE id=$1", [team, name]);
    return { ok: true };
  }
  async remove(user: string, team: string) {
    await this.member(user, team, ["owner"]);
    if (
      await this.db.one("SELECT id FROM projects WHERE team_id=$1 LIMIT 1", [
        team,
      ])
    )
      throw new BadRequestException("请先将团队项目移回个人或删除项目");
    await this.db.query("DELETE FROM teams WHERE id=$1", [team]);
    await this.audit(user, "team.delete", team);
    return { ok: true };
  }
}
