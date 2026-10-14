function cloudUrl(value) {
  if (typeof value !== 'string' || !value.trim() || value.length > 1024) throw Error('请填写 Zelos 服务根地址');
  let url; try { url = new URL(value.trim()); } catch { throw Error('服务地址格式无效'); }
  if (url.username || url.password || url.search || url.hash || url.pathname !== '/') throw Error('服务地址不能包含账号、路径、查询参数或片段');
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname))) throw Error('远程服务需要 HTTPS；本机测试可使用 http://127.0.0.1:端口');
  return url.origin;
}
function selection(input) {
  if (!input || !['embedded', 'cloud'].includes(input.mode)) throw Error('连接模式无效');
  return input.mode === 'cloud' ? cloudUrl(input.url) : '';
}
async function testConnection(value, request = fetch) {
  const origin = cloudUrl(value), started = Date.now();
  let response;
  try { response = await request(origin + '/api/health', { credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(10000), headers: { Accept: 'application/json' } }); }
  catch { throw Error('无法连接服务。请检查地址、网络和 HTTPS 证书；不接受重定向或无效证书。'); }
  if (!response.ok) throw Error(`服务健康检查失败（HTTP ${response.status}）`);
  const reader = response.body?.getReader(); let bytes = 0; const chunks = [];
  if (!reader) throw Error('服务未返回有效响应');
  try { for (;;) { const { value: chunk, done } = await reader.read(); if (done) break; bytes += chunk.length; if (bytes > 16384) throw Error('服务响应超出限制'); chunks.push(Buffer.from(chunk)); } }
  finally { await reader.cancel().catch(() => {}); }
  let data; try { data = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw Error('此地址未返回 Zelos 健康检查，请填写应用地址而不是模型接口地址'); }
  if (data?.ok !== true || data?.service !== 'Zelos') throw Error('此地址不是可用的 Zelos 服务');
  return { ok: true, origin, latencyMs: Date.now() - started, version: String(data.version || '').slice(0, 40) };
}
function createConnectionSettings({ settings, save, environmentUrl, currentUrl, localMode, confirm, restart, request }) {
  const bootUrl = settings.serverUrl || '';
  let changing = false;
  const safeUrl = value => { try { return value ? cloudUrl(value) : ''; } catch { return ''; } };
  const status = () => ({ mode: localMode ? 'embedded' : 'cloud', origin: currentUrl() || '', configuredUrl: safeUrl(settings.serverUrl),
    configuredMode: settings.serverUrl ? 'cloud' : 'embedded', locked: !!environmentUrl,
    environmentUrl: safeUrl(environmentUrl), pendingRestart: !environmentUrl && (settings.serverUrl || '') !== bootUrl });
  return { status, test: input => testConnection(selection(input) || currentUrl(), request),
    save: async input => {
      if (environmentUrl) throw Error('连接地址由 ZELOS_SERVER_URL 环境变量指定，请移除该覆盖后重启再修改');
      const target = selection(input);
      if (changing) throw Error('正在修改连接配置'); changing = true;
      try {
        if ((settings.serverUrl || '') === target) return { ...status(), saved: true };
        if (!await confirm({ kind: 'save', target: target || '内置服务', current: currentUrl() || '尚未连接' })) return { ...status(), cancelled: true };
        const next = { ...settings }; if (target) next.serverUrl = target; else delete next.serverUrl;
        await save(next); if (target) settings.serverUrl = target; else delete settings.serverUrl;
        return { ...status(), saved: true };
      } finally { changing = false; }
    },
    restart: async () => {
      if (changing) throw Error('正在修改连接配置'); changing = true;
      try { if (!await confirm({ kind: 'restart', target: safeUrl(environmentUrl || settings.serverUrl) || '内置服务' })) return { cancelled: true }; await restart(); return { restarting: true }; }
      finally { changing = false; }
    },
  };
}
module.exports = { cloudUrl, testConnection, createConnectionSettings };
