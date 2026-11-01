import type { Database } from './database.js';
import type { FilesService } from './files.js';
import { selectedProjectFiles } from './project-selection.js';

/** Shares the existing verified-delivery policy between tools and views. */
export async function authorizePresentationFile(db: Database, files: FilesService, task: any, id: string) {
  const parent = await db.one('SELECT * FROM tasks WHERE id=$1', [task.id]);
  const selected = parent?.project_sources && !parent.parent_task_id ? new Set((await selectedProjectFiles(db, parent)).map(file => file.id)) : null;
  const file = await files.get(task.owner_id, id);
  const child = file.task_id !== task.id ? await db.one(`SELECT c.id FROM tasks c JOIN tasks p ON p.id=c.parent_task_id AND p.coordination_id=c.coordination_id WHERE p.id=$1 AND c.id=$2 AND c.status='completed'`, [task.id, file.task_id]) : undefined;
  if ((file.task_id !== task.id && !(selected ? selected.has(file.id) : !!child)) || file.kind !== 'artifact') throw Error('只能展示本任务或本项目已校验版本的成果');
  return file;
}
