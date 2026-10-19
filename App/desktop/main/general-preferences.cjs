const defaults = { lockRun: 'off', proxyMode: 'system', proxyUrl: '' };
function validate(input, current = defaults) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw Error('设置格式不正确');
  if (Object.keys(input).some(key => !['lockRun', 'proxyMode', 'proxyUrl', 'autoStart'].includes(key))) throw Error('不支持的设置项');
  const value = { ...defaults, ...current, ...input };
  if (!['off', 'background', 'screen'].includes(value.lockRun) || !['system', 'direct', 'manual'].includes(value.proxyMode)) throw Error('请选择有效的设置');
  if (typeof value.proxyUrl !== 'string' || value.proxyUrl.length > 500) throw Error('代理地址无效');
  if (value.autoStart !== undefined && typeof value.autoStart !== 'boolean') throw Error('启动设置无效');
  if (value.proxyMode === 'manual') {
    let url; try { url = new URL(value.proxyUrl); } catch { throw Error('请输入完整的代理地址，如 http://127.0.0.1:7890'); }
    if (!['http:', 'https:', 'socks5:'].includes(url.protocol) || url.username || url.password || url.search || url.hash || !['', '/'].includes(url.pathname)) throw Error('代理地址仅支持 HTTP、HTTPS 或 SOCKS5 主机和端口');
    value.proxyUrl = url.origin === 'null' ? `${url.protocol}//${url.host}` : url.origin;
  }
  return value;
}
function createGeneralPreferences({ app, session, powerSaveBlocker, read, write, loginItem }) {
  let preferences = validate({}, read() || defaults), blocker, busy = false;
  const supportsAutoStart = process.platform === 'win32' ? Boolean(app.isPackaged || loginItem) : process.platform === 'darwin' && app.isPackaged;
  const query = () => app.getLoginItemSettings(loginItem ? { path:loginItem.path, args:loginItem.args } : undefined);
  function enabled() {
    const value = query();
    const item = value.launchItems?.find(item => item.name === loginItem?.name);
    return value.openAtLogin && item?.enabled !== false;
  }
  const setAutoStart = value => app.setLoginItemSettings({ ...loginItem, openAtLogin:value, ...(process.platform === 'win32' ? {enabled:value} : {}) });
  function status() { return { ...preferences, autoStart: supportsAutoStart ? enabled() : false, supportsAutoStart }; }
  async function proxy(value) {
    await session.setProxy(value.proxyMode === 'manual'
      ? { mode: 'fixed_servers', proxyRules: value.proxyUrl, proxyBypassRules: '<local>;127.0.0.1;[::1]' }
      : { mode: value.proxyMode });
    await session.closeAllConnections();
  }
  function power(value) {
    if (blocker !== undefined) powerSaveBlocker.stop(blocker);
    blocker = value.lockRun === 'off' ? undefined : powerSaveBlocker.start(value.lockRun === 'screen' ? 'prevent-display-sleep' : 'prevent-app-suspension');
  }
  return {
    status,
    async initialize() { await proxy(preferences); power(preferences); },
    async save(input) {
      if (busy) throw Error('设置正在保存，请稍后重试');
      const before = status(), next = validate(input, preferences);
      if (Object.hasOwn(input, 'autoStart') && !supportsAutoStart) throw Error('当前运行环境不支持开机自启');
      busy = true;
      try {
        if (next.proxyMode !== before.proxyMode || next.proxyUrl !== before.proxyUrl) await proxy(next);
        if (Object.hasOwn(input, 'autoStart')) {
          setAutoStart(next.autoStart);
          if (enabled() !== next.autoStart) throw Error('系统未能更新开机启动项，请重试');
        }
        power(next);
        const { autoStart, supportsAutoStart: unused, ...stored } = next;
        write(stored); preferences = stored;
        return status();
      } catch (error) {
        try { await proxy(before); power(before); if (supportsAutoStart && Object.hasOwn(input, 'autoStart')) setAutoStart(before.autoStart); } catch {}
        throw error;
      } finally { busy = false; }
    },
    stop() { if (blocker !== undefined) powerSaveBlocker.stop(blocker); blocker = undefined; },
  };
}
module.exports = { createGeneralPreferences, validate };
