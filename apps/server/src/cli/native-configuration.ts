import {readFile} from 'node:fs/promises';
import {dirname,resolve} from 'node:path';
import {configSchema,type NativeConfiguration} from './options.js';
import {contentDigest} from '../content-digest.js';

/** The public file is still the existing Zelos config/profiles format. */
export async function nativeConfiguration(file:string|undefined,name:string|undefined,previous?:NativeConfiguration):Promise<NativeConfiguration|undefined>{
  if(previous&&contentDigest(previous.value)!==previous.digest)throw Error('会话原生配置快照校验失败');
  if(previous&&!file&&!name)return previous;
  if(!file){if(name)throw Error('--profile 请同时指定 --config');return previous;}
  const source=resolve(file),config=configSchema.parse(JSON.parse((await readFile(source,'utf8')).replace(/^\uFEFF/,'')));
  const profile=name||config.defaultProfile||'default',selected=config.profiles[profile];
  if(!selected)throw Error(`模型配置不存在：${profile}`);
  const value={...selected,...(selected.apiKeyFile?{apiKeyFile:resolve(dirname(source),selected.apiKeyFile)}:{})};
  const digest=contentDigest(value);
  if(previous&&previous.digest!==digest)throw Error('当前会话已绑定原生配置版本；使用新配置请创建新会话');
  return previous||{version:1,source,profile,digest,value};
}
