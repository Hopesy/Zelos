import { storage } from '../storage.js';
import { parseArgs } from 'node:util';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { z } from 'zod';
import { loadSharedEnvironment, importDesktopConfiguration, sharedModelSchema } from './configuration.js';
const runtimeHome = createRequire(import.meta.url)('../../runtime-home.cjs');
const localModels = createRequire(import.meta.url)('../../model-configuration.cjs');

const setupHelp = `Zelos CLI 共享配置

  zelos init
  zelos configure --provider <协议> --base-url <地址> --model <模型> --api-key-stdin [--child-model <模型>]
  zelos configure --sync
  zelos configure --server <Zelos 服务地址>
  zelos configure --show
  zelos login --email <邮箱> --password-stdin [--register --name <名称>]

配置与桌面版共用 ZELOS_HOME（默认用户目录下 .zelos）。
init 初始化运行目录；已有配置保留。configure 将本机模型写入共享 models.json。
--api-key-stdin 从标准输入读取 API Key；--sync 从已登录的 Zelos 服务同步一次。
login 从标准输入读取密码，连接已有 Zelos 服务；--register 创建新账号。
`;

export function serverOrigin(value: string) {
  const url = new URL(value);
  if (url.href !== url.origin + '/' || url.username || url.password ||
    (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname))))
    throw Error('服务地址请使用 HTTPS 根地址，本机支持 http://127.0.0.1:<端口>');
  return url.origin;
}

export async function setupCommand(argv: string[]): Promise<number> {
  try {
    const { values, positionals } = parseArgs({ args: argv, allowPositionals: true, options: {
      server: { type: 'string' }, show: { type: 'boolean' }, email: { type: 'string' },
      provider: { type: 'string' }, 'base-url': { type: 'string' }, model: { type: 'string' }, 'child-model': { type: 'string' },
      'api-key-stdin': { type: 'boolean' }, sync: { type: 'boolean' },
      'password-stdin': { type: 'boolean' }, register: { type: 'boolean' }, name: { type: 'string' }, help: { type: 'boolean', short: 'h' },
    } });
    if (values.help) { process.stdout.write(setupHelp); return 0; }
    if (positionals.length !== 1) throw Error('配置命令参数无效；使用 --help 查看用法');
    const command = positionals[0];
    const allowed = command === 'configure' ? ['server', 'show', 'provider', 'base-url', 'model', 'child-model', 'api-key-stdin', 'sync'] : command === 'login' ? ['email', 'password-stdin', 'register', 'name'] : [];
    if (Object.keys(values).some(key => !allowed.includes(key))) throw Error('该子命令包含不支持的选项');
    const runtime = loadSharedEnvironment();
    localModels.initialize(runtime.home);
    if (command === 'configure' || command === 'init') {
      const local = ['provider', 'base-url', 'model', 'child-model', 'api-key-stdin'].some(key => key in values);
      if (command === 'configure' && [local, !!values.show, !!values.server, !!values.sync].filter(Boolean).length !== 1)
        throw Error('请选择本机模型参数、--server、--sync 或 --show 中一种配置操作');
      if (values.server) runtimeHome.writeSettings(runtime.home, (current: any) => ({ ...current, desktop: { ...current.desktop, serverUrl: serverOrigin(values.server!) } }));
      if (values.sync) {
        if (!await importDesktopConfiguration(runtime)) throw Error('请先登录 Zelos 服务，或直接使用 configure 设置本机模型');
      }
      if (local) {
        const previous = localModels.read(runtime.home);
        const provider = values.provider || previous?.model.provider;
        const baseUrl = values['base-url'] || previous?.model.baseUrl;
        const model = values.model || previous?.model.model;
        const url = new URL(baseUrl || '');
        if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) throw Error('模型地址请使用 HTTP(S) 根地址');
        const same = provider === previous?.model.provider && baseUrl?.replace(/\/$/, '') === previous?.model.baseUrl.replace(/\/$/, '');
        let apiKey = same ? previous?.model.apiKey : '';
        if (values['api-key-stdin']) {
          if (process.stdin.isTTY) throw Error('请通过标准输入传入 API Key');
          const parts: Buffer[] = []; let size = 0;
          for await (const chunk of process.stdin) { const bytes = Buffer.from(chunk); size += bytes.length; if (size > 65536) throw Error('API Key 输入过长'); parts.push(bytes); }
          apiKey = Buffer.concat(parts).toString('utf8').replace(/\r?\n$/, '');
        }
        if (!apiKey) throw Error('请使用 --api-key-stdin 提供当前供应商的 API Key');
        const childModel = values['child-model'] || (same ? previous?.subtaskModel?.model : undefined);
        const configuration = sharedModelSchema.parse({ ownerId: '00000000-0000-4000-8000-000000000001',
          model: { ...(same ? previous.model : {}), provider, baseUrl, model, apiKey,
            modelIds: [...new Set([...(same ? previous?.model.modelIds || [] : []), model, ...(childModel ? [childModel] : [])])] },
          subtaskModel: childModel ? { provider: 'zelos', model: childModel } : null });
        localModels.write(runtime.home, configuration, { source: 'local' });
      }
      const settings = runtimeHome.readSettings(runtime.home);
      process.stdout.write(JSON.stringify({ home: runtime.home, settingsFile: runtime.settingsFile, envFile: runtime.envFile,
        serverUrl: settings.desktop?.serverUrl || null, sharedWithDesktop: true, ...localModels.summary(runtime.home) }, null, 2) + '\n');
      return 0;
    }
    if (command === 'serve') {
      // The normal backend owns the data lock, scheduler and graceful shutdown.
      process.env.ZELOS_LAUNCHER = '1';
      await import('../main.js');
      return 0;
    }
    if (command !== 'login' || !values['password-stdin'] || !values.email) throw Error('使用 zelos login --email <邮箱> --password-stdin');
    const email = z.email().parse(values.email);
    if (process.stdin.isTTY) throw Error('请通过标准输入传入密码');
    const chunks: Buffer[] = []; let length = 0;
    for await (const chunk of process.stdin) {
      const bytes = Buffer.from(chunk); length += bytes.length;
      if (length > 4096) throw Error('密码输入过长');
      chunks.push(bytes);
    }
    let password = Buffer.concat(chunks).toString('utf8').replace(/\r?\n$/, '');
    if (!password) throw Error('密码为空');
    const origin = serverOrigin(runtime.settings.desktop?.serverUrl || '');
    const response = await fetch(origin + (values.register ? '/api/auth/register' : '/api/auth/login'), {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(20000),
      headers: { 'content-type': 'application/json', origin },
      body: JSON.stringify({ email, password, ...(values.register ? { name: values.name || email.split('@')[0] } : {}) }),
    });
    password = '';
    if (!response.ok) { await response.body?.cancel(); throw Error(`Zelos ${values.register ? '注册' : '登录'}失败（HTTP ${response.status}），请核对账号和服务设置`); }
    const user = z.object({ id: z.uuid() }).parse(await response.json());
    const cookie = response.headers.getSetCookie().find(value => /^zelos_session=/.test(value));
    const token = cookie?.match(/^zelos_session=([^;]+)/)?.[1];
    if (!token) throw Error('Zelos 服务未返回登录凭证');
    const expires = cookie?.match(/(?:^|;)\s*Expires=([^;]+)/i)?.[1];
    const expiresAt = expires ? Date.parse(expires) : undefined;
    runtimeHome.atomicJson(storage.localPath(runtime.home,'desktopSession'), {
      version: 1, origin, ownerId: user.id, token: decodeURIComponent(token),
      ...(expiresAt && Number.isFinite(expiresAt) ? { expiresAt } : {}),
    });
    process.stdout.write(JSON.stringify({ loggedIn: true, origin, ownerId: user.id, sharedWithDesktop: true }) + '\n');
    return 0;
  } catch (error: any) {
    process.stderr.write((error instanceof z.ZodError ? '配置参数格式无效' : error.message || '配置失败') + '\n');
    return 2;
  }
}
