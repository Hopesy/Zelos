import { createHash, randomUUID } from "node:crypto";
import { lstat, mkdir, open, readFile, realpath, rename, unlink } from "node:fs/promises";
import { join, resolve } from "node:path";
import { putContent, getContent } from './content-store.js';

const hash = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");

/** Private, immutable copies. A hash is scoped to the granted root AND file path. */
export class LocalSnapshots {
  constructor(private stateDir: string) {}

  private async location(workspace: string, root: string, path: string, digest: string) {
    if (!/^[a-f0-9]{64}$/.test(digest)) throw Error("成果版本哈希无效");
    await mkdir(this.stateDir, { recursive: true });
    const state = await realpath(this.stateDir);
    if (state.toLowerCase() !== resolve(this.stateDir).toLowerCase()) throw Error("本机状态目录位置已变化");
    let folder = state;
    const normalizedRoot = process.platform === "win32" ? root.toLowerCase() : root;
    const normalizedPath = process.platform === "win32" ? path.toLowerCase() : path;
    for (const part of ["artifact-snapshots", hash(JSON.stringify([workspace, normalizedRoot])), hash(normalizedPath)]) {
      folder = join(folder, part);
      await mkdir(folder, { recursive: true });
      const info = await lstat(folder);
      if (!info.isDirectory() || info.isSymbolicLink()) throw Error("成果快照目录无效");
    }
    return join(folder, digest);
  }

  async get(workspace: string, root: string, path: string, digest: string, limit = 20 * 1024 * 1024) {
    const target = await this.location(workspace, root, path, digest);
    try {
      const info = await lstat(target);
      if (!info.isFile() || info.isSymbolicLink()) throw Error("成果快照不是普通文件");
      if (info.size > Math.max(limit,512)) throw Error("成果快照超过单次传输上限");
      let bytes = await readFile(target);
      if(bytes.length<512){let reference;try{reference=JSON.parse(bytes.toString('utf8'));}catch{}if(reference?.storageVersion===2&&reference.hash===digest)bytes=await getContent(this.stateDir,reference,limit);}
      if (bytes.length > limit || hash(bytes) !== digest) throw Error("成果快照校验失败，请核对本机文件");
      return bytes;
    } catch (error: any) {
      if (error.code === "ENOENT") return undefined;
      throw error;
    }
  }

  async put(workspace: string, root: string, path: string, bytes: Buffer) {
    if (bytes.length > 128 * 1024 * 1024) throw Error("本机成果快照上限为 128 MB");
    const digest = hash(bytes);
    if (await this.get(workspace, root, path, digest, 128 * 1024 * 1024)) return digest;
    const target = await this.location(workspace, root, path, digest);
    const temp = target + "." + randomUUID() + ".tmp";
    try {
      const handle = await open(temp, "wx", 0o600);
      try { await handle.writeFile(JSON.stringify({storageVersion:2,...await putContent(this.stateDir,bytes)})); await handle.sync(); } finally { await handle.close(); }
      await rename(temp, target);
    } finally { await unlink(temp).catch(error => { if (error.code !== "ENOENT") throw error; }); }
    return digest;
  }
}
