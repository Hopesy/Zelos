import { lstat } from "./guarded-fs.mjs";
import { resolve, relative, sep } from "node:path";
/** All exposed tools resolve beneath one task directory. No built-in shell or extension loading. */
export async function workspacePath(root: string, input: string) {
  const parts = input.replaceAll("\\", "/").split("/");
  if (
    !input ||
    input.length > 240 ||
    parts.some((p) => !p || p === ".." || p === "." || /[:\x00-\x1f]/.test(p))
  )
    throw new Error("文件路径必须位于当前任务工作空间内");
  const path = resolve(root, ...parts),
    rel = relative(root, path);
  if (rel.startsWith(".." + sep) || rel === ".." || !rel)
    throw new Error("无法访问工作空间之外的文件");
  let current = root;
  for (const part of parts) {
    current = resolve(current, part);
    const stat = await lstat(current).catch((e: NodeJS.ErrnoException) => {
      if (e.code !== "ENOENT") throw e;
      return undefined;
    });
    if (stat?.isSymbolicLink()) throw new Error("不允许访问符号链接");
  }
  return path;
}
