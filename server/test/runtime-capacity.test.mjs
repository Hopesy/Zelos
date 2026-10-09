import test from 'node:test';
import assert from 'node:assert/strict';
import {RuntimeCapacity} from '../dist/runtime-capacity.js';
test('runtime admission is FIFO, cancellable and never rejects for saturation',async()=>{
  const pool=new RuntimeCapacity(1),order=[];await pool.acquire('first');
  const cancel=new AbortController();const two=pool.acquire('cancel',cancel.signal);const rejection=assert.rejects(two,/取消/);
  const three=pool.acquire('third').then(()=>order.push('third')),four=pool.acquire('fourth').then(()=>order.push('fourth'));
  assert.equal(pool.waiting,3);cancel.abort();await rejection;assert.equal(pool.waiting,2);
  pool.release('first');await three;assert.deepEqual(order,['third']);pool.release('third');await four;assert.deepEqual(order,['third','fourth']);
  const shutdown=pool.acquire('shutdown'),closed=assert.rejects(shutdown,/重启/);pool.close();await closed;
});
