import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {nativeConfiguration} from '../dist/cli/native-configuration.js';

test('native config keeps frozen profile on resume, preserves credential references and rejects explicit replacement',async()=>{
 const root=await mkdtemp(join(tmpdir(),'zelos-native-'));
 try{
  const file=join(root,'config.json'),value={defaultProfile:'vision',profiles:{vision:{
   provider:'openai-completions',baseUrl:'http://127.0.0.1:1234/v1',model:'model-a',apiKeyEnv:'TEST_API_KEY',options:{thinkingLevel:'low',outputLimit:'auto'}}}};
  await writeFile(file,JSON.stringify(value));
  const first=await nativeConfiguration(file);
  value.profiles.vision.model='model-b';value.profiles.vision.options.thinkingLevel='high';
  await writeFile(file,JSON.stringify(value));
  assert.equal((await nativeConfiguration(undefined,undefined,first)).value.model,'model-a');
  assert.equal(first.value.apiKeyEnv,'TEST_API_KEY');
  await assert.rejects(nativeConfiguration(file,undefined,first),/新会话/);
  const second=await nativeConfiguration(file);assert.notEqual(first.digest,second.digest);
  assert.equal(second.value.model,'model-b');
  await assert.rejects(nativeConfiguration(undefined,undefined,{...first,value:{...first.value,model:'tampered'}}),/校验失败/);
 }finally{await rm(root,{recursive:true,force:true});}
});
