export type ConversationSnapshot = {title:string;messages:{role:'user'|'assistant';content:string}[]};
const escape = (value:string) => value.replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]!));
export function conversationShareHtml(snapshot:ConversationSnapshot) {
  return `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><title>${escape(snapshot.title)}</title><style>body{margin:0 auto;padding:36px 24px;max-width:760px;font:14px/1.8 system-ui,sans-serif;color:#242424;background:#fff}header{border-bottom:1px solid #e5e5e5;padding-bottom:20px}h1{font-size:24px;line-height:1.4;overflow-wrap:anywhere}header p{color:#737373;font-size:12px}article{margin:28px 0}h2{font-size:12px;color:#737373}article div{white-space:pre-wrap;overflow-wrap:anywhere}</style><header><p>Zelos · 会话副本</p><h1>${escape(snapshot.title)}</h1><p>当前分支的问答文字，不包含思考、工具记录和附件。</p></header>${snapshot.messages.map(message=>`<article><h2>${message.role==='user'?'你':'Zelos'}</h2><div>${escape(message.content)}</div></article>`).join('')}</html>`;
}
export function downloadConversationShare(snapshot:ConversationSnapshot) {
  const url=URL.createObjectURL(new Blob([conversationShareHtml(snapshot)],{type:'text/html;charset=utf-8'}));
  const anchor=document.createElement('a');anchor.href=url;anchor.download=(snapshot.title.replace(/[\\/:*?"<>|\x00-\x1f]/g,'_').slice(0,100)||'会话')+'.html';
  document.body.append(anchor);anchor.click();anchor.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);
}
