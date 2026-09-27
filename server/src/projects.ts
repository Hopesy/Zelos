import {
  Inject,
  Injectable,
  NotFoundException,
  ForbiddenException,
  ConflictException,
} from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { projectAccess } from "./access.js";
import { TeamsService } from "./teams.js";
import { Database } from "./database.js";

@Injectable()
export class ProjectsService {
  constructor(
    @Inject(Database) private db: Database,
    @Inject(TeamsService) private teams: TeamsService,
  ) {}
  list(owner: string) {
    return this.db.rows(
      `SELECT p.*,COALESCE((SELECT role FROM team_members m WHERE m.team_id=p.team_id AND m.user_id=$1),'owner') AS role FROM projects p WHERE ${projectAccess("p", "$1")} ORDER BY created DESC`,
      [owner],
    );
  }
  async get(
    owner: string,
    id: string,
    mode: "read" | "write" | "manage" = "read",
  ) {
    const project = await this.db.one(
      `SELECT p.*,COALESCE((SELECT role FROM team_members m WHERE m.team_id=p.team_id AND m.user_id=$2),'owner') AS role FROM projects p WHERE p.id=$1 AND ${projectAccess("p", "$2")}`,
      [id, owner],
    );
    if (!project) throw new NotFoundException("项目不存在");
    if (
      (mode === "write" && project.role === "viewer") ||
      (mode === "manage" && !["owner", "admin"].includes(project.role))
    )
      throw new ForbiddenException("当前项目为只读或需要管理员权限");
    return project;
  }
  async create(
    owner: string,
    value: { title: string; description: string; teamId?: string },
  ) {
    if (value.teamId)
      await this.teams.member(owner, value.teamId, [
        "owner",
        "admin",
        "member",
      ]);
    return this.db.one(
      "INSERT INTO projects(id,owner_id,title,description,team_id) VALUES($1,$2,$3,$4,$5) RETURNING *",
      [
        randomUUID(),
        owner,
        value.title,
        value.description,
        value.teamId || null,
      ],
    );
  }
  async update(owner: string, id: string, value: Record<string, any>) {
    const old = await this.get(
      owner,
      id,
      value.teamId !== undefined ? "manage" : "write",
    );
    if (value.version !== undefined && value.version !== old.version)
      throw new ConflictException("项目已被其他成员更新，请刷新后重新编辑");
    if (value.teamId)
      await this.teams.member(owner, value.teamId, ["owner", "admin"]);
    const team = value.teamId !== undefined ? value.teamId : old.team_id;
    const author = value.notes
      ? await this.db.one("SELECT name FROM users WHERE id=$1", [owner])
      : null;
    const notes =
      value.notes?.map((note: any) => ({
        ...note,
        author:
          old.notes.find((previous: any) => previous.id === note.id)?.author ||
          author?.name ||
          "项目成员",
      })) || old.notes;
    const updated = await this.db.one(
      "UPDATE projects SET title=$3,description=$4,instructions=$5,plan=$6,notes=$7,team_id=$8,owner_id=$9,version=version+1 WHERE id=$1 AND owner_id=$2 AND version=$10 RETURNING *",
      [
        id,
        old.owner_id,
        value.title ?? old.title,
        value.description ?? old.description,
        value.instructions ?? old.instructions,
        JSON.stringify(value.plan ?? old.plan),
        JSON.stringify(notes),
        team,
        team === null && old.team_id ? owner : old.owner_id,
        old.version,
      ],
    );
    if (!updated)
      throw new ConflictException("项目同时被更新，请刷新后重新编辑");
    return this.get(owner, id);
  }
  async remove(owner: string, id: string) {
    const old = await this.get(owner, id, "manage");
    await this.db.query("DELETE FROM projects WHERE id=$1 AND owner_id=$2", [
      id,
      old.owner_id,
    ]);
    return { ok: true };
  }
}
