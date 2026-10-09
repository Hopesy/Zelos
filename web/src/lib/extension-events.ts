type Event = { id?: string; type: string; data: Record<string, any> };
export type ExtensionNotice = { id: string; message: string; level: string; draft?: string; settings?: boolean };
export function extensionWidgets(events:Event[],_runId?:string){
 const widgets=new Map<string,{key:string;content:string[];placement:string}>();
 for(const event of events){if(event.type==='extension_reset')widgets.clear();if(event.type==='extension_widget'){if(Array.isArray(event.data.content))widgets.set(event.data.key,{key:event.data.key,content:event.data.content,placement:event.data.placement});else widgets.delete(event.data.key);}}
 return [...widgets.values()];
}
export function extensionNotices(events: Event[], _runId?: string, _running = false) {
  const notices = new Map<string, ExtensionNotice>(), statuses = new Map<string, ExtensionNotice>();
  for (const [index, event] of events.entries()) {
    const data = event.data, id = event.id || `${event.type}:${index}`;
    if(event.type==='extension_reset')statuses.clear();
    if (['extension_notice', 'extension_message', 'extension_error', 'extension_draft'].includes(event.type)) {
      const message = String(data.message || data.text || '').trim();
      if (!message) continue;
      notices.set(id, { id, message, level: event.type === 'extension_error' ? 'error' : data.level || 'info',
        ...(event.type === 'extension_draft' ? { draft: message } : {}), ...(data.customType === 'zelos-plugins' ? { settings: true } : {}),
      });
    }
    if (event.type === 'extension_status') {
      if (data.message) statuses.set(data.key, { id: `status:${data.key}`, message: String(data.message), level: 'status' });
      else statuses.delete(data.key);
    }
  }
  return [...notices.values()].slice(-12).concat([...statuses.values()]);
}
