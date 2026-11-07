// Separate-process fixture: only container bootstrap is isolated. The database,
// account encryption, HTTP, Pi session and tool pipeline use production code.
import { readFile } from 'node:fs/promises';
import { createApp } from '../../dist/app.js';
import { Database } from '../../dist/database.js';
import { TasksService } from '../../dist/tasks.js';
import { ServiceAccounts } from '../../dist/service-accounts.js';
import { ModelsService } from '../../dist/models.js';
import { ServiceResources } from '../../dist/service-resources.js';
import { SandboxService } from '../../dist/sandbox.js';
import { WorkspacesService } from '../../dist/workspaces.js';
import { PluginPackages } from '../../dist/plugin-packages.js';
import { McpService } from '../../dist/mcp.js';

for (const Type of [SandboxService, WorkspacesService, PluginPackages]) Type.prototype.onApplicationBootstrap = async () => {};
McpService.prototype.recoverContainers = async () => {};
const app = await createApp(true, { headless: true });
await app.listen(0, '127.0.0.1');
const origin = await app.getUrl(), db = app.get(Database), tasks = app.get(TasksService);
process.env.A2A_PUBLIC_URL = origin;
process.on('message', async ({ id, action, taskId, name }) => {
  try {
    let value;
    if (action === 'provision') {
      await new ServiceAccounts(db).ensure(name, async credentials => { value = credentials; }, 'full');
    } else if (action === 'start') {
      tasks.startQueue(); value = true;
    } else if (action === 'inspect') {
      const task = await db.one('SELECT * FROM tasks WHERE id=$1', [taskId]);
      const model = await app.get(ModelsService).resolveTask(task.owner_id, task.id);
      value = {
        task, model: { model: model.model, baseUrl: model.baseUrl },
        modelBinding: await db.one('SELECT metadata FROM task_model_bindings WHERE task_id=$1', [taskId]),
        resources: await app.get(ServiceResources).task(task.owner_id, taskId),
        messages: await db.rows('SELECT * FROM messages WHERE task_id=$1 ORDER BY created,id', [taskId]),
        receipts: await db.rows("SELECT id,data FROM events WHERE task_id=$1 AND type='tool_receipt' ORDER BY id", [taskId]),
        native: task.session_path ? await readFile(task.session_path, 'utf8') : '',
      };
    } else if (action === 'close') {
      await app.close(); process.send({ id, value: true }, () => process.exit(0)); return;
    } else throw Error('Unknown fixture command');
    process.send({ id, value });
  } catch (error) { process.send({ id, error: error.stack }); }
});
process.send({ ready: origin });
