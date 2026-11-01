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
  try { response = await request(origin + '/api/health', { credentials: 'omit', redirect: 'manual', signal: AbortSignal.timeout(10000), headers: { Accept: 'application/json' } }); }
  catch (cause) {
    const detail = `${cause.code || ''} ${cause.cause?.code || ''} ${cause.message || ''}`;
    const certificate = /CERT|TLS|SSL|SELF_SIGNED/i.test(detail);
    const timeout = /Timeout|TIMED_OUT|TIMEDOUT/i.test(detail);
    const dns = /ENOTFOUND|NAME_NOT_RESOLVED|EAI_AGAIN/i.test(detail);
    const message = certificate ? '服务证书验证失败，请检查证书配置。' : timeout ? '服务响应超时，正在等待恢复。'
      : dns ? '服务地址解析失败，请检查地址与网络。' : '服务暂未响应，正在等待恢复。';
    throw Object.assign(new Error(message, { cause }), { retryable: !certificate });
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    if (response.status >= 300 && response.status < 400) throw Object.assign(Error('服务地址返回重定向，请填写最终服务根地址。'), { retryable: false });
    throw Object.assign(Error(`服务健康检查返回 HTTP ${response.status}`), { retryable: response.status >= 500 || response.status === 429 });
  }
  const reader = response.body?.getReader(); let bytes = 0; const chunks = [];
  if (!reader) throw Error('服务未返回有效响应');
  try { for (;;) { const { value: chunk, done } = await reader.read(); if (done) break; bytes += chunk.length; if (bytes > 16384) throw Error('服务响应超出限制'); chunks.push(Buffer.from(chunk)); } }
  finally { await reader.cancel().catch(() => {}); }
  let data; try { data = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw Object.assign(Error('请填写提供 Zelos 应用的服务根地址。'), { retryable: false }); }
  if (data?.ok !== true || data?.service !== 'Zelos') throw Object.assign(Error('此地址未返回可用的 Zelos 服务标识。'), { retryable: false });
  const build = data.build && Object.fromEntries(['version','buildId','builtAt','channel'].filter(key => typeof data.build[key] === 'string').map(key => [key, data.build[key].slice(0,100)]));
  return { ok: true, origin, latencyMs: Date.now() - started, version: String(data.version || '').slice(0, 40), ...(build ? { build } : {}) };
}
// One connection attempt at a time. The main process owns retry timers, so a
// renderer refresh or repeated button click cannot create parallel navigations.
function createConnectionRecovery({ connect, failed, automatic = true, schedule = setTimeout, cancel = clearTimeout, now = Date.now }) {
  let state = { phase: 'idle', attempt: 0, error: '', nextRetryAt: null }, pending, timer, stopped = false;
  const status = () => ({ ...state });
  const clear = () => { if (timer !== undefined) cancel(timer); timer = undefined; };
  function retry() {
    if (stopped || pending) return pending || Promise.resolve(status());
    clear();
    state = { ...state, phase: 'connecting', attempt: state.attempt + 1, nextRetryAt: null };
    pending = Promise.resolve().then(connect).then(() => {
      if (!stopped) state = { ...state, phase: 'connected', error: '', nextRetryAt: null };
    }).catch(async error => {
      if (stopped) return;
      const delay = automatic && error.retryable !== false ? Math.min(1000 * 2 ** Math.min(state.attempt - 1, 4), 15000) : null;
      state = { ...state, phase: delay === null ? 'blocked' : 'waiting', error: error.message, nextRetryAt: delay === null ? null : now() + delay };
      await failed(error);
      if (!stopped && delay !== null) timer = schedule(() => { timer = undefined; void retry(); }, delay);
    }).finally(() => { pending = undefined; }).then(status);
    return pending;
  }
  return { status, retry, stop: () => { stopped = true; clear(); } };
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
// Keep the route while rebasing on the newly started backend's origin.
function workspaceUrl(origin, previous) {
  const target = new URL(origin);
  try {
    const route = new URL(previous, target);
    if (['http:', 'https:'].includes(route.protocol)) {
      target.pathname = route.pathname; target.search = route.search; target.hash = route.hash;
    }
  } catch {}
  return target.href;
}
module.exports = { cloudUrl, testConnection, createConnectionSettings, createConnectionRecovery, workspaceUrl };
