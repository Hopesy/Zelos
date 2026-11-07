import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile, lstat, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { skillPackageSchema, validateSkillFiles, skillChecksum } from "../skill-bundle.js";
import type { DeviceCall } from "../device-execution.js";
import { z } from 'zod';
import { discoveredSkillSchema } from '../workspace-skill-snapshot.js';
import { skillCacheDirectory } from '../workspace-internals.js';
import {skillRuntimeBinding} from '../skill-runtime.js';

type Guard = (path: string, write?: boolean) => Promise<string>;
type PinnedSkill = { name: string; checksum: string; path: string; entryPath?:string; files: { path: string; hash: string; size: number }[] };
const hash = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");

/** Run manifests live in private executor state, outside the granted directory. */
export class LocalSkills {
  constructor(private stateDir: string) {}
  private manifest(call: DeviceCall) {
    return join(this.stateDir, "skills", hash(JSON.stringify([call.workspaceId, call.taskId, call.runId])) + ".json");
  }
  private async load(call: DeviceCall): Promise<PinnedSkill[]> {
    return readFile(this.manifest(call), "utf8").then(JSON.parse).catch((error: any) => { if (error.code !== "ENOENT") throw error; return []; });
  }
  private async verify(skill: PinnedSkill, guard: Guard, signal: AbortSignal, base = skill.path) {
    for (const file of skill.files) {
      signal.throwIfAborted();
      try {
        const path = await guard(`${base}/${file.path}`), stat = await lstat(path);
        if (!stat.isFile() || stat.size !== file.size || hash(await readFile(path)) !== file.hash) throw Error("内容变化");
      } catch (error) {
        signal.throwIfAborted();
        throw Error(`技能 ${skill.name} 的固定版本缺失或被修改：${file.path}。请恢复文件或重新发起任务，不能继续使用变更后的脚本。`);
      }
    }
  }
  async verifyRun(call: DeviceCall, guard: Guard, signal: AbortSignal) {
    for (const skill of await this.load(call)) await this.verify(skill, guard, signal);
  }
  async runtime(call:DeviceCall,name:string,guard:Guard,signal:AbortSignal){
    const skill=(await this.load(call)).find(item=>item.name===name);
    if(!skill)throw Error('该技能尚未在本次任务加载，请先选择或启用技能');
    const entry = skill.entryPath || 'SKILL.md', prefix = dirname(entry).replaceAll('\\','/');
    if(!skill.files.some(file=>file.path===(prefix==='.'?'runtime.json':prefix+'/runtime.json')))throw Error('该技能未声明独立运行环境');
    await this.verify(skill,guard,signal);
    return skillRuntimeBinding(await guard(prefix==='.'?skill.path:`${skill.path}/${prefix}`));
  }
  async install(call: DeviceCall, guard: Guard, signal: AbortSignal) {
    if (!/^[a-f0-9-]{36}$/i.test(call.runId)) throw Error("技能运行标识无效");
    const automatic = typeof call.args?.entryPath === 'string';
    const bundle = automatic ? discoveredSkillSchema.omit({ path: true }).extend({ name: z.string().min(1).max(32768) }).parse(call.args) : { ...skillPackageSchema.parse(call.args), entryPath: undefined };
    validateSkillFiles(bundle.files, bundle.entryPath);
    const checksum = skillChecksum(bundle.files);
    if (checksum !== call.args.checksum) throw Error("技能包校验失败");
    const skills = await this.load(call), previous = skills.find(skill => skill.name === bundle.name);
    // Immutable content addresses keep an unchanged skill's path stable across
    // runs. Run manifests still pin and verify every file before execution.
    // The executor/project roots already carry long identities. Keep the leaf
    // short so native Windows interpreters can import adjacent Skill modules.
    // The full identity and every file hash are checked before reusing a leaf;
    // a shortened address collision fails instead of selecting other content.
    const identity = JSON.stringify({ checksum, name: bundle.name, entryPath: bundle.entryPath || 'SKILL.md' });
    const path = previous?.path || `${skillCacheDirectory}/${hash(identity).slice(0,32)}`;
    const identityPath = `${path}/.zelos-skill-identity.json`;
    if (previous && previous.checksum !== checksum) throw Error("运行中的技能版本已固定，不能覆盖");
    const pinned: PinnedSkill = { name: bundle.name, checksum, path, entryPath:bundle.entryPath, files: bundle.files.map(file => { const bytes = Buffer.from(file.data, "base64"); return { path: file.path, hash: hash(bytes), size: bytes.length }; }) };
    const target = await guard(path, true);
    const exists = await lstat(target).then(() => true).catch((error: any) => { if (error.code !== "ENOENT") throw error; return false; });
    const verifyIdentity = async () => {
      if (await readFile(await guard(identityPath), 'utf8') !== identity) throw Error('技能缓存标识冲突，请清理该缓存后重试');
    };
    if (previous || exists) {
      // Existing run manifests retain their original cache path and format.
      if (!previous) await verifyIdentity();
      await this.verify(pinned, guard, signal);
    }
    else {
      // A package is visible only after every file has been checked. Never merge
      // an updated package into an existing run's directory.
      const staging = `${path}.staging-${randomUUID()}`;
      await mkdir(await guard(staging, true), { recursive: true });
      try {
        for (const file of bundle.files) {
          signal.throwIfAborted();
          const destination = await guard(`${staging}/${file.path}`, true);
          await mkdir(await guard(dirname(destination), true), { recursive: true });
          await writeFile(await guard(destination, true), Buffer.from(file.data, "base64"), { flag: "wx" });
        }
        await writeFile(await guard(`${staging}/.zelos-skill-identity.json`, true), identity, { flag: 'wx' });
        await this.verify(pinned, guard, signal, staging);
        signal.throwIfAborted();
        try { await rename(await guard(staging), await guard(path, true)); }
        catch (error: any) {
          // Concurrent CLI sessions may publish the same immutable package.
          // Accept the winner only after checking its complete contents.
          if (!['EEXIST', 'ENOTEMPTY', 'EPERM'].includes(error.code)) throw error;
          await verifyIdentity();
          await this.verify(pinned, guard, signal);
        }
      } finally {
        // guard resolves and checks that recursive cleanup stays inside the grant.
        await rm(await guard(staging, true), { recursive: true, force: true });
      }
    }
    if (!previous) {
      const manifest = this.manifest(call), temp = manifest + "." + randomUUID() + ".tmp";
      await mkdir(dirname(manifest), { recursive: true });
      await writeFile(temp, JSON.stringify([...skills, pinned]), { flag: "wx", mode: 0o600 });
      await rename(temp, manifest);
    }
    const baseDir = await guard(path);
    const entryPath = bundle.entryPath || 'SKILL.md';
    return { name: bundle.name, checksum, path: path + '/' + entryPath, baseDir, filePath: await guard(path + '/' + entryPath), files: bundle.files.length };
  }
}
