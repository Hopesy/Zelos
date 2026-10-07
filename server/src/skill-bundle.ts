import { createHash } from "node:crypto";
import { z } from "zod";

export const skillPackageSchema = z.object({
  name: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).max(64),
  files: z.array(z.object({ path: z.string().min(1).max(180), data: z.string().max(1_400_000) })).min(1).max(80),
});
export type PackageFile = z.infer<typeof skillPackageSchema>["files"][number];
export function validateSkillFiles(files: PackageFile[], entryPath?: string) {
  if (!Array.isArray(files) || !files.length || files.length > (entryPath ? 512 : 80)) throw Error("技能文件数量无效");
  let bytes = 0;
  const names = new Set<string>();
  for (const file of files) {
    if (typeof file.path !== "string" || file.path.length > 180 || typeof file.data !== "string" || file.data.length > (entryPath ? 5_600_000 : 1_400_000) || file.path.includes("\\") ||
      file.path.split("/").some(p => !p || p === "." || p === ".." || /[<>:\"|?*\x00-\x1f]/.test(p) || /[. ]$/.test(p) || /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(p))) throw Error("技能文件路径无效");
    const key = file.path.toLowerCase();
    if (names.has(key)) throw Error("技能文件路径重复");
    names.add(key);
    const decoded = Buffer.from(file.data, "base64");
    if (decoded.toString("base64") !== file.data) throw Error("技能文件编码无效");
    bytes += decoded.length;
    if (bytes > (entryPath ? 4 : 1) * 1024 * 1024) throw Error(entryPath ? '技能快照超出传输容量' : "每个技能包最多 1 MB");
  }
  for (const name of names) {
    const parts = name.split("/");
    for (let i = 1; i < parts.length; i++) if (names.has(parts.slice(0, i).join("/"))) throw Error("技能文件与目录路径冲突");
    if (!entryPath && name.endsWith("/skill.md")) throw Error("一个包只导入一个技能");
  }
  if (!files.some(f => f.path === (entryPath || 'SKILL.md'))) throw Error("技能包缺少入口说明文件");
  return bytes;
}
// Stable across JSONB key ordering and directory-picker enumeration order.
export const skillChecksum = (files: PackageFile[]) => createHash("sha256").update(JSON.stringify([...files].sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0).map(file => [file.path, file.data]))).digest("hex");
