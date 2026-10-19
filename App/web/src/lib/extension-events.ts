type Event = { id?: string; type: string; data: Record<string, any> };
export type ExtensionNotice = { id: string; message: string; level: string; draft?: string; settings?: boolean };
export function extensionWidgets(events:Event[],_runId?:string){
 const widgets=new Map<string,{key:string;content:string[];placement:string}>();
 for(const event of events){if(event.type==='extension_reset')widgets.clear();if(event.type==='extension_widget'){if(Array.isArray(event.data.content))widgets.set(event.data.key,{key:event.data.key,content:event.data.content,placement:event.data.placement});else widgets.delete(event.data.key);}}
 return [...widgets.values()];
}
export function extensionNotices(events: Event[], runId?: string, _running = false) {
  const notices = new Map<string, ExtensionNotice>(), statuses = new Map<string, ExtensionNotice>();
  const transient = new Set<string>();
  let currentRun: string | undefined;
  const clearTransient = () => { for (const id of transient) notices.delete(id); transient.clear(); statuses.clear(); };
  for (const [index, event] of events.entries()) {
    const data = event.data, id = event.id || `${event.type}:${index}`;
    if (event.type === 'execution' && data.runId && data.runId !== currentRun) {
      if (currentRun) clearTransient();
      currentRun = data.runId;
    }
    if (event.type === 'state' && data.status === 'queued') clearTransient();
    if (event.type === 'extension_reset') clearTransient();
    if (['extension_notice', 'extension_message', 'extension_error', 'extension_draft'].includes(event.type)) {
      const temporary = event.type === 'extension_notice' || event.type === 'extension_error';
      const scope = runId || currentRun;
      if (temporary && scope && (data.runId || currentRun) && (data.runId || currentRun) !== scope) continue;
      const keyed = temporary && typeof data.key === 'string' && data.key.length > 0;
      const noticeId = keyed ? `notice:${data.key}` : id;
      if (keyed && data.resolved === true) {
        notices.delete(noticeId); transient.delete(noticeId); continue;
      }
      const message = String(data.message || data.text || '').trim();
      if (!message) continue;
      // Older servers emitted ordinary cancellation as an unscoped plugin error.
      // Keep that event in the transcript, but let the current task state display it.
      if (event.type === 'extension_error' && /^(任务已停止|父任务已停止|已停止|This operation was aborted|The operation was aborted|AbortError)[。.!]?$/i.test(message)) continue;
      notices.set(noticeId, { id:noticeId, message, level: event.type === 'extension_error' ? 'error' : data.level || 'info',
        ...(event.type === 'extension_draft' ? { draft: message } : {}), ...(data.customType === 'zelos-plugins' ? { settings: true } : {}),
      });
      if (temporary) transient.add(noticeId);
    }
    if (event.type === 'extension_status') {
      if (runId && data.runId && data.runId !== runId) continue;
      if (data.message) statuses.set(data.key, { id: `status:${data.key}`, message: String(data.message), level: 'status' });
      else statuses.delete(data.key);
    }
  }
  return [...notices.values()].slice(-12).concat([...statuses.values()]);
}
