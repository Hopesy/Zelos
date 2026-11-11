import 'reflect-metadata';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Config } from '../dist/config.js';
import { Database } from '../dist/database.js';
import { ModelsService } from '../dist/models.js';
import { modelOptionsSchema, resolveModelOptions } from '../dist/agent-policy.js';
import { createModelRuntime } from '../dist/model-runtime.js';

test('vision defaults, legacy migration and explicit opt-out survive restarts', { timeout: 30000 }, async () => {
  const dir=await mkdtemp(join(tmpdir(),'zelos-vision-default-'));
  // Exercise legacy SQL migrations/account records in their original database layout.
  await mkdir(join(dir,'state'));await writeFile(join(dir,'state','layout.json'),JSON.stringify({version:2,scope:'accounts'}));
  const previousVision=process.env.AGENT_VISION;
  Object.assign(process.env,{DATA_DIR:dir,DATABASE_URL:'',NODE_ENV:'test',AGENT_API_KEY:'vision-default-fixture',AGENT_MODEL:'fixture'});
  delete process.env.AGENT_VISION;
  const config=new Config(); let db=new Database(config);
  try {
    await db.onModuleInit();
    let models=new ModelsService(db,config);
    assert.equal((await models.resolve('environment')).options.vision,true);
    process.env.AGENT_VISION='false'; assert.equal((await models.resolve('environment')).options.vision,false); delete process.env.AGENT_VISION;
    assert.equal(modelOptionsSchema.parse({}).vision,true);
    assert.equal(resolveModelOptions({}).vision,true);
    assert.equal(resolveModelOptions({vision:false}).vision,false);
    const runtime=await createModelRuntime({provider:'openai-completions',model:'fixture',baseUrl:'https://example.com/v1',apiKey:'fixture'},join(dir,'runtime'),4096);
    assert.deepEqual(runtime.getModel('zelos','fixture').input,['text','image']);
    await db.query("INSERT INTO users(id,email,name,password_hash) VALUES('legacy','legacy@fixture.test','Legacy','unused')");
    await db.query("INSERT INTO models(user_id,provider,model,base_url,api_key,options) VALUES('legacy','openai-completions','fixture','https://example.com/v1',$1,$2)",[config.encrypt('legacy-fixture-key'),JSON.stringify({vision:false,contextWindow:64000,thinkingLevel:'max'})]);
    await db.query("DELETE FROM schema_migrations WHERE id='vision-default-on-v1'");
    await db.onApplicationShutdown(); db=new Database(config); await db.onModuleInit(); models=new ModelsService(db,config);
    const migrated=await models.resolve('legacy');
    assert.equal(migrated.options.vision,true); assert.equal(migrated.options.contextWindow,64000); assert.equal(migrated.options.thinkingLevel,'max'); assert.equal(migrated.apiKey,'legacy-fixture-key');
    await models.save('legacy',{...migrated,options:{...migrated.options,vision:false}});
    await db.onApplicationShutdown(); db=new Database(config); await db.onModuleInit(); models=new ModelsService(db,config);
    assert.equal((await models.resolve('legacy')).options.vision,false,'a later deliberate opt-out must not be reset at startup');
  } finally {
    await db.onApplicationShutdown();
    if(previousVision===undefined) delete process.env.AGENT_VISION; else process.env.AGENT_VISION=previousVision;
    await rm(dir,{recursive:true,force:true});
  }
});
