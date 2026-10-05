import {
  Inject,
  Injectable,
  NotFoundException,
  ConflictException,
} from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { projectAccess } from "./access.js";
import { Database } from "./database.js";

@Injectable()
export class ProjectsService {
  constructor(
    @Inject(Database) private db: Database,
  ) {}
  list(owner: string) {
    return this.db.rows(
      `SELECT p.*,'owner' AS role FROM projects p WHERE ${projectAccess("p", "$1")} ORDER BY created DESC`,
      [owner],
    );
  }
  async get(
    owner: string,
    id: string,
    mode: "read" | "write" | "manage" = "read",
  ) {
    const project = await this.db.one(
      `SELECT p.*,'owner' AS role FROM projects p WHERE p.id=$1 AND ${projectAccess("p", "$2")}`,
      [id, owner],
    );
    if (!project) throw new NotFoundException("项目不存在");
    return project;
  }
  async create(
    owner: string,
    value: { title: string; description: string },
  ) {
    return this.db.one(
      "INSERT INTO projects(id,owner_id,title,description) VALUES($1,$2,$3,$4) RETURNING *",
      [
        randomUUID(),
        owner,
        value.title,
        value.description,
      ],
    );
  }
  async update(owner: string, id: string, value: Record<string, any>) {
    const old = await this.get(owner, id, "write");
    if (value.version !== undefined && value.version !== old.version)
      throw new ConflictException("项目已有更新，请刷新后重新编辑");
    const author = value.notes
      ? await this.db.one("SELECT name FROM users WHERE id=$1", [owner])
      : null;
    const notes =
      value.notes?.map((note: any) => ({
        ...note,
        author:
          old.notes.find((previous: any) => previous.id === note.id)?.author ||
          author?.name ||
          "我",
      })) || old.notes;
    const updated = await this.db.one(
      "UPDATE projects SET title=$3,description=$4,instructions=$5,plan=$6,notes=$7,version=version+1 WHERE id=$1 AND owner_id=$2 AND version=$8 RETURNING *",
      [
        id,
        old.owner_id,
        value.title ?? old.title,
        value.description ?? old.description,
        value.instructions ?? old.instructions,
        JSON.stringify(value.plan ?? old.plan),
        JSON.stringify(notes),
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
