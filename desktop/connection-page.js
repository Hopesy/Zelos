const api = window.zelosDesktop.connection;
const get = id => document.getElementById(id);
let state, busy = false;
function controls() {
  get('mode').disabled = busy || state?.locked;
  get('url').disabled = busy || state?.locked || get('mode').value !== 'cloud';
  get('test').disabled = busy || get('mode').value !== 'cloud';
  get('save').disabled = busy || state?.locked;
  get('restart').disabled = busy;
}
const input = () => ({ mode: get('mode').value, url: get('url').value });
async function act(operation) { busy = true; controls(); get('notice').textContent = ''; try { await operation(); } catch (error) { get('notice').textContent = error.message; } finally { busy = false; controls(); } }
get('mode').addEventListener('change', controls);
get('test').addEventListener('click', () => act(async () => { const result = await api.test(input()); get('notice').textContent = `服务可用 · ${result.latencyMs} ms`; }));
get('save').addEventListener('click', () => act(async () => { const result = await api.save(input()); get('notice').textContent = result.cancelled ? '已取消修改' : '配置已保存，重启后生效。'; }));
get('restart').addEventListener('click', () => act(async () => { const result = await api.restart(); if (result.cancelled) get('notice').textContent = '已取消重启'; }));
api.status().then(value => { state = value; get('error').textContent = state.startupError || ''; get('mode').value = state.locked ? 'cloud' : state.configuredMode; get('url').value = state.environmentUrl || state.configuredUrl || ''; get('locked').textContent = state.locked ? '地址由 ZELOS_SERVER_URL 环境变量指定。请移除或修改该覆盖后重启。' : ''; controls(); }).catch(error => { get('error').textContent = error.message; });
