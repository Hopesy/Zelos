import type { ExtensionUIContext, ExtensionUIDialogOptions } from '@earendil-works/pi-coding-agent';
import type { AgentExecution } from './agent-execution.js';
import type { ExtensionHost } from './extension-host.js';

/** Desktop presentation for Pi's portable interaction API. Terminal component
 * factories cannot render in a browser; plain prompts and notices can. */
export function extensionUI(base: ExtensionUIContext, execution: AgentExecution, signal: AbortSignal,
  emit: (type: string, data: Record<string, unknown>) => void, clean: (text: string) => string, editor?: { host: ExtensionHost; taskId: string }): ExtensionUIContext {
  const bounded = (value: string, max = 4000) => clean(String(value)).replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '').slice(0, max);
  const statuses = new Map<string, string>();
  let toolsExpanded=false;
  const state=(key:string,value:unknown)=>emit('extension_ui',{key,value:value??null});
  const notice = (message: string, level = 'info') => emit('extension_notice', { message: bounded(message), level });
  let queue: Promise<unknown> = Promise.resolve();
  function ask(title: string, input: 'select' | 'confirm' | 'text' | 'editor', options: string[] = [],
    opts?: ExtensionUIDialogOptions, placeholder?: string, prefill?: string): Promise<string | undefined> {
    const operation = queue.catch(() => {}).then(async () => {
      signal.throwIfAborted();
      if (options.length > 100) throw Error('插件选项超过 100 项，请缩小选择范围');
      const shortened = options.map((option, index) => bounded(option, 190).trim() || `选项 ${index + 1}`);
      const labels = new Set(shortened).size === shortened.length ? shortened : shortened.map((option, index) => `${index + 1}. ${option}`);
      const timeout = new AbortController();
      const milliseconds = opts?.timeout && Number.isFinite(opts.timeout) && opts.timeout > 0 ? opts.timeout : undefined;
      const timer = milliseconds ? setTimeout(() => timeout.abort(), milliseconds) : undefined;
      const combined = AbortSignal.any([signal, timeout.signal, ...(opts?.signal ? [opts.signal] : [])]);
      try {
        const answer = await execution.requestExtensionInput({ title: bounded(title, 1200), input,
          options: labels,
          placeholder: placeholder ? bounded(placeholder, 500) : undefined, prefill: prefill ? bounded(prefill, 256000) : undefined,
          expiresAt: milliseconds ? Date.now() + milliseconds : undefined,
        }, combined);
        return options.length ? options[labels.indexOf(answer)] : answer;
      } catch (error) {
        if (signal.aborted || !combined.aborted) throw error;
        await execution.dismissExtensionInput();
        return undefined;
      } finally { clearTimeout(timer); }
    });
    queue = operation;
    return operation;
  }
  const status = (key: string, message?: string) => {
    key = bounded(key, 120);
    const value = message ? bounded(message, 800) : '';
    if (statuses.get(key) === value || (!statuses.has(key) && !value)) return;
    if (value) statuses.set(key, value); else statuses.delete(key);
    emit('extension_status', { key, message: value });
  };
  const edit = (text: string, paste: boolean) => {
    signal.throwIfAborted();
    if(text.length>256000)throw Error('插件草稿过长，请保存为文本附件');
    const value = bounded(text, 256000);
    if (!editor?.host.edit(editor.taskId, value, paste)) emit('extension_draft', { text: value });
  };
  return {
    ...base,
    select: (title, options, opts) => ask(title, 'select', options, opts),
    confirm: async (title, message, opts) => await ask(`${title}\n\n${message}`, 'confirm', ['确认', '取消'], opts) === '确认',
    input: (title, placeholder, opts) => ask(title, 'text', [], opts, placeholder),
    editor: (title, prefill) => ask(title, 'editor', [], undefined, undefined, prefill),
    notify: (message, level) => notice(message, level), setStatus: status,
    setWorkingMessage: message => state('workingMessage',message?bounded(message,800):null),
    setWidget: (key, content, options) => { if (Array.isArray(content) || content === undefined) emit('extension_widget',{key:bounded(key,120),content:content?.map(line=>bounded(line,8000)),placement:options?.placement||'aboveEditor'}); else notice('终端交互组件需要提供文字版组件。', 'warning'); },
    custom: async () => { throw Error('该插件需要终端组件，请使用选择、确认或文本输入接口'); },
    onTerminalInput: () => { notice('原始终端按键仅适用于终端；桌面插件请使用命令和输入接口。','warning');return ()=>{}; },
    setWorkingVisible: visible => state('workingVisible',!!visible),
    setWorkingIndicator: options => state('workingIndicator',options?{frames:(options.frames||['◌']).map(frame=>bounded(frame,80)),interval:Math.max(80,options.intervalMs||120)}:null),
    setHiddenThinkingLabel: label => state('hiddenThinkingLabel',label?bounded(label,200):null),
    setHeader: factory => { if(factory)notice('终端页眉由桌面消息组件承载，请使用 setWidget。','warning'); },
    setFooter: factory => { if(factory)notice('终端页脚由桌面状态栏承载，请使用 setStatus。','warning'); },
    setTitle: title => state('title',bounded(title,200)),
    pasteToEditor: text => edit(text, true), setEditorText: text => edit(text, false),
    getEditorText: () => editor?.host.text(editor.taskId) || '',
    addAutocompleteProvider: factory => { if (!editor) throw Error('插件编辑器当前不可用'); editor.host.addProvider(editor.taskId, factory); },
    setEditorComponent: factory => { if (factory) notice('这个插件使用终端专用编辑器，当前继续使用桌面输入框。', 'warning'); }, getEditorComponent: () => undefined,
    getAllThemes: () => [], getTheme: () => undefined, setTheme: () => ({ success: false, error: '主题由 Zelos 设置管理' }),
    getToolsExpanded: () => toolsExpanded, setToolsExpanded: expanded => {toolsExpanded=!!expanded;state('toolsExpanded',toolsExpanded);},
  };
}
