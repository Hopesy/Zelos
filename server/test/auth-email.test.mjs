import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,mkdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve,relative,isAbsolute} from 'node:path';
import {randomUUID,randomBytes,createCipheriv,scryptSync} from 'node:crypto';
import {gzipSync} from 'node:zlib';

test('Tencent SES registration, verification and password recovery through real HTTP handlers and database',async t=>{
  const directory=await mkdtemp(join(tmpdir(),'zelos-auth-email-'));
  Object.assign(process.env,{DATA_DIR:directory,DATABASE_URL:'',NODE_ENV:'test',ALLOW_REGISTRATION:'true',PI_OFFLINE:'1',
    TENCENT_SES_SECRET_ID:'test-ses-id',TENCENT_SES_SECRET_KEY:'test-ses-secret',TENCENT_SES_REGION:'ap-guangzhou',
    TENCENT_SES_FROM:'noreply@zelos.test',TENCENT_SES_TEMPLATE_ID:'123'});
  const {createApp}=await import('../dist/app.js'),{Database}=await import('../dist/database.js'),{AuthEmail}=await import('../dist/auth-email.js'),{AuthService}=await import('../dist/auth.js'),{Config}=await import('../dist/config.js');
  let app,db,mailer,http,address=1,failSend=false;const sends=[];
  async function boot(){
    app=await createApp(true);db=app.get(Database);mailer=app.get(AuthEmail);http=app.getHttpAdapter().getInstance();
    // Only replace the external SES transport. Exercise application sender, codes,
    // HTTP validation, SQL transactions, cookies and password derivation unchanged.
    mailer.client.SendEmail=async payload=>{sends.push(payload);if(failSend)throw Object.assign(Error('SECRET raw provider payload'),{code:'FailedOperation.InsufficientBalance',requestId:'test-request'});return {MessageId:'test-message',RequestId:'test-request'};};
  }
  const call=async(method,path,payload,cookie)=>{
    const response=await http.inject({method,url:'/api'+path,payload,remoteAddress:`127.0.1.${address++}`,headers:cookie?{cookie}:{}});
    return {status:response.statusCode,data:response.json(),cookie:response.cookies.map(c=>`${c.name}=${c.value}`).join('; ')};
  };
  const codeFor=email=>JSON.parse(sends.findLast(s=>s.Destination[0]===email).Template.TemplateData).code;
  const request=(email,purpose='register')=>call('POST','/auth/email-code',{email,purpose});
  const register=(email,code)=>call('POST','/auth/register',{email,code,password:'correct-password'});
  const cool=()=>db.query("UPDATE auth_email_sends SET created=created-interval '61 seconds'");
  let cookie,userId,legacyCookie,oldArchive;
  try{
    await boot();
    await t.test('public status and registration require verification, verified account logs in',async()=>{
      const state=await call('GET','/auth/status');assert.equal(state.data.emailVerificationRequired,true);assert.equal(state.data.emailRecoveryAvailable,true);assert.equal(JSON.stringify(state.data).includes('SECRET'),false);
      assert.equal((await register('first@zelos.test')).status,400);
      assert.equal((await request('FIRST@ZELOS.TEST')).status,201);
      const payload=sends.at(-1);assert.equal(payload.FromEmailAddress,'Zelos <noreply@zelos.test>');assert.equal(payload.TriggerType,1);assert.equal(payload.Template.TemplateID,123);assert.deepEqual(payload.Destination,['first@zelos.test']);assert.match(codeFor('first@zelos.test'),/^\d{6}$/);
      const stored=await db.one('SELECT * FROM auth_email_codes');assert.notEqual(stored.digest,codeFor('first@zelos.test'));assert.equal(stored.digest.length,64);
      const result=await register('first@zelos.test',codeFor('first@zelos.test'));assert.equal(result.status,201);cookie=result.cookie;userId=result.data.id;
      assert.equal((await call('GET','/auth/email',undefined,cookie)).data.verified,true);
      assert.equal((await call('POST','/auth/login',{email:'first@zelos.test',password:'correct-password'})).status,201);
      assert.equal((await request('bad-email')).status,400);
    });
    await t.test('five incorrect attempts persist, expiry and purpose boundaries reject codes',async()=>{
      await request('attempt@zelos.test');const code=codeFor('attempt@zelos.test'),wrong=code==='000000'?'999999':'000000';
      for(let i=0;i<5;i++)assert.equal((await register('attempt@zelos.test',wrong)).status,400);
      assert.equal((await register('attempt@zelos.test',code)).status,400);
      assert.equal((await db.one("SELECT attempts FROM auth_email_codes WHERE email='attempt@zelos.test'")).attempts,5);
      await request('expired@zelos.test');await db.query("UPDATE auth_email_codes SET expires=now()-interval '1 second' WHERE email='expired@zelos.test'");
      assert.equal((await register('expired@zelos.test',codeFor('expired@zelos.test'))).status,400);
      assert.equal((await call('POST','/auth/email-recover',{email:'first@zelos.test',code:codeFor('first@zelos.test'),password:'recovered-password'})).status,400);
    });
    await t.test('parallel sends, resend invalidation, rate persistence and unfinished codes survive restart correctly',async()=>{
      const results=await Promise.all([request('parallel@zelos.test'),request('parallel@zelos.test')]);assert.deepEqual(results.map(r=>r.status).sort(),[201,429]);
      const old=codeFor('parallel@zelos.test');await cool();assert.equal((await request('parallel@zelos.test')).status,201);
      const next=codeFor('parallel@zelos.test');
      // A repeated random numeric value is possible; verify nonce invalidation at storage level too.
      const fresh=await db.one("SELECT id FROM auth_email_codes WHERE email='parallel@zelos.test'");assert.ok(fresh.id);
      if(old!==next)assert.equal((await register('parallel@zelos.test',old)).status,400);
      await app.close();await boot();
      assert.equal((await request('parallel@zelos.test')).status,429);
      assert.equal((await register('parallel@zelos.test',next)).status,201);
      assert.equal((await db.one("SELECT consumed_at IS NOT NULL AS consumed FROM auth_email_codes WHERE email='parallel@zelos.test'")).consumed,true);
    });
    await t.test('legacy accounts must verify while signed in before using email recovery',async()=>{
      await db.query("INSERT INTO users(id,email,name,password_hash) SELECT $1,'legacy@zelos.test','Legacy',password_hash FROM users WHERE id=$2",[randomUUID(),userId]);
      const login=await call('POST','/auth/login',{email:'legacy@zelos.test',password:'correct-password'});assert.equal(login.status,201);legacyCookie=login.cookie;
      const count=sends.length;assert.equal((await request('legacy@zelos.test','recover')).status,201);assert.equal(sends.length,count);
      assert.deepEqual((await request('unknown@zelos.test','recover')).data,{ok:true,retryAfter:60});assert.equal(sends.length,count);
      assert.equal((await call('POST','/auth/email/verification-code',{})).status,401);
      await cool();assert.equal((await call('POST','/auth/email/verification-code',{},legacyCookie)).status,201);
      assert.equal((await call('POST','/auth/email/verify',{code:codeFor('legacy@zelos.test')},legacyCookie)).status,201);
      assert.equal((await call('GET','/auth/email',undefined,legacyCookie)).data.verified,true);
      assert.equal((await call('POST','/auth/email/verify',{code:codeFor('legacy@zelos.test')},legacyCookie)).status,400);
    });
    await t.test('password reset consumes one code and revokes old sessions and recovery codes',async()=>{
      const pendingLogin=await app.get(AuthService).login('first@zelos.test','correct-password');
      const taskId=randomUUID(),assistantId=randomUUID();
      await db.transaction(async tx=>{
        await tx.query("INSERT INTO tasks(id,owner_id,title,prompt,status,kind,assistant_id) VALUES($1,$2,'Email fixture','', 'completed','assistant_main',$3)",[taskId,userId,assistantId]);
        await tx.query('INSERT INTO assistants(id,owner_id,main_task_id) VALUES($1,$2,$3)',[assistantId,userId,taskId]);
      });
      const recovery=await call('POST','/auth/recovery-code',{password:'correct-password'},cookie);assert.equal(recovery.status,201);
      await cool();assert.equal((await request('first@zelos.test','recover')).status,201);const code=codeFor('first@zelos.test');
      const reset={email:'first@zelos.test',code,password:'recovered-password'};
      const concurrent=await Promise.all([call('POST','/auth/email-recover',reset),call('POST','/auth/email-recover',reset)]);
      assert.deepEqual(concurrent.map(r=>r.status).sort(),[201,400]);
      assert.equal((await call('GET','/auth/me',undefined,cookie)).status,401);
      assert.equal((await call('POST','/auth/login',{email:'first@zelos.test',password:'correct-password'})).status,401);
      assert.equal((await call('POST','/auth/login',{email:'first@zelos.test',password:'recovered-password'})).status,201);
      assert.equal((await db.one('SELECT recovery_hash FROM users WHERE id=$1',[userId])).recovery_hash,null);
      assert.equal((await db.one('SELECT state FROM assistants WHERE id=$1',[assistantId])).state,'disabled');
      await assert.rejects(app.get(AuthService).issue(pendingLogin,{setCookie(){throw Error('Stale cookie must never be issued');}}),e=>e.getStatus()===401);
    });
    await t.test('changing password invalidates a previously issued reset code',async()=>{
      await cool();await request('legacy@zelos.test','recover');const code=codeFor('legacy@zelos.test');
      assert.equal((await call('POST','/auth/password',{oldPassword:'correct-password',newPassword:'changed-password'},legacyCookie)).status,201);
      assert.equal((await call('POST','/auth/email-recover',{email:'legacy@zelos.test',code,password:'attacker-password'})).status,400);
    });
    await t.test('provider failure is sanitized, does not activate its code or release the send reservation',async()=>{
      failSend=true;const result=await request('failed@zelos.test');failSend=false;
      assert.equal(result.status,503);assert.equal(JSON.stringify(result.data).includes('SECRET'),false);
      assert.equal((await db.one("SELECT delivered FROM auth_email_codes WHERE email='failed@zelos.test'")).delivered,false);
      assert.equal((await register('failed@zelos.test',codeFor('failed@zelos.test'))).status,400);
      assert.equal((await request('failed@zelos.test')).status,429);
    });
    await t.test('account, IP and total daily send quotas cannot be bypassed by endpoint changes',async()=>{
      for(let i=0;i<5;i++){await cool();assert.equal((await request('limited@zelos.test')).status,201);}
      await cool();assert.equal((await request('limited@zelos.test','recover')).status,429);
      for(let i=0;i<20;i++)await mailer.issue(`ip-${i}@zelos.test`,'recover','same-ip','',false);
      await assert.rejects(mailer.issue('ip-next@zelos.test','register','same-ip'),e=>e.getStatus()===429);
      await db.query("INSERT INTO auth_email_sends(id,email_hash,ip_hash) SELECT 'quota-'||n,'email-'||n,'ip-'||n FROM generate_series(1,1000) n");
      assert.equal((await request('daily-limit@zelos.test')).status,429);
    });
    await t.test('backup restores verified accounts but excludes short-lived email codes and quotas',async()=>{
      await app.close();
      const {createBackup,inspectBackup,restoreBackup}=await import('../dist/backup.js');
      const archive=await createBackup(directory,'','Email-backup-passphrase'),decoded=await inspectBackup(archive,'Email-backup-passphrase');
      assert.deepEqual(decoded.rows.auth_email_codes,[]);assert.deepEqual(decoded.rows.auth_email_sends,[]);
      const legacy=structuredClone(decoded);
      legacy.schema=legacy.schema.filter(c=>!c.table_name.startsWith('auth_email_')&&!(c.table_name==='users'&&c.column_name==='email_verified_at'));
      delete legacy.rows.auth_email_codes;delete legacy.rows.auth_email_sends;for(const user of legacy.rows.users)delete user.email_verified_at;
      const magic=Buffer.from('ZELOS_BACKUP_1\n'),salt=randomBytes(16),iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',scryptSync('Email-backup-passphrase',salt,32),iv);cipher.setAAD(magic);
      const body=Buffer.concat([cipher.update(gzipSync(Buffer.from(JSON.stringify(legacy)))),cipher.final()]);oldArchive=Buffer.concat([magic,salt,iv,cipher.getAuthTag(),body]);
      const restored=join(directory,'restored');await mkdir(restored);process.env.DATA_DIR=restored;
      await restoreBackup(archive,'Email-backup-passphrase',restored,'');await boot();
      assert.ok((await db.one('SELECT email_verified_at FROM users WHERE id=$1',[userId])).email_verified_at);
      assert.equal((await db.rows('SELECT * FROM auth_email_codes')).length,0);
    });
    await t.test('production without configured email preserves existing login and refuses open registration',async()=>{
      mailer.enabled=false;app.get(Config).production=true;
      assert.equal((await call('GET','/auth/status')).data.registrationAllowed,false);
      assert.equal((await register('disabled@zelos.test')).status,503);
      assert.equal((await request('disabled@zelos.test','recover')).status,503);
      assert.equal((await call('POST','/auth/login',{email:'first@zelos.test',password:'recovered-password'})).status,201);
    });
    await t.test('pre-email backups restore without granting unverified addresses password-reset access',async()=>{
      await app.close();const restored=join(directory,'pre-email');process.env.DATA_DIR=restored;
      const {restoreBackup}=await import('../dist/backup.js');await restoreBackup(oldArchive,'Email-backup-passphrase',restored,'');await boot();
      assert.equal((await db.one('SELECT email_verified_at FROM users WHERE id=$1',[userId])).email_verified_at,null);
      assert.equal((await call('POST','/auth/login',{email:'first@zelos.test',password:'recovered-password'})).status,201);
    });
    await t.test('direct clients cannot bypass authentication rate limits with forwarded IP headers',async()=>{
      for(let i=0;i<11;i++){
        const result=await http.inject({method:'POST',url:'/api/auth/login',payload:{email:'missing@zelos.test',password:'incorrect'},remoteAddress:'203.0.113.99',headers:{'x-forwarded-for':`198.51.100.${i+1}`}});
        assert.equal(result.statusCode,i===10?429:401);
      }
    });
    await t.test('explicitly trusted reverse proxy preserves distinct client addresses for rate limits',async()=>{
      await app.close();process.env.TRUST_PROXY='127.0.0.1';await boot();
      for(let i=0;i<11;i++){
        const result=await http.inject({method:'POST',url:'/api/auth/login',payload:{email:'missing@zelos.test',password:'incorrect'},remoteAddress:'127.0.0.1',headers:{'x-forwarded-for':`198.51.100.${i+1}`}});
        assert.equal(result.statusCode,401);
      }
    });
  }finally{
    await app?.close();
    const inside=relative(resolve(tmpdir()),resolve(directory));assert.ok(inside.startsWith('zelos-auth-email-')&&!inside.startsWith('..')&&!isAbsolute(inside));
    await rm(directory,{recursive:true,force:true});
  }
});
