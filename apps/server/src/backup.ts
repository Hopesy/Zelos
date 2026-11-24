// Operator-only offline archive. No HTTP endpoint exposes instance-wide data.
import "reflect-metadata";
import {
  randomBytes,
  scrypt,
  createCipheriv,
  createDecipheriv,
  createHash,
} from "node:crypto";
import { promisify } from "node:util";
import { gzip, gunzip } from "node:zlib";
import {
  readFile,
  writeFile,
  readdir,
  mkdir,
  lstat,
  realpath,
} from "./guarded-fs.mjs";
import { resolve, relative, sep, isAbsolute } from "node:path";
import { Config } from "./config.js";
import { Database } from "./database.js";
import { storage,atomicFile } from './storage.js';
import {backfillTaskFiles} from './task-file-references.js';
import {writePluginIndex} from './resource-files.js';
const derive = promisify(scrypt),
  zip = promisify(gzip),
  unzip = promisify(gunzip);
const magic = Buffer.from("ZELOS_BACKUP_1\n"),
  MAX = 256 * 1024 * 1024;
const tables = [
  "users",
  "service_accounts",
  "model_profiles",
  "service_resource_profiles",
  "teams",
  "team_members",
  "team_invites",
  "projects",
  "models",
  "model_credentials",
  "llama_operations",
  "execution_devices",
  "workspace_catalog",
  "pi_packages",
  "pi_package_state",
  "pi_package_deployments",
  "pi_package_cleanup",
  "pi_package_overrides",
  "schedules",
  "tasks",
  "task_model_bindings",
  "task_resource_bindings",
  "assistants",
  "assistant_operations",
  "assistant_events",
  "assistant_responsibilities",
  "assistant_wakeups",
  "assistant_followups",
  "assistant_notes",
  "assistant_browsers",
  "assistant_subscriptions",
  "assistant_external_events",
  "cloud_environments",
  "task_attempts",
  "agent_messages",
  "mcp_servers",
  "mcp_oauth",
  "mcp_workspace_overrides",
  "conversation_views",
  "tool_results",
  "tool_result_assets",
  "command_logs",
  "command_log_chunks",
  "execution_calls", "execution_releases",
  "task_tool_permissions",
  "messages",
  "events",
  "files",
  "task_file_references",
  "a2a_credentials",
  "a2a_tasks",
  "a2a_activity",
  "a2a_messages",
  "a2a_uploads",
  "artifact_shares",
  "conversation_shares",
  "skills",
  "memories",
  "service_configs",
  "integration_jobs",
  "usage_entries",
  "audit_log",
  "memory_suggestions",
  "notifications",
  "sessions",
  "auth_email_codes",
  "auth_email_sends",
];
const hash = (b: Buffer) => createHash("sha256").update(b).digest("hex");
function password(value: string) {
  if (value.length < 16 || value.length > 1024)
    throw Error("备份口令需要 16–1024 个字符");
}
function safePath(root: string, name: string) {
  if (
    !name ||
    name.includes("\\") ||
    name.includes(":") ||
    name.split("/").some((p) => !p || p === "." || p === "..") ||
    /[\x00-\x1f]/.test(name) ||
    isAbsolute(name)
  )
    throw Error("备份包含非法路径");
  const path = resolve(root, ...name.split("/"));
  if (!path.startsWith(root + sep)) throw Error("备份路径越界");
  return path;
}
function portable(root: string, path: string) {
  const name = relative(root, path).split(sep).join("/");
  safePath(root, name);
  return name;
}
async function layout(db: Database) {
  const columns = await db.rows(
    // Migration markers are recreated by Database; archives contain user data.
    "SELECT table_name,column_name,data_type FROM information_schema.columns WHERE table_schema='public' AND table_name NOT IN ('schema_migrations','harness_schema') ORDER BY table_name,ordinal_position",
  );
  const names = [...new Set(columns.map((c) => c.table_name))];
  if (names.some((n) => !tables.includes(n)))
    throw Error("数据库包含未知表，请升级备份程序");
  return columns;
}
export async function createBackup(
  dataDir: string,
  databaseUrl: string,
  passphrase: string,
) {
  password(passphrase);
  const root = await realpath(dataDir);
  if (!process.env.ENCRYPTION_KEY)
    await lstat(storage.servicePath(root,'key'));
  const config = new Config(),
    db = new Database(config);
  if (config.dataDir !== resolve(dataDir) || config.databaseUrl !== databaseUrl)
    throw Error("备份配置不一致");
  await db.onModuleInit();
  try {
    if(!databaseUrl&&storage.unified(root)&&(await db.rows("SELECT nspname FROM pg_namespace WHERE nspname LIKE 'cli_%'")).length)throw Error('当前目录包含 CLI 历史，请使用 zelos storage backup --destination <新目录> 完整备份');
    const schema = await layout(db),
      rows: Record<string, any[]> = {};
    let rowCount = 0;
    await db.transaction(async (tx) => {
      for (const table of tables) {
        rows[table] = table.startsWith('auth_email_') ? [] : (await tx.query(`SELECT * FROM "${table}"`)).rows;
        rowCount += rows[table]!.length;
        if (rowCount > 100000)
          throw Error("备份超过 100,000 条记录，请使用数据库原生备份");
      }
    });
    // Reinstall executable packages explicitly after restore; cache trees can
    // contain platform binaries and symlinks, unlike durable conversation data.
    for(const plugin of rows.pi_packages!){plugin.enabled=false;plugin.metadata={...plugin.metadata,restoreRequired:true};}
    rows.pi_package_deployments=[];
    rows.pi_package_cleanup=[];
    rows.execution_releases=[];
    for(const state of rows.pi_package_state!){state.operation={};state.runtimes={};}
    const files: any[] = [];
    const configuredCoordinator = process.env.ZELOS_STORAGE_CONTROL_DIR ? resolve(process.env.ZELOS_STORAGE_CONTROL_DIR) : null;
    const pathKey = (path:string) => process.platform === 'win32' ? path.toLowerCase() : path;
    let size = 0;
    async function walk(path: string) {
      for (const entry of await readdir(path, { withFileTypes: true })) {
        if (configuredCoordinator && (pathKey(resolve(path,entry.name)) === pathKey(configuredCoordinator) ||
          pathKey(path) === pathKey(configuredCoordinator) && /^control\.sqlite(?:-wal|-shm|\.emergency-reserve(?:\.lock)?)?$/.test(entry.name))) continue;
        const sub=relative(root,resolve(path,entry.name)).replaceAll('\\','/');
        if(storage.unified(root)&&(/^state\/(postgres|backups|legacy|executors|maintenance|storage-control)(\/|$)/.test(sub)||/^state\/(\.zelos\.lock|database-broker\.json|database\.sock|\.database-start\.lock)$/.test(sub)||sub==='state/auth/encryption.key'||/^state\/state\.sqlite(?:-wal|-shm|\.emergency-reserve(?:\.lock)?)?$/.test(sub)||sub==='cache'||sub==='logs'||sub==='deployments'||/^accounts\/[^/]+\/cache$/.test(sub)||/^(?:accounts\/[^/]+\/)?plugins\/packages$/.test(sub)))continue;
        if (
          path === root &&
          ["postgres", ".zelos.lock", ".encryption-key", ".zelos-storage-control", "plugins"].includes(entry.name)
        )
          continue;
        const full = resolve(path, entry.name),
          stat = await lstat(full);
        if (stat.isSymbolicLink()) throw Error("备份拒绝符号链接");
        if (stat.isDirectory()) await walk(full);
        else if (stat.isFile()) {
          size += stat.size;
          if (size > 128 * 1024 * 1024 || files.length >= 10000)
            throw Error("文件超过 128 MB 或 10,000 个，请使用文件卷备份");
          const bytes = await readFile(full);
          files.push({
            name: portable(root, full),
            size: bytes.length,
            sha256: hash(bytes),
            data: bytes.toString("base64"),
          });
        } else throw Error("数据目录包含特殊文件");
      }
    }
    await walk(root);
    for (const file of rows.files!) {
      if (file.device_id) { file.path = ""; continue; }
      file.path = portable(root, file.path);
      if (!files.some((f) => f.name === file.path))
        throw Error("数据库引用的文件缺失，未生成备份");
    }
    for (const share of rows.artifact_shares!) {
      share.path = portable(root, share.path);
      if (!share.revoked && !files.some(f => f.name === share.path)) throw Error("数据库引用的分享快照缺失，未生成备份");
    }
    for (const environment of rows.cloud_environments!) environment.root=portable(root, environment.root);
    for (const task of rows.tasks!)
      if (task.session_path)
        task.session_path = portable(root, task.session_path);
    const payload = Buffer.from(
      JSON.stringify({
        format: "zelos-backup",
        version: 1,
        created: new Date().toISOString(),
        originalRoot: root,
        key: config.secret.toString("base64"),
        schema,
        rows,
        files,
      }),
    );
    if (payload.length > MAX) throw Error("备份内容超过 256 MB");
    const salt = randomBytes(16),
      iv = randomBytes(12),
      key = (await derive(passphrase, salt, 32)) as Buffer,
      cipher = createCipheriv("aes-256-gcm", key, iv);
    cipher.setAAD(magic);
    const body = Buffer.concat([
      cipher.update(await zip(payload)),
      cipher.final(),
    ]);
    return Buffer.concat([magic, salt, iv, cipher.getAuthTag(), body]);
  } finally {
    await db.onApplicationShutdown();
  }
}
export async function inspectBackup(bytes: Buffer, passphrase: string) {
  password(passphrase);
  if (bytes.length > MAX || !bytes.subarray(0, magic.length).equals(magic))
    throw Error("不是受支持的 Zelos 备份");
  const offset = magic.length;
  let bundle: any;
  try {
    const key = (await derive(
        passphrase,
        bytes.subarray(offset, offset + 16),
        32,
      )) as Buffer,
      decipher = createDecipheriv(
        "aes-256-gcm",
        key,
        bytes.subarray(offset + 16, offset + 28),
      );
    decipher.setAAD(magic);
    decipher.setAuthTag(bytes.subarray(offset + 28, offset + 44));
    const raw = Buffer.concat([
      decipher.update(bytes.subarray(offset + 44)),
      decipher.final(),
    ]);
    bundle = JSON.parse(
      (await unzip(raw, { maxOutputLength: MAX })).toString("utf8"),
    );
  } catch {
    throw Error("备份口令错误、文件损坏或内容超出上限");
  }
  if (
    bundle.format !== "zelos-backup" ||
    bundle.version !== 1 ||
    Buffer.from(bundle.key || "", "base64").length !== 32 ||
    !Array.isArray(bundle.files) ||
    !Array.isArray(bundle.schema) ||
    !bundle.rows
  )
    throw Error("备份结构无效");
  if (
    !Object.hasOwn(bundle.rows, "notifications") &&
    !bundle.schema.some(
      (c: any) =>
        c.table_name === "notifications" ||
        (c.table_name === "schedules" &&
          ["last_error", "last_attempt"].includes(c.column_name)),
    )
  ) {
    bundle.rows.notifications = [];
  }
  for (const table of ["task_file_references", "assistant_subscriptions", "assistant_external_events", "assistant_browsers", "cloud_environments", "assistant_responsibilities", "assistant_followups", "assistant_notes", "assistants", "assistant_operations", "assistant_events", "assistant_wakeups", "task_attempts", "agent_messages", "pi_package_state", "pi_package_cleanup", "pi_package_deployments", "pi_package_overrides", "llama_operations", "pi_packages", "model_credentials", "workspace_catalog", "task_tool_permissions", "artifact_shares", "execution_devices", "execution_calls", "execution_releases", "mcp_servers", "mcp_oauth", "mcp_workspace_overrides", "tool_results", "tool_result_assets", "command_logs", "command_log_chunks", "conversation_views"])
    if (!Object.hasOwn(bundle.rows, table) && !bundle.schema.some((c: any) => c.table_name === table)) bundle.rows[table] = [];
  for (const name of ['service_resource_profiles','task_resource_bindings','service_accounts','model_profiles','task_model_bindings','auth_email_codes','auth_email_sends','a2a_credentials','a2a_tasks','a2a_activity','a2a_messages','a2a_uploads','conversation_shares']) {
    if (!Object.hasOwn(bundle.rows,name) && !bundle.schema.some((c:any) => c.table_name === name)) bundle.rows[name] = [];
  }
  if (Object.keys(bundle.rows).sort().join() !== [...tables].sort().join())
    throw Error("备份数据表无效");
  const names = new Set<string>();
  let size = 0;
  for (const file of bundle.files) {
    safePath(resolve("backup-validation"), file.name);
    const folded = file.name.toLowerCase();
    if (
      names.has(folded) ||
      file.name === ".encryption-key" ||
      /^(?:state\/storage-control|\.zelos-storage-control)(?:\/|$)/i.test(file.name) ||
      file.name.startsWith("postgres/") ||
      (/^state\/state\.sqlite(?:-wal|-shm|\.emergency-reserve(?:\.lock)?)?$/.test(file.name)) || file.name.startsWith('state/postgres/') || file.name==='state/auth/encryption.key' ||
      file.name.startsWith(".zelos.lock")
    )
      throw Error("备份存在重复或保留路径");
    names.add(folded);
    const data = Buffer.from(file.data, "base64");
    size += data.length;
    if (data.length !== file.size || hash(data) !== file.sha256)
      throw Error("备份文件校验不通过");
  }
  if (size > 128 * 1024 * 1024 || names.size > 10000)
    throw Error("备份文件超出上限");
  let rowCount = 0;
  for (const table of tables) {
    if (!Array.isArray(bundle.rows[table])) throw Error("备份数据表无效");
    rowCount += bundle.rows[table].length;
  }
  if (rowCount > 100000) throw Error("备份数据超过 100,000 条记录");
  for (const file of bundle.rows.files) {
    if (file.device_id) {
      if (file.path !== "") throw Error("本机成果元数据不应包含云端文件路径");
    } else if (!names.has(file.path.toLowerCase())) throw Error("备份缺少资料文件");
  }
  for (const share of bundle.rows.artifact_shares)
    if (!share.revoked && !names.has(share.path.toLowerCase())) throw Error("备份缺少分享快照");
  for (const task of bundle.rows.tasks)
    if (task.session_path && !names.has(task.session_path.toLowerCase()))
      throw Error("备份缺少任务会话");
  return bundle;
}
export async function restoreBackup(
  bytes: Buffer,
  passphrase: string,
  dataDir: string,
  databaseUrl: string,
) {
  const bundle = await inspectBackup(bytes, passphrase),
    root = resolve(dataDir);
  const existing = await lstat(root).catch((e: any) => {
    if (e.code === "ENOENT") return null;
    throw e;
  });
  if (
    existing &&
    (!existing.isDirectory() ||
      existing.isSymbolicLink() ||
      (await readdir(root)).length)
  )
    throw Error("恢复目标必须是新的空目录，不会覆盖现有数据");
  if (process.env.ENCRYPTION_KEY && process.env.ENCRYPTION_KEY !== bundle.key)
    throw Error("ENCRYPTION_KEY 与备份不匹配，请使用备份密钥或取消该环境变量");
  await mkdir(root, { recursive: true });
  const layoutFile=bundle.files.find((file:any)=>file.name==='state/layout.json');
  if(layoutFile){const value=JSON.parse(Buffer.from(layoutFile.data,'base64').toString('utf8'));if(![2,3].includes(value.version)||!['accounts','local'].includes(value.scope))throw Error('备份存储布局无效');await atomicFile(resolve(root,'state','layout.json'),value);}
  const encryptionFile=storage.servicePath(root,'key');await mkdir(resolve(encryptionFile,'..'),{recursive:true});
  await writeFile(encryptionFile, bundle.key, {
    flag: "wx",
    mode: 0o600,
  });
  const config = new Config(),
    db = new Database(config);
  if (config.dataDir !== root || config.databaseUrl !== databaseUrl)
    throw Error("恢复配置不一致");
  await db.onModuleInit();
  try {
    const schema = await layout(db);
    // Allow only known additive migrations; compare column identities, not the
    // physical ALTER order (fresh and upgraded PostgreSQL databases differ).
    const additions: Record<string, Record<string, unknown>> = {
      execution_calls: {run_id:null}, execution_releases: {requested:true},
      agent_messages: { invalidated_at: null },
      assistant_subscriptions: { provider: "webhook", event_types: ["release"], creation_key:null, creation_digest:null },
      assistant_followups: { cancelled_at: null },
      assistant_events: { sequence: 1 }, task_attempts: { snapshot: {} },
      schedules: { last_error: null, last_attempt: null, workspace_id: null, waiting_for_device: false },
      assistants: { memory_version: 1 }, assistant_wakeups: { responsibility_id: null },
      tasks: { execution_released_run_id:null, project_relations: null, project_run: null, project_sources: null, project_delivery: null, coordination_id: null, trigger_event_id: null, assistant_observation: null, responsibility_id: null, responsibility_version: null, execution_epoch: 0, stop_requested_at: null, instruction_version: 1, kind: "task", assistant_id: null, assistant_version: null, agent_state: {}, workspace_id: null, permission_mode: "default", conversation_view_id: null, resource_refresh:{}, file_checkpoint_operation:{}, extension_operation:{}, parent_task_id:null,parent_tool_call_id:null,subtask_index:null,subtask_spec:null,model_provider:null,model_catalog:{},plugin_bootstrap:{} }, models: { options: {}, request_headers: "", account_provider:null }, users: { recovery_hash: null },
      files: { search_text: '', search_status: 'pending', search_error: null, search_revision: 0, relative_path: null, artifact_key: null, version: 1, content_hash: null, device_id: null, execution_workspace_id: null },
      workspace_catalog: { execution_target: 'cloud', device_id: null,plugin_operation:{},plugin_runtime:{},runtime_settings:{},instructions:'' },
      projects:{legacy_document_id:null},
      mcp_servers:{capabilities:{},tool_exposure:{},tool_exposure_order:[],extension_task_id:null,extension_path:null,extension_active:false,account_migrated:false,legacy_scope:null},
      skills: { package_files: [],package_path:null,package_checksum:null },
      tool_result_assets:{object_hash:null},
      pi_packages: {installation:'',filters:{},scope:'workspace',execution_target:'cloud',bundle:null},
      command_logs: { source: 'cloud', local_context: null },
    };
    additions.users!.email_verified_at = null;
    const identity = (c: any) => `${c.table_name}.${c.column_name}`;
    const current = new Map(schema.map(c => [identity(c), c.data_type]));
    const archived = new Map(bundle.schema.map((c: any) => [identity(c), c.data_type]));
    if (archived.size !== bundle.schema.length || bundle.schema.some((c: any) => current.get(identity(c)) !== c.data_type))
      throw Error('数据库结构版本不匹配，请使用与备份匹配的 Zelos 版本');
    for (const column of schema) {
      if (archived.has(identity(column))) continue;
      if (['service_resource_profiles','task_resource_bindings','service_accounts','model_profiles','task_model_bindings'].includes(column.table_name) && !bundle.rows[column.table_name].length && !bundle.schema.some((c:any)=>c.table_name===column.table_name)) continue;
      if (column.table_name === 'conversation_shares' && !bundle.rows.conversation_shares.length && !bundle.schema.some((c:any)=>c.table_name==='conversation_shares')) continue;
      if (column.table_name.startsWith('auth_email_') && !bundle.rows[column.table_name].length) continue;
      if (column.table_name.startsWith('a2a_') && !bundle.rows[column.table_name].length && !bundle.schema.some((c:any)=>c.table_name===column.table_name)) continue;
      if (column.table_name === 'notifications' && bundle.rows.notifications.length === 0 && !bundle.schema.some((c: any) => c.table_name === 'notifications')) continue;
      if (["task_file_references", "assistant_subscriptions", "assistant_external_events", "assistant_browsers", "cloud_environments", "assistant_responsibilities", "assistant_followups", "assistant_notes", "assistants", "assistant_operations", "assistant_events", "assistant_wakeups", "task_attempts", "agent_messages", "pi_package_state", "pi_package_cleanup", "pi_package_deployments", "pi_package_overrides", "llama_operations", "pi_packages", "model_credentials", "workspace_catalog", "task_tool_permissions", "artifact_shares", "execution_devices", "execution_calls", "execution_releases", "mcp_servers", "mcp_oauth", "mcp_workspace_overrides", "tool_results", "tool_result_assets", "command_logs", "command_log_chunks", "conversation_views"].includes(column.table_name) && bundle.rows[column.table_name].length === 0 && !bundle.schema.some((c: any) => c.table_name === column.table_name)) continue;
      const defaults = additions[column.table_name];
      if (!defaults || !Object.hasOwn(defaults, column.column_name)) throw Error('备份缺少未知数据库字段');
      for (const row of bundle.rows[column.table_name]) {
        if (Object.hasOwn(row, column.column_name)) throw Error('备份行结构不匹配');
        row[column.column_name] = column.table_name === "assistant_events" && column.column_name === "sequence" ? bundle.rows.assistant_events.indexOf(row)+1 : structuredClone(defaults[column.column_name]);
      }
    }
    bundle.schema = schema;
    for (const table of tables)
      if (await db.one(`SELECT 1 FROM "${table}" LIMIT 1`))
        throw Error("恢复目标数据库非空，已拒绝覆盖");
    for (const file of bundle.files) {
      if(file.name==='state/layout.json'||file.name==='logs/database-worker.log')continue;
      const path = safePath(root, file.name);
      await mkdir(resolve(path, ".."), { recursive: true });
      await writeFile(path, Buffer.from(file.data, "base64"), {
        flag: "wx",
        mode: 0o600,
      });
    }
    await db.transaction(async (tx) => {
      for (const table of tables) {
        if (table === "sessions" || table.startsWith('auth_email_')) continue;
        const columns = schema.filter((c) => c.table_name === table);
        for (const original of bundle.rows[table]) {
          const row = { ...original };
          if (table === "artifact_shares" || (table === "files" && !row.device_id)) row.path = safePath(root, row.path);
          if (table === "tasks" && row.session_path)
            row.session_path = safePath(root, row.session_path);
          if (
            ["tasks", "integration_jobs"].includes(table) &&
            ["queued", "running"].includes(row.status)
          ) {
            row.status = "interrupted";
            row.error = "从备份恢复，请检查后继续执行";
          }
          if (table === "cloud_environments") { row.root=safePath(root,row.root);row.state="sleeping";row.busy=false;row.preview_port=null; }
          if (table === "assistant_browsers") { row.mode="human";row.lease_id=null;row.task_id=null;row.observation_required=true;row.version++; }
          if (table === "assistants") { row.state = "paused"; row.version++; }
          if (table === "task_attempts" && row.state === 'active') { row.state='interrupted';row.finished=new Date().toISOString(); }
          if (table === "tasks") { delete row.agent_state?.restartPending; }
          if (table === "assistant_subscriptions") { row.enabled=false;row.secret=""; }
          if (table === "a2a_credentials") row.revoked=new Date().toISOString();
          if (table === "assistant_followups") row.enabled = false;
          if (table === "schedules") { row.enabled = false; row.waiting_for_device = false; }
          if (table === "mcp_servers") { row.enabled = false; row.extension_active=false; row.checked_at = null; row.catalog = []; row.error = null; }
          if (
            Object.keys(row).sort().join() !==
            columns
              .map((c) => c.column_name)
              .sort()
              .join()
          )
            throw Error("备份行结构不匹配");
          await tx.query(
            `INSERT INTO "${table}" (${columns.map((c) => '"' + c.column_name + '"').join(",")}) VALUES (${columns.map((_, i) => "$" + (i + 1)).join(",")})`,
            columns.map((c) =>
              c.data_type === "jsonb"
                ? JSON.stringify(row[c.column_name])
                : row[c.column_name],
            ),
          );
        }
      }
      await tx.query("SELECT setval(pg_get_serial_sequence('assistant_events','sequence'),GREATEST(COALESCE((SELECT max(sequence) FROM assistant_events),0),1),EXISTS(SELECT 1 FROM assistant_events))");
      await backfillTaskFiles(tx,{force:true});
      for (const table of ["events", "audit_log"])
        await tx.query(
          `SELECT setval(pg_get_serial_sequence('${table}','id'),GREATEST(COALESCE((SELECT max(id) FROM "${table}"),0),1),EXISTS(SELECT 1 FROM "${table}"))`,
        );
    });
    // Account package files are editable configuration; align their projection
    // with the disabled restore state before normal resource loading resumes.
    if(storage.unified(root)){
      const plugins=await db.rows("SELECT * FROM pi_packages WHERE scope='account' ORDER BY created");
      for(const owner of new Set<string>(plugins.map(plugin=>plugin.owner_id)))
        await writePluginIndex(storage.account(root,owner),plugins.filter(plugin=>plugin.owner_id===owner));
    }
    return {
      files: bundle.files.length,
      accounts: bundle.rows.users.length,
      created: bundle.created,
    };
  } finally {
    await db.onApplicationShutdown();
  }
}
