import test from 'node:test';
import assert from 'node:assert/strict';
import {deliveryModelProvenance} from '../dist/delivery-model-provenance.js';

test('delivery retains reported models and compares them to host requests across resumed runs',()=>{
  const observed=[{provider:'local',model:'actual-v2'},{provider:'local',model:'actual-v1'},{provider:'local',model:'actual-v2'}];
  const declarations=[{provider:'local',name:'placeholder',role:'extraction'}];
  const {provenance,diagnostics}=deliveryModelProvenance(observed,declarations);
  assert.equal(provenance.source,'host-pi-model-request-events');
  assert.equal(provenance.status,'mismatch');
  assert.deepEqual(provenance.observed,[observed[1],observed[0]]);
  assert.deepEqual(provenance.declared,declarations);
  assert.deepEqual(provenance.unobservedDeclarations,declarations);
  assert.equal(diagnostics[0].code,'model-provenance-mismatch');
  assert.equal(diagnostics[0].severity,'warning');
  assert.equal(observed.length,3,'the raw request history is preserved');
});

test('provider identity and missing historical observations remain explicit',()=>{
  const observed=[{provider:'p1',model:'same-name'}],declared=[{provider:'p1',name:'same-name',role:'review'}];
  assert.equal(deliveryModelProvenance(observed,declared).provenance.status,'matched');
  assert.equal(deliveryModelProvenance([{provider:'p2',model:'same-name'}],declared).provenance.status,'mismatch');
  assert.equal(deliveryModelProvenance([],declared).provenance.status,'unavailable');
  assert.equal(deliveryModelProvenance(observed).provenance.status,'unreported');
  assert.deepEqual(deliveryModelProvenance([],declared).diagnostics,[]);
});
