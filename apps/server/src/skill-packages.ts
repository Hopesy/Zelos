import { readSkill, publishSkill, retireSkill } from './resource-files.js';
import { storage } from './storage.js';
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
import { mkdir, mkdtemp, rm, writeFile } from "./guarded-fs.mjs";
import { resolve, relative, dirname } from "node:path";
import { randomUUID } from "node:crypto";
import { loadSkills, loadSkillsFromDir, type Skill } from "@earendil-works/pi-coding-agent";
import type { DiscoveredSkill } from './workspace-skill-snapshot.js';
import {skillCacheDirectory} from './workspace-internals.js';
import { validateDiscoveredSkill } from './workspace-skill-snapshot.js';
import { resourceSource } from './workspace-resources.js';
import { builtinSkill, builtinSkillNames } from './builtin-skills.js';
import { executionOnly } from './execution-profile.js';
import { z } from "zod";
import { Config } from "./config.js";
import { Database } from "./database.js";
import type { Request } from "./auth.js";
import { workspacePath } from "./workspace.js";
import { Public } from './auth.js';
import { RouteConfig } from '@nestjs/platform-fastify';
import { skillPackageLimits, skillPackageBodyLimit } from './skill-package-limits.mjs';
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
    const tempRoot = storage.userPath(this.config.dataDir,owner,'skill-import');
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
      const commit = (checksum:string) => this.db.transaction(async (tx) => {
        await tx.query("SELECT id FROM users WHERE id=$1 FOR UPDATE", [owner]);
        const count = await tx.query(
          "SELECT count(*) AS count FROM skills WHERE owner_id=$1 AND (package_path IS NOT NULL OR package_files <> '[]'::jsonb) AND name<>$2",
          [owner, name],
        );
        if (Number(count.rows[0].count) >= 30)
          throw new BadRequestException("最多保存 30 个技能包");
        const row = (
          await tx.query(
            "INSERT INTO skills(id,owner_id,name,instructions,kind,enabled,package_files,package_path,package_checksum) VALUES($1,$2,$3,$4,'skill',true,$5,$6,$7) ON CONFLICT(owner_id,name) DO UPDATE SET instructions=$4,kind='skill',enabled=true,package_files=$5,package_path=$6,package_checksum=$7 RETURNING id,name,instructions,kind,enabled",
            [
              randomUUID(),
              owner,
              name,
              skill.description,
              JSON.stringify(storage.unified(this.config.dataDir)?[]:files),
              storage.unified(this.config.dataDir)?name:null, checksum,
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
      return storage.unified(this.config.dataDir)?publishSkill(storage.account(this.config.dataDir,owner),name,files,commit):commit(checksum);
    } finally {
      await rm(temp, { recursive: true, force: true });
    }
  }
  async detail(owner: string, id: string) {
    const row = await this.db.one(
      "SELECT id,name,instructions,kind,enabled,package_files,package_path FROM skills WHERE id=$1 AND owner_id=$2 AND (package_path IS NOT NULL OR package_files <> '[]'::jsonb)",
      [id, owner],
    );
    if (!row) throw new NotFoundException("技能包不存在");
    if(row.package_path)row.package_files=await readSkill(storage.account(this.config.dataDir,owner),row.package_path);
    return row;
  }
  async enable(owner: string, id: string, enabled: boolean) {
    const row = await this.db.one(
      "UPDATE skills SET enabled=$3 WHERE id=$1 AND owner_id=$2 RETURNING id,name,instructions,kind,enabled,(package_path IS NOT NULL OR jsonb_array_length(package_files)>0) AS native",
      [id, owner, enabled],
    );
    if (!row) throw new NotFoundException("技能不存在");
    return row;
  }
  async remove(owner:string,id:string){
    const row=await this.db.one('SELECT package_path FROM skills WHERE id=$1 AND owner_id=$2',[id,owner]);
    const commit=async()=>{await this.db.query('DELETE FROM skills WHERE id=$1 AND owner_id=$2',[id,owner]);return{ok:true};};
    return row?.package_path?retireSkill(storage.account(this.config.dataDir,owner),row.package_path,commit):commit();
  }
  async forTask(owner: string, root: string, _runId: string, discovered: DiscoveredSkill[] = [], required: string[] = [], selected: string[] = [], builtinRequired = true, exclusive = false) {
    const disabled=new Set(exclusive?[]:(await this.db.rows('SELECT name FROM skills WHERE owner_id=$1 AND enabled=false AND package_path IS NOT NULL',[owner])).map(row=>row.name));
    const rows = exclusive?[]:await this.db.rows(
      "SELECT name,package_files,package_path FROM skills WHERE owner_id=$1 AND enabled=true AND (package_path IS NOT NULL OR package_files <> '[]'::jsonb) ORDER BY created LIMIT 30",
      [owner],
    );
    const skills: Skill[] = [];
    const bundles: { name: string; files: PackageFile[]; checksum: string; entryPath?: string; sourcePath?: string; builtin?: boolean }[] = [];
    const diagnostics: { type: 'warning'; path: string; message: string; severity: 'warning' }[] = [];
    // A native scene uses its tested application bundle. Same-name user packages
    // remain untouched and retain their normal precedence outside this scene.
    const includeBuiltin = async (name: string) => {
      const bundle = await builtinSkill(name).catch((error: Error) => { throw Error(`场景必需技能 ${name} 加载失败：${error.message}`); });
      const checksum = skillChecksum(bundle.files), dir = await workspacePath(root, `${skillCacheDirectory}/${checksum}/${name}`);
      await mkdir(dir, { recursive: true }); await materializeFiles(dir, bundle.files);
      const loaded = loadSkillsFromDir({ dir, source: 'zelos' });
      if (loaded.skills.length !== 1 || loaded.skills[0]?.name !== name || loaded.diagnostics.length) throw Error(`场景必需技能 ${name} 无效`);
      skills.push(loaded.skills[0]); bundles.push({ ...bundle, checksum, builtin: true });
    };
    if (!exclusive && builtinRequired && !executionOnly()) for (const name of new Set(required)) if ((builtinSkillNames as readonly string[]).includes(name)) await includeBuiltin(name);
    // Pi ranks configured/project/user filesystem resources before packages.
    for (const source of discovered) {
      validateDiscoveredSkill(source);
      const checksum = skillChecksum(source.files), dir = await workspacePath(root, `${skillCacheDirectory}/${checksum}/${source.path.split('/').at(-2)!}`);
      await mkdir(dir, { recursive: true }); await materializeFiles(dir, source.files);
      const loaded = loadSkills({ cwd: root, agentDir: root, skillPaths: [resolve(dir, source.entryPath)], includeDefaults: false });
      for (const diagnostic of loaded.diagnostics) diagnostics.push({ type: 'warning', path: source.path, message: diagnostic.message.slice(0, 300), severity: 'warning' });
      const skill = loaded.skills[0]; if (!skill) continue;
      if(source.path.startsWith('$ZELOS_HOME/skills/')&&disabled.has(skill.name))continue;
      if (skills.some(existing => existing.name === skill.name)) { diagnostics.push({ type: 'warning', path: source.path, message: `同名技能 ${skill.name} 已从优先来源加载，当前文件未启用`, severity: 'warning' }); continue; }
      skill.sourceInfo = { ...skill.sourceInfo, path: source.path, source: 'workspace', scope: resourceSource(source.path) === 'user' ? 'user' : 'project' };
      skills.push(skill); bundles.push({ name: skill.name, files: source.files, checksum, entryPath: source.entryPath, sourcePath: source.path });
    }
    for (const row of rows) {
      if (skills.some(existing => existing.name === row.name)) { diagnostics.push({ type: 'warning', path: `package:${row.name}`, message: `同名技能 ${row.name} 已从优先来源加载，安装包未启用`, severity: 'warning' }); continue; }
      if(row.package_path)row.package_files=await readSkill(storage.account(this.config.dataDir,owner),row.package_path);
      validateFiles(row.package_files);
      const checksum = skillChecksum(row.package_files);
      const dir = await workspacePath(root, `${skillCacheDirectory}/${checksum}/${row.name}`);
      await mkdir(dir, { recursive: true });
      await materializeFiles(dir, row.package_files);
      skills.push(...loadSkillsFromDir({ dir, source: "user" }).skills);
      bundles.push({ name: row.name, files: row.package_files, checksum });
    }
    // The lightweight catalog remains discoverable in the picker. Materialize
    // business resources only for the selected scene, role or explicit request.
    if (!exclusive && !executionOnly()) for (const name of new Set(selected)) if ((builtinRequired || !required.includes(name)) && builtinSkillNames.includes(name) && !skills.some(skill => skill.name === name)) await includeBuiltin(name);
    for (const name of required) {
      if (!skills.some(skill => skill.name === name)) throw Error(`场景必需技能 ${name} 加载失败：请先安装或启用该技能`);
    }
    return {
      skills,
      bundles,
      diagnostics,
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
  @Public() @Get('capabilities') capabilities() { return skillPackageLimits; }
  @Post() @RouteConfig({ bodyLimit: skillPackageBodyLimit }) install(@Req() req: Request, @Body() body: unknown) {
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
