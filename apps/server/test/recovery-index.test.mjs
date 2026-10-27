import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { wordFixture, spreadsheetFixture, pdfFixture } from './document-fixtures.mjs';

test('one-use account recovery and permission-scoped document indexing', { timeout: 60000 }, async t => {
  const dir = await mkdtemp(join(tmpdir(), 'zelos-index-'));
  Object.assign(process.env, { DATA_DIR: dir, DATABASE_URL: '', NODE_ENV: 'test', ALLOW_REGISTRATION: 'true', AGENT_MODEL: '', AGENT_API_KEY: '' });
  const { createApp } = await import('../dist/app.js'), { Database } = await import('../dist/database.js'), { FilesService } = await import('../dist/files.js'), { DocumentIndexService } = await import('../dist/document-index.js'), { DocumentsService } = await import('../dist/documents.js');
  let app = await createApp(true), server = app.getHttpAdapter().getInstance(), requestId = 0;
  const api = async (user, method, path, payload, ip) => {
    const r = await server.inject({ method, url: '/api' + path, payload, remoteAddress: ip || `127.0.0.${++requestId}`, headers: user ? { cookie:user.cookie } : {} });
    return { status:r.statusCode, data:r.json(), cookie:r.cookies.map(c => c.name+'='+c.value).join('; ') };
  };
  const owner = await api(null,'POST','/auth/register',{ email:'owner@index.test', password:'Index-test-only-2026', name:'Owner' });
  const other = await api(null,'POST','/auth/register',{ email:'other@index.test', password:'Index-test-only-2026', name:'Other' });
  let current = owner;
  try {
    await t.test('recovery requires the current password, rotates codes, consumes once and revokes sessions', async () => {
      assert.equal((await api(null,'POST','/auth/recovery-code',{password:'Index-test-only-2026'})).status,401);
      assert.equal((await api(owner,'POST','/auth/recovery-code',{password:'wrong-password'})).status,401);
      const code1 = (await api(owner,'POST','/auth/recovery-code',{password:'Index-test-only-2026'})).data.code;
      const code2 = (await api(owner,'POST','/auth/recovery-code',{password:'Index-test-only-2026'})).data.code;
      const row = await app.get(Database).one('SELECT recovery_hash FROM users WHERE id=$1',[owner.data.id]);
      assert.ok(row.recovery_hash && !row.recovery_hash.includes(code2));
      assert.ok(!JSON.stringify((await api(owner,'GET','/auth/me')).data).includes('recovery_hash'));
      const body = code => ({email:'owner@index.test',code,password:'New-index-test-2026'});
      assert.equal((await api(null,'POST','/auth/recover',body(code1))).status,401);
      const results = await Promise.all([api(null,'POST','/auth/recover',body(code2)),api(null,'POST','/auth/recover',body(code2))]);
      assert.deepEqual(results.map(r=>r.status).sort(),[201,401]);
      assert.equal((await api(owner,'GET','/auth/me')).status,401);
      assert.equal((await api(other,'GET','/auth/me')).status,200);
      assert.equal((await api(null,'POST','/auth/login',{email:'owner@index.test',password:'Index-test-only-2026'})).status,401);
      current = await api(null,'POST','/auth/login',{email:'owner@index.test',password:'New-index-test-2026'}); assert.equal(current.status,201);
      assert.equal((await api(current,'GET','/auth/recovery-code')).data.configured,false);
    });
    await t.test('invalid recovery requests are rate limited without exposing account existence', async () => {
      const body={email:'missing@index.test',code:'invalid-code',password:'New-index-test-2026'};
      for(let i=0;i<10;i++) assert.equal((await api(null,'POST','/auth/recover',body,'192.0.2.1')).status,401);
      assert.equal((await api(null,'POST','/auth/recover',body,'192.0.2.1')).status,429);
    });
    await t.test('PDF, Word, Excel and text bodies are indexed, bounded, and searched only with current access', async () => {
      const files=app.get(FilesService), index=app.get(DocumentIndexService);
      for(const [name,bytes] of [['sample.pdf',pdfFixture()],['sample.docx',await wordFixture()],['sample.xlsx',await spreadsheetFixture()],['sample.md',Buffer.from('SecretIndexMarker 中文正文')]]) await files.put(owner.data.id,name,bytes);
      await files.put(other.data.id,'private.md',Buffer.from('SecretIndexMarker 私有正文'));
      await index.tick(); await index.tick(); await index.tick();
      const search = await api(current,'GET','/search?q=12800');
      assert.equal(search.status,200); assert.equal(search.data.items.filter(i=>i.type==='产物').length,3);
      const own=await api(current,'GET','/search?q=SecretIndexMarker'); assert.equal(own.data.items.length,1); assert.match(own.data.items[0].snippet,/中文正文/);
      assert.equal(own.data.items[0].path,'/api/files/'+own.data.items[0].id+'/download');
      const theirs=await api(other,'GET','/search?q=SecretIndexMarker'); assert.equal(theirs.data.items.length,1); assert.notEqual(own.data.items[0].id,theirs.data.items[0].id);
      assert.equal((await api(other,'GET',`/files/${own.data.items[0].id}/content`)).status,404);
      const big=await files.put(owner.data.id,'long.md',Buffer.from('a'.repeat(250005)));
      const binary=await files.put(owner.data.id,'image.png',Buffer.from([137,80,78,71])); await index.tick();
      assert.equal((await files.get(owner.data.id,big.id)).search_status,'partial');
      assert.equal((await files.get(owner.data.id,binary.id)).search_status,'unsupported');
    });
    await t.test('a new file revision invalidates old matches, stale extraction cannot overwrite it, and restart retains search', async () => {
      const files=app.get(FilesService), index=app.get(DocumentIndexService), docs=app.get(DocumentsService);
      const file=await files.put(owner.data.id,'editable.md',Buffer.from('PreviousKeyword'),{kind:'document'}); await index.tick();
      assert.equal((await api(current,'GET','/search?q=PreviousKeyword')).data.items.length,1);
      const reviseFixture=async content=>{
        const row=await files.get(owner.data.id,file.id);
        await writeFile(row.path,content);
        await app.get(Database).query("UPDATE files SET size=$2,content_hash=$3,search_revision=search_revision+1,search_text='',search_status='pending',search_error=NULL WHERE id=$1",[file.id,Buffer.byteLength(content),createHash('sha256').update(content).digest('hex')]);
      };
      await reviseFixture('NewKeyword');
      assert.equal((await api(current,'GET','/search?q=PreviousKeyword')).data.items.length,0);
      const original=docs.read.bind(docs); let release, started;
      const began=new Promise(done=>started=done);
      docs.read=async (...args)=> { const value=await original(...args); if(args[1]==='editable.md') { started(); await new Promise(done=>release=done); } return value; };
      const indexing=index.tick(); await began;
      await reviseFixture('LatestKeyword'); release(); await indexing; docs.read=original;
      assert.equal((await files.get(owner.data.id,file.id)).search_status,'pending'); await index.tick();
      assert.equal((await api(current,'GET','/search?q=NewKeyword')).data.items.length,0);
      await app.close(); app=await createApp(true); server=app.getHttpAdapter().getInstance();
      assert.equal((await api(current,'GET','/search?q=LatestKeyword')).data.items[0].id,file.id);
      await app.get(FilesService).remove(owner.data.id,file.id);
      assert.equal((await api(current,'GET','/search?q=LatestKeyword')).data.items.length,0);
    });
  } finally { await app.close(); await rm(dir,{recursive:true,force:true}); }
});
