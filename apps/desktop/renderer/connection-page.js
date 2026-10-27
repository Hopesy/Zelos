const api = window.zelosDesktop.connection;
const get = id => document.getElementById(id);
let state, busy = false, closed = false;
const openedAt = performance.now();
const cleanError = error => String(error.message || error).replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/, '');
function controls() {
  get('mode').disabled = busy || state?.locked;
  get('url').disabled = busy || state?.locked || get('mode').value !== 'cloud';
  get('test').disabled = busy || get('mode').value !== 'cloud';
  get('save').disabled = busy || state?.locked;
  get('restart').disabled = busy;
  get('retry').disabled = busy || state?.recovery?.phase === 'connecting';
}
function render() {
  const phase = state.recovery?.phase;
  const blocked = phase === 'blocked' || (phase === 'idle' && !!state.startupError);
  const failed = blocked || !!(state.recovery?.error || state.startupError);
  const slow = performance.now() - openedAt >= 12000;
  get('hint').textContent = phase === 'connected' ? '正在打开工作空间' : blocked ? '连接需要检查'
    : failed ? '正在尝试重新连接' : slow ? '服务准备时间稍长，正在等待连接' : '正在准备工作空间';
  get('help').hidden = phase === 'connected' || !failed;
  get('help-text').textContent = blocked ? '请重试或更改服务地址' : '连接恢复后会自动进入';
  get('progress').dataset.paused = String(blocked);
  get('error').textContent = state.recovery?.error || state.startupError || '';
  controls();
}
const input = () => ({ mode: get('mode').value, url: get('url').value });
async function act(operation) {
  busy = true; controls(); get('notice').textContent = '';
  try { await operation(); } catch (error) { get('notice').textContent = cleanError(error); }
  finally { busy = false; controls(); }
}
get('mode').addEventListener('change', controls);
get('retry').addEventListener('click', () => act(async () => { await api.retry(); }));
get('test').addEventListener('click', () => act(async () => { const result = await api.test(input()); get('notice').textContent = `服务可用 · ${result.latencyMs} ms`; }));
get('save').addEventListener('click', () => act(async () => { const result = await api.save(input()); get('notice').textContent = result.cancelled ? '已取消修改' : '配置已保存，重启后生效。'; }));
get('restart').addEventListener('click', () => act(async () => { const result = await api.restart(); if (result.cancelled) get('notice').textContent = '已取消重启'; }));
async function refresh() {
  try {
    const value = await api.status();
    if (!state) {
      get('mode').value = value.locked ? 'cloud' : value.configuredMode;
      get('url').value = value.environmentUrl || value.configuredUrl || '';
      get('locked').textContent = value.locked ? '地址由启动环境指定，可调整启动配置后重启。' : '';
    }
    state = value; render();
  } catch (error) { if (!closed) get('error').textContent = cleanError(error); }
  finally { if (!closed) setTimeout(refresh, 500); }
}
window.addEventListener('pagehide', () => { closed = true; });
void refresh();
