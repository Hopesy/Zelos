import {
  BadRequestException,
  HttpException,
  Inject,
  Injectable,
} from "@nestjs/common";
import { resolve } from "node:path";
import { createModelRuntime } from "./model-runtime.js";
import { Config } from "./config.js";
import { Database } from "./database.js";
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
] as const;
export type ModelProvider = (typeof modelProviders)[number];
export interface ModelConfig {
  provider: ModelProvider;
  model: string;
  modelIds?: string[];
  baseUrl: string;
  apiKey: string;
  headers?: Record<string, string>;
  options?: ModelOptions;
}
@Injectable()
export class ModelsService {
  private testing = new Set<string>();
  private tested = new Map<string, number>();
  constructor(
    @Inject(Database) private db: Database,
    @Inject(Config) private config: Config,
  ) {}
  async resolve(user: string): Promise<ModelConfig> {
    const row = await this.db.one("SELECT * FROM models WHERE user_id=$1", [
      user,
    ]);
    return row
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
        };
  }
  async public(user: string) {
    const { apiKey, headers, ...model } = await this.resolve(user);
    return {
      ...model,
      configured: Boolean(apiKey && model.model),
      hasApiKey: Boolean(apiKey),
      headerNames: Object.keys(headers || {}),
    };
  }
  async require(user: string, selectedModel?: string | null) {
    const config = await this.resolve(user);
    if (!config.apiKey || !config.model)
      throw new BadRequestException(
        "请先在设置 → 模型服务中配置模型和 API Key",
      );
    if (selectedModel && !config.modelIds?.includes(selectedModel))
      throw new BadRequestException("所选模型已停用，请在模型配置中启用，或选择其他模型");
    return { ...config, model: selectedModel || config.model };
  }
  async setThinking(user: string, thinkingLevel: ModelOptions['thinkingLevel']) {
    const config = await this.require(user);
    const selection = { thinkingLevel, reasoning: true };
    // Update only these options. A quick menu change must not overwrite model
    // IDs, secrets, custom headers or other connection edits with a stale form.
    const row = await this.db.one(
      "UPDATE models SET options=COALESCE(options,'{}'::jsonb) || $2::jsonb,updated=now() WHERE user_id=$1 RETURNING user_id",
      [user, JSON.stringify(selection)],
    );
    if (!row) return this.save(user, { ...config, options: { ...defaultModelOptions, ...config.options, ...selection } });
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
  async save(user: string, value: ModelConfig) {
    const { previous, key, headers } = await this.connection(user, value);
    const modelIds = [...new Set((value.modelIds ?? (value.model ? [value.model] : [])).map(id => id.trim()))];
    if (modelIds.some(id => !id || id.length > 200 || /[\r\n]/.test(id)))
      throw new BadRequestException("模型 ID 不能为空、换行或超过 200 个字符");
    const model = modelIds.includes(value.model) ? value.model : modelIds[0] || "";
    await this.db.query(
      `INSERT INTO models(user_id,provider,model,base_url,api_key,options,request_headers,model_ids) VALUES($1,$2,$3,$4,$5,$6,$7,$8)
      ON CONFLICT(user_id) DO UPDATE SET provider=$2,model=$3,base_url=$4,api_key=$5,options=$6,request_headers=$7,model_ids=$8,updated=now()`,
      [
        user,
        value.provider,
        model,
        value.baseUrl.replace(/\/$/, ""),
        this.config.encrypt(key),
        JSON.stringify(
          resolveModelOptions(value.options || previous.options),
        ),
        Object.keys(headers).length
          ? this.config.encrypt(JSON.stringify(headers))
          : "",
        JSON.stringify(modelIds),
      ],
    );
    return this.public(user);
  }
  async discover(user: string, value: Pick<ModelConfig, "provider" | "baseUrl" | "apiKey" | "headers">) {
    const { key, headers } = await this.connection(user, value);
    const url = new URL(value.baseUrl);
    const path = url.pathname.replace(/\/+$/, "");
    url.pathname = /\/v\d+(?:beta)?$/.test(path) ? `${path}/models` : `${path}/v1/models`;
    const signal = AbortSignal.timeout(20000);
    try {
      const response = await fetch(url, {
        signal, redirect: "error",
        headers: {
          accept: "application/json",
          ...(value.provider === "anthropic-messages"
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
      if (!Array.isArray(body?.data)) throw new Error("服务未返回有效的模型列表，可手动输入模型 ID");
      const modelIds = [...new Set<string>(body.data
        .map((item: any) => typeof item?.id === "string" ? item.id.trim() : "")
        .filter((id: string) => id && id.length <= 200 && !/[\r\n]/.test(id)))];
      return { modelIds };
    } catch (error) {
      const detail = signal.aborted ? "请求超时，请检查服务地址或稍后重试"
        : redactModelSecrets(error instanceof Error ? error.message : "服务请求失败", [key, ...Object.values(headers)]).slice(0, 300);
      throw new BadRequestException("获取模型失败：" + detail);
    }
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
        resolve(this.config.dataDir, "runtime", user, "connection-test"),
        maxTokens,
        signal,
      );
      const response = await runtime.completeSimple(
        runtime.getModel("zelos", config.model)!,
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
