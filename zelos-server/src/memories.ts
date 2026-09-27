import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { Database } from "./database.js";
import { ProjectsService } from "./projects.js";

export interface MemoryInput {
  content: string;
  projectId?: string | null;
  enabled?: boolean;
}
@Injectable()
export class MemoriesService {
  constructor(
    @Inject(Database) private db: Database,
    @Inject(ProjectsService) private projects: ProjectsService,
  ) {}
  list(owner: string) {
    return this.db.rows(
      "SELECT id,content,project_id,enabled,created,updated FROM memories WHERE owner_id=$1 ORDER BY updated DESC,id",
      [owner],
    );
  }
  async create(owner: string, value: MemoryInput) {
    if (value.projectId) await this.projects.get(owner, value.projectId);
    return this.db.transaction(async (sql) => {
      // Serialize the per-account limit even when two requests arrive together.
      await sql.query("SELECT id FROM users WHERE id=$1 FOR UPDATE", [owner]);
      const count = (
        await sql.query(
          "SELECT count(*) AS count FROM memories WHERE owner_id=$1",
          [owner],
        )
      ).rows[0].count;
      if (Number(count) >= 50)
        throw new BadRequestException("最多保存 50 条记忆，请整理后再添加");
      return (
        await sql.query(
          "INSERT INTO memories(id,owner_id,content,project_id,enabled) VALUES($1,$2,$3,$4,$5) RETURNING id,content,project_id,enabled,created,updated",
          [
            randomUUID(),
            owner,
            value.content,
            value.projectId || null,
            value.enabled ?? true,
          ],
        )
      ).rows[0];
    });
  }
  async update(owner: string, id: string, value: MemoryInput) {
    if (value.projectId) await this.projects.get(owner, value.projectId);
    const row = await this.db.one(
      "UPDATE memories SET content=$3,project_id=$4,enabled=$5,updated=now() WHERE id=$1 AND owner_id=$2 RETURNING id,content,project_id,enabled,created,updated",
      [
        id,
        owner,
        value.content,
        value.projectId || null,
        value.enabled ?? true,
      ],
    );
    if (!row) throw new NotFoundException("记忆不存在");
    return row;
  }
  async remove(owner: string, id: string) {
    const row = await this.db.one(
      "DELETE FROM memories WHERE id=$1 AND owner_id=$2 RETURNING id",
      [id, owner],
    );
    if (!row) throw new NotFoundException("记忆不存在");
    return { ok: true };
  }
  context(owner: string, project?: string) {
    return this.db.rows(
      "SELECT content FROM memories WHERE owner_id=$1 AND enabled=true AND (project_id IS NULL OR project_id=$2) ORDER BY updated DESC,id LIMIT 50",
      [owner, project || null],
    );
  }
}
