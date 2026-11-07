import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createCanvas,loadImage} from '@napi-rs/canvas';
import {visionImage} from '../dist/vision.js';

const source=createCanvas(40,30),ctx=source.getContext('2d');
// Nonuniform pixels make shifted, resized or flattened crops observable.
for(let y=0;y<30;y++)for(let x=0;x<40;x++){
  ctx.fillStyle=`rgb(${x*6},${y*8},${(x+y)*3})`;ctx.fillRect(x,y,1,1);
}
const png=source.toBuffer('image/png'),sha=bytes=>createHash('sha256').update(bytes).digest('hex');

test('native-resolution crop preserves exact pixels and source-to-image identity',async()=>{
  const region={x:7,y:5,width:13,height:11},result=await visionImage(png,undefined,{preserve:true,region});
  assert.equal(result.width,13);assert.equal(result.height,11);
  assert.equal(result.originalWidth,40);assert.equal(result.originalHeight,30);
  assert.equal(result.sourceSha256,sha(png));assert.deepEqual(result.region,region);
  assert.deepEqual(result.imageToSource,[1,0,7,0,1,5]);
  assert.equal(result.image.mimeType,'image/png');
  const bytes=Buffer.from(result.image.data,'base64');assert.equal(result.imageSha256,sha(bytes));
  assert.notEqual(result.imageSha256,result.sourceSha256);
  const actual=createCanvas(13,11);actual.getContext('2d').drawImage(await loadImage(bytes),0,0);
  assert.deepEqual(actual.getContext('2d').getImageData(0,0,13,11).data,ctx.getImageData(7,5,13,11).data);
});

test('full view retains original bytes and exposes the identity transform',async()=>{
  const result=await visionImage(png,undefined,{preserve:true});
  assert.equal(result.image.data,png.toString('base64'));
  assert.equal(result.sourceSha256,sha(png));assert.equal(result.imageSha256,sha(png));
  assert.deepEqual(result.region,{x:0,y:0,width:40,height:30});
  assert.deepEqual(result.imageToSource,[1,0,0,0,1,0]);
});

for(const rotate of [0,90,180,270])for(const crop of [false,true])test(`quarter turn ${rotate} preserves pixels and inverse coordinates, crop=${crop}`,async()=>{
  const region=crop?{x:7,y:5,width:13,height:11}:{x:0,y:0,width:40,height:30};
  const result=await visionImage(png,undefined,{preserve:true,rotate,...(crop?{region}:{})});
  const {x,y,width:w,height:h}=region,swapped=rotate===90||rotate===270;
  assert.equal(result.width,swapped?h:w);assert.equal(result.height,swapped?w:h);
  assert.equal(result.rotation,rotate);assert.deepEqual(result.region,region);
  assert.equal(result.sourceSha256,sha(png));
  const bytes=Buffer.from(result.image.data,'base64');assert.equal(result.imageSha256,sha(bytes));
  const output=createCanvas(result.width,result.height);output.getContext('2d').drawImage(await loadImage(bytes),0,0);
  const pixels=output.getContext('2d').getImageData(0,0,result.width,result.height).data;
  const original=ctx.getImageData(0,0,40,30).data,[a,b,c,d,e,f]=result.imageToSource;
  for(let v=0;v<result.height;v++)for(let u=0;u<result.width;u++){
    const [sx,sy]=rotate===90?[x+v,y+h-1-u]:rotate===180?[x+w-1-u,y+h-1-v]:rotate===270?[x+w-1-v,y+u]:[x+u,y+v];
    assert.deepEqual(pixels.slice((v*result.width+u)*4,(v*result.width+u)*4+4),original.slice((sy*40+sx)*4,(sy*40+sx)*4+4));
    assert.deepEqual([a*(u+0.5)+b*(v+0.5)+c,d*(u+0.5)+e*(v+0.5)+f],[sx+0.5,sy+0.5]);
  }
});

for(const rotate of [-90,45,360,NaN,null,'90'])test(`invalid rotation is explicit: ${String(rotate)}`,async()=>{
  await assert.rejects(visionImage(png,undefined,{preserve:true,rotate}),/旋转角度/);
});

test('JPEG EXIF orientation uses the decoded display frame for crop coordinates',async()=>{
  const original=createCanvas(80,60),c=original.getContext('2d');
  c.fillStyle='red';c.fillRect(0,0,40,30);c.fillStyle='green';c.fillRect(40,0,40,30);
  c.fillStyle='blue';c.fillRect(0,30,40,30);c.fillStyle='yellow';c.fillRect(40,30,40,30);
  const jpeg=original.toBuffer('image/jpeg',95),tiff=Buffer.alloc(26);
  tiff.write('II');tiff.writeUInt16LE(42,2);tiff.writeUInt32LE(8,4);tiff.writeUInt16LE(1,8);
  tiff.writeUInt16LE(0x0112,10);tiff.writeUInt16LE(3,12);tiff.writeUInt32LE(1,14);tiff.writeUInt16LE(6,18);
  const payload=Buffer.concat([Buffer.from('Exif\0\0'),tiff]),marker=Buffer.from([0xff,0xe1,0,0]);marker.writeUInt16BE(payload.length+2,2);
  const rotated=Buffer.concat([jpeg.subarray(0,2),marker,payload,jpeg.subarray(2)]);
  const result=await visionImage(rotated,undefined,{preserve:true,region:{x:45,y:10,width:5,height:5}});
  assert.equal(result.originalWidth,60);assert.equal(result.originalHeight,80);
  assert.deepEqual(result.imageToSource,[1,0,45,0,1,10]);
  assert.equal(result.sourceSha256,sha(rotated));
  const output=createCanvas(5,5);output.getContext('2d').drawImage(await loadImage(Buffer.from(result.image.data,'base64')),0,0);
  const [red,green,blue]=output.getContext('2d').getImageData(2,2,1,1).data;
  assert.ok(red>220&&green<20&&blue<20,'orientation 6 rotates the original red top-left quadrant into the displayed top-right');
});

for(const region of [
  {x:-1,y:0,width:2,height:2},{x:0,y:-1,width:2,height:2},
  {x:0,y:0,width:0,height:2},{x:0,y:0,width:2,height:-1},
  {x:39,y:0,width:2,height:2},{x:0,y:29,width:2,height:2},
  {x:0.5,y:0,width:2,height:2},{x:0,y:0,width:2.5,height:2},
  {x:NaN,y:0,width:2,height:2},{x:0,y:0,width:Infinity,height:2},
  {x:0,y:0,width:Number.MAX_SAFE_INTEGER,height:2},{width:2,height:2},
])test(`invalid crop fails without silently clipping: ${JSON.stringify(region)}`,async()=>{
  await assert.rejects(visionImage(png,undefined,{preserve:true,region}),/裁剪区域/);
});

test('crop cancellation is observed before image work',async()=>{
  const controller=new AbortController();controller.abort();
  await assert.rejects(visionImage(png,controller.signal,{preserve:true,region:{x:0,y:0,width:1,height:1}}),{name:'AbortError'});
});
