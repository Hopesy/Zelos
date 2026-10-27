import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { createStorage, workspaceName } from '../../desktop/main/storage.cjs';
import { createNotifications } from '../../desktop/main/notifications.cjs';

test('storage reports real usage and changes only the destination of newly created spaces', async t => {
  const home = await mkdtemp(join(tmpdir(), 'zelos-storage-'));
  t.after(() => rm(home,{recursive:true,force:true}));
  let preferences = {}, choice;
  const service = createStorage({ home, userHome:home, read:() => preferences, write:v => preferences = v,
    dialog:{showOpenDialog:async () => choice}, win:() => ({}), shell:{openPath:async path => { assert.equal(path, home); return ''; }} });
  await writeFile(join(home,'sample'),Buffer.alloc(4096));
  const status = await service.status(); assert.equal(status.appBytes,4096); assert.ok(status.diskTotal > 4096); assert.ok(status.diskAvailable > 0); assert.equal(status.configurationDirectory,home);
  const original = await service.createWorkspace('Original'); await writeFile(join(original,'keep.txt'),'keep');
  await assert.rejects(service.createWorkspace('Original'), /同名/);
  for (const value of ['../escape','a/b','a\\b','CON','..','x.','']) assert.throws(() => workspaceName(value));
  const another = join(home,'Another'); await mkdir(another); choice={canceled:false,filePaths:[another]};
  assert.equal((await service.chooseDirectory()).workspaceDirectory,another);
  assert.equal(await service.createWorkspace('New'),join(another,'New'));
  assert.equal(await readFile(join(original,'keep.txt'),'utf8'),'keep');
  choice={canceled:true,filePaths:[]}; assert.equal((await service.chooseDirectory()).cancelled,true);
  assert.equal(service.defaultDirectory(),another); await service.open();
});

test('notifications stay in app while focused and use silent desktop alerts in background without crossing accounts', async () => {
  const ownerId=randomUUID(), notice={id:randomUUID(),title:'Report needs approval',kind:'permission',status:'waiting',task_id:randomUUID()};
  let focused=true, restored=0, messages=[], instances=[];
  let user={id:ownerId,settings:{clientNotifications:true}};
  class FakeNotification extends EventEmitter {
    static isSupported() { return true; }
    constructor(options) { super(); this.options=options; instances.push(this); }
    show() { this.shown=true; this.emit('show'); }
    close() { this.closed=true; this.emit('close'); }
  }
  const window={isDestroyed:()=>false,isFocused:()=>focused,isMinimized:()=>!focused,restore:()=>restored++,show:()=>{},focus:()=>{},webContents:{send:(...args)=>messages.push(args)}};
  const service=createNotifications({Notification:FakeNotification,win:()=>window,account:async()=>user});
  assert.equal((await service.show({ownerId,notice})).reason,'focused'); assert.equal(instances.length,0);
  assert.equal((await service.show({ownerId,notice:{...notice,kind:'result',status:'completed'}})).reason,'quiet');
  focused=false; assert.equal((await service.show({ownerId,notice})).shown,true); assert.equal(instances[0].options.silent,true);
  await service.show({ownerId,notice}); assert.equal(instances.length,1);
  instances[0].emit('click'); await new Promise(resolve=>setImmediate(resolve)); assert.equal(restored,1); assert.equal(messages[0][1].notice.task_id,notice.task_id);
  service.reset(); user={id:randomUUID(),settings:{clientNotifications:true}};
  instances[0].emit('click'); await new Promise(resolve=>setImmediate(resolve)); assert.equal(messages.length,1); assert.equal(instances[0].closed,true);
  assert.equal((await service.show({ownerId,notice})).shown,false);
  user={id:ownerId,settings:{clientNotifications:false}}; assert.equal((await service.show({ownerId,notice})).shown,false);
  await assert.rejects(service.show({ownerId,notice:{...notice,task_id:'../../other'}}));
});

test('native failure is honest, aggregated alerts are silent and resolved requests close without stealing focus', async () => {
  const ownerId=randomUUID(),notice={id:randomUUID(),kind:'question',title:'Which source?',status:'waiting'};
  let instances=[], mode='failed',focusCount=0;
  class Fake extends EventEmitter {
    static isSupported(){return true;}
    constructor(options){super();this.options=options;instances.push(this);}
    show(){this.emit(mode);}
    close(){this.closed=true;this.emit('close');}
  }
  const service=createNotifications({Notification:Fake,account:async()=>({id:ownerId}),win:()=>({isDestroyed:()=>false,isFocused:()=>false,isMinimized:()=>false,show(){focusCount++;},focus(){focusCount++;},webContents:{send(){}}})});
  assert.deepEqual(await service.show({ownerId,notice}),{shown:false,reason:'failed'});
  assert.equal(focusCount,0);
  mode='show';const ids=[notice.id,randomUUID()];
  assert.equal((await service.show({ownerId,notice,ids})).shown,true);
  assert.match(instances[1].options.title,/2 项/);assert.equal(instances[1].options.silent,true);
  await service.sync({ownerId,ids:[notice.id]});assert.equal(instances[1].closed,true);
  instances[1].emit('click');await new Promise(resolve=>setImmediate(resolve));assert.equal(focusCount,0);
  assert.equal((await service.show({ownerId,notice:{...notice,resolved_at:'now'}})).reason,'quiet');
  service.reset();
});

test('logout during an asynchronous native click cannot focus or reopen the old account',async()=>{
  const ownerId=randomUUID(),notice={id:randomUUID(),title:'Permission',kind:'permission'};
  let instance,focusCount=0,resolveAccount;
  let account=async()=>({id:ownerId});
  class Fake extends EventEmitter {static isSupported(){return true;}constructor(){super();instance=this;}show(){this.emit('show');}close(){this.emit('close');}}
  const service=createNotifications({Notification:Fake,account:()=>account(),win:()=>({isDestroyed:()=>false,isFocused:()=>false,isMinimized:()=>false,show(){focusCount++;},focus(){focusCount++;},webContents:{send(){focusCount++;}}})});
  await service.show({ownerId,notice});account=()=>new Promise(resolve=>{resolveAccount=resolve;});
  instance.emit('click');service.reset();resolveAccount({id:ownerId});await new Promise(resolve=>setImmediate(resolve));assert.equal(focusCount,0);
});
