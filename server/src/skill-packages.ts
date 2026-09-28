import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Inject,
  Injectable,
  NotFoundException,
  Param,
  Patch,
  Post,
  Req,
} from "@nestjs/common";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { resolve, relative, dirname } from "node:path";
import { randomUUID } from "node:crypto";
import { loadSkillsFromDir, type Skill } from "@earendil-works/pi-coding-agent";
import { z } from "zod";
import { Config } from "./config.js";
import { Database } from "./database.js";
import type { Request } from "./auth.js";
import { workspacePath } from "./workspace.js";
import { skillPackageSchema as packageSchema, validateSkillFiles, skillChecksum, type PackageFile } from "./skill-bundle.js";

function validateFiles(files: PackageFile[]) {
  try { return validateSkillFiles(files); }
  catch (error) { throw new BadRequestException((error as Error).message); }
}
async function materializeFiles(root: string, files: PackageFile[]) {
  for (const file of files) {
    const path = await workspacePath(root, file.path);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, Buffer.from(file.data, "base64"));
  }
}
@Injectable()
export class SkillPackagesService {
  constructor(
    @Inject(Database) private db: Database,
    @Inject(Config) private config: Config,
  ) {}
  async install(owner: string, body: unknown) {
    const parsed = packageSchema.safeParse(body);
    if (!parsed.success)
      throw new BadRequestException("请提供合法的技能名称和文件清单");
    const { name, files } = parsed.data,
      bytes = validateFiles(files);
    const tempRoot = resolve(
      this.config.dataDir,
      "runtime",
      owner,
      "skill-import",
    );
    await mkdir(tempRoot, { recursive: true });
    const temp = await mkdtemp(resolve(tempRoot, "package-"));
    try {
      const packageRoot = resolve(temp, name);
      await mkdir(packageRoot);
      await materializeFiles(packageRoot, files);
      const loaded = loadSkillsFromDir({ dir: packageRoot, source: "user" }),
        skill = loaded.skills[0];
      if (
        !skill ||
        loaded.skills.length !== 1 ||
        loaded.diagnostics.length ||
        skill.name !== name
      )
        throw new BadRequestException(
          "SKILL.md 的 name 必须与包名一致，且需要有效的 description：" +
            loaded.diagnostics
              .map((d) => d.message)
              .join("；")
              .slice(0, 250),
        );
      const checksum = skillChecksum(files);
      return this.db.transaction(async (tx) => {
        await tx.query("SELECT id FROM users WHERE id=$1 FOR UPDATE", [owner]);
        const count = await tx.query(
          "SELECT count(*) AS count FROM skills WHERE owner_id=$1 AND package_files <> '[]'::jsonb AND name<>$2",
          [owner, name],
        );
        if (Number(count.rows[0].count) >= 30)
          throw new BadRequestException("最多保存 30 个技能包");
        const row = (
          await tx.query(
            "INSERT INTO skills(id,owner_id,name,instructions,kind,enabled,package_files) VALUES($1,$2,$3,$4,'skill',true,$5) ON CONFLICT(owner_id,name) DO UPDATE SET instructions=$4,kind='skill',enabled=true,package_files=$5 RETURNING id,name,instructions,kind,enabled",
            [
              randomUUID(),
              owner,
              name,
              skill.description,
              JSON.stringify(files),
            ],
          )
        ).rows[0];
        return {
          ...row,
          native: true,
          bytes,
          checksum,
          files: files.map((f) => ({
            path: f.path,
            size: Buffer.from(f.data, "base64").length,
          })),
          manualOnly: skill.disableModelInvocation,
        };
      });
    } finally {
      await rm(temp, { recursive: true, force: true });
    }
  }
  async detail(owner: string, id: string) {
    const row = await this.db.one(
      "SELECT id,name,instructions,kind,enabled,package_files FROM skills WHERE id=$1 AND owner_id=$2 AND package_files <> '[]'::jsonb",
      [id, owner],
    );
    if (!row) throw new NotFoundException("技能包不存在");
    return row;
  }
  async enable(owner: string, id: string, enabled: boolean) {
    const row = await this.db.one(
      "UPDATE skills SET enabled=$3 WHERE id=$1 AND owner_id=$2 RETURNING id,name,instructions,kind,enabled,jsonb_array_length(package_files)>0 AS native",
      [id, owner, enabled],
    );
    if (!row) throw new NotFoundException("技能不存在");
    return row;
  }
  async forTask(owner: string, root: string, runId: string) {
    const rows = await this.db.rows(
      "SELECT name,package_files FROM skills WHERE owner_id=$1 AND enabled=true AND package_files <> '[]'::jsonb ORDER BY created LIMIT 30",
      [owner],
    );
    const skills: Skill[] = [];
    const bundles: { name: string; files: PackageFile[]; checksum: string }[] = [];
    for (const row of rows) {
      validateFiles(row.package_files);
      const dir = await workspacePath(
        root,
        `input/skills/${runId}/${row.name}`,
      );
      await mkdir(dir, { recursive: true });
      await materializeFiles(dir, row.package_files);
      skills.push(...loadSkillsFromDir({ dir, source: "user" }).skills);
      bundles.push({ name: row.name, files: row.package_files, checksum: skillChecksum(row.package_files) });
    }
    return {
      skills,
      bundles,
      diagnostics: [],
      locations: skills.map((s) => ({
        name: s.name,
        path: relative(root, s.filePath).replaceAll("\\", "/"),
      })),
    };
  }
}
@Controller("api/skill-packages")
export class SkillPackagesController {
  constructor(
    @Inject(SkillPackagesService) private skills: SkillPackagesService,
  ) {}
  @Post() install(@Req() req: Request, @Body() body: unknown) {
    return this.skills.install(req.user.id, body);
  }
  @Get(":id") detail(@Req() req: Request, @Param("id") id: string) {
    return this.skills.detail(req.user.id, id);
  }
  @Patch(":id") enable(
    @Req() req: Request,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    const parsed = z.object({ enabled: z.boolean() }).safeParse(body);
    if (!parsed.success) throw new BadRequestException("请设置启用状态");
    return this.skills.enable(req.user.id, id, parsed.data.enabled);
  }
}
