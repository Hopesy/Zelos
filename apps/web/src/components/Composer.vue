<script setup lang="ts">
import { ref, computed, watch, nextTick, onScopeDispose } from "vue";
import { composerAction, isComposingKey } from '@/lib/composer-action';
import { addResource, resourceKey, sceneResourceChoices, mergeSceneResources, type ResourceChoice } from '@/lib/composer-resources';
import ConversationImport from './ConversationImport.vue';
import { downloadConversation } from '@/lib/conversation-archive';
import { useRouter } from "vue-router";
import { useZelos, type PermissionMode, type Workspace } from "@/stores/zelos";
import { workspaceIssue, needsLocalFolder, canUseWorkspace } from "@/lib/workspaces";
import ComposerFooter from "./composer/ComposerFooter.vue";
import ResourceCommands from "./composer/ResourceCommands.vue";
import { useExtensionEditor } from './composer/use-extension-editor';
import { usePlanMode } from './composer/use-plan-mode';
import ContextPicker from './composer/ContextPicker.vue';
import AgentResourcesPanel from './AgentResourcesPanel.vue';
import TemplateDraftInput from './composer/TemplateDraftInput.vue';
import { appendTemplate, type TaskScene, type SceneSelection, type SceneContext } from '@/lib/task-scenes';
import VoiceInput from "./VoiceInput.vue";
import ModelPicker from "./composer/ModelPicker.vue";
import AttachmentPicker from "./AttachmentPicker.vue";
import { fileFormat } from "@/lib/files";
import { api, patch } from '@/lib/api';
import { THINKING_OPTIONS } from '@/lib/model-options';
import {preservePreparedDraft,consumePreparedDraft} from '@/lib/prepared-task-drafts';
import { commandInvocation, composerCommands, type ComposerCommand } from '@/lib/composer-commands';
import type { StoredFile, Task } from '@/stores/zelos';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
const props = withDefaults(
  defineProps<{
    compact?: boolean;
    design?: boolean;
    cloudOnly?: boolean;
    assistant?: boolean;
    placeholder?: string;
    initial?: string;
    embedded?: boolean;
    project?: boolean;
    /** Existing conversations can be viewed without re-authorizing their local workspace. */
    deferWorkspacePrompt?: boolean;
    projectId?: string;
    disabled?: boolean;
    running?: boolean;
    acceptsInput?: boolean;
    stopping?: boolean;
    scheduled?: boolean;
    workspaceId?: string | null;
    workspace?: Workspace | null;
    taskId?: string;
    extensionRevision?: string;
    model?: string;
    thinkingLevel?: string | null;
    permissionMode?: PermissionMode;
    homeTemplates?: boolean;
    scene?: TaskScene;
    sceneSelection?: SceneSelection;
    sessionScene?: SceneContext;
    templatePreview?: string;
  }>(),
  {
    placeholder: "今天帮你做些什么？ $ 选择技能，@ 选择 MCP",
    initial: "",
  },
);
const emit = defineEmits<{
  stop: [];
  clearScene: [];
  selectScene: [scene: TaskScene];
  clearPreview: [];
  busyChange: [value: boolean];
  thinkingChange: [level: string];
  command: [name: 'compact' | 'tree', args: string, done: (error?: string) => void];
  submit: [
    value: string,
    fileIds: string[],
    done: (success: boolean) => void,
    options: { permissionMode: PermissionMode; model?: string; thinkingLevel?: string; inputMode?: 'steer' | 'followUp'; extensionCommand?: string; scene?: SceneSelection; resourceChoices?: ResourceChoice[] },
  ];
}>();
const zelos = useZelos(),
  router = useRouter(),
  prompt = ref(props.initial),
  contextOpen = ref(false),
  contextKind = ref(""),
  attachmentIds = ref<string[]>([]),
  pickerOpen = ref(false),
  uploadProgress = ref(""),
  busy = ref(false),
  submitPending = ref(false),
  composing = ref(false),
  fileInput = ref<HTMLInputElement | null>(null);
const selectedResources = ref<ResourceChoice[]>([]);
const sceneResources = ref<ResourceChoice[]>([]), resourceLoading = ref(false);
const removedSceneResources = new Set<string>();
const chosenScene = ref<TaskScene>();
watch(() => [zelos.accountEpoch, props.taskId, props.workspaceId, zelos.composerDraftKey], () => { selectedResources.value = []; });
async function selectResource(choice: ResourceChoice, start?: number, end?: number) {
  removedSceneResources.delete(resourceKey(choice));
  selectedResources.value = addResource(selectedResources.value, choice);
  if (start !== undefined && end !== undefined) prompt.value = prompt.value.slice(0, start) + prompt.value.slice(end);
  await focusEditor(start);
}
function removeResource(choice: ResourceChoice) { removedSceneResources.add(resourceKey(choice)); selectedResources.value = selectedResources.value.filter(item => item.kind !== choice.kind || item.id !== choice.id); void focusEditor(); }
const activeScene = computed(() => chosenScene.value || props.scene);
const resourceScene = computed(() => activeScene.value || props.sessionScene);
const untouchedTemplate = computed(() => activeScene.value?.templates.some(template => template.prompt === prompt.value) || false);
const activeSelection = computed(() => chosenScene.value ? { id: chosenScene.value.id, templateId: chosenScene.value.templates[0]?.id } : props.sceneSelection);
watch(() => [props.sceneSelection, props.taskId, zelos.accountEpoch, zelos.composerDraftKey], () => { chosenScene.value = undefined; });
function clearScene() { chosenScene.value = undefined; emit('clearScene'); }
const modeScope = (taskId = props.taskId) => `${zelos.user?.id || 'guest'}:${taskId || (props.cloudOnly ? 'cloud-new' : 'new')}`;
const { permission, explicit: permissionExplicit, executionPermission, planning, toggle: togglePlan, remember: rememberPlanPermission } = usePlanMode(() => modeScope(), () => props.permissionMode);
const inputPlaceholder = computed(() => planning.value ? '描述需求，先分析并制定方案' : props.placeholder);
function togglePlanning() {
  if (busy.value || completionBusy.value || props.running || props.stopping || props.disabled) return;
  togglePlan();
  commandError.value = '';
  void focusEditor();
}
const templateInput = ref<InstanceType<typeof TemplateDraftInput> | null>(null);
function prepared(task:string){if(zelos.user?.id)preservePreparedDraft(zelos.user.id,task,prompt.value||'',attachmentIds.value,selectedResources.value);}
watch(()=>[props.taskId,zelos.user?.id],()=>{if(props.taskId&&zelos.user?.id){const draft=consumePreparedDraft(zelos.user.id,props.taskId);if(draft){prompt.value=draft.text;attachmentIds.value=draft.files;selectedResources.value=draft.resources || [];}}},{immediate:true});
const pendingPaste=ref<File[]>([]),pasteError=ref('');
let pasteEpoch=0;
watch(()=>[zelos.accountEpoch,props.taskId,props.workspaceId],()=>{pasteEpoch++;busy.value=false;submitPending.value=false;composing.value=false;uploadProgress.value='';pendingPaste.value=[];pasteError.value='';contextOpen.value=false;contextKind.value='';pickerOpen.value=false;});
onScopeDispose(()=>{pasteEpoch++;});
async function uploadPaste(){
 const epoch=pasteEpoch,files=[...pendingPaste.value];if(!files.length||busy.value||props.disabled)return;
 if(files.length+attachmentIds.value.length>100){pasteError.value='附件已满，请先移除部分附件后重试';return;}
 busy.value=true;pasteError.value='';
 try{for(const file of files){uploadProgress.value=`正在附加：${file.name}`;const uploaded=await zelos.upload(file,props.projectId||undefined);
   if(epoch!==pasteEpoch)return;attachmentIds.value.push(uploaded.id);pendingPaste.value=pendingPaste.value.filter(item=>item!==file);
  }if(!prompt.value.trim())prompt.value='请阅读附加文件并按照其中的要求处理。';
 }catch(error){if(epoch===pasteEpoch)pasteError.value=(error as Error).message;}
 finally{if(epoch===pasteEpoch){busy.value=false;uploadProgress.value='';}}
}
function paste(event:ClipboardEvent){
 if(!(event.target instanceof HTMLTextAreaElement)||busy.value||props.disabled||!zelos.authenticated)return;
 const text=event.clipboardData?.getData('text/plain')||'',files=Array.from(event.clipboardData?.files||[]);
 if(!files.length&&text.length<12000)return;
 event.preventDefault();
 pendingPaste.value.push(...(files.length?files:[new File([text],`粘贴文本-${new Date().toISOString().replace(/[:.]/g,'-')}.txt`,{type:'text/plain;charset=utf-8'})]));
 void uploadPaste();
}
const resourceRevision = ref(0);
const importPanel = ref<InstanceType<typeof ConversationImport>>();
let exportRequest: AbortController | undefined;
watch(() => [zelos.accountEpoch, props.taskId], () => exportRequest?.abort());
onScopeDispose(() => exportRequest?.abort());
const completions = ref<InstanceType<typeof ResourceCommands>>(), resourcePanel = ref<InstanceType<typeof AgentResourcesPanel>>(), modelPicker = ref<InstanceType<typeof ModelPicker>>();
const editor = ref<HTMLElement>(), focused = ref(false), caret = ref(prompt.value.length), completionBusy = ref(false), commandError = ref('');
const completionAria = ref<{ open: boolean; listId: string; activeId?: string }>({ open: false, listId: '' });
const directCommand = computed(() => !props.assistant && !props.design && !props.scheduled && /^\s*!{1,2}(?![!])/.test(prompt.value));
const extensionEditor = useExtensionEditor({ taskId: () => props.scheduled || props.design ? undefined : props.taskId, owner: () => zelos.user?.id, text: prompt, element: editor,
  changed: () => { caret.value = editor.value?.querySelector('textarea')?.selectionStart ?? prompt.value.length; } });
watch(() => busy.value || submitPending.value || completionBusy.value, value => emit('busyChange',value));
function trackCursor(event: Event) { const target = event.target; if (!(target instanceof HTMLTextAreaElement)) return; caret.value = target.selectionStart; focused.value = document.activeElement === target; extensionEditor.selectionChanged(); }
async function focusEditor(position = prompt.value.length) {
  await nextTick(); const input = editor.value?.querySelector<HTMLTextAreaElement>('textarea');
  input?.focus(); input?.setSelectionRange(position, position); caret.value = position; focused.value = true;
}
async function attachContext(file: StoredFile, start: number, end: number) {
  if (!zelos.files.some(item => item.id === file.id)) zelos.files.unshift(file);
  if (!attachmentIds.value.includes(file.id)) attachmentIds.value.push(file.id);
  prompt.value = prompt.value.slice(0, start) + prompt.value.slice(end);
  await focusEditor(start);
}
async function runCommand(name: string, args = '') {
  const command = composerCommands.find(item => item.name === name); if (!command) return false;
  commandError.value = '';
  if (command.idleOnly && props.running) { commandError.value = '请等待当前回答结束后再执行此指令'; return true; }
  if (command.taskOnly && !props.taskId) { commandError.value = '请先打开一个会话'; return true; }
  if (args && !command.argumentHint) { commandError.value = `/${name} 不需要参数`; return true; }
  const original = prompt.value;
  try {
    if (name === 'plan') {
      togglePlanning();
    } else if (name === 'model') {
      if (!args) { modelPicker.value?.show(); }
      else {
        const model = args.replace(/^"(.*)"$/, '$1');
        if (!models.value.includes(model)) throw Error('该模型尚未配置，请从模型列表选择');
        selectedModel.value = model; zelos.settings.model = model;
      }
    } else if (name === 'thinking') {
      if (!args) modelPicker.value?.show();
      else {
        const level = args.toLowerCase(); if (!THINKING_OPTIONS.some(item => item.value === level)) throw Error('思考程度支持 low、medium、high、xhigh、max');
        if (props.taskId) {
          busy.value = true;
          const task = await patch<Task>(`/tasks/${props.taskId}/thinking`, { thinkingLevel: level });
          zelos.upsertTask(task); setThinking(task.thinking_level!);
        } else {
          const levels=(zelos.modelConfig as any).thinkingLevelsByModel?.[selectedModel.value] as string[]|undefined;
          if(levels&&!levels.includes(level))throw Error(`当前模型的思考强度支持 ${levels.join('、')}`);
          setThinking(level);
        }
      }
    } else if (name === 'reload') await resourcePanel.value?.reload();
    else if (name === 'compact' || name === 'tree') {
      if(props.assistant && name==='tree')throw Error('云端助理的主对话暂不支持切换分支');
      await new Promise<void>((resolve, reject) => emit('command', name, args, error => error ? reject(Error(error)) : resolve()));
    } else if (name === 'import') importPanel.value?.show();
    else if (name === 'export') {
      const format = args.toLowerCase() || 'html';
      if (format !== 'html' && format !== 'jsonl') throw Error('导出格式支持 html（全部分支）或 jsonl（当前分支）');
      const request = new AbortController(); exportRequest = request; busy.value = true;
      try { await downloadConversation(props.taskId!, format, zelos.settings.theme, request.signal); }
      finally { if (exportRequest === request) exportRequest = undefined; }
    } else if (name === 'settings') zelos.openSettings('general');
    else if (name === 'mcp') await router.push('/market/connectors');
    else if (name === 'skills') await router.push('/market/skills');
    else if (name === 'new') {
      if (zelos.requestNewTask()) await router.push('/');
    }
    if (prompt.value === original) prompt.value = '';
  } catch (error) { if ((error as Error).name !== 'AbortError') commandError.value = (error as Error).message; }
  finally { busy.value = false; }
  return true;
}
async function selectCommand(command: ComposerCommand, completeOnly: boolean) {
  if (command.kind === 'action' && !completeOnly) { await runCommand(command.name); return; }
  prompt.value = '/' + command.name + ' '; await focusEditor();
}
const attachments = computed(() =>
  attachmentIds.value
    .map((id) => zelos.files.find((file) => file.id === id))
    .filter((file) => !!file),
);
watch(
  () => zelos.user?.id,
  (current, previous) => {
    if (previous && previous !== current) {
      prompt.value = "";
      attachmentIds.value = [];
      pickerOpen.value = false;
      permission.value = "full";
      permissionExplicit.value=false;
    }
  },
);
const models = computed(() => zelos.modelConfig.configured ? zelos.modelConfig.modelIds : []);
const selectedModel = ref("");
const selectedThinking = ref(props.thinkingLevel), thinkingSaving = ref(false);
watch(() => [props.taskId, props.thinkingLevel, zelos.user?.id], () => { selectedThinking.value = props.thinkingLevel; });
function setThinking(level: string) { selectedThinking.value = level; emit('thinkingChange', level); }
watch([() => props.taskId, () => props.model, () => models.value.join('\u0000')], () => {
  selectedModel.value = [props.model, selectedModel.value, zelos.settings.model, zelos.modelConfig.model]
    .find(id => id && models.value.includes(id)) || "";
}, { immediate: true });
watch(() => zelos.user?.id, () => { selectedModel.value = ""; });
const workspaceId = computed({
  get: () => {
    if (props.embedded) return props.workspaceId || '';
    if (!props.cloudOnly) return zelos.composerWorkspaceId;
    const spaces = zelos.workspaces.filter(space => space.execution_target !== 'desktop' && canUseWorkspace(space));
    return spaces.find(space => space.id === zelos.cloudWorkspaceId)?.id || spaces.find(space => space.is_default)?.id || spaces[0]?.id || '';
  },
  set: (id: string) => {
    if (!props.embedded) {
      if (props.cloudOnly) zelos.cloudWorkspaceId = id;
      else zelos.setComposerWorkspace(id);
    }
  },
});
const selectedWorkspace = computed(() => zelos.workspaces.find(space => space.id === workspaceId.value) || props.workspace);
let sceneResourceEpoch = 0;
watch(() => [resourceScene.value?.id, props.taskId, workspaceId.value, zelos.accountEpoch, zelos.composerDraftKey], async () => {
  const epoch = ++sceneResourceEpoch, scene = resourceScene.value;
  removedSceneResources.clear();
  const initial = scene ? sceneResourceChoices(scene) : [];
  selectedResources.value = mergeSceneResources(selectedResources.value, sceneResources.value, initial, removedSceneResources);
  sceneResources.value = initial;
  resourceLoading.value = false;
  if (!scene || !zelos.authenticated) return;
  resourceLoading.value = true;
  const [skills, mcp] = await Promise.allSettled([
    api<Record<string,string[]>>('/task-scenes/skills' + (workspaceId.value ? '?workspaceId=' + encodeURIComponent(workspaceId.value) : '')),
    api<any[]>('/mcp'),
  ]);
  if (epoch !== sceneResourceEpoch) return;
  const connectors: ResourceChoice[] = mcp.status === 'fulfilled' ? mcp.value.filter(item=>item.enabled && item.exposure!=='hidden').map(item=>({kind:'mcp',id:item.id,name:item.name,description:item.description})) : [];
  const next = sceneResourceChoices(scene, skills.status === 'fulfilled' ? skills.value[scene.id] || [] : [], connectors)
    .filter(item=>item.kind!=='mcp'||connectors.some(connector=>connector.id===item.id));
  selectedResources.value = mergeSceneResources(selectedResources.value, sceneResources.value, next, removedSceneResources);
  sceneResources.value = next;
  resourceLoading.value = false;
}, {immediate:true});
onScopeDispose(()=>{sceneResourceEpoch++;});
const workspacePromptDeferred = computed(() => !!props.deferWorkspacePrompt && !prompt.value.trim());
const workspaceError = computed(() => workspacePromptDeferred.value ? '' : props.cloudOnly && zelos.authenticated && (!selectedWorkspace.value || selectedWorkspace.value.execution_target === 'desktop') ? '请选择或新建一个云端工作空间。' : workspaceId.value && !selectedWorkspace.value ? '所选工作空间不可用，请重新选择。' : workspaceIssue(selectedWorkspace.value || undefined, zelos.executionStatus));
const missingLocalFolder = computed(() => !workspacePromptDeferred.value && needsLocalFolder(selectedWorkspace.value || undefined, zelos.executionStatus));
const localRetry = computed(() => !workspacePromptDeferred.value && selectedWorkspace.value?.execution_target === 'desktop' && ['error', 'disconnected', 'revoked'].includes(zelos.executionStatus?.phase || ''));
async function prepareLocalFolder() {
  try { await zelos.chooseLocalWorkspace(workspaceId.value); }
  catch (error) { zelos.fail(error); }
}
const canSend = computed(
  () => Boolean(prompt.value.trim()) && !busy.value && !submitPending.value && !composing.value && !completionBusy.value && !thinkingSaving.value && !props.disabled && (!props.running || props.acceptsInput) && !props.stopping && (!workspaceError.value || composerCommands.some(item => item.name === commandInvocation(prompt.value)?.name)),
);
const primaryAction = computed(() => composerAction({ text: prompt.value, running: props.running, acceptsInput: props.acceptsInput, stopping: props.stopping, submitting: submitPending.value, busy: busy.value, canSend: !!canSend.value, resourceLoading: resourceLoading.value }));
function activatePrimary() { if (primaryAction.value.disabled) return; if (primaryAction.value.kind === 'stop') emit('stop'); else void send(); }
async function send(inputMode: 'steer' | 'followUp' = 'steer') {
  if (!canSend.value || resourceLoading.value) return;
  const epoch = pasteEpoch;
  submitPending.value = true;
  try { await performSend(inputMode, epoch); }
  finally { if (epoch === pasteEpoch) { submitPending.value = false; busy.value = false; } }
}
async function performSend(inputMode: 'steer' | 'followUp', epoch: number) {
  if (chosenScene.value && props.running) { commandError.value = '请等待当前执行结束后再切换场景'; return; }
  if(prompt.value.length>256000){commandError.value='内容较长，请粘贴为文本附件后发送';return;}
  if (directCommand.value && props.running) { commandError.value = '请等待当前执行结束后再发送直接命令'; return; }
  if (directCommand.value && planning.value) { commandError.value = '计划模式不能执行命令，请先退出计划模式'; return; }
  const command = !props.scheduled && !props.design ? commandInvocation(prompt.value) : null;
  const extensionCommand = command && completions.value?.isExtension(command.name) ? command.name : undefined;
  if (command && props.running && completions.value?.isExtension(command.name)) { commandError.value = '请等待当前回答结束后再执行插件指令'; return; }
  if (command && await runCommand(command.name, command.args)) return;
  if (epoch !== pasteEpoch) return;
  emit('clearPreview');
  if (!zelos.authenticated) {
    zelos.requestLogin();
    return;
  }
  if (!zelos.modelConfig.configured && !props.scheduled) {
    zelos.openSettings("models");
    return;
  }
  busy.value = true;
  const submitted = prompt.value;
  const resourceChoices = selectedResources.value.map(({kind,id,name}) => ({kind,id,name}));
  try {
    const ids = [...attachmentIds.value];
    if (props.embedded) {
      prompt.value = ''; await nextTick();
      if (extensionCommand) await extensionEditor.flush(true); else void extensionEditor.flush();
      if (epoch !== pasteEpoch) return;
      const success = await new Promise<boolean>((done) =>
        emit("submit", submitted, ids, done, {
          resourceChoices,
          permissionMode: permission.value,
          model: selectedModel.value || undefined,
          thinkingLevel: selectedThinking.value || zelos.modelConfig.options.thinkingLevel,
          extensionCommand,
          ...(activeSelection.value ? { scene: activeSelection.value } : {}),
          ...(props.acceptsInput ? { inputMode } : {}),
        }),
      );
      if (epoch !== pasteEpoch) return;
      if (!success) { if (!prompt.value) prompt.value = submitted; return; }
    } else {
      const id = await zelos.createTask(
        submitted,
        props.projectId || undefined,
        ids,
        {
          resourceChoices,
          workspaceId: workspaceId.value || undefined,
          ...(props.cloudOnly ? { executionTarget: 'cloud' as const } : {}),
          permissionMode: permissionExplicit.value ? permission.value : undefined,
          model: selectedModel.value || undefined,
          thinkingLevel: selectedThinking.value || zelos.modelConfig.options.thinkingLevel,
          ...(activeSelection.value ? { scene: activeSelection.value } : {}),
        },
      );
      if (epoch !== pasteEpoch) return;
      rememberPlanPermission(modeScope(id));
      await router.push("/task/" + id);
    }
    if (!props.scheduled && epoch === pasteEpoch) {
      if (!props.embedded && prompt.value === submitted) prompt.value = "";
      attachmentIds.value = [];
      selectedResources.value = selectedResources.value.filter(item=>sceneResources.value.some(resource=>resourceKey(resource)===resourceKey(item)));
      chosenScene.value = undefined;
    }
  } catch (error) {
    if (epoch !== pasteEpoch) return;
    if (props.embedded && !prompt.value) prompt.value = submitted;
    zelos.fail(error);
  } finally {
    if (epoch === pasteEpoch) busy.value = false;
  }
}
async function handleKeys(event: KeyboardEvent) {
  if (isComposingKey(event, composing.value) || event.repeat) return;
  const shortcut=completions.value?.shortcut(event);
   if(shortcut&&!props.running&&!busy.value&&!props.disabled){event.preventDefault();const epoch=pasteEpoch,draft=prompt.value,files=[...attachmentIds.value],command='/'+shortcut;attachmentIds.value=[];prompt.value=command;try{await send();}finally{if(epoch===pasteEpoch){if(!prompt.value||prompt.value===command)prompt.value=draft;attachmentIds.value=[...new Set([...files,...attachmentIds.value])];}}return;}
  if (completions.value?.handleKey(event)) return;
  if (
    event.key === "Enter" &&
    !event.shiftKey &&
    !props.scheduled &&
    !event.isComposing
  ) {
    event.preventDefault();
    await nextTick();
    void send(event.altKey ? 'followUp' : 'steer');
  }
}
function addContext(label: string) {contextOpen.value=false;if ((label==='技能'||label==='连接器')&&!props.design&&!props.scheduled) { if(!zelos.requireLogin())return;const symbol=label==='技能'?'$':'@';prompt.value+=(prompt.value&&!/\s$/.test(prompt.value)?' ':'')+symbol;void focusEditor();return;}if(label==='场景'&&(props.running||props.assistant||props.scheduled))return;if(zelos.requireLogin())contextKind.value=label;}
async function addChoice(value:string, scene?:TaskScene){const draft=prompt.value;if(scene){chosenScene.value=scene;emit('selectScene',scene);await nextTick();}prompt.value=appendTemplate(draft,value);void nextTick(()=>templateInput.value?.focus());}
watch(()=>[zelos.composerRequest,props.taskId,router.currentRoute.value.path],()=>{
  const request=zelos.composerRequest;if(!request||request.owner!==zelos.user?.id)return;
  if(request.taskId?request.taskId!==props.taskId:!['/','/cloud'].includes(router.currentRoute.value.path)||!!props.taskId||props.scheduled)return;
  if(new Set([...attachmentIds.value,...request.files]).size>100){zelos.fail(Error('附件已满，请先移除部分附件后重试'));zelos.composerRequest=null;return;}
  zelos.composerRequest=null;attachmentIds.value=[...new Set([...attachmentIds.value,...request.files])];addChoice(request.text);
},{immediate:true,flush:'post'});
async function selectFile(event: Event) {
  const epoch=pasteEpoch;
  const input = event.target as HTMLInputElement;
  const files = Array.from(input.files || []);
  if (!files.length || !zelos.requireLogin()) {
    input.value = "";
    return;
  }
  if (files.length + attachmentIds.value.length > 100) {
    zelos.notify("每次最多附加 100 个文件，请减少选择或移除已有附件");
    input.value = "";
    return;
  }
  busy.value = true;
  try {
    for (const [index, file] of files.entries()) {
      uploadProgress.value = `正在上传 ${index + 1}/${files.length}：${file.name}`;
      const uploaded = await zelos.upload(file, props.projectId || undefined);
      if(epoch!==pasteEpoch)return;
      attachmentIds.value.push(uploaded.id);
    }
  } catch (error) {
    if(epoch===pasteEpoch)zelos.fail(error);
  } finally {
    if(epoch===pasteEpoch){busy.value = false;uploadProgress.value = "";}
    input.value = "";
  }
}
defineExpose({
  showResources: () => resourcePanel.value?.show(),
  attach(id: string) { if (!attachmentIds.value.includes(id) && attachmentIds.value.length < 100) attachmentIds.value.push(id); },
  setPrompt: (value: string) => (prompt.value = value),
  getPrompt: () => prompt.value,
  getPermissionMode: () => permission.value,
  getAttachmentIds: () => [...attachmentIds.value],
  async applyTemplate(value: string) {
    if (busy.value || props.disabled) return;
    emit('clearPreview');
    if (untouchedTemplate.value) prompt.value = value;
    else if (prompt.value !== value && !prompt.value.endsWith('\n\n'+value)) prompt.value = appendTemplate(prompt.value,value);
    await nextTick(); templateInput.value?.focus();
  },
});
</script>
<template>
  <div
    :class="[
      'composer',
      {
        compact,
        embedded,
        'project-input': project,
        'scheduled-input': scheduled,
        'template-composer': homeTemplates,
      },
    ]"
  >
    <div ref="editor" class="composer-card" @paste.capture="paste" @focusin="trackCursor" @focusout="focused=false" @input="trackCursor" @click="trackCursor" @keyup="trackCursor" @select="trackCursor">
      <ResourceCommands v-if="!design && !scheduled" ref="completions" :assistant="assistant" :task-id="taskId" :workspace-id="workspaceId" :query="prompt" :caret="caret" :focused="focused" :revision="resourceRevision" :extension-revision="extensionRevision" :disabled="busy || disabled" :running="running" :attachment-count="attachmentIds.length" @prepared="prepared" @resource="selectResource" @select="selectCommand" @complete="(text, position) => { prompt=text; void focusEditor(position); }" @attach="attachContext" @busy="completionBusy=$event" @accessibility="completionAria=$event" />
      <div v-if="activeScene || selectedResources.length" class="composer-resource-chips" aria-label="本次指定调用">
        <span v-if="activeScene" class="composer-scene"><Icon :name="activeScene.icon" :size="14" /><b>{{ activeScene.name }}</b><button type="button" :disabled="busy || disabled" :aria-label="'移除场景 '+activeScene.name" @click="clearScene"><Icon name="X" :size="12" /></button></span>
        <span v-for="choice in selectedResources" :key="choice.kind + ':' + choice.id" class="composer-resource-chip" :data-kind="choice.kind" :title="choice.description || choice.name">
          <span class="composer-resource-icon" aria-hidden="true"><Icon :name="choice.kind === 'skill' ? 'BookOpen' : 'MCP'" :size="16" /></span>
          <span class="composer-resource-copy"><b>{{ choice.name }}</b></span>
          <button type="button" :disabled="busy || disabled" :aria-label="'移除' + (choice.kind === 'skill' ? '技能 ' : 'MCP ') + choice.name" @click="removeResource(choice)"><Icon name="X" :size="10" /></button>
        </span>
      </div>
      <p v-if="resourceLoading" class="composer-resource-status" role="status">正在加载场景资源…</p>
      <div v-if="attachments.length" class="composer-attachments">
        <div v-for="file in attachments" :key="file.id" class="attachment-chip">
          <span class="attachment-format">{{ fileFormat(file.name) }}</span
          ><span :title="file.name">{{ file.name }}</span>
          <button
            :aria-label="'移除附件 ' + file.name"
            :disabled="busy"
            @click="
              attachmentIds = attachmentIds.filter((id) => id !== file.id)
            "
          >
            <Icon name="X" :size="12" />
          </button>
        </div>
      </div>
      <p v-if="uploadProgress" class="composer-upload-status" role="status">
        {{ uploadProgress }}
      </p>
      <p v-if="pasteError" class="composer-upload-status" role="alert">粘贴内容已暂存：{{pasteError}} <button type="button" :disabled="busy" @click="uploadPaste">重试附加</button><button type="button" :disabled="busy" @click="pendingPaste=[];pasteError=''">移除暂存</button></p>
      <TemplateDraftInput v-if="homeTemplates" ref="templateInput" v-model="prompt" :preview="templatePreview" :replace-preview="untouchedTemplate" :placeholder="inputPlaceholder" :disabled="disabled && !submitPending" :readonly="busy || submitPending || completionBusy" :completion="completionAria" @dismiss-preview="emit('clearPreview')" @keydown="handleKeys" @composing="composing = $event" />
      <Textarea v-else
        v-model="prompt"
        aria-label="任务内容"
        :placeholder="inputPlaceholder"
        :title="acceptsInput ? 'Enter 补充当前任务，Alt+Enter 排入后续，Shift+Enter 换行' : undefined"
        class="composer-textarea"
        :disabled="disabled && !submitPending"
        :readonly="busy || submitPending || completionBusy"
        aria-autocomplete="list"
        :aria-expanded="completionAria.open"
        :aria-controls="completionAria.open ? completionAria.listId : undefined"
        :aria-activedescendant="completionAria.open ? completionAria.activeId : undefined"
        @keydown="handleKeys"
        @compositionstart="composing = true"
        @compositionend="composing = false"
      />
      <div class="composer-tools">
        <Popover v-model:open="contextOpen"
          ><PopoverTrigger as-child
            ><button
              class="icon-button"
              aria-label="添加上下文"
              :disabled="busy || disabled"
            >
              <Icon name="Plus" :size="20" /></button></PopoverTrigger
          ><PopoverContent
            side="top"
            align="start"
            :side-offset="8"
            class="wb-popover context-menu"
          >
            <button
              v-if="!scheduled"
              @click="
                zelos.requireLogin() && fileInput?.click();
                contextOpen = false;
              "
            >
              <Icon name="Paperclip" />添加文件
            </button>
            <button
              v-if="!scheduled"
              @click="
                pickerOpen = zelos.requireLogin();
                contextOpen = false;
              "
            >
              <Icon name="BookOpen" />选择已有文件
            </button>
            <p v-if="!scheduled" class="menu-caption">
              PDF / CAD / 图片 / 文档 · 最多 100 个
            </p>
            <div class="menu-line" />
            <button
              v-for="item in [
                ['WandSparkles', '工具'],
                ['Sparkles', '场景'],
                ['WandSparkles', '技能'],
                ['Blocks', '连接器'],
              ]"
              :key="item[1]"
              :disabled="item[1] === '场景' && (running || assistant || scheduled)"
              :title="item[1] === '场景' && running ? '当前执行结束后可切换场景' : undefined"
              @click="addContext(item[1]!)"
            >
              <Icon :name="item[0]!" />{{ item[1]
              }}<Icon name="ChevronRight" class="ml-auto" :size="12" />
            </button> </PopoverContent
        ></Popover>
        <button v-if="!design && !scheduled" type="button" class="composer-plan-button" :class="{ active: planning }" aria-label="计划模式" :aria-pressed="planning" :title="planning ? '退出计划模式 · /plan' : '先分析并制定方案 · /plan'" :disabled="busy || completionBusy || running || stopping || disabled" @click="togglePlanning">
          <Icon name="ListTree" :size="16" /><span>{{ planning ? '计划模式' : '计划' }}</span>
        </button>
        <ContextPicker :kind="contextKind" :task-id="taskId" :workspace-id="workspaceId" @close="contextKind=''" @select="addChoice" />
        <AgentResourcesPanel v-if="taskId && !design && !scheduled" ref="resourcePanel" :task-id="taskId" @changed="resourceRevision++" />
        <input
          ref="fileInput"
          type="file"
          multiple
          hidden
          @change="selectFile"
        />
        <template v-if="design"
          ><button class="tool-text" @click="addChoice('为我生成一张图片：')">
            <Icon name="Image" />AI 生图<Icon
              name="ChevronDown"
              :size="11"
            /></button
          ><Popover
            ><PopoverTrigger as-child
              ><button class="tool-text">
                <Icon name="Palette" />设计风格<Icon
                  name="ChevronDown"
                  :size="11"
                /></button></PopoverTrigger
            ><PopoverContent class="wb-popover context-menu" side="top"
              ><button
                v-for="style in [
                  '自动',
                  '极简风格',
                  '自然写实',
                  '3D 插画',
                  '水彩手绘',
                ]"
                @click="prompt += ' ' + style"
              >
                {{ style }}
              </button></PopoverContent
            ></Popover
          ></template
        >
        <div class="flex-1" />
        <slot name="before-model" />
        <ModelPicker ref="modelPicker" v-model="selectedModel" :thinking-level="selectedThinking" :task-id="taskId" :disabled="busy || running || stopping || disabled" :scheduled="scheduled" @update:thinking-level="setThinking" @busy-change="thinkingSaving=$event" />
        <VoiceInput
          v-if="!scheduled"
          :disabled="busy || disabled"
          @text="prompt += (prompt ? '\n' : '') + $event"
        />
        <button
          v-if="!scheduled"
          type="button"
          :disabled="primaryAction.disabled"
          class="send-button"
          :class="{ 'send-button-stop': primaryAction.kind === 'stop' }"
          :aria-label="primaryAction.label"
          :aria-busy="stopping || submitPending"
          :title="primaryAction.kind === 'send' && workspaceError ? workspaceError : primaryAction.label"
          @click="activatePrimary"
        >
          <Icon v-if="submitPending || stopping" name="LoaderCircle" :size="18" class="send-spinner" />
          <svg v-else-if="primaryAction.kind === 'stop'" width="24" height="24" viewBox="0 0 24 24" aria-hidden="true">
            <rect x="6" y="6" width="12" height="12" rx="1.5" fill="currentColor" />
          </svg>
          <Icon v-else name="ArrowRight" :size="20" :stroke="1.5" />
        </button>
      </div>
    </div>
    <p v-if="commandError" class="composer-workspace-notice" role="alert">{{ commandError }}</p>
    <p v-if="directCommand" class="composer-workspace-notice" role="status"><Icon name="Terminal" :size="13" />直接执行命令 · {{ prompt.trimStart().startsWith('!!') ? '结果不发送给模型' : '结果用于后续回答' }}</p>
    <p v-if="extensionEditor.conflict.value" class="composer-workspace-notice extension-editor-conflict" role="status">你已更新草稿，插件修改尚未应用。<button type="button" @click="extensionEditor.useConflict">使用插件草稿</button><button type="button" @click="extensionEditor.dismissConflict">保留当前内容</button></p>
    <ComposerFooter
      v-if="!scheduled"
      :key="zelos.user?.id || 'guest'"
      v-model:workspace-id="workspaceId"
      v-model:permission-mode="executionPermission"
      :disabled="busy || disabled || running"
      :locked="embedded"
      :workspace="selectedWorkspace"
      :cloud-only="cloudOnly"
      :assistant="assistant"
    />
    <p v-if="workspaceError && !scheduled" class="composer-workspace-notice" role="status">{{ workspaceError }} <button v-if="missingLocalFolder && !running" class="underline" type="button" @click="prepareLocalFolder">选择本地文件夹</button><button v-else-if="localRetry && !running" class="underline" type="button" @click="zelos.connectDesktop(true)">重试</button></p>
  </div>
  <AttachmentPicker
    v-model:open="pickerOpen"
    :selected="attachmentIds"
    @select="attachmentIds = $event"
  />
  <ConversationImport ref="importPanel" :workspace-id="workspaceId" />
</template>
<style scoped>
.send-spinner { animation: send-spin 1s linear infinite; }
@keyframes send-spin { to { transform: rotate(360deg); } }
@media (prefers-reduced-motion: reduce) { .send-spinner { animation: none; } }
.composer-card { position:relative; overflow:visible; }
.composer { --composer-editor-max-height: min(180px, 26dvh); }
.composer .composer-textarea[data-slot="textarea"] { flex: 0 1 auto; min-height: 57px; height: auto; max-height: var(--composer-editor-max-height); overflow-y: auto; overflow-x: hidden; overscroll-behavior: contain; resize: none; }
.composer-plan-button { display:inline-flex; align-items:center; flex-shrink:0; gap:5px; height:28px; padding:0 9px; border:1px solid transparent; border-radius:7px; font-size:12.5px; font-weight:450; color:var(--wb-secondary); transition:background .15s,color .15s,border-color .15s; }
.composer-plan-button:hover:not(:disabled) { background:var(--wb-hover); color:var(--wb-text); }
.composer-plan-button.active { background:var(--z-accent-soft); border-color:var(--z-accent-line); color:var(--wb-text); font-weight:550; }
.composer-plan-button:disabled { opacity:.45; cursor:default; }
.composer-plan-button:focus-visible { outline:2px solid var(--z-focus-line); outline-offset:2px; }
.template-composer .composer-card { height: auto; min-height: 142px; }
.template-composer .composer-tools,.template-composer .composer-resource-chips { flex-shrink: 0; }
.composer-workspace-notice { margin: 6px 14px 0; font-size: 11px; line-height: 1.6; color: var(--wb-tertiary); }
.extension-editor-conflict { display:flex; flex-wrap:wrap; align-items:center; gap:6px 10px; color:var(--wb-secondary); }
.extension-editor-conflict button { color:var(--wb-text); text-decoration:underline; text-underline-offset:3px; }
.extension-editor-conflict button:focus-visible { outline:2px solid var(--wb-secondary); outline-offset:3px; border-radius:3px; }
.composer-scene { display: inline-flex; align-items: center; gap: 6px; padding: 4px 5px 4px 9px; border-radius: 7px; background: var(--wb-panel); border: 1px solid var(--wb-line); font-size: 12px; color: var(--z-scene-text); white-space: nowrap; }
.composer-resource-status { margin: 8px 16px 0; color: var(--wb-tertiary); font-size: 12px; }
.composer-scene b { font-weight: 600; }
.composer-scene button { display: grid; place-items: center; flex: none; width: 20px; height: 20px; border-radius: 4px; color: var(--wb-secondary); }
.composer-scene button:hover { background: var(--z-hover-soft); }
.composer-scene button:focus-visible { outline: 2px solid var(--wb-primary); }
</style>

<style scoped>
.composer-resource-chips{display:flex;flex-wrap:wrap;align-items:center;gap:6px;padding:8px 14px 0}
.composer-resource-chip{--resource-color:var(--wb-text);display:inline-flex;align-items:center;gap:5px;min-width:0;max-width:min(280px,100%);min-height:24px;padding:2px 7px;border:1px solid var(--wb-line);border-radius:6px;background:var(--wb-panel);color:var(--resource-color);font-size:12px;letter-spacing:0}
.composer-resource-icon{display:grid;place-items:center;flex:none;width:16px;height:16px;color:var(--resource-color)}
.composer-resource-copy{display:flex;align-items:center;min-width:0;line-height:1.2}
.composer-resource-copy b{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:500;color:var(--resource-color)}
.composer-resource-chip button{display:grid;place-items:center;flex:none;width:14px;height:18px;padding:0;border-radius:4px;background:transparent;color:var(--wb-secondary);opacity:0;pointer-events:none;transition:opacity 140ms ease}
.composer-resource-chip:is(:hover,:focus-within) button:not(:disabled){opacity:.55;pointer-events:auto}
.composer-resource-chip button:hover:not(:disabled),.composer-resource-chip button:focus-visible{opacity:1;pointer-events:auto}
.composer-resource-chip button:focus-visible{outline:1px solid var(--resource-color);outline-offset:2px}
@media (hover:none){.composer-resource-chip button:not(:disabled){opacity:.55;pointer-events:auto}}
@media (prefers-reduced-motion: reduce){.composer-resource-chip button{transition:none}}
</style>
