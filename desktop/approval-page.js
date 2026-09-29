const byId = id => document.getElementById(id);
let sending = false;
async function respond(allowed) {
  if (sending) return;
  sending = true;
  byId('allow').disabled = byId('cancel').disabled = true;
  try { await window.zelosApproval.respond(allowed); }
  catch { sending = false; byId('cancel').disabled = false; byId('error').hidden = false; byId('error').textContent = '授权请求已失效，请关闭后重试。'; }
}
byId('cancel').addEventListener('click', () => respond(false));
byId('close').addEventListener('click', () => respond(false));
byId('allow').addEventListener('click', () => respond(true));
document.addEventListener('keydown', event => { if (event.key === 'Escape') { event.preventDefault(); void respond(false); } });
void window.zelosApproval.details().then(async details => {
  byId('folder-name').textContent = details.name;
  byId('folder-path').textContent = details.path;
  byId('folder-path').title = details.path;
  if (details.kind !== 'folder') {
    const mcp = details.shell === 'mcp_request';
    byId('title').textContent = mcp ? '允许本机 MCP 操作？' : '允许执行本机命令？';
    byId('subtitle').textContent = mcp ? '请核对即将连接或调用的 MCP 服务。' : `Zelos 请求在此目录运行 ${details.shell} 命令。`;
    byId('folder-permissions').hidden = true;
    byId('command-section').hidden = false;
    byId('command-label').textContent = mcp ? '操作内容' : '待执行命令';
    byId('command').textContent = details.command;
    byId('allow').textContent = '允许本次';
    byId('cancel').textContent = '拒绝';
    byId('footer-note').textContent = '本次授权不会自动允许后续操作。';
  }
  byId('allow').disabled = false;
  byId('cancel').focus();
  if (details.fontUrl) {
    try { const font = new FontFace('Zelos PingFang', `url(${JSON.stringify(details.fontUrl)})`); document.fonts.add(await font.load()); } catch { /* Use the system font if the bundled font is unavailable. */ }
  }
}).catch(() => { byId('error').hidden = false; byId('error').textContent = '无法读取授权请求，请关闭后重试。'; });
