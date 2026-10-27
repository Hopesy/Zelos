import { Inject, Injectable, Logger, ServiceUnavailableException, HttpException } from '@nestjs/common';
import { createHmac, randomInt, randomUUID, timingSafeEqual } from 'node:crypto';
import type sdk from 'tencentcloud-sdk-nodejs-ses';
import { createRequire } from 'node:module';
import { z } from 'zod';
import { Config } from './config.js';
import { Database, type Sql } from './database.js';

export type EmailPurpose = 'register' | 'recover' | 'verify';
@Injectable()
export class AuthEmail {
  private readonly logger = new Logger(AuthEmail.name);
  private readonly client?: InstanceType<typeof sdk.ses.v20201002.Client>;
  private readonly from = process.env.TENCENT_SES_FROM?.trim() || '';
  private readonly template = Number(process.env.TENCENT_SES_TEMPLATE_ID || 0);
  readonly enabled: boolean;
  constructor(@Inject(Config) private config: Config, @Inject(Database) private db: Database) {
    const secretId = process.env.TENCENT_SES_SECRET_ID?.trim() || '';
    const secretKey = process.env.TENCENT_SES_SECRET_KEY?.trim() || '';
    this.enabled = Boolean(secretId && secretKey && this.from && this.template);
    if (secretId || secretKey || this.from || process.env.TENCENT_SES_TEMPLATE_ID?.trim()) {
      if (!this.enabled || !z.email().safeParse(this.from).success || !Number.isSafeInteger(this.template) || this.template < 1)
        throw new Error('腾讯云邮件配置不完整：请检查 TENCENT_SES_SECRET_ID、SECRET_KEY、FROM、TEMPLATE_ID');
      const sdk = createRequire(import.meta.url)('tencentcloud-sdk-nodejs-ses');
      this.client = new sdk.ses.v20201002.Client({ credential: { secretId, secretKey },
        region: process.env.TENCENT_SES_REGION?.trim() || 'ap-guangzhou',
        profile: { httpProfile: { endpoint: 'ses.tencentcloudapi.com', reqTimeout: 15 } } });
    }
  }
  private hash(value: string) { return createHmac('sha256', this.config.secret).update(value).digest('hex'); }
  subject(user?: {id:string; password_hash:string}) { return user ? this.hash(JSON.stringify([user.id,user.password_hash])) : ''; }
  async send(email: string, code: string, purpose: EmailPurpose) {
    if (!this.client) throw new ServiceUnavailableException('邮件服务尚未启用，请稍后再试');
    try {
      const result = await this.client.SendEmail({ FromEmailAddress: `Zelos <${this.from}>`, Destination: [email],
        Subject: purpose === 'recover' ? '重设 Zelos 密码' : purpose === 'register' ? 'Zelos 注册验证码' : '验证 Zelos 邮箱',
        Template: { TemplateID: this.template, TemplateData: JSON.stringify({ code }) }, TriggerType: 1 });
      if (!result.MessageId) throw new Error('MissingMessageId');
    } catch (error) {
      // Never log SDK error messages, request payloads, recipients, OTPs or credentials.
      const raw = error as {code?:string; requestId?:string};
      const safe = (value?:string) => typeof value === 'string' && /^[a-zA-Z0-9._-]{1,120}$/.test(value) ? value : 'unavailable';
      this.logger.warn(`Tencent SES send failed (${safe(raw.code)}, request ${safe(raw.requestId)})`);
      throw new ServiceUnavailableException('验证码暂时发送失败，请稍后重试');
    }
  }
  async issue(email: string, purpose: EmailPurpose, ip: string, subject = '', eligible = true) {
    if (!this.enabled) throw new ServiceUnavailableException('邮件服务尚未启用，请稍后再试');
    const id = randomUUID(), code = randomInt(1_000_000).toString().padStart(6, '0');
    const digest = this.hash(JSON.stringify([email,purpose,id,code]));
    const allowed = await this.db.transaction(async tx => {
      // Persist rate reservations before network IO; concurrent sends and restarts share the quota.
      await tx.query('SELECT pg_advisory_xact_lock(739128)');
      await tx.query("DELETE FROM auth_email_sends WHERE created < now()-interval '1 day'");
      await tx.query("DELETE FROM auth_email_codes WHERE sent_at < now()-interval '1 day'");
      const counts = (await tx.query(`SELECT count(*) AS total,
        count(*) FILTER (WHERE email_hash=$1) AS email_day,
        count(*) FILTER (WHERE email_hash=$1 AND created>now()-interval '1 hour') AS email_hour,
        count(*) FILTER (WHERE email_hash=$1 AND created>now()-interval '60 seconds') AS cooldown,
        count(*) FILTER (WHERE ip_hash=$2 AND created>now()-interval '1 hour') AS ip_hour
        FROM auth_email_sends`, [this.hash('email:'+email),this.hash('ip:'+ip)])).rows[0];
      if (+counts.total >= 1000 || +counts.email_day >= 20 || +counts.email_hour >= 5 || +counts.cooldown || +counts.ip_hour >= 20) return false;
      await tx.query('INSERT INTO auth_email_sends(id,email_hash,ip_hash) VALUES($1,$2,$3)', [id,this.hash('email:'+email),this.hash('ip:'+ip)]);
      await tx.query(`INSERT INTO auth_email_codes(email,purpose,id,digest,subject,expires) VALUES($1,$2,$3,$4,$5,now()+interval '10 minutes')
        ON CONFLICT(email,purpose) DO UPDATE SET id=$3,digest=$4,subject=$5,expires=now()+interval '10 minutes',sent_at=now(),attempts=0,delivered=false,consumed_at=NULL`,
        [email,purpose,id,digest,subject]);
      return true;
    });
    if (!allowed) throw new HttpException('发送过于频繁，请稍后再试', 429);
    if (eligible) {
      await this.send(email,code,purpose);
      await this.db.query('UPDATE auth_email_codes SET delivered=true WHERE email=$1 AND purpose=$2 AND id=$3', [email,purpose,id]);
    }
    return {ok:true,retryAfter:60};
  }
  // Call in the same transaction as the account mutation. Return failures rather than
  // throwing inside that transaction so unsuccessful attempts are not rolled back.
  async consume(tx: Sql, email: string, purpose: EmailPurpose, code: string, subject = '') {
    const row = (await tx.query('SELECT *,expires>now() AS valid FROM auth_email_codes WHERE email=$1 AND purpose=$2 FOR UPDATE', [email,purpose])).rows[0];
    if (!row || !row.delivered || !row.valid || row.consumed_at || row.attempts >= 5 || row.subject !== subject) return false;
    const candidate = this.hash(JSON.stringify([email,purpose,row.id,code]));
    if (!timingSafeEqual(Buffer.from(row.digest,'hex'),Buffer.from(candidate,'hex'))) {
      await tx.query('UPDATE auth_email_codes SET attempts=attempts+1 WHERE email=$1 AND purpose=$2', [email,purpose]);
      return false;
    }
    await tx.query('UPDATE auth_email_codes SET consumed_at=now() WHERE email=$1 AND purpose=$2', [email,purpose]);
    return true;
  }
}
