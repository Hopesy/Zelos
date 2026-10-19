import type { AgentToolView, ExecutionState } from './agent-types.ts';

const labels: Record<string, string> = {
  start_background_task: '安排后台任务', list_background_tasks: '查看助理活动', get_background_task: '核对后台成果', schedule_wakeup: '安排跟进',
  list_assistant_work:'查看持续事项',save_responsibility:'更新持续事项',schedule_followup:'安排周期跟进',save_work_note:'保存工作记录',
  cloud_browser:'操作云端浏览器',
  record_work_observation:'记录检查结果',
  cancel_followup:'取消跟进',
  steer_background_task: '追加任务要求', stop_background_task: '停止后台任务',
  run_plugin: '加载已启用插件',
  codemode: '组合调用工具',
  model_classify:'模型分类', model_generate_images:'生成图像',
  tool_search: '查找插件工具',
  spawn_agents: '派发子任务', wait_for_agents: '等待子任务进展', list_agent_messages: '查询协作消息', send_agent_message: '发送协作消息', ack_agent_message: '确认协作消息',
  register_project_sources: '登记项目原图', verify_project_delivery: '核验原图交付',get_project_delivery:'读取项目交付',record_project_relations:'登记跨图关系',
  list_mcp_resources: '查看插件资源', list_mcp_resource_templates: '查看资源模板', read_mcp_resource: '读取插件资源',
  web_search: '搜索网络', fetch_content: '读取网页', get_search_content: '续读网络资料',
  read: '读取文件', write: '写入文件', edit: '编辑文件', ls: '列出目录', find: '查找文件', grep: '搜索内容', bash: '运行 Bash', powershell: '运行 PowerShell', publish_file: '登记成果',
  delegate_tasks: '委派子任务', ask_user: '等待补充信息', render_artifact: '渲染检查成果', inspect_preview: '检查项目预览', update_plan: '更新任务计划', finish_task: '检查交付结果', get_task_state: '核对任务记录', suggest_memory: '提出记忆建议',
  search_web: '搜索网络', read_webpage: '读取网页', create_pdf: '生成 PDF', ocr_file: '识别扫描文字', run_code: '隔离执行代码', browse_url: '浏览公开网页', convert_document: '转换文档', create_media: '启动媒体生成', get_media_job: '查询生成进度',
  read_file: '读取文件', mcp_list: '发现 MCP 工具', mcp_describe: '查看 MCP 参数', mcp_call: '调用 MCP 工具', view_image: '查看图片', workspace_exec: '运行工作空间命令', install_dependencies: '安装项目依赖', import_repository: '导入公开代码仓库', start_preview: '启动项目预览', stop_preview: '停止项目预览',
  write_file: '生成文件', present_files: '展示成果', list_files: '查看工作空间', search_file: '检索文件内容', create_document: '生成 Word 文档', create_spreadsheet: '生成 Excel 表格', create_presentation: '生成 PowerPoint',
};
const icons: Record<string, string> = {
  start_background_task: 'Send', list_background_tasks: 'Activity', get_background_task: 'FileSearch', schedule_wakeup: 'CalendarClock',
  list_assistant_work:'SquareCheckBig',save_responsibility:'SquarePen',schedule_followup:'CalendarClock',save_work_note:'NotebookPen',
  cloud_browser:'Globe',
  record_work_observation:'CircleCheck',
  cancel_followup:'CalendarClock',
  steer_background_task: 'MessageSquare', stop_background_task: 'Square',
  run_plugin: 'Package',
  codemode: 'Code2',
  tool_search: 'Search',
  spawn_agents: 'GitBranch', wait_for_agents: 'Clock', list_agent_messages: 'MessagesSquare', send_agent_message: 'MessageSquare', ack_agent_message: 'CircleCheck',
  register_project_sources: 'Files', verify_project_delivery: 'FileCheck',get_project_delivery:'Files',record_project_relations:'GitBranch',
  list_mcp_resources: 'Library', list_mcp_resource_templates: 'Files', read_mcp_resource: 'BookOpen',
  read: 'FileText', read_file: 'FileText',
  write: 'FilePlus2', write_file: 'FilePlus2', edit: 'FilePenLine',
  ls: 'Folder', list_files: 'Folder', find: 'FolderSearch',
  grep: 'FileSearch', search_file: 'FileSearch',
  web_search: 'Search', search_web: 'Search',
  fetch_content: 'Globe', read_webpage: 'Globe', browse_url: 'Globe', get_search_content: 'BookOpen',
  bash: 'Terminal', powershell: 'Terminal', workspace_exec: 'Terminal', run_code: 'Code2',
  view_image: 'Image', ocr_file: 'ScanText',
  publish_file: 'FileOutput', present_files: 'Files',
  install_dependencies: 'Package', import_repository: 'GitBranch',
  start_preview: 'PanelsTopLeft', stop_preview: 'PanelsTopLeft', inspect_preview: 'Monitor', render_artifact: 'ScanText',
  create_document: 'FileText', create_spreadsheet: 'Table', create_presentation: 'Presentation', create_pdf: 'FileText', convert_document: 'RefreshCw',
  create_media: 'Video', get_media_job: 'Clock', model_classify:'ListFilter', model_generate_images:'Image',
  mcp_list: 'Blocks', mcp_describe: 'FileText', mcp_call: 'Plug',
  delegate_tasks: 'GitBranch', ask_user: 'MessageCircleQuestion', suggest_memory: 'Brain',
  update_plan: 'ListTree', finish_task: 'CircleCheck', get_task_state: 'SquareCheckBig',
};
// Keep the tool's identity in both completed summaries and expanded records.
export const toolIcon = (name: string) => icons[name] || (name.startsWith('mcp__') ? 'Plug' : 'Blocks');
export const toolKey = (runId: string | undefined, id: string) => `${runId || ''}:${id}`;
export const toolLabel = (name: string) => labels[name] || (name.startsWith('mcp__') ? name.split('__').slice(2).join('__') : name);
export const isInternalTool = (name: string) => ['update_plan', 'finish_task', 'get_task_state'].includes(name);

/** Permission answers are audit information, not the state of an execution. */
export function toolStatus(tool: AgentToolView, running: boolean) {
  if (tool.branchBoundary && !tool.done) return { text: '此节点尚无结果', label: '所选分支截至此处尚无工具结果；其他分支的操作不会回滚', icon: 'GitBranch', phase: 'interrupted' };
  const ms = tool.done?.durationMs;
  const duration = typeof ms === 'number' && Number.isFinite(ms) && ms >= 0 ? ms < 100 ? '<0.1s' : `${(ms / 1000).toFixed(1)}s` : '';
  if (tool.awaitingApproval) return { text: '等待许可', label: '等待许可', icon: 'ShieldCheck', phase: 'waiting' };
  if (tool.done) return tool.done.error
    ? { text: '未完成', label: ['未完成', duration].filter(Boolean).join(' · '), icon: 'CircleAlert', phase: 'failed' }
    : { text: duration || '完成', label: ['已完成', duration].filter(Boolean).join(' · '), icon: undefined, phase: 'completed' };
  const text = tool.preparing ? running ? '准备调用' : '未执行' : running ? '处理中' : '已中断';
  return { text, label: text, icon: running ? 'LoaderCircle' : 'Pause', phase: running ? 'working' : 'interrupted' };
}

/** Fold execution events into one live record per call, across every run. */
export function agentTools(events: { id?: string; type: string; data: any }[], runs: ExecutionState[] = []) {
  const records = new Map<string, AgentToolView>(), seen = new Set<string>();
  let eventTime = 0;
  for (const event of events) {
    if (event.id && seen.has(event.id)) continue;
    if (event.id) seen.add(event.id);
    const data = event.data;
    eventTime = Math.max(eventTime, data.startedAt || 0);
    if (!['tool_prepare', 'tool_start', 'tool_update', 'tool_end', 'file_change'].includes(event.type) || !data.id) continue;
    const key = toolKey(data.runId, data.id), previous = records.get(key);
    if (['tool_prepare', 'tool_start', 'tool_end'].includes(event.type) && data.name) {
      records.set(key, {
        ...previous, ...data, id: key, label: data.label || previous?.label || toolLabel(data.name),
        startedAt: previous?.startedAt || data.startedAt || eventTime,
        preparing: event.type === 'tool_prepare' ? previous?.preparing ?? true : false,
        changes: previous?.changes || [],
      });
    }
    const record = records.get(key);
    if (!record) continue;
    if (event.type === 'tool_end') record.done = data;
    if (event.type === 'tool_update') {record.progress = data.output;if(data.presentation)record.presentation=data.presentation;}
    if (event.type === 'file_change' && data.change) record.changes!.push(data.change);
  }
  const answers = new Map(events.filter(e => e.type === 'question_answer').map(e => [e.data.questionId, e.data.answer]));
  for (const event of events) {
    const state = event.type === 'execution' ? event.data as ExecutionState : undefined;
    if (state?.question?.kind !== 'permission') continue;
    const question = state.question;
    const record = [...records.values()].reverse().find(tool => tool.runId === state.runId && (question.callId ? tool.id === toolKey(state.runId, question.callId) : tool.name === question.tool));
    if (record && answers.has(question.id)) record.approvalAnswer = answers.get(question.id);
  }
  for (const state of runs) {
    if (state.outcome !== 'waiting' || state.question?.kind !== 'permission') continue;
    if (answers.has(state.question.id)) continue;
    const pending = [...records.values()].reverse().find(tool => tool.runId === state.runId && (state.question?.callId ? tool.id === toolKey(state.runId, state.question.callId) : tool.name === state.question?.tool));
    if (pending) { pending.awaitingApproval = true; pending.approval = state.question; }
  }
  for (const tool of records.values()) if (tool.parentToolCallId) {
    const parent = records.get(toolKey(tool.runId, tool.parentToolCallId));
    if (parent && parent !== tool) (parent.children ||= []).push(tool);
  }
  return records;
}
