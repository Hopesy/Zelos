import { storage } from './storage.js';
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
  HttpException,
  Inject,
  Injectable,
} from "@nestjs/common";
import { resolve } from "node:path";
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
const configurationFile = createRequire(import.meta.url)('../model-configuration.cjs');
const homeConfiguration = createRequire(import.meta.url)('../runtime-home.cjs');
import { modelConnectionKey, modelSpecifications, type ModelSpecifications } from './model-specifications.js';
import {selectedModelConfig} from './session-model.js';
import { createModelRuntime } from "./model-runtime.js";
import { nativeModelCatalog, resolveModelCapabilities, configuredThinkingLevels, requireConfiguredThinking, selectableThinkingLevels } from './model-capabilities.js';
import type { ModelPricing } from './model-pricing.js';
import { Config } from "./config.js";
import { Database } from "./database.js";
import { ModelAccounts, type ModelCredentialStore } from './model-accounts.js';
import { ModelProfiles, type ModelSnapshot } from './model-profiles.js';
import { subtaskModelSchema, type SubtaskModelDefault } from './subtask-model.js';
import { defaultModelOptions, resolveModelOptions, type ModelOptions } from "./agent-policy.js";
import {
  modelHeaders,
  modelSecrets,
  redactModelSecrets,
} from "./model-headers.js";

export const modelProviders = [
  "openai-completions",
  "openai-responses",
  "anthropic-messages",
  "google-generative-ai", "google-vertex", "azure-openai-responses", "bedrock-converse-stream", "mistral-conversations", "openai-codex-responses", "pi-messages",
] as const;
export type ModelProvider = (typeof modelProviders)[number];
export interface ModelConfig {
  binding?:ModelSnapshot;
  subtaskDefault?:SubtaskModelDefault|null;
  selectedProvider?:string;
  runtimeBase?:ModelConfig;
  provider: ModelProvider;
  model: string;
  modelIds?: string[];
  baseUrl: string;
  apiKey: string;
  headers?: Record<string, string>;
  options?: ModelOptions;
  pricing?: ModelPricing;
  accountProvider?: string;
  credentials?: ModelCredentialStore;
  credentialVersion?: number;
  runtimeSecrets?: string[];
  modelCatalogPath?: string;
  modelSpecifications?: ModelSpecifications;
}
@Injectable()
export class ModelsService {
  readonly profiles:ModelProfiles;
  private changes = new Set<(owner: string) => void>();
  onChanged(listener: (owner: string) => void) { this.changes.add(listener); return () => this.changes.delete(listener); }
  private testing = new Set<string>();
  private tested = new Map<string, number>();
  private unwatchAccounts: () => void;
  constructor(
    @Inject(Database) private db: Database,
    @Inject(Config) private config: Config,
    @Inject(ModelAccounts) private accounts: ModelAccounts = new ModelAccounts(db, config),
  ) { this.profiles=new ModelProfiles(db,config);this.unwatchAccounts=accounts.onChanged(owner => { for (const listener of this.changes) listener(owner); }); }
  onModuleDestroy() { this.unwatchAccounts(); }
  private async capabilities(user:string,value:ModelConfig){return resolveModelCapabilities(value,value.accountProvider?(await this.accounts.runtime(user)).getModel(value.accountProvider,value.model):undefined);}
  async validateThinking(user:string,value:ModelConfig){return requireConfiguredThinking(value,value.accountProvider?(await this.accounts.runtime(user)).getModel(value.accountProvider,value.model):undefined);}
  async thinkingLevels(user:string,value:Pick<ModelConfig,'provider'|'model'|'accountProvider'>){
    const native=value.accountProvider?(await this.accounts.runtime(user)).getModel(value.accountProvider,value.model):undefined;
    return {model:value.model,levels:await configuredThinkingLevels({...value,baseUrl:'',apiKey:''},native)};
  }
  private fileHome(user: string): string | undefined {
    return storage.unified(this.config.dataDir) && process.env.NODE_ENV !== 'cli' ? storage.account(this.config.dataDir,user) : undefined;
  }
  private fileSecret() { return storage.readLayout(this.config.dataDir)?.scope === 'accounts' ? this.config.secret : undefined; }
  async publishConfiguration(user: string) {
    const home=this.fileHome(user); if(!home)return;
    const settings=await this.db.one('SELECT settings FROM users WHERE id=$1',[user]);
    homeConfiguration.writeSettings(home,(current:any)=>({...current,...settings?.settings,version:1,desktop:current.desktop||{},server:current.server||{}}));
    const row=await this.db.one('SELECT user_id FROM models WHERE user_id=$1',[user]);if(!row)return;
    const model=await this.resolve(user,true);
    if(model.apiKey||model.accountProvider)configurationFile.write(home,{model,subtaskModel:settings?.settings?.subtaskModel||null},{source:'service',ownerId:user,secret:this.fileSecret(),allowDisabled:!model.model&&model.modelIds?.length===0});
  }
  async resolve(user: string, databaseOnly = false): Promise<ModelConfig> {
    let subtaskDefault:SubtaskModelDefault|null|undefined;
    let row = await this.db.one("SELECT * FROM models WHERE user_id=$1", [
      user,
    ]);
    const home=this.fileHome(user);
    if(home&&!databaseOnly&&existsSync(resolve(home,'models.json'))){
      const saved=configurationFile.read(home,{secret:this.fileSecret()});
      if(saved){const child=subtaskModelSchema.safeParse(saved.subtaskModel);subtaskDefault=child.success?child.data:null;const model=saved.model;row={...row,provider:model.provider,model:model.model,base_url:model.baseUrl,model_ids:model.modelIds,
        api_key:model.apiKey?this.config.encrypt(model.apiKey):'',request_headers:Object.keys(model.headers||{}).length?this.config.encrypt(JSON.stringify(model.headers)):'',
        options:model.options,account_provider:model.accountProvider||null};}
    }
    const runtimeSecrets: string[] = [];
    const credentials = this.accounts.credentials(user, runtimeSecrets);
    const credential = row?.account_provider ? await credentials!.read(row.account_provider) : undefined;
    const credentialVersion = row?.account_provider ? (await this.db.one('SELECT revision FROM model_credentials WHERE owner_id=$1 AND provider=$2', [user,row.account_provider]))?.revision : undefined;
    const config: ModelConfig = {...(row
      ? {
          provider: row.provider,
          model: row.model,
          modelIds: row.model_ids ?? (row.model ? [row.model] : []),
          baseUrl: row.base_url,
          apiKey: row.api_key ? this.config.decrypt(row.api_key) : "",
          headers: row.request_headers
            ? modelHeaders(JSON.parse(this.config.decrypt(row.request_headers)))
            : {},
          options: resolveModelOptions(row.options),
          credentials, runtimeSecrets,
          ...(row.account_provider ? { accountProvider:row.account_provider, credentials, runtimeSecrets, credentialVersion:credential ? credentialVersion : 0 } : {}),
        }
      : {
          provider: modelProviders.includes(
            process.env.AGENT_PROVIDER as ModelProvider,
          )
            ? (process.env.AGENT_PROVIDER as ModelProvider)
            : "openai-completions",
          model: process.env.AGENT_MODEL || "",
          modelIds: process.env.AGENT_MODEL ? [process.env.AGENT_MODEL] : [],
          baseUrl: process.env.AGENT_BASE_URL || "https://api.openai.com/v1",
          apiKey: process.env.AGENT_API_KEY || "",
          headers: modelHeaders(
            JSON.parse(process.env.AGENT_HEADERS_JSON || "{}"),
          ),
          options: {
            ...defaultModelOptions,
            vision: process.env.AGENT_VISION !== "false",
          },
          credentials, runtimeSecrets,
        }),modelCatalogPath:storage.userPath(this.config.dataDir,user,'model-accounts','catalog.json')};
    if (!config.accountProvider && row?.specifications?.connection === modelConnectionKey(config)) config.modelSpecifications = row.specifications.models;
    if (!row && config.model) {
      const levels = await configuredThinkingLevels(config);
      if (levels.length && !levels.includes(config.options!.thinkingLevel))
        config.options = { ...config.options!, thinkingLevel: levels.at(-1)! as ModelOptions['thinkingLevel'] };
    }
    return this.capabilities(user,{...config,subtaskDefault});
  }
  async public(user: string) {
    const { apiKey, headers, credentials, runtimeSecrets, modelCatalogPath, modelSpecifications, subtaskDefault, ...model } = await this.resolve(user);
    return {
      ...model,
      thinkingLevelsByModel:Object.fromEntries(await Promise.all((model.modelIds||[model.model]).filter(Boolean).map(async id=>[id,(await this.thinkingLevels(user,{...model,model:id})).levels]))),
      configured: Boolean((model.accountProvider ? model.credentialVersion : apiKey) && model.model),
      hasApiKey: Boolean(apiKey),
      headerNames: Object.keys(headers || {}),
    };
  }
  async cliConfiguration(user: string) {
    if (!await this.db.one('SELECT user_id FROM models WHERE user_id=$1', [user]))
      throw new BadRequestException('请先在当前 Zelos 账号保存模型设置');
    const model = await this.resolve(user);
    const row = await this.db.one('SELECT settings FROM users WHERE id=$1', [user]);
    const subtaskModel = row?.settings?.subtaskModel || null;
    if (model.accountProvider || (subtaskModel && subtaskModel.provider !== 'zelos'))
      throw new BadRequestException('当前 CLI 配置共享支持自定义 API 连接；请在模型服务中选择自定义 API 供应商');
    const { provider, baseUrl, apiKey, headers, options, modelIds } = model;
    return { ownerId: user, model: { provider, baseUrl, apiKey, headers, options, modelIds, model: model.model }, subtaskModel };
  }
  async revealKey(user:string,value:{provider:string;baseUrl:string}) {
    const home=this.fileHome(user);
    if(home&&existsSync(resolve(home,'models.json'))){
      const model=configurationFile.read(home,{secret:this.fileSecret()})?.model;
      if(model){if(!model.apiKey||model.accountProvider)throw new NotFoundException('当前账号没有保存自定义 API Key');
        if(model.provider!==value.provider||model.baseUrl.replace(/\/+$/,'')!==value.baseUrl.replace(/\/+$/,''))throw new ConflictException('连接配置已变化，请刷新后查看密钥');
        return{apiKey:model.apiKey};}
    }
    const row=await this.db.one('SELECT provider,base_url,api_key,account_provider FROM models WHERE user_id=$1',[user]);
    // Only the account's saved custom key can be revealed. Instance defaults
    // and OAuth credentials are never returned by this endpoint.
    if(!row?.api_key||row.account_provider)throw new NotFoundException('当前账号没有保存自定义 API Key');
    if(row.provider!==value.provider||row.base_url.replace(/\/+$/,'')!==value.baseUrl.replace(/\/+$/,''))throw new ConflictException('连接配置已变化，请刷新后查看密钥');
    return {apiKey:this.config.decrypt(row.api_key)};
  }
  async captureProfile(user:string,name:string,expectedRevision:number) {
    const settings=await this.db.one('SELECT settings FROM users WHERE id=$1',[user]),child=subtaskModelSchema.safeParse(settings?.settings?.subtaskModel);
    const model=await this.resolve(user);
    await this.validateThinking(user,model);
    return this.profiles.capture(user,name,expectedRevision,model,model.subtaskDefault!==undefined?model.subtaskDefault:child.success?child.data:null);
  }
  private async fromSnapshot(user:string,snapshot:ModelSnapshot):Promise<ModelConfig> {
    const runtimeSecrets:string[]=[],credentials=this.accounts.credentials(user,runtimeSecrets),saved=snapshot.model;
    const credential=saved.accountProvider?await credentials!.read(saved.accountProvider):undefined;
    const credentialVersion=credential?(await this.db.one('SELECT revision FROM model_credentials WHERE owner_id=$1 AND provider=$2',[user,saved.accountProvider]))?.revision:0;
    return this.capabilities(user,{...saved,...await this.profiles.credentials(user,snapshot),binding:snapshot,credentials,runtimeSecrets,credentialVersion,
      modelCatalogPath:storage.userPath(this.config.dataDir,user,'model-accounts','catalog.json')});
  }
  async resolveTask(user:string,taskId:string):Promise<ModelConfig> {
    const snapshot=await this.profiles.task(user,taskId);
    return snapshot?this.fromSnapshot(user,snapshot):this.resolve(user);
  }
  async require(user: string, selectedModel?: string | null, thinkingLevel?: ModelOptions['thinkingLevel'] | null,provider?:string|null,taskId?:string,profileName?:string|null,preserveBoundThinking=false) {
    const snapshot=taskId?await this.profiles.task(user,taskId):profileName===undefined?undefined:await this.profiles.select(user,profileName||undefined);
    const config = snapshot?await this.fromSnapshot(user,snapshot):await this.resolve(user);
    if(provider&&provider!==(config.accountProvider||'zelos')){
      const task=taskId&&await this.db.one('SELECT model_catalog FROM tasks WHERE id=$1 AND owner_id=$2',[taskId,user]);
      const candidate=task?.model_catalog?.models?.find((model:any)=>model.id===selectedModel&&model.provider===provider&&model.available);
      if(!candidate)throw new BadRequestException('所选供应商模型尚未就绪，请先加载会话插件并完成模型认证');
      return selectedModelConfig(config,candidate,thinkingLevel||undefined);
    }
    if (!(config.accountProvider ? config.credentialVersion : config.apiKey) || !config.model)
      throw new BadRequestException(
        "请先在设置 → 模型服务中配置模型和 API Key，或登录供应商账号并选择模型",
      );
    if (selectedModel && !config.modelIds?.includes(selectedModel))
      throw new BadRequestException("所选模型已停用，请在模型配置中启用，或选择其他模型");
    const selected=selectedModel||config.model,preferred=config.options?.harness?.modelThinkingLevels?.[(config.accountProvider||'zelos')+'/'+selected]||config.options?.harness?.modelThinkingLevels?.[selected];
    const resolved=await this.capabilities(user,{ ...config, model:selected,
      ...(thinkingLevel||preferred ? { options: { ...defaultModelOptions, ...config.options, thinkingLevel:thinkingLevel||preferred!, reasoning: true } } : {}),
    });
    if (!thinkingLevel && !preferred && selected !== config.model) {
      const levels = (await this.thinkingLevels(user, { ...resolved, model: selected })).levels;
      if (levels.length && !levels.includes(resolved.options!.thinkingLevel))
        resolved.options = { ...resolved.options!, thinkingLevel: levels.at(-1)! as ModelOptions['thinkingLevel'] };
    }
    // Saved tasks and already-published profiles keep their historical binding.
    const restoring=preserveBoundThinking&&!!taskId||!!snapshot&&(!!taskId||snapshot.metadata.pinned)&&!thinkingLevel&&!preferred&&selected===config.model;
    if(!restoring)await this.validateThinking(user,resolved);
    return resolved;
  }
  async setThinking(user: string, thinkingLevel: ModelOptions['thinkingLevel']) {
    const config = await this.resolve(user);
    const selection = { thinkingLevel, reasoning: true };
    await this.validateThinking(user,{...config,options:{...defaultModelOptions,...config.options,...selection}});
    // This endpoint updates the account default. Conversation controls use
    // their own task setting and must never change these provider preferences.
    const row = await this.db.one(
      "UPDATE models SET options=COALESCE(options,'{}'::jsonb) || $2::jsonb,updated=now() WHERE user_id=$1 RETURNING user_id",
      [user, JSON.stringify(selection)],
    );
    if (!row) return this.save(user, { ...config, options: { ...defaultModelOptions, ...config.options, ...selection } });
    await this.publishConfiguration(user);
    for (const listener of this.changes) listener(user);
    return this.public(user);
  }
  private async connection(user: string, value: Pick<ModelConfig, "provider" | "baseUrl" | "apiKey" | "headers">) {
    const url = new URL(value.baseUrl);
    if (
      !["http:", "https:"].includes(url.protocol) ||
      url.username ||
      url.password ||
      url.search ||
      url.hash
    )
      throw new BadRequestException(
        "模型地址必须是没有凭据和查询参数的 HTTP(S) 地址",
      );
    if (this.config.production && url.protocol !== "https:")
      throw new BadRequestException("生产环境模型地址必须使用 HTTPS");
    const previous = await this.resolve(user);
    // A blank password field preserves the existing credential only for the same endpoint.
    const sameEndpoint =
      previous.baseUrl.replace(/\/$/, "") ===
        value.baseUrl.replace(/\/$/, "") &&
      previous.provider === value.provider;
    const key = value.apiKey || (sameEndpoint ? previous.apiKey : "");
    if (!key)
      throw new BadRequestException(
        "请输入 API Key；更换服务地址后需要重新输入",
      );
    const requested =
      value.headers === undefined
        ? sameEndpoint
          ? previous.headers || {}
          : {}
        : modelHeaders(value.headers);
    const headers = Object.fromEntries(
      Object.entries(requested).map(([name, value]) => {
        const content = value || (sameEndpoint ? previous.headers?.[name] : "");
        if (!content)
          throw new BadRequestException(
            "新增请求头或更换服务地址后，需要重新填写请求头值",
          );
        return [name, content];
      }),
    );
    return { previous, key, headers };
  }
  async save(user: string, value: ModelConfig, selection:{restoringNativeSession?:boolean;thinkingLevel?:ModelOptions['thinkingLevel']}={}) {
    const { previous, key, headers } = await this.connection(user, value);
    const modelIds = [...new Set((value.modelIds ?? (value.model ? [value.model] : [])).map(id => id.trim()))];
    if (modelIds.some(id => !id || id.length > 200 || /[\r\n]/.test(id)))
      throw new BadRequestException("模型 ID 不能为空、换行或超过 200 个字符");
    const model = modelIds.includes(value.model) ? value.model : modelIds[0] || "";
    const options=resolveModelOptions(value.options||previous.options);
    if(model&&!selection.restoringNativeSession){
      if(!selection.thinkingLevel&&value.options?.thinkingLevel===undefined){
        const levels=(await this.thinkingLevels(user,{provider:value.provider,model,accountProvider:value.accountProvider})).levels;
        if(levels.length&&!levels.includes(options.thinkingLevel))options.thinkingLevel=levels.at(-1)! as ModelOptions['thinkingLevel'];
      }
      await this.validateThinking(user,{...value,model,options:{...options,...(selection.thinkingLevel?{thinkingLevel:selection.thinkingLevel}:{})}});
    }
    await this.db.query(
      `INSERT INTO models(user_id,provider,model,base_url,api_key,options,request_headers,model_ids) VALUES($1,$2,$3,$4,$5,$6,$7,$8)
      ON CONFLICT(user_id) DO UPDATE SET provider=$2,model=$3,base_url=$4,api_key=$5,options=$6,request_headers=$7,model_ids=$8,account_provider=NULL,updated=now()`,
      [
        user,
        value.provider,
        model,
        value.baseUrl.replace(/\/$/, ""),
        this.config.encrypt(key),
        JSON.stringify(
          options,
        ),
        Object.keys(headers).length
          ? this.config.encrypt(JSON.stringify(headers))
          : "",
        JSON.stringify(modelIds),
      ],
    );
    await this.publishConfiguration(user);
    for (const listener of this.changes) listener(user);
    return this.public(user);
  }
  async discover(user: string, value: Pick<ModelConfig, "provider" | "baseUrl" | "apiKey" | "headers">) {
    const { key, headers } = await this.connection(user, value);
    const url = new URL(value.baseUrl);
    const path = url.pathname.replace(/\/+$/, "");
    const google = value.provider === 'google-generative-ai';
    if (value.provider === 'azure-openai-responses') throw new BadRequestException('Azure 使用部署名称作为模型 ID，请填写部署名称');
    url.pathname = /\/v\d+(?:beta)?$/.test(path) ? `${path}/models` : `${path}/v1/models`;
    const signal = AbortSignal.timeout(20000);
    try {
      const response = await fetch(url, {
        signal, redirect: "error",
        headers: {
          accept: "application/json",
          ...(google ? { 'x-goog-api-key': key } : value.provider === "anthropic-messages"
            ? { "x-api-key": key, "anthropic-version": "2023-06-01" }
            : { authorization: `Bearer ${key}` }),
          ...headers,
        },
      });
      if (!response.ok) {
        await response.body?.cancel();
        throw new Error(response.status === 401 || response.status === 403
          ? "鉴权失败，请检查密钥和请求头"
          : response.status === 404 ? "服务未提供模型列表，可手动输入模型 ID"
          : `服务返回 HTTP ${response.status}`);
      }
      const reader = response.body?.getReader();
      if (!reader) throw new Error("服务未返回模型列表");
      const chunks: Uint8Array[] = [];
      let size = 0;
      try {
        while (true) {
          const { value: chunk, done } = await reader.read();
          if (done) break;
          size += chunk.byteLength;
          if (size > 4 * 1024 * 1024) throw new Error("模型列表响应过大，请手动输入模型 ID");
          chunks.push(chunk);
        }
      } finally { await reader.cancel(); }
      let body;
      try { body = JSON.parse(Buffer.concat(chunks).toString("utf8")); }
      catch { throw new Error("模型列表格式不正确，可手动输入模型 ID"); }
      const items = google ? body?.models : body?.data;
      if (!Array.isArray(items)) throw new Error("服务未返回有效的模型列表，可手动输入模型 ID");
      const modelIds = [...new Set<string>(items
        .filter((item:any) => !google || !Array.isArray(item.supportedGenerationMethods) || item.supportedGenerationMethods.includes('generateContent'))
        .map((item: any) => google ? (typeof item?.name === 'string' ? item.name.replace(/^models\//,'').trim() : '') : typeof item?.id === "string" ? item.id.trim() : "")
        .filter((id: string) => id && id.length <= 200 && !/[\r\n]/.test(id)))];
      await this.db.query('UPDATE models SET specifications=$2 WHERE user_id=$1', [user, JSON.stringify({
        connection: modelConnectionKey({ ...value, apiKey:key, headers }), models: modelSpecifications(items,google),
      })]);
      for (const listener of this.changes) listener(user);
      return { modelIds };
    } catch (error) {
      const detail = signal.aborted ? "请求超时，请检查服务地址或稍后重试"
        : redactModelSecrets(error instanceof Error ? error.message : "服务请求失败", [key, ...Object.values(headers)]).slice(0, 300);
      throw new BadRequestException("获取模型失败：" + detail);
    }
  }
  async selectAccount(user:string,provider:string,modelIds:string[]) {
    if(!await this.accounts.credentials(user).read(provider))throw new BadRequestException('请先连接该供应商账号');
    const runtime=await this.accounts.runtime(user),ids=[...new Set(modelIds)],models=ids.map(id=>runtime.getModel(provider,id));
    if(!ids.length||models.some(model=>!model))throw new BadRequestException('请选择供应商提供的模型');
    const first=models[0]!,options=resolveModelOptions((await this.resolve(user)).options);
    const levels=selectableThinkingLevels(first);
    if(levels.length&&!levels.includes(options.thinkingLevel))options.thinkingLevel=levels.at(-1)! as typeof options.thinkingLevel;
    await this.db.query(`INSERT INTO models(user_id,provider,model,base_url,api_key,options,model_ids,account_provider)
      VALUES($1,$2,$3,$4,'',$5,$6,$7) ON CONFLICT(user_id) DO UPDATE SET provider=$2,model=$3,base_url=$4,api_key='',request_headers='',options=$5,model_ids=$6,account_provider=$7,updated=now()`,
      [user,first.api,first.id,first.baseUrl,JSON.stringify(options),JSON.stringify(ids),provider]);
    await this.publishConfiguration(user);
    for(const listener of this.changes)listener(user);return this.public(user);
  }
  async accountOptions(user:string,provider:string,options:ModelOptions){
    const before=await this.resolve(user);
    if(before.accountProvider!==provider)throw new BadRequestException('当前模型连接已变化，请刷新后重试');
    await this.validateThinking(user,{...before,options:resolveModelOptions(options)});
    const row=await this.db.one('UPDATE models SET options=$3,updated=now() WHERE user_id=$1 AND account_provider=$2 RETURNING user_id',[user,provider,JSON.stringify(resolveModelOptions(options))]);
    if(!row)throw new BadRequestException('当前模型连接已变化，请刷新后重试');
    await this.publishConfiguration(user);
    for(const listener of this.changes)listener(user);return this.public(user);
  }
  async test(user: string) {
    const config = await this.require(user);
    const now = Date.now();
    for (const [id, time] of this.tested)
      if (now - time >= 10000) this.tested.delete(id);
    if (this.testing.has(user) || this.tested.has(user))
      throw new HttpException("连接测试进行中或过于频繁，请 10 秒后重试", 429);
    this.testing.add(user);
    this.tested.set(user, now);
    const responses = config.provider === "openai-responses";
    const timeoutMs = responses ? 90000 : 20000;
    const maxTokens = responses ? 1024 : 64;
    const signal = AbortSignal.timeout(timeoutMs);
    try {
      const runtime = await createModelRuntime(
        config,
        storage.userPath(this.config.dataDir,user,'runtime','connection-test'),
        maxTokens,
        signal,
        true,false,{home:this.config.dataDir,ownerId:user},
      );
      const response = await runtime.completeSimple(
        runtime.getModel(config.accountProvider || "zelos", config.model)!,
        {
          messages: [
            {
              role: "user",
              content: "Connection test. Reply with OK only.",
              timestamp: Date.now(),
            },
          ],
        },
        { maxTokens, signal },
      );
      if (response.stopReason === "error" || response.stopReason === "aborted")
        throw new Error(response.errorMessage || "模型未完成响应");
      if (
        !response.content.some(
          (item) => item.type === "text" && item.text.trim(),
        )
      )
        throw new Error("模型没有返回文本，请检查模型 ID 与接口协议");
      return {
        ok: true,
        model: config.model,
        provider: config.provider,
        latencyMs: Date.now() - now,
      };
    } catch (error) {
      const detail = signal.aborted
        ? `请求超过 ${timeoutMs / 1000} 秒，请检查地址和服务状态`
        : redactModelSecrets(
            error instanceof Error ? error.message : "模型调用失败",
            modelSecrets(config),
          ).slice(0, 300);
      throw new BadRequestException("连接测试失败：" + detail);
    } finally {
      this.testing.delete(user);
    }
  }
}
