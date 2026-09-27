// One-time, offline relocation after renaming a checkout directory.
// Never edits document contents or removes data. Saves affected metadata first.
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { resolve, join, relative, sep } from "node:path";
import {
  readdir,
  readFile,
  writeFile,
  mkdir,
  copyFile,
} from "node:fs/promises";
const root = fileURLToPath(new URL("../", import.meta.url));
process.chdir(join(root, "server"));
createRequire(new URL("../server/package.json", import.meta.url))(
  "dotenv/config",
);
const { Config } = await import("../server/dist/config.js");
const { Database } = await import("../server/dist/database.js");
const config = new Config(),
  db = new Database(config);
const oldRoot = resolve(process.argv[2] || join(root, "zelos-server", "data"));
const newRoot = config.dataDir;
if (oldRoot === newRoot) throw Error("Old and new paths are identical.");
const variants = [
  [oldRoot, newRoot],
  [oldRoot.replaceAll("\\", "/"), newRoot.replaceAll("\\", "/")],
];
function replace(value) {
  if (typeof value === "string") {
    for (const [oldPath, newPath] of variants)
      value = value
        .replaceAll(oldPath + sep, newPath + sep)
        .replaceAll(oldPath + "/", newPath + "/");
    for (const [oldPath, newPath] of variants)
      if (value === oldPath) value = newPath;
    return value;
  }
  if (Array.isArray(value)) return value.map(replace);
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [k, replace(v)]),
    );
  return value;
}
await db.onModuleInit();
try {
  const files = await db.rows("SELECT id,path FROM files");
  const tasks = await db.rows(
    "SELECT id,session_path FROM tasks WHERE session_path IS NOT NULL",
  );
  const affectedFiles = files.filter((row) => replace(row.path) !== row.path);
  const affectedTasks = tasks.filter(
    (row) => replace(row.session_path) !== row.session_path,
  );
  const backup = join(
    newRoot,
    ".layout-backup",
    new Date().toISOString().replaceAll(":", "-"),
  );
  const runtimeFiles = [];
  async function scan(directory) {
    for (const entry of await readdir(directory, { withFileTypes: true }).catch(
      (e) => {
        if (e.code === "ENOENT") return [];
        throw e;
      },
    )) {
      if (entry.isSymbolicLink()) continue;
      const path = join(directory, entry.name);
      if (entry.isDirectory()) await scan(path);
      else if (entry.name.endsWith(".jsonl")) {
        const before = await readFile(path, "utf8");
        const after = before
          .split("\n")
          .map((line) =>
            line.trim() ? JSON.stringify(replace(JSON.parse(line))) : line,
          )
          .join("\n");
        if (
          after !== before &&
          variants.some(
            ([oldPath]) =>
              before.includes(oldPath) ||
              before.includes(oldPath.replaceAll("\\", "\\\\")),
          )
        )
          runtimeFiles.push({ path, before, after });
      }
    }
  }
  await scan(join(newRoot, "runtime"));
  if (affectedFiles.length || affectedTasks.length || runtimeFiles.length) {
    await mkdir(backup, { recursive: true });
    await writeFile(
      join(backup, "paths.json"),
      JSON.stringify(
        { oldRoot, newRoot, files: affectedFiles, tasks: affectedTasks },
        null,
        2,
      ),
    );
    for (const file of runtimeFiles) {
      const target = join(backup, relative(newRoot, file.path));
      await mkdir(resolve(target, ".."), { recursive: true });
      await copyFile(file.path, target);
    }
    await db.transaction(async (tx) => {
      for (const row of affectedFiles)
        await tx.query("UPDATE files SET path=$2 WHERE id=$1", [
          row.id,
          replace(row.path),
        ]);
      for (const row of affectedTasks)
        await tx.query("UPDATE tasks SET session_path=$2 WHERE id=$1", [
          row.id,
          replace(row.session_path),
        ]);
    });
    for (const file of runtimeFiles) await writeFile(file.path, file.after);
  }
  console.log(
    JSON.stringify({
      files: affectedFiles.length,
      sessions: affectedTasks.length,
      transcripts: runtimeFiles.length,
      metadataBackup:
        affectedFiles.length || affectedTasks.length || runtimeFiles.length
          ? backup
          : null,
    }),
  );
} finally {
  await db.onApplicationShutdown();
}
