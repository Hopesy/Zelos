export async function downloadConversation(id: string, format: 'html' | 'jsonl', theme = 'light', signal?: AbortSignal) {
  const response = await fetch(`/api/conversations/${encodeURIComponent(id)}/export?format=${format}&theme=${theme === 'dark' ? 'dark' : 'light'}`, { credentials: 'same-origin', signal });
  if (!response.ok) { const body = await response.json().catch(() => null); throw Error(body?.message || '会话导出失败，请稍后重试'); }
  const bytes = await response.blob(); signal?.throwIfAborted();
  const url = URL.createObjectURL(bytes);
  const encodedName = /filename\*=UTF-8''([^;]+)/i.exec(response.headers.get('content-disposition') || '')?.[1];
  const anchor = document.createElement('a'); anchor.href = url; anchor.download = encodedName ? decodeURIComponent(encodedName) : `conversation.${format}`;
  document.body.append(anchor); anchor.click(); anchor.remove(); setTimeout(() => URL.revokeObjectURL(url), 60000);
}
