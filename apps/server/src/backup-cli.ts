import { readFile, writeFile, mkdir, lstat } from "./guarded-fs.mjs";
import { resolve, dirname } from "node:path";
import { createRequire } from 'node:module';
import { createBackup, inspectBackup, restoreBackup } from "./backup.js";
const runtime = createRequire(import.meta.url)('../runtime-home.cjs');
const [command, archive] = process.argv.slice(2);
try {
  if (!["create", "verify", "restore"].includes(command || "") || !archive)
    throw Error(
      "用法：backup create|verify|restore <备份文件>，设置 DATA_DIR、DATABASE_URL 和 ZELOS_BACKUP_PASSPHRASE",
    );
  // Resolve operator configuration without populating a restore destination.
  const runtimeConfiguration = runtime.loadEnvironment({ initialize: false });
  const passphrase = process.env.ZELOS_BACKUP_PASSPHRASE || "";
  const path = resolve(archive),
    dataDir = runtimeConfiguration.dataDir,
    databaseUrl = process.env.DATABASE_URL || "";
  if (command === "create") {
    if (
      path === dataDir ||
      path.startsWith(dataDir + "/") ||
      path.startsWith(dataDir + "\\")
    )
      throw Error("备份文件必须保存在数据目录之外");
    const bytes = await createBackup(dataDir, databaseUrl, passphrase);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, bytes, { flag: "wx", mode: 0o600 });
    console.log("备份已加密保存：" + path);
  } else {
    if ((await lstat(path)).size > 256 * 1024 * 1024)
      throw Error("备份文件超过上限");
    const bytes = await readFile(path);
    if (command === "verify") {
      const bundle = await inspectBackup(bytes, passphrase);
      console.log(
        JSON.stringify({
          valid: true,
          created: bundle.created,
          files: bundle.files.length,
          accounts: bundle.rows.users.length,
        }),
      );
    } else
      console.log(
        JSON.stringify(
          await restoreBackup(bytes, passphrase, dataDir, databaseUrl),
        ),
      );
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : "备份操作失败");
  process.exitCode = 1;
}
