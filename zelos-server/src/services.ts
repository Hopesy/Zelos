import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { Database } from "./database.js";
import { Config } from "./config.js";
import { remoteUrl } from "./http.js";
export const serviceKinds = [
  "search",
  "image",
  "speech",
  "transcription",
  "video",
] as const;
export type ServiceKind = (typeof serviceKinds)[number];
export interface ServiceInput {
  name: string;
  kind: ServiceKind;
  baseUrl: string;
  apiKey?: string;
  model?: string;
  enabled?: boolean;
  options?: Record<string, unknown>;
}
@Injectable()
export class ServicesService {
  constructor(
    @Inject(Database) private db: Database,
    @Inject(Config) private config: Config,
  ) {}
  list(owner: string) {
    return this.db.rows(
      "SELECT id,name,kind,base_url,model,enabled,options,(secret<>'') AS has_secret,updated FROM service_configs WHERE owner_id=$1 ORDER BY created",
      [owner],
    );
  }
  async get(owner: string, id: string) {
    const row = await this.db.one(
      "SELECT * FROM service_configs WHERE id=$1 AND owner_id=$2",
      [id, owner],
    );
    if (!row) throw new NotFoundException("服务配置不存在");
    return {
      ...row,
      apiKey: row.secret ? this.config.decrypt(row.secret) : "",
    };
  }
  async require(owner: string, kind: ServiceKind, id?: string) {
    const entry = id
      ? await this.get(owner, id)
      : await this.db.one(
          "SELECT id FROM service_configs WHERE owner_id=$1 AND kind=$2 AND enabled=true ORDER BY updated DESC LIMIT 1",
          [owner, kind],
        );
    if (!entry)
      throw new BadRequestException(`请先在设置 → 扩展服务中配置 ${kind} 服务`);
    const service = await this.get(owner, entry.id);
    if (!service.enabled || service.kind !== kind)
      throw new BadRequestException("此服务未启用或类型不匹配");
    return service;
  }
  async save(owner: string, value: ServiceInput, id?: string) {
    if(new URL(value.baseUrl).hash)throw new BadRequestException('服务地址不能包含锚点');
    const url = remoteUrl(value.baseUrl);
    if (this.config.production && url.protocol !== "https:")
      throw new BadRequestException("生产环境扩展服务必须使用 HTTPS");
    if (url.search || url.hash)
      throw new BadRequestException("服务地址不能包含查询参数");
    const previous = id ? await this.get(owner, id) : null;
    const same =
      previous?.base_url === url.toString().replace(/\/$/, "") &&
      previous?.kind === value.kind;
    const key = value.apiKey || (same ? previous.apiKey : "");
    const configId = id || randomUUID();
    await this.db.query(
      `INSERT INTO service_configs(id,owner_id,name,kind,base_url,secret,model,enabled,options) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT(id) DO UPDATE SET name=$3,kind=$4,base_url=$5,secret=$6,model=$7,enabled=$8,options=$9,updated=now()`,
      [
        configId,
        owner,
        value.name,
        value.kind,
        url.toString().replace(/\/$/, ""),
        key ? this.config.encrypt(key) : "",
        value.model || "",
        value.enabled ?? true,
        JSON.stringify(value.options || {}),
      ],
    );
    return (await this.list(owner)).find((entry) => entry.id === configId);
  }
  async remove(owner: string, id: string) {
    await this.get(owner, id);
    await this.db.query(
      "DELETE FROM service_configs WHERE id=$1 AND owner_id=$2",
      [id, owner],
    );
    return { ok: true };
  }
}
