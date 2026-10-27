import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { WireReceiver, sendWire } from '../dist/plugin-wire.mjs';

test('plugin transport preserves large values and releases temporary attachments', async () => {
  const directory = await mkdtemp(join(tmpdir(),'zelos-wire-limit-')), receiver = new WireReceiver(directory);
  try {
    const value = {text:'消息'.repeat(150000)}, frames=[]; sendWire(value,line=>frames.push(JSON.parse(line)));
    let actual; for(const frame of frames){const item=receiver.receive(frame);if(item)actual=item;}
    assert.deepEqual(actual,value);assert.deepEqual(await readdir(directory),[]);
  } finally {receiver.close();await rm(directory,{recursive:true,force:true});}
});

test('host rejects oversized declarations and concurrent disk reservations before writing chunks', async () => {
  const directory=await mkdtemp(join(tmpdir(),'zelos-wire-limit-'));
  const receiver=new WireReceiver(directory,{maxMessageBytes:64,maxBufferedBytes:96,maxAttachments:2});
  const start=length=>({wire:'start',id:randomUUID(),length});
  try {
    assert.throws(()=>receiver.receive(start(10**12)),/容量/);assert.deepEqual(await readdir(directory),[]);
    const first=start(64);receiver.receive(first);
    assert.throws(()=>receiver.receive(start(64)),/容量/);assert.deepEqual(await readdir(directory),[first.id]);
    const second=start(16);receiver.receive(second);assert.throws(()=>receiver.receive(start(1)),/容量/);
    assert.throws(()=>receiver.receive({wire:'chunk',id:first.id,offset:0,data:Buffer.alloc(65).toString('base64')}),/长度|声明/);
    assert.deepEqual(await readdir(directory),[second.id]);
  } finally {receiver.close();await rm(directory,{recursive:true,force:true});}
});
