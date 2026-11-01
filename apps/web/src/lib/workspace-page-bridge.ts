/** A page receives a fresh capability on every navigation. Only reviewed drafts cross it. */
export class WorkspacePageBridge {
  readonly nonce = crypto.randomUUID();
  private replies = new Map<string, any>();
  private closed = false;
  receive(value: any, sourceMatches: boolean, active: boolean) {
    if (this.closed || !sourceMatches || !active || value?.type !== 'zelos-workspace-request' || value.nonce !== this.nonce) return;
    if (typeof value.requestId !== 'string' || !/^[\w-]{1,128}$/.test(value.requestId)) return;
    if (this.replies.has(value.requestId)) return { reply: this.replies.get(value.requestId) };
    const reply = { type: 'zelos-workspace-response', version: 1, nonce: this.nonce, requestId: value.requestId, status: 'error', error: '页面请求无效' };
    if (this.replies.size >= 128) return { reply: { ...reply, error: '页面请求已达到上限，请刷新页面' } };
    if (value.version !== 1 || value.action !== 'draft' || typeof value.text !== 'string' || !value.text.trim() || value.text.length > 8000) {
      this.replies.set(value.requestId, reply); return { reply };
    }
    const pending = { ...reply, status: 'pending', error: undefined };
    this.replies.set(value.requestId, pending); return { reply: pending, draft: { id: value.requestId, text: value.text } };
  }
  complete(id: string, accepted: boolean) {
    const previous = this.replies.get(id); if (this.closed || !previous || previous.status !== 'pending') return;
    const reply = { ...previous, status: accepted ? 'drafted' : 'dismissed' }; this.replies.set(id, reply); return reply;
  }
  close() { this.closed = true; this.replies.clear(); }
}
