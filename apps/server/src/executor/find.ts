import { loadPiInternal } from '../pi/compatibility.mjs';
import './tool-runtime.js';
import { spawn } from "node:child_process";
import { dirname, isAbsolute, join, relative } from 'node:path';
import { Minimatch } from "minimatch";

const { ensureTool } = await loadPiInternal('toolManager');

// Keep the hidden Windows process, excluded directories and traversal budget.
// Match Pi's root-relative glob rules. Pi owns the extra probe and truncation.
export async function windowsGlob(pattern: string, root: string, limit: number, signal: AbortSignal) {
  const executable = await ensureTool("fd");
  if (!executable) throw Error("文件查找工具不可用，请修复 Zelos 的运行环境");
  signal.throwIfAborted();
  const glob = pattern.replaceAll("\\", "/").replace(/^(?:\.\/)+/, "");
  const absolute = isAbsolute(glob);
  const matcher = new Minimatch(glob.replace(/\/\*\*$/, "/**/*"), {
    dot: true, noext: true, matchBase: !glob.includes("/"), nocase: glob === glob.toLowerCase(), nonegate: true, nocomment: true,
  });
  // --no-require-git is used only outside Git worktrees, matching Pi's behavior.
  const { access } = await import("node:fs/promises");
  let inGit = false;
  for (let path = root; ; path = dirname(path)) {
    if (await access(join(path, ".git")).then(() => true, () => false)) { inGit = true; break; }
    if (dirname(path) === path) break;
  }
  const args = ["--hidden", "--color=never", "--print0", "--exclude", ".git", "--exclude", "node_modules", ...(!inGit ? ["--no-require-git"] : []), "--", ".", root];
  const child = spawn(executable, args, { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
  let error: Error | undefined, stderr = "", remainder = "", count = 0, reached = false;
  const result: string[] = [];
  const closed = new Promise<number | null>(resolve => {
    child.on("error", value => { error = value; });
    child.on("close", resolve);
  });
  const abort = () => { child.kill(); };
  signal.addEventListener("abort", abort, { once: true });
  if (signal.aborted) abort();
  child.stderr.setEncoding("utf8"); child.stderr.on("data", value => { stderr = (stderr + value).slice(-4000); });
  child.stdout.setEncoding("utf8");
  try {
    for await (const chunk of child.stdout) {
      remainder += chunk;
      const paths = remainder.split("\0"); remainder = paths.pop()!;
      if (remainder.length > 32768) throw Error("文件查找返回路径过长");
      for (const path of paths) {
        if (++count > 100000) throw Error("目录包含超过 100000 个候选项，请缩小 find 的 path 范围");
        const candidate = (absolute ? path : relative(root, path)).replaceAll("\\", "/");
        if (matcher.match(candidate.replace(/\/$/, ""))) result.push(path);
        if (result.length >= limit) { reached = true; child.kill(); break; }
      }
      if (reached) break;
    }
    const code = await closed;
    signal.throwIfAborted();
    if (error) throw error;
    if (code !== 0 && !reached) throw Error(stderr || "本机 fd 查找失败");
    return result;
  } finally { signal.removeEventListener("abort", abort); if (child.exitCode === null) child.kill(); await closed; }
}
