import { BadRequestException, Injectable, type OnModuleDestroy } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import type { AutocompleteProvider, AutocompleteItem } from '@earendil-works/pi-tui';
import type { AutocompleteProviderFactory, ResolvedCommand } from '@earendil-works/pi-coding-agent';
import { z } from 'zod';

export const editorInput = z.object({ clientId: z.uuid(), revision: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER - 1024),
  text: z.string().max(256000), start: z.number().int().nonnegative(), end: z.number().int().nonnegative(), active: z.boolean(), lastEditId: z.uuid().optional(),width:z.number().int().min(24).max(240).optional() });
type EditorInput = z.infer<typeof editorInput>;
type EditorEdit = { id: string; clientId: string; baseRevision: number; before: string; revision: number; text: string; start: number; end: number };
type Editor = { confirmed: EditorInput; current: EditorInput; edits: EditorEdit[]; expires: number };
type Runtime = { identity: object; commands: () => ResolvedCommand[]; provider?: AutocompleteProvider };
const commandName = /^[^\s/\x00-\x1f]{1,128}$/u;
const clean = (value: string) => String(value).replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '');
const baseProvider = (runtime: Runtime): AutocompleteProvider => ({
  getSuggestions: async (lines, row, col) => {
    const prefix = (lines[row] || '').slice(0, col), match = /^\/([^\s/]+)[ \t]([\s\S]*)$/.exec(prefix);
    if (match) { const items = await runtime.commands().find(command => command.invocationName === match[1])?.getArgumentCompletions?.(match[2]!); return items?.length ? { items, prefix: match[2]! } : null; }
    if (!/^\/[^\s/]*$/.test(prefix)) return null;
    const items = runtime.commands().filter(command => command.invocationName.startsWith(prefix.slice(1))).map(command => ({ value: command.invocationName, label: '/' + command.invocationName, description: command.description }));
    return items.length ? { items, prefix } : null;
  },
  applyCompletion: (lines, cursorLine, cursorCol, item, prefix) => {
    const copy = [...lines], line = copy[cursorLine] || '';
    const value = prefix.startsWith('/') && cursorCol === prefix.length ? '/' + item.value + ' ' : item.value;
    copy[cursorLine] = line.slice(0, Math.max(0, cursorCol - prefix.length)) + value + line.slice(cursorCol);
    return { lines: copy, cursorLine, cursorCol: Math.max(0, cursorCol - prefix.length) + value.length };
  },
});

/** Per-conversation, ephemeral desktop state. Unsaved drafts never enter the
 * database, model input or another owner's session. API callers check ownership. */
@Injectable()
export class ExtensionHost implements OnModuleDestroy {
  private editors = new Map<string, Editor>();
  private runtimes = new Map<string, Runtime>();
  private timer = setInterval(() => { for (const [id, value] of this.editors) if (value.expires <= Date.now()) this.editors.delete(id); }, 60000).unref();
  onModuleDestroy() { clearInterval(this.timer); this.editors.clear(); this.runtimes.clear(); }
  bind(task: string, identity: object, commands: () => ResolvedCommand[]) {
    const previous = this.runtimes.get(task);
    if (previous?.identity === identity) { previous.commands = commands; return; }
    this.runtimes.set(task, { identity, commands });
  }
  release(task: string) { this.runtimes.delete(task); }
  private editor(task: string) {
    const editor = this.editors.get(task);
    if (editor && editor.expires > Date.now()) return editor;
    this.editors.delete(task); return undefined;
  }
  sync(task: string, input: EditorInput) {
    if (input.start > input.end || input.end > input.text.length) throw new BadRequestException('输入框选择范围无效');
    let editor = this.editor(task);
    if (!editor || editor.confirmed.clientId !== input.clientId && input.active) {
      editor = { confirmed: { ...input }, current: { ...input }, edits: [], expires: Date.now() + 120000 }; this.editors.set(task, editor);
    } else if (editor.confirmed.clientId !== input.clientId) return { edits: [] };
    else if (input.revision > editor.confirmed.revision) {
      const acknowledged = editor.edits.find(edit => edit.id === input.lastEditId && edit.revision === input.revision && edit.text === input.text && edit.start === input.start && edit.end === input.end);
      editor.confirmed = { ...input };
      if (acknowledged) editor.edits = editor.edits.filter(edit => edit.revision > input.revision);
      else { editor.edits = []; editor.current = { ...input }; }
    } else if (input.revision === editor.confirmed.revision && (input.text !== editor.confirmed.text || input.start !== editor.confirmed.start || input.end !== editor.confirmed.end)) {
      throw new BadRequestException('输入框版本冲突，请重新同步');
    }
    editor.expires = Date.now() + 120000;
    if(input.width)editor.current.width=input.width;
    return { edits: editor.edits };
  }
  text(task: string) { return this.editor(task)?.current.text || ''; }
  presentationWidth(task:string){return this.editor(task)?.current.width||96;}
  edit(task: string, text: string, paste: boolean) {
    const editor = this.editor(task); if (!editor) return false;
    const before = editor.current;
    const value = paste ? before.text.slice(0, before.start) + text + before.text.slice(before.end) : text;
    if (value.length > 256000) throw Error('插件草稿超过输入框长度，请保存为文本附件');
    if (editor.edits.length >= 128) throw Error('输入框尚未接收之前的插件修改，请稍后重试');
    const position = paste ? before.start + text.length : value.length;
    const edit: EditorEdit = { id: randomUUID(), clientId: before.clientId, baseRevision: before.revision, before: before.text,
      revision: before.revision + 1, text: value, start: position, end: position };
    editor.edits.push(edit); editor.current = { ...before, revision: edit.revision, text: value, start: position, end: position, lastEditId: edit.id };
    return true;
  }
  catalog(task: string) {
    const runtime = this.runtimes.get(task);
    const commands = (runtime?.commands() || []).filter(command => commandName.test(command.invocationName)).map(command => ({
      name: command.invocationName, description: clean(command.description || '插件指令').slice(0, 300), arguments: !!command.getArgumentCompletions,
      shortcut:typeof (command as any).shortcut==='string'?(command as any).shortcut:undefined,
    }));
    const providers = !!runtime?.provider, triggers = (runtime?.provider?.triggerCharacters || []).filter(value => typeof value === 'string' && value.length === 1 && !/[\s\x00-\x1f]/.test(value));
    return { available: !!runtime, commands, providers, triggers, version: createHash('sha256').update(JSON.stringify([commands, providers, triggers])).digest('hex') };
  }
  addProvider(task: string, factory: AutocompleteProviderFactory) {
    const runtime = this.runtimes.get(task); if (!runtime) throw Error('插件会话已关闭');
    const next = factory(runtime.provider || baseProvider(runtime));
    if (!next || typeof next.getSuggestions !== 'function' || typeof next.applyCompletion !== 'function') throw Error('插件自动补全接口无效');
    runtime.provider = next;
  }
  async complete(task: string, text: string, caret: number, signal: AbortSignal, force = false) {
    const runtime = this.runtimes.get(task); if (!runtime) return { items: [] };
    const prefix = text.slice(0, caret), match = /^\/([^\s/]+)[ \t]([\s\S]*)$/.exec(prefix);
    const command = match && runtime.commands().find(command => command.invocationName === match[1]);
    let abort: () => void;
    const stop = new Promise<never>((_, reject) => { abort = () => reject(signal.reason); if (signal.aborted) abort(); else signal.addEventListener('abort', abort, { once: true }); });
    try {
    const lines = text.split('\n'), before = prefix.split('\n'), cursorLine = before.length - 1, cursorCol = before.at(-1)!.length;
    let items: AutocompleteItem[] = [], apply: (item: AutocompleteItem) => { text: string; caret: number };
    if (command?.getArgumentCompletions && !runtime.provider) {
      items = await Promise.race([Promise.resolve(command.getArgumentCompletions(match![2]!)), stop]) || [];
      const start = match![1]!.length + 2;
      apply = item => ({ text: text.slice(0, start) + item.value + text.slice(caret), caret: start + item.value.length });
    } else if (runtime.provider) {
      const result = await Promise.race([runtime.provider.getSuggestions(lines, cursorLine, cursorCol, { signal, force }), stop]);
      if (!result) return { items: [] };
      items = result.items;
      apply = item => {
        const result = runtime.provider!.applyCompletion([...lines], cursorLine, cursorCol, item, resultPrefix);
        if (!Array.isArray(result.lines) || result.lines.some(line => typeof line !== 'string') || !Number.isInteger(result.cursorLine) || result.cursorLine < 0 || result.cursorLine >= result.lines.length ||
          !Number.isInteger(result.cursorCol) || result.cursorCol < 0 || result.cursorCol > result.lines[result.cursorLine]!.length) throw Error('插件返回了无效的补全位置');
        return { text: result.lines.join('\n'), caret: result.lines.slice(0, result.cursorLine).reduce((size, line) => size + line.length + 1, 0) + result.cursorCol };
      };
      const resultPrefix = result.prefix;
    } else return { items: [] };
    signal.throwIfAborted();
    if (this.runtimes.get(task) !== runtime) return { items: [] };
    if (!Array.isArray(items)) throw Error('插件返回了无效的补全列表');
    return { items: items.slice(0, 100).flatMap(item => {
      if (!item || typeof item.value !== 'string' || typeof item.label !== 'string') return [];
      const completed = apply(item); if (completed.text.length > 256000) return [];
      return [{ ...completed, label: clean(item.label).slice(0, 200), description: clean(item.description || '').slice(0, 300) }];
    }) };
    } finally { signal.removeEventListener('abort', abort!); }
  }
}
