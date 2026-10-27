import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, relative, isAbsolute } from 'node:path';

test('stored passwords authenticate independently of new password requirements', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'zelos-auth-compat-'));
  Object.assign(process.env, {DATA_DIR:directory, DATABASE_URL:'', NODE_ENV:'test', ALLOW_REGISTRATION:'true', PI_OFFLINE:'1'});
  const {createApp} = await import('../dist/app.js');
  const {AuthService} = await import('../dist/auth.js');
  const app = await createApp(true), http = app.getHttpAdapter().getInstance();
  let remoteAddress = '127.0.0.1';
  const call = async (method, path, payload, cookie) => {
    const response = await http.inject({method, url:'/api'+path, payload, remoteAddress, headers:cookie ? {cookie} : {}});
    return {status:response.statusCode, data:response.json(), cookie:response.cookies.map(c=>`${c.name}=${c.value}`).join('; ')};
  };
  const email = 'existing@compat.test', password = 'testpass';
  try {
    // Represents a pre-existing or locally provisioned account, not registration.
    await app.get(AuthService).register(email, password, 'Existing');
    const login = await call('POST', '/auth/login', {email, password});
    assert.equal(login.status, 201);
    assert.equal((await call('GET', '/auth/me', undefined, login.cookie)).data.email, email);
    assert.equal((await call('POST', '/auth/login', {email, password:'incorrect'})).status, 401);
    assert.equal((await call('POST', '/auth/login', {email, password:''})).status, 400);
    assert.equal((await call('POST', '/auth/login', {email, password:'x'.repeat(129)})).status, 400);
    assert.equal((await call('POST', '/auth/register', {email:'new@compat.test', password})).status, 400);
    const recovery = await call('POST', '/auth/recovery-code', {password}, login.cookie);
    assert.equal(recovery.status, 201);
    assert.ok(recovery.data.code);
    assert.equal((await call('POST', '/auth/password', {oldPassword:password, newPassword:'short'}, login.cookie)).status, 400);
    const changed = await call('POST', '/auth/password', {oldPassword:password, newPassword:'updated-password'}, login.cookie);
    assert.equal(changed.status, 201);
    assert.equal((await call('GET', '/auth/me', undefined, login.cookie)).status, 401);
    assert.equal((await call('POST', '/auth/login', {email, password})).status, 401);
    assert.equal((await call('POST', '/auth/login', {email, password:'updated-password'})).status, 201);
    // Exercise recovery from a separate client without exhausting the login limit.
    remoteAddress = '127.0.0.2';
    assert.equal((await call('POST', '/auth/recover', {email, code:recovery.data.code, password:'short'})).status, 400);
    assert.equal((await call('POST', '/auth/recover', {email, code:recovery.data.code, password:'recovered-password'})).status, 201);
    assert.equal((await call('GET', '/auth/me', undefined, changed.cookie)).status, 401);
    assert.equal((await call('POST', '/auth/login', {email, password:'recovered-password'})).status, 201);
  } finally {
    await app.close();
    const inside = relative(resolve(tmpdir()), resolve(directory));
    assert.ok(inside.startsWith('zelos-auth-compat-') && !inside.startsWith('..') && !isAbsolute(inside));
    await rm(directory, {recursive:true, force:true});
  }
});
