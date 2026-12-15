import {AgentLimits,defaultAgentConcurrency} from './agent-limits.js';
import { Injectable } from "@nestjs/common";
import { resolve, dirname } from "node:path";
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { randomBytes, createCipheriv, createDecipheriv } from "node:crypto";
import { createRequire } from "node:module";
const runtimeHome = createRequire(import.meta.url)('../runtime-home.cjs');
const storage = createRequire(import.meta.url)('../storage-layout.cjs');

@Injectable()
export class Config {
  readonly home: string = runtimeHome.layout().home;
  readonly dataDir: string = runtimeHome.layout().dataDir;
  readonly localRuntime = process.env.ZELOS_LAUNCHER === '1' || process.env.NODE_ENV === 'desktop';
  readonly databaseUrl = process.env.DATABASE_URL || "";
  readonly port = Number(process.env.PORT || 3100);
  readonly host = process.env.HOST || "127.0.0.1";
  readonly production = process.env.NODE_ENV === "production";
  readonly origins = (
    process.env.WEB_ORIGINS || "http://127.0.0.1:5173,http://localhost:5173"
  ).split(",").map(origin => origin.trim().replace(/\/+$/, ""));
  readonly registration = process.env.ALLOW_REGISTRATION === "true";
  readonly agentLimits = new AgentLimits(this.dataDir,defaultAgentConcurrency(process.env.AGENT_CONCURRENCY));
  get concurrency(){return this.agentLimits.global;}
  set concurrency(value:number){this.agentLimits.setBaseline(value);}
  readonly subtaskConcurrency = 4;
  readonly secret: Buffer;
  accountHome(owner: string): string { return storage.account(this.dataDir, owner); }
  constructor() {
    mkdirSync(this.dataDir, { recursive: true });
    // A fresh local DATA_DIR uses SQLite, including isolated service test homes.
    if (!this.databaseUrl && !storage.unified(this.dataDir) && !existsSync(resolve(this.dataDir,'postgres')) && !existsSync(resolve(this.dataDir,'state','postgres'))) {
      const scope=process.env.ZELOS_STORAGE_SCOPE||(this.localRuntime||process.env.NODE_ENV==='cli'?'local':'accounts');
      runtimeHome.atomicJson(resolve(this.dataDir,'state','layout.json'), {version:storage.VERSION,scope,createdAt:new Date().toISOString()});
    }
    if (existsSync(resolve(this.dataDir,'state','migration-active.json'))) throw Error('数据迁移尚在执行，请完成 storage migrate 后启动服务');
    const schema = process.env.NODE_ENV === 'cli' ? process.env.ZELOS_LOCAL_SCHEMA : undefined;
    if (schema && !/^cli_[a-f0-9]{32}$/.test(schema)) throw Error('CLI 存储范围无效');
    const keyFile = schema && storage.unified(this.dataDir) ? resolve(this.dataDir, 'state', 'auth', 'scopes', schema + '.key') : storage.servicePath(this.dataDir, 'key');
    mkdirSync(dirname(keyFile), { recursive: true, mode: 0o700 });
    if (process.env.ENCRYPTION_KEY)
      this.secret = Buffer.from(process.env.ENCRYPTION_KEY, "base64");
    else if (existsSync(keyFile))
      this.secret = Buffer.from(readFileSync(keyFile, "utf8").trim(), "base64");
    else {
      this.secret = randomBytes(32);
      writeFileSync(keyFile, this.secret.toString("base64"), {
        mode: 0o600,
        flag: "wx",
      });
    }
    if (this.secret.length !== 32)
      throw new Error("ENCRYPTION_KEY must contain 32 bytes encoded as base64");
    if (this.production && !this.databaseUrl)
      throw new Error("DATABASE_URL is required in production");
  }
  encrypt(value: string) {
    const iv = randomBytes(12),
      cipher = createCipheriv("aes-256-gcm", this.secret, iv);
    const body = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64");
  }
  decrypt(value: string) {
    const raw = Buffer.from(value, "base64"),
      cipher = createDecipheriv(
        "aes-256-gcm",
        this.secret,
        raw.subarray(0, 12),
      );
    cipher.setAuthTag(raw.subarray(12, 28));
    return Buffer.concat([
      cipher.update(raw.subarray(28)),
      cipher.final(),
    ]).toString("utf8");
  }
}
