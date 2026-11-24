import { storage } from '../storage.js';
import { createRequire } from 'node:module';
import { readFile, access } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { modelOptionsSchema } from '../agent-policy.js';
import { subtaskModelSchema } from '../subtask-model.js';
const runtimeHome = createRequire(import.meta.url)('../../runtime-home.cjs');
const localModels = createRequire(import.meta.url)('../../model-configuration.cjs');

export const sharedModelSchema = z.object({
  ownerId: z.uuid(), model: z.object({
    provider: z.enum(['openai-completions', 'openai-responses', 'anthropic-messages', 'google-generative-ai', 'google-vertex', 'azure-openai-responses', 'bedrock-converse-stream', 'mistral-conversations', 'openai-codex-responses', 'pi-messages']),
    baseUrl: z.url(), model: z.string(), apiKey: z.string(), modelIds: z.array(z.string()).optional(),
    headers: z.record(z.string(), z.string()).optional(), options: modelOptionsSchema.optional(),
  }), subtaskModel: subtaskModelSchema.nullable(),
});

export function loadSharedEnvironment({initialize=true}={}) {
  // Explicit process settings support automated tests and intentional overrides.
  const modelOverride = ['AGENT_PROVIDER', 'AGENT_MODEL', 'AGENT_BASE_URL', 'AGENT_API_KEY'].some(key => process.env[key] !== undefined);
  const runtime = runtimeHome.loadEnvironment({initialize});
  return { ...runtime, modelOverride };
}

export async function readDesktopConfiguration(runtime: ReturnType<typeof loadSharedEnvironment>) {
  const local = localModels.read(runtime.home);
  if (local) return sharedModelSchema.parse({ ...local, ownerId: local.ownerId || randomUUID() });
  // Existing .env installations also run directly, without an account service.
  if (process.env.AGENT_MODEL && process.env.AGENT_API_KEY && !await access(storage.localPath(runtime.home,'desktopSession')).then(() => true, () => false)) return undefined;
  return importDesktopConfiguration(runtime);
}

/** One-time migration for older desktop installations; explicit configure --sync refreshes it. */
export async function importDesktopConfiguration(runtime: ReturnType<typeof loadSharedEnvironment>) {
  const configuredOrigin = runtime.settings.desktop?.serverUrl;
  let session;
  try {
    session = z.object({ version: z.literal(1), origin: z.url(), ownerId: z.uuid(), token: z.string().min(1), expiresAt: z.number().optional() })
      .parse(JSON.parse(await readFile(storage.localPath(runtime.home,'desktopSession'), 'utf8')));
  } catch (error: any) {
    if (error.code === 'ENOENT' && !configuredOrigin) return undefined;
    throw Error('请在 Zelos 桌面版登录并连接本机执行器，或通过 zelos configure / login 使用同一服务配置');
  }
  const origin = new URL(session.origin);
  if (origin.href !== origin.origin + '/' || origin.username || origin.password ||
      (origin.protocol !== 'https:' && !(origin.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(origin.hostname))))
    throw Error('Zelos 桌面服务地址无效');
  if (configuredOrigin && new URL(configuredOrigin).origin !== origin.origin) throw Error('Zelos 服务地址已变更，请在桌面版或通过 zelos login 登录当前服务');
  if (session.expiresAt && session.expiresAt <= Date.now()) throw Error('Zelos 登录已过期，请在桌面版或通过 zelos login 重新登录');
  let response;
  try {
    response = await fetch(origin.origin + '/api/models/cli-configuration', {
      method: 'POST', headers: { cookie: 'zelos_session=' + encodeURIComponent(session.token), origin: origin.origin },
      redirect: 'error', signal: AbortSignal.timeout(15000),
    });
  } catch { throw Error('读取 Zelos 共享模型设置失败，请检查桌面版所连接的服务'); }
  if (response.status === 404) {
    await response.body?.cancel();
    const request = async (path: string, body?: unknown) => {
      const value = await fetch(origin.origin + '/api' + path, { method: body ? 'POST' : 'GET',
        headers: { cookie: 'zelos_session=' + encodeURIComponent(session.token), origin: origin.origin, ...(body ? { 'content-type': 'application/json' } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {}), redirect: 'error', signal: AbortSignal.timeout(15000) });
      if (!value.ok) { await value.body?.cancel(); throw Error(`导入现有模型配置失败（HTTP ${value.status}）`); }
      return value.json();
    };
    const model: any = await request('/models'), owner: any = await request('/auth/me');
    if (model.accountProvider || model.headerNames?.length) throw Error('当前连接请通过更新后的 Zelos 服务同步本机配置');
    const secret: any = await request('/models/key/reveal', { provider: model.provider, baseUrl: model.baseUrl });
    response = Response.json({ ownerId: owner.id, model: { provider: model.provider, baseUrl: model.baseUrl, model: model.model, modelIds: model.modelIds, options: model.options, headers: {}, apiKey: secret.apiKey }, subtaskModel: owner.settings?.subtaskModel || null });
  }
  if (!response.ok) {
    await response.body?.cancel();
    throw Error(response.status === 401 ? 'Zelos 登录已失效，请在桌面版或通过 zelos login 重新登录' : `读取 Zelos 共享模型设置失败（HTTP ${response.status}），请检查服务版本和模型配置`);
  }
  const config = sharedModelSchema.parse(await response.json());
  if (config.ownerId !== session.ownerId) throw Error('Zelos 账号已变化，请在桌面版重新连接');
  localModels.write(runtime.home, config, { source: 'desktop', origin: origin.origin, ownerId: config.ownerId });
  return config;
}
