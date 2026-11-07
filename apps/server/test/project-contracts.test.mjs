import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {Ajv2020} from 'ajv/dist/2020.js';
import {projectContracts,projectJsonSchemas} from '../dist/project-contracts.js';

test('published project schemas match runtime contracts and reject invalid examples',async()=>{
  const schemas=projectJsonSchemas(),ajv=new Ajv2020({strict:false,validateFormats:false});
  for(const [name,schema] of Object.entries(schemas)){
    const saved=JSON.parse(await readFile(new URL(`../../../docs/design/contracts/project-${name}.schema.json`,import.meta.url),'utf8'));
    assert.deepEqual(saved,schema,`Regenerate project-${name}.schema.json after changing the runtime contract`);
    ajv.compile(saved);
  }
  const good=JSON.parse(await readFile(new URL('../../../docs/design/contracts/project-delivery.valid.example.json',import.meta.url),'utf8'));
  const bad=JSON.parse(await readFile(new URL('../../../docs/design/contracts/project-delivery.invalid.example.json',import.meta.url),'utf8'));
  projectContracts.delivery.parse(good);
  assert.equal(projectContracts.delivery.safeParse(bad).success,false);
  const validate=ajv.compile(schemas.delivery);
  assert.equal(validate(good),true,JSON.stringify(validate.errors));
  assert.equal(validate(bad),false);
  const excluded=structuredClone(good.entries[2]);excluded.disposition='excluded';excluded.deliveryStatus='excluded';
  const sourceValidate=ajv.compile(schemas.sources);
  const {taskId,executionStatus,deliveryStatus,reviewStatus,error,...source}=excluded;
  assert.equal(sourceValidate({schemaVersion:'zelos.project-sources.v1',revision:1,sources:[source]}),false,'exclusions require a reason');
  source.reason='Not a terminal drawing';
  assert.equal(sourceValidate({schemaVersion:'zelos.project-sources.v1',revision:1,sources:[source]}),true,JSON.stringify(sourceValidate.errors));
});
