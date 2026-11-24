const fs = require('node:fs');
const { join } = require('node:path');
const { randomBytes, randomUUID, createCipheriv, createDecipheriv } = require('node:crypto');
const runtimeHome = require('./runtime-home.cjs');
const storage = require('./storage-layout.cjs');
const credentials = require('./credential-store.cjs');
function configurationLock(home) {
  const file = join(home, 'state', '.configuration.write.lock');
  let handle;
  for (let attempt=0;attempt<2;attempt++) {
    try { handle=fs.openSync(file,'wx',0o600);fs.writeFileSync(handle,JSON.stringify({pid:process.pid}));break; }
    catch(error) {
      if(error.code!=='EEXIST')throw error;
      let owner;try{owner=JSON.parse(fs.readFileSync(file,'utf8'));}catch{throw Error('模型配置正在写入，请稍后重试');}
      try { process.kill(owner.pid,0);throw Error('模型配置正在写入，请稍后重试'); }
      catch(alive){if(alive.code!=='ESRCH')throw alive;fs.unlinkSync(file);}
    }
  }
  if(handle===undefined)throw Error('模型配置写入锁获取失败');
  return()=>{fs.closeSync(handle);fs.unlinkSync(file);};
}

function initialize(home) {
  fs.mkdirSync(home, { recursive: true });
  const file = join(home, 'models.json');
  try { fs.writeFileSync(file, JSON.stringify({ version: 2, defaultProvider: null, providers: [], subtaskModel: null }, null, 2) + '\n', { flag: 'wx', mode: 0o600 }); }
  catch (error) { if (error.code !== 'EEXIST') throw error; }
  return file;
}
function key(home, create = false) {
  const file = storage.localPath(home, 'modelsKey');
  if (create) {
    fs.mkdirSync(join(home, 'runtime'), { recursive: true });
    try { fs.writeFileSync(file, randomBytes(32), { flag: 'wx', mode: 0o600 }); }
    catch (error) { if (error.code !== 'EEXIST') throw error; }
  }
  const value = fs.readFileSync(file);
  if (value.length !== 32) throw Error('本机模型凭证密钥无效，请恢复 models.json 与 runtime/models.key 的同一份备份');
  return value;
}
function read(home, { secret, create = true } = {}) {
  const file=join(home,'models.json');
  if(!create&&!fs.existsSync(file))return undefined;
  const record = runtimeHome.json(create?initialize(home):file, null);
  if (record?.version === 2) {
    if (!Array.isArray(record.providers)) throw Error('models.json providers 格式无效');
    const provider = record.providers.find(item => item.id === record.defaultProvider);
    if (!provider) { if (record.defaultProvider) throw Error('默认模型供应商缺失'); return undefined; }
    const value = provider.credentialRef ? credentials.read(home, provider.credentialRef, secret) : { apiKey: '', headers: {} };
    return { version: 2, source: record.source, origin: record.origin, ownerId: record.ownerId, revision: record.revision,
      model: { provider: provider.protocol, baseUrl: provider.baseUrl, model: provider.model, modelIds: provider.modelIds,
        options: provider.options, accountProvider: provider.accountProvider, apiKey: value.apiKey || '', headers: value.headers || {} }, subtaskModel: record.subtaskModel || null };
  }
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
function write(home, value, { source = 'local', origin, ownerId, secret, expectedRevision, allowDisabled = false } = {}) {
  initialize(home);
  const { apiKey, headers = {}, ...model } = value.model;
  const disabled=allowDisabled&&model.model===''&&Array.isArray(model.modelIds)&&model.modelIds.length===0;
  if (typeof apiKey !== 'string' || (!apiKey && !model.accountProvider) || typeof model.model !== 'string' || !model.model&&!disabled || typeof model.baseUrl !== 'string') throw Error('模型配置缺少模型、服务地址或凭证');
  fs.mkdirSync(join(home, 'state'), { recursive: true, mode: 0o700 });
  const unlock = configurationLock(home);
  try {
    const current = runtimeHome.json(join(home, 'models.json'), null);
    if (expectedRevision !== undefined && current?.revision !== expectedRevision) throw Error('模型配置已变化，请重新加载后保存');
    const revision = randomUUID(), credentialRef = 'model:' + revision;
    credentials.put(home, credentialRef, { apiKey, headers }, secret);
    const id = model.accountProvider || 'custom';
    const provider = { id, protocol: model.provider, baseUrl: model.baseUrl, model: model.model, modelIds: model.modelIds || [model.model], options: model.options, ...(model.accountProvider ? { accountProvider: model.accountProvider } : {}), credentialRef };
    runtimeHome.atomicJson(join(home, 'models.json'), { version: 2, source, ...(origin ? { origin } : {}), ...(ownerId ? { ownerId } : {}), revision,
      updatedAt: new Date().toISOString(), defaultProvider: id, providers: [...(current?.version === 2 ? current.providers.filter(item => item.id !== id) : []), provider], subtaskModel: value.subtaskModel || null });
  } finally { unlock(); }
}
function summary(home) {
  const value = read(home);
  return { modelFile: join(home, 'models.json'), configured: Boolean(value?.model?.model),
    ...(value ? { provider: value.model.provider, baseUrl: value.model.baseUrl, model: value.model.model, subtaskModel: value.subtaskModel, source: value.source } : {}) };
}
module.exports = { initialize, read, write, summary };
