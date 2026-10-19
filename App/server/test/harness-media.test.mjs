import test from 'node:test';
import assert from 'node:assert/strict';
import {createCanvas} from '@napi-rs/canvas';
import {visionImage} from '../dist/vision.js';
import {attachmentPreparer} from '../dist/agent-attachments.js';

test('GIF first frame and optional original resolution reach the native image adapter',async()=>{
 const gif=Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7','base64');
 const first=await visionImage(gif);assert.equal(first.width,1);assert.equal(first.image.mimeType,'image/jpeg');
 const bytes=createCanvas(2000,800).toBuffer('image/png');
 assert.equal((await visionImage(bytes)).width,1568);assert.equal((await visionImage(bytes,undefined,{autoResize:false})).width,2000);
 await assert.rejects(visionImage(bytes,AbortSignal.abort()),/abort/i);
});

test('more than five visual attachments work and blockImages keeps readable file references',async()=>{
 const bytes=createCanvas(8,8).toBuffer('image/png'),ids=Array.from({length:100},(_,i)=>String(i));
 const files={get:async(_owner,id)=>({id,name:id+'.png',size:bytes.length,path:bytes})},task={owner_id:'owner',id:'task',workspace_id:'space'};
 let options={autoResize:true,blockImages:false};const prepare=attachmentPreparer(files,{},task,'/tmp',false,true,new AbortController().signal,()=>options);
 const result=await prepare(ids,ids,false);assert.equal(result.images.length,100);assert.match(result.text,/99\.png/);
 options={blockImages:true};const blocked=await prepare(ids,ids,false);assert.equal(blocked.images.length,0);assert.match(blocked.text,/99\.png/);
});
