import { HttpsProxyAgent } from 'https-proxy-agent';
import { SocksProxyAgent } from 'socks-proxy-agent';

// Electron resolves manual, system and PAC settings. Preserve ordered fallbacks.
export function proxyRoutes(value) {
  const routes = String(value || 'DIRECT').split(';').map(item => item.trim()).filter(Boolean);
  if (!routes.length || routes.length > 20) throw Error('代理配置无效');
  return routes.map(route => {
    if (route === 'DIRECT') return null;
    const match = /^(PROXY|HTTPS|SOCKS|SOCKS4|SOCKS5)\s+(\S+)$/.exec(route);
    if (!match) throw Error('代理类型无效');
    const protocol = { PROXY: 'http:', HTTPS: 'https:', SOCKS: 'socks4a:', SOCKS4: 'socks4a:', SOCKS5: 'socks5h:' }[match[1]];
    const url = new URL(protocol + '//' + match[2]);
    if (!url.hostname || !/:\d+$/.test(match[2]) || url.username || url.password || url.search || url.hash || !['', '/'].includes(url.pathname)) throw Error('代理地址无效');
    return url.href;
  });
}
export function proxyAgent(route) {
  return route === null ? undefined : route.startsWith('socks') ? new SocksProxyAgent(route) : new HttpsProxyAgent(route);
}
