const storage = require('../../server/storage-layout.cjs');
const { join } = require('node:path');
const runtimeHome = require('../../server/runtime-home.cjs');
const localModels = require('../../server/model-configuration.cjs');

// Login is retained for explicit cloud synchronization; execution reads local models.json.
async function publishDesktopSession(home, session, origin, ownerId) {
  const url = new URL(origin);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname))) return;
  const cookies = await session.cookies.get({ url: url.origin, name: 'zelos_session' });
  const cookie = cookies.find(value => value.value && (!value.expirationDate || value.expirationDate * 1000 > Date.now()));
  if (!cookie) return;
  runtimeHome.atomicJson(storage.localPath(home, 'desktopSession'), {
    version: 1, origin: url.origin, ownerId, token: cookie.value,
    ...(cookie.expirationDate ? { expiresAt: cookie.expirationDate * 1000 } : {}),
  });
}
const syncing = new Map();
function syncDesktopModels(home, session, origin, { preferLocal = true } = {}) {
  const previous = syncing.get(home) || Promise.resolve();
  const operation = previous.catch(() => {}).then(async () => {
    const url = new URL(origin);
    if (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname))) throw Error('Zelos 服务地址无效');
    const request = async (path, body, method) => {
      const response = await session.fetch(url.origin + '/api' + path, { method: method || (body ? 'POST' : 'GET'), credentials: 'include', redirect: 'error', signal: AbortSignal.timeout(15000),
        headers: { origin: url.origin, ...(body ? { 'content-type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
      if (!response.ok) { await response.body?.cancel(); const error = Error(`同步本机模型设置失败（HTTP ${response.status}）`); error.status = response.status; throw error; }
      return response.json();
    };
    const owner = await request('/auth/me'), current = localModels.read(home);
    if (preferLocal && current?.source === 'local' && (!current.origin || current.origin === url.origin && current.ownerId === owner.id)) {
      await request('/models', current.model);
      await request('/settings', { subtaskModel: current.subtaskModel || null }, 'PATCH');
    }
    let config;
    try { config = await request('/models/cli-configuration', {}); }
    catch (error) {
      if (error.status !== 404 && error.status !== 400) throw error;
      const model = await request('/models');
      if (!model.configured) return { configured: false };
      if (model.accountProvider || model.headerNames?.length) throw Error('当前连接请通过更新后的 Zelos 服务同步本机配置');
      const secret = await request('/models/key/reveal', { provider: model.provider, baseUrl: model.baseUrl });
      config = { ownerId: owner.id, model: { provider: model.provider, baseUrl: model.baseUrl, model: model.model, modelIds: model.modelIds, options: model.options, headers: {}, apiKey: secret.apiKey }, subtaskModel: owner.settings?.subtaskModel || null };
    }
    if (config.ownerId !== owner.id || (await request('/auth/me')).id !== owner.id) throw Error('账号已切换，请重新同步本机模型配置');
    // Keep a CLI edit made while the network requests were running.
    const latest = localModels.read(home);
    if ((latest?.revision || latest?.updatedAt) !== (current?.revision || current?.updatedAt)) return { configured: Boolean(latest), changedDuringSync: true };
    localModels.write(home, config, { source: 'desktop', origin: url.origin, ownerId: owner.id });
    return { configured: true };
  });
  syncing.set(home, operation);
  return operation.finally(() => { if (syncing.get(home) === operation) syncing.delete(home); });
}
module.exports = { publishDesktopSession, syncDesktopModels };
