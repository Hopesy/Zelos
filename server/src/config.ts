import { Injectable } from "@nestjs/common";
import { resolve } from "node:path";
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { randomBytes, createCipheriv, createDecipheriv } from "node:crypto";
import { createRequire } from "node:module";
const runtimeHome = createRequire(import.meta.url)('../runtime-home.cjs');

@Injectable()
export class Config {
  readonly home: string = runtimeHome.layout().home;
  readonly dataDir: string = runtimeHome.layout().dataDir;
  readonly localRuntime = process.env.ZELOS_LAUNCHER === '1' || process.env.NODE_ENV === 'desktop';
  readonly databaseUrl = process.env.DATABASE_URL || "";
  readonly port = Number(process.env.PORT || 3000);
  readonly host = process.env.HOST || "127.0.0.1";
  readonly production = process.env.NODE_ENV === "production";
  readonly origins = (
    process.env.WEB_ORIGINS || "http://127.0.0.1:5173,http://localhost:5173"
  ).split(",");
  readonly registration = process.env.ALLOW_REGISTRATION === "true";
  readonly concurrency = Math.max(
    1,
    Math.min(8, Number(process.env.AGENT_CONCURRENCY || 2)),
  );
  readonly timeout =
    Math.max(10, Number(process.env.AGENT_TIMEOUT_SECONDS || 600)) * 1000;
  readonly secret: Buffer;
  constructor() {
    mkdirSync(this.dataDir, { recursive: true });
    const keyFile = resolve(this.dataDir, ".encryption-key");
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
