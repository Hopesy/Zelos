const fs = require('node:fs');
const { join } = require('node:path');
const { randomBytes, randomUUID, createCipheriv, createDecipheriv } = require('node:crypto');
const runtimeHome = require('./runtime-home.cjs');

function initialize(home) {
  fs.mkdirSync(home, { recursive: true });
  const file = join(home, 'models.json');
  try { fs.writeFileSync(file, JSON.stringify({ version: 1, model: null, subtaskModel: null }, null, 2) + '\n', { flag: 'wx', mode: 0o600 }); }
  catch (error) { if (error.code !== 'EEXIST') throw error; }
  return file;
}
function key(home, create = false) {
  const file = join(home, 'runtime', 'models.key');
  if (create) {
    fs.mkdirSync(join(home, 'runtime'), { recursive: true });
    try { fs.writeFileSync(file, randomBytes(32), { flag: 'wx', mode: 0o600 }); }
    catch (error) { if (error.code !== 'EEXIST') throw error; }
  }
  const value = fs.readFileSync(file);
  if (value.length !== 32) throw Error('本机模型凭证密钥无效，请恢复 models.json 与 runtime/models.key 的同一份备份');
  return value;
}
function read(home) {
  const record = runtimeHome.json(initialize(home), null);
  if (record?.version !== 1) throw Error('models.json 配置版本无效');
  if (!record.model) return undefined;
  try {
    const { iv, tag, data } = record.credentials;
    const cipher = createDecipheriv('aes-256-gcm', key(home), Buffer.from(iv, 'base64'));
    cipher.setAuthTag(Buffer.from(tag, 'base64'));
    const secrets = JSON.parse(Buffer.concat([cipher.update(Buffer.from(data, 'base64')), cipher.final()]).toString('utf8'));
    const { credentials, ...publicRecord } = record;
    return { ...publicRecord, model: { ...record.model, apiKey: secrets.apiKey, headers: secrets.headers || {} } };
  } catch { throw Error('读取本机模型凭证失败，请恢复 models.json 与 runtime/models.key 的同一份备份，或重新 configure'); }
}
function write(home, value, { source = 'local', origin, ownerId } = {}) {
  initialize(home);
  const { apiKey, headers = {}, ...model } = value.model;
  if (typeof apiKey !== 'string' || !apiKey || typeof model.model !== 'string' || !model.model || typeof model.baseUrl !== 'string') throw Error('模型配置缺少模型、服务地址或凭证');
  const iv = randomBytes(12), cipher = createCipheriv('aes-256-gcm', key(home, true), iv);
  const data = Buffer.concat([cipher.update(JSON.stringify({ apiKey, headers }), 'utf8'), cipher.final()]);
  runtimeHome.atomicJson(join(home, 'models.json'), { version: 1, source, ...(origin ? { origin, ownerId } : {}),
    revision: randomUUID(), updatedAt: new Date().toISOString(), model, subtaskModel: value.subtaskModel || null,
    credentials: { iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), data: data.toString('base64') } });
}
function summary(home) {
  const value = read(home);
  return { modelFile: join(home, 'models.json'), configured: Boolean(value),
    ...(value ? { provider: value.model.provider, baseUrl: value.model.baseUrl, model: value.model.model, subtaskModel: value.subtaskModel, source: value.source } : {}) };
}
module.exports = { initialize, read, write, summary };
