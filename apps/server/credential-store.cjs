const fs = require('node:fs');
const { join, dirname } = require('node:path');
const { randomBytes, createCipheriv, createDecipheriv } = require('node:crypto');
const runtime = require('./runtime-home.cjs');
function key(home, supplied, create) {
  if (supplied) { const value = Buffer.from(supplied); if (value.length !== 32) throw Error('凭据主密钥无效'); return value; }
  const file = join(home, 'state', 'auth', 'credentials.key');
  if (create) {
    fs.mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    try { fs.writeFileSync(file, randomBytes(32), { flag: 'wx', mode: 0o600 }); }
    catch (error) { if (error.code !== 'EEXIST') throw error; }
  }
  const value = fs.readFileSync(file); if (value.length !== 32) throw Error('凭据密钥文件无效'); return value;
}
function put(home, reference, value, supplied) {
  const file = join(home, 'state', 'auth', 'credentials.json');
  const record = runtime.json(file, { version: 1, entries: {} });
  if (record.version !== 1) throw Error('凭据存储版本无效');
  const iv = randomBytes(12), cipher = createCipheriv('aes-256-gcm', key(home, supplied, true), iv);
  const data = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()]);
  record.entries[reference] = { iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), data: data.toString('base64') };
  runtime.atomicJson(file, record);
}
function read(home, reference, supplied) {
  const item = runtime.json(join(home, 'state', 'auth', 'credentials.json'), { entries: {} }).entries[reference];
  if (!item) throw Error('模型凭据引用缺失，请恢复完整备份或重新配置');
  const cipher = createDecipheriv('aes-256-gcm', key(home, supplied, false), Buffer.from(item.iv, 'base64'));
  cipher.setAuthTag(Buffer.from(item.tag, 'base64'));
  return JSON.parse(Buffer.concat([cipher.update(Buffer.from(item.data, 'base64')), cipher.final()]).toString('utf8'));
}
module.exports = { put, read };
