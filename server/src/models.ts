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
import { defaultModelOptions, type ModelOptions } from "./agent-policy.js";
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
          baseUrl: row.base_url,
          apiKey: row.api_key ? this.config.decrypt(row.api_key) : "",
          headers: row.request_headers
            ? modelHeaders(JSON.parse(this.config.decrypt(row.request_headers)))
            : {},
          options: { ...defaultModelOptions, ...row.options },
        }
      : {
          provider: modelProviders.includes(
            process.env.AGENT_PROVIDER as ModelProvider,
          )
            ? (process.env.AGENT_PROVIDER as ModelProvider)
            : "openai-completions",
          model: process.env.AGENT_MODEL || "",
          baseUrl: process.env.AGENT_BASE_URL || "https://api.openai.com/v1",
          apiKey: process.env.AGENT_API_KEY || "",
          headers: modelHeaders(
            JSON.parse(process.env.AGENT_HEADERS_JSON || "{}"),
          ),
          options: {
            ...defaultModelOptions,
            vision: process.env.AGENT_VISION === "true",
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
  async require(user: string) {
    const config = await this.resolve(user);
    if (!config.apiKey || !config.model)
      throw new BadRequestException(
        "请先在设置 → 模型服务中配置模型和 API Key",
      );
    return config;
  }
  async save(user: string, value: ModelConfig) {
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
    await this.db.query(
      `INSERT INTO models(user_id,provider,model,base_url,api_key,options,request_headers) VALUES($1,$2,$3,$4,$5,$6,$7)
      ON CONFLICT(user_id) DO UPDATE SET provider=$2,model=$3,base_url=$4,api_key=$5,options=$6,request_headers=$7,updated=now()`,
      [
        user,
        value.provider,
        value.model,
        value.baseUrl.replace(/\/$/, ""),
        this.config.encrypt(key),
        JSON.stringify(
          value.options || previous.options || defaultModelOptions,
        ),
        Object.keys(headers).length
          ? this.config.encrypt(JSON.stringify(headers))
          : "",
      ],
    );
    return this.public(user);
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
