import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';

/** Uses public Pi APIs and the versioned Zelos host presentation contract. */
export default function workspaceExample(pi: ExtensionAPI) {
  const pending = new Map<string, { resolve: (value: any) => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> }>();
  pi.events.on('zelos.workspace.response', (value: any) => {
    const entry = pending.get(value?.requestId); if (!entry) return;
    clearTimeout(entry.timer); pending.delete(value.requestId);
    if (value.status === 'error') entry.reject(Error(value.error)); else entry.resolve(value);
  });
  function request(value: Record<string, unknown>) {
    const requestId = crypto.randomUUID();
    return new Promise<any>((resolve, reject) => {
      const timer = setTimeout(() => { pending.delete(requestId); reject(Error('宿主工作区响应超时')); }, 15000);
      pending.set(requestId, { resolve, reject, timer });
      pi.events.emit('zelos.workspace.request', { version: 1, requestId, ...value });
    });
  }
  pi.on('session_start', async (_event, ctx) => {
    try {
      await request({ action: 'capabilities' });
      await request({ action: 'register', viewId: 'report', title: '插件成果', renderer: 'file' });
      await request({ action: 'register', viewId: 'review', title: '交互复核', renderer: 'html' });
    } catch (error) { ctx.ui.notify(`当前宿主的工作区视图尚未就绪：${(error as Error).message}`, 'warning'); }
  });
  pi.registerCommand('workspace-report', { description: '展示已登记成果：/workspace-report <fileId>', handler: async (args, ctx) => {
    const receipt = await request({ action: 'reveal', viewId: 'report', resource: { fileId: args.trim() } });
    ctx.ui.notify(`已提交展示请求：${receipt.viewKey}`, 'info');
  } });
  pi.registerCommand('workspace-review', { description: '展示已登记 HTML：/workspace-review <fileId>', handler: async (args) => {
    await request({ action: 'reveal', viewId: 'review', resource: { fileId: args.trim() } });
  } });
  pi.on('session_shutdown', () => { for (const entry of pending.values()) { clearTimeout(entry.timer); entry.reject(Error('插件会话已关闭')); } pending.clear(); });
}
