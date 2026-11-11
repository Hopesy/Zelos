import type { Sql } from './database.js';

export function manifestFileIds(value:any):string[]{
  return [...new Set([...(value?.file_ids||value?.fileIds||[]),...(value?.files||[]).map((file:any)=>file.id||file.fileId),
    ...(value?.references||[]).map((ref:any)=>ref.fileId),...(value?.sources||[]).flatMap(manifestFileIds),
    ...(value?.entries||[]).flatMap((entry:any)=>manifestFileIds(entry.delivery))].filter((id:any)=>typeof id==='string'))] as string[];
}

/** Immutable file versions remain protected for the lifetime of each task. */
export async function retainTaskFiles(sql: Sql, taskId: string, fileIds: string[], kind = 'input', {allowMissing=false}={}) {
  for (const fileId of new Set(fileIds)) await sql.query(`INSERT INTO task_file_references(task_id,file_id,kind)
    ${allowMissing||kind==='history'?"SELECT $1,id,$3 FROM files WHERE id=$2":"VALUES($1,$2,$3)"} ON CONFLICT(task_id,file_id) DO NOTHING`, [taskId,fileId,kind]);
}

/** Restore old references in bounded batches from the existing durable history. */
export async function backfillTaskFiles(sql: Sql, {force=false}={}) {
  if(!force&&(await sql.query("SELECT id FROM schema_migrations WHERE id='task-file-references-v1'")).rows.length)return;
  await sql.query(`INSERT INTO task_file_references(task_id,file_id,kind)
    SELECT task_id,id,'output' FROM files WHERE task_id IS NOT NULL ON CONFLICT(task_id,file_id) DO NOTHING`);
  const attach=async(task:string,ids:any)=>{for(const id of Array.isArray(ids)?ids:[])if(typeof id==='string')await sql.query(`INSERT INTO task_file_references(task_id,file_id,kind)
    SELECT $1,id,'history' FROM files WHERE id=$2 ON CONFLICT(task_id,file_id) DO NOTHING`,[task,id]);};
  let after='';
  for(;;){const rows=(await sql.query('SELECT id,file_ids,project_sources,project_delivery FROM tasks WHERE id>$1 ORDER BY id LIMIT 128',[after])).rows;
    for(const row of rows)await attach(row.id,[...manifestFileIds(row),...manifestFileIds(row.project_sources),...manifestFileIds(row.project_delivery)]);if(rows.length<128)break;after=rows.at(-1).id;}
  let event=0;
  for(;;){const rows=(await sql.query(`SELECT id,task_id,data FROM events WHERE id>$1 AND type IN ('message_attachments','agent_input','input_updated','project_sources','project_delivery','subtask_artifacts') ORDER BY id LIMIT 128`,[event])).rows;
    for(const row of rows)await attach(row.task_id,manifestFileIds(row.data));if(rows.length<128)break;event=Number(rows.at(-1).id);}
  await sql.query("INSERT INTO schema_migrations(id) VALUES('task-file-references-v1') ON CONFLICT DO NOTHING");
}
