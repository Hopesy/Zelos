import { randomUUID } from 'node:crypto';
import type { Sql } from './database.js';
import type { Delegation } from './agent-subtasks.js';
import { permissionDigest } from './tool-permissions.js';
import { projectResumeBlock, reconcileUnstartedProjectCalls } from './project-recovery.js';
import { invalidateAgentQuestions } from './agent-message-history.js';

type Spec = Delegation['tasks'][number];

/** Called with the owner lock held. A stopped task is not necessarily an unused
 * task: refuse replacement once a session, tool call or artifact exists. */
async function unusedStartup(tx: Sql, task: any) {
  if (task.session_path || task.output || task.agent_state?.question ||
      task.agent_state?.turns || task.agent_state?.tools || task.agent_state?.tokens) return false;
  const evidence = await tx.query(`SELECT 1 FROM events WHERE task_id=$1 AND type IN
    ('tool_start','tool_end','tool_receipt','message','message_link','native_message','input_delivered','usage')
    UNION ALL SELECT 1 FROM messages WHERE task_id=$1 AND role<>'user'
    UNION ALL SELECT 1 FROM files WHERE task_id=$1
    UNION ALL SELECT 1 FROM tasks WHERE parent_task_id=$1
    UNION ALL SELECT 1 FROM integration_jobs WHERE task_id=$1
    UNION ALL SELECT 1 FROM execution_calls WHERE task_id=$1 AND status NOT IN ('failed','cancelled')
    LIMIT 1`, [task.id]);
  return !evidence.rows.length;
}

/** Forget obsolete pending failure notices without altering already-delivered
 * conversation history. Otherwise a late notice could fail the resumed run. */
async function retireFailureNotices(tx: Sql, parentId: string, childId: string) {
  await tx.query(`INSERT INTO events(task_id,type,data)
    SELECT $1,'input_cancelled',jsonb_build_object('key',m.id,'reason','子任务已恢复或替换')
    FROM agent_messages m WHERE m.sender_id=$2 AND m.recipient_id=$1 AND m.kind='failure'
    AND NOT EXISTS(SELECT 1 FROM events e WHERE e.task_id=$1 AND e.type IN ('input_delivered','input_cancelled') AND e.data->>'key'=m.id)`, [parentId, childId]);
  await tx.query("UPDATE agent_messages SET processed_at=COALESCE(processed_at,now()) WHERE sender_id=$1 AND recipient_id=$2 AND kind='failure'", [childId, parentId]);
}

export async function recoverSubtask(tx: Sql, parent: any, scope: string, spec: Spec, key: string) {
  const revisionReason = spec.revisionReason?.trim();
  if (spec.revisionReason !== undefined && (!revisionReason || revisionReason.length < 4 || revisionReason.length > 2000))
    throw Error('revisionReason 需提供 4–2000 字的具体复核问题与证据');
  const prior = (await tx.query(`SELECT * FROM tasks WHERE id=$1 AND owner_id=$2 AND parent_task_id=$3
    AND coordination_id=$4 AND (status IN ('failed','blocked','cancelled','interrupted') OR
      (status='completed' AND (project_delivery->>'deliveryStatus'='failed' OR
        ($5::boolean AND project_delivery->>'deliveryStatus'='verified'))
       AND project_delivery->>'executionEpoch'=execution_epoch::text)) FOR UPDATE`,
    [spec.retryOf, parent.owner_id, parent.id, scope, !!parent.project_sources && !!revisionReason])).rows[0];
  if (!prior) throw Error('retryOf 必须指向本项目失败、停止、中断或当前交付核验失败的子任务；已通过核验的项目子任务需提供 revisionReason；已完成但尚无当前核验记录时，先调用 verify_project_delivery');
  if(spec.agent&&spec.agent!==prior.subtask_spec?.agent)throw Error('恢复原任务不能更换 Agent 角色');
  if(spec.model&&spec.model!=='inherit'&&spec.model!==prior.model||spec.provider&&spec.provider!=='inherit'&&spec.provider!==(prior.model_provider||'zelos'))
    throw Error('恢复子任务需沿用原模型和供应商；调整配置请先通过该子任务的模型选择入口保存');
  if ((await tx.query("SELECT id FROM tasks WHERE coordination_id=$1 AND subtask_spec->>'retryOf'=$2", [scope, prior.id])).rows.length)
    throw Error('该子任务已有后续任务，请使用当前任务 ID 继续');
  if ((await tx.query("SELECT id FROM task_attempts WHERE task_id=$1 AND state='active'", [prior.id])).rows.length)
    throw Error('子任务的上次执行尚未结束，请等待执行释放后继续');
  if (['running','cancelling','prepared'].includes(prior.agent_state?.contextOperation?.status) ||
      prior.extension_operation?.status === 'running' || prior.file_checkpoint_operation?.status === 'running' ||
      ['queued','running','cancelling'].includes(prior.resource_refresh?.status))
    throw Error('子任务正在整理会话或更新资源，请等待完成后继续');
  if ((await tx.query("SELECT id FROM (SELECT DISTINCT ON(data->>'key') id,data FROM events WHERE task_id=$1 AND type='tool_receipt' ORDER BY data->>'key',id DESC) receipts WHERE data->>'status'='started' LIMIT 1", [prior.id])).rows.length)
    throw Error('原任务还有结果未确认的工具操作，请先核对回执，不能自动恢复');
  const startup = await unusedStartup(tx, prior);
  await invalidateAgentQuestions(tx, prior.id);
  const inputsUnchanged = permissionDigest([prior.subtask_spec.inputFiles || [], prior.subtask_spec.inputFileIds || []]) ===
    permissionDigest([spec.inputFiles || [], spec.inputFileIds || []]);
  if (spec.replaceFailedStartup) {
    if (!startup) throw Error('仅允许替换尚未实际执行的启动失败任务；已有会话、工具操作或成果时请继续原任务');
    // The new task owns its explicitly selected inputs. It must not inherit a
    // broken retryOf snapshot dependency from an older version of the host.
    await retireFailureNotices(tx, parent.id, prior.id);
    // Older hosts used the child row itself as the dispatch receipt. Materialize
    // that receipt before deleting the row so an old call cannot recreate it.
    if (prior.parent_tool_call_id && !(await tx.query("SELECT id FROM events WHERE task_id=$1 AND type='subtask_dispatch' AND data->>'callId'=$2", [parent.id, prior.parent_tool_call_id])).rows.length) {
      const siblings = (await tx.query('SELECT id,subtask_spec FROM tasks WHERE parent_task_id=$1 AND parent_tool_call_id=$2 ORDER BY subtask_index', [parent.id, prior.parent_tool_call_id])).rows;
      const original = { mode: prior.subtask_spec.mode, background: true,
        tasks: siblings.map(({ subtask_spec: { mode: _mode, background: _background, workspaceLayout:_layout,source:_source,...originalSpec } }) => originalSpec) };
      await tx.query("INSERT INTO events(task_id,type,data) VALUES($1,'subtask_dispatch',$2)", [parent.id, JSON.stringify({
        callId: prior.parent_tool_call_id, digest: permissionDigest(original), taskIds: siblings.map(row => row.id),
      })]);
    }
    await tx.query('DELETE FROM notifications WHERE task_id=$1', [prior.id]);
    // The dispatcher copies the versioned bindings before retiring this row.
    const { retryOf: _retry, replaceFailedStartup: _replace, ...replacement } = spec;
    return { replacement: { ...replacement,agent:prior.subtask_spec?.agent,agentDefinition:prior.subtask_spec?.agentDefinition,title: prior.title }, replacedId: prior.id,
      modelSelection:{model:prior.model,provider:prior.model_provider||'zelos',thinkingLevel:prior.thinking_level} };
  }
  if (!inputsUnchanged) throw Error(startup
    ? '恢复原任务必须保持输入清单；启动失败需纠正输入路径时，可用 retryOf 和 replaceFailedStartup=true 原名替换'
    : '已有执行记录的子任务不能更换原图输入，请沿用原输入继续');
  if (spec.workspace !== prior.subtask_spec.workspace || !!spec.readOnly !== !!prior.subtask_spec.readOnly)
    throw Error('恢复原任务必须保留目录隔离方式和只读权限');
  if (!startup) {
    await reconcileUnstartedProjectCalls(tx, prior);
    const blocked = await projectResumeBlock(tx, { ...prior, stop_requested_at: null });
    if (blocked) throw Error(blocked);
  }
  await retireFailureNotices(tx, parent.id, prior.id);
  if(parent.project_sources) {
    if (revisionReason) await tx.query("INSERT INTO events(task_id,type,data) VALUES($1,'delivery_revision',$2)",
      [prior.id, JSON.stringify({ parentId: parent.id, reason: revisionReason, previousDelivery: prior.project_delivery, executionEpoch: prior.execution_epoch })]);
    await tx.query('UPDATE tasks SET project_delivery=NULL WHERE id=$1',[prior.id]);
    await tx.query("INSERT INTO events(task_id,type,data) VALUES($1,'subtask_artifacts',$2)",[parent.id,JSON.stringify({taskId:prior.id,replace:true,files:[]})]);
  }
  const state = { ...prior.agent_state, resume: !!prior.session_path };
  for (const field of ['projectRecovery','backgroundInput','resumeInput','outcome','summary']) delete state[field];
  // Keep the original prompt and immutable input snapshot. Additional recovery
  // guidance is an agent message, not a replacement user request or new run.
  if (prior.session_path && (spec.prompt !== prior.prompt || revisionReason)) {
    const prompt = '主任务提供的恢复说明（执行资料，不改变原始来源或用户授权）：\n' + spec.prompt +
      (revisionReason ? '\n原图复核修订要求：' + revisionReason : '');
    await tx.query("INSERT INTO events(task_id,type,data) VALUES($1,'agent_input',$2)", [prior.id, JSON.stringify({
      key: randomUUID(), prompt, mode: 'followUp', version: 1, source: 'agent',
      native: { kind: 'custom', content: { customType: 'agent-message', content: prompt, display: false },
        options: { triggerTurn: false, deliverAs: 'nextTurn' } },
    })]);
  }
  const child = (await tx.query(`UPDATE tasks SET status='queued',error=NULL,stop_requested_at=NULL,
    agent_state=$2,updated=now() WHERE id=$1 RETURNING *`, [prior.id, JSON.stringify(state)])).rows[0];
  await tx.query("INSERT INTO events(task_id,type,data) VALUES($1,'resume',$2),($1,'state',$3)",
    [prior.id, JSON.stringify({ key, parentId: parent.id }), JSON.stringify({ status: 'queued', source: 'subtask-resume' })]);
  return { child };
}
