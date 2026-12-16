import type {Sql} from './database.js';
import {pendingInputSql} from './agent-input-state.js';

/** Legacy checks have no scope. Only recognize an explicit fixed-entry check;
 * unrelated execution/quality failures retain their original verdict. */
export function publicationCheck(check:any) {
  return check.scope==='project_output'||/deliverables[\\/].*manifest\.json/i.test(check.label||'')&&/标准|交付|入口/.test(check.label||'');
}
export async function canCompletePublishedProject(db:Sql,task:any,deliveryStatus:string) {
  const state=task.agent_state,failed=state?.checks?.filter((check:any)=>!check.passed)||[];
  if(task.status!=='blocked'||task.parent_task_id||!task.project_sources||deliveryStatus!=='complete'||
    !failed.length||!failed.every(publicationCheck)||state.question||state.responseIncomplete||state.contextRecoveryFailed||
    state.steps?.some((step:any)=>step.status!=='completed'))return false;
  const pending=await db.query(`SELECT id FROM (${pendingInputSql}) pending LIMIT 1`,[task.id]);
  if(pending.rows.length)return false;
  const children=await db.query(`SELECT c.id FROM tasks c WHERE c.parent_task_id=$1 AND c.coordination_id=$2 AND c.status<>'completed'
    AND NOT EXISTS(SELECT 1 FROM tasks r WHERE r.coordination_id=c.coordination_id AND r.subtask_spec->>'retryOf'=c.id) LIMIT 1`,[task.id,task.coordination_id]);
  if(children.rows.length)return false;
  const uncertain=await db.query("SELECT data FROM (SELECT DISTINCT ON(data->>'key') data FROM events WHERE task_id=$1 AND type='tool_receipt' ORDER BY data->>'key',id DESC) latest WHERE data->>'status'='started' LIMIT 1",[task.id]);
  if(uncertain.rows.length)return false;
  const reviews=await db.query("SELECT DISTINCT ON(data->>'source') data FROM events WHERE task_id=$1 AND type='artifact_review' ORDER BY data->>'source',id DESC",[task.id]);
  if(reviews.rows.some(row=>row.data.passed===false))return false;
  const jobs=await db.query("SELECT id FROM integration_jobs WHERE task_id=$1 AND status IN ('queued','running','failed','interrupted') LIMIT 1",[task.id]);
  if(jobs.rows.length)return false;
  const questions=await db.query("SELECT q.id FROM agent_messages q WHERE q.coordination_id=$1 AND q.kind='question' AND q.invalidated_at IS NULL AND NOT EXISTS(SELECT 1 FROM agent_messages a WHERE a.request_id=q.id AND a.kind='answer') LIMIT 1",[task.coordination_id]);
  return !questions.rows.length;
}
export function publishedExecution(state:any,manifest:any) {
  const {publicationPending,...settled}=state;
  return {...settled,outcome:'completed',phase:'completed',verificationNeeded:false,
    summary:'项目交付已完成，标准目录已发布。人工复核待完成。',
    checks:state.checks.map((check:any)=>!check.passed&&publicationCheck(check)?{...check,scope:'project_output',label:'标准交付目录已发布',passed:true,
      evidence:`宿主已发布 ${manifest.manifestPath}；版本 ${manifest.version}，revision ${manifest.revision}，${manifest.files.length} 个文件。`}:check)};
}
