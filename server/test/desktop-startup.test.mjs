import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { resolve, join } from 'node:path';
import { loginItemOptions, launch } from '../../desktop/login-startup.cjs';
import { createGeneralPreferences } from '../../desktop/general-preferences.cjs';

test('source desktop login item includes its bootstrap and Node, reads the exact registration, and can be disabled', {skip:process.platform!=='win32'}, async()=>{
  const root=resolve('source with spaces'), node=join(root,'Node Runtime','node.exe'), executable=join(root,'electron.exe');
  const loginItem=loginItemOptions({packaged:false,executable,node,root});
  assert.equal(loginItem.path,executable);
  assert.deepEqual(loginItem.args,['"'+join(root,'desktop','login-startup.cjs')+'"','"'+node+'"']);
  let current={openAtLogin:false}, saved;
  const service=createGeneralPreferences({
    app:{isPackaged:false,setLoginItemSettings(value){assert.equal(value.name,'com.zelos.desktop');assert.deepEqual(value.args,loginItem.args);saved=value;current={openAtLogin:value.openAtLogin,launchItems:[{name:value.name,enabled:value.enabled}]};},getLoginItemSettings(value){assert.deepEqual(value,{path:executable,args:loginItem.args});return current;}},
    loginItem,session:{setProxy:async()=>{},closeAllConnections:async()=>{}},powerSaveBlocker:{start:()=>1,stop:()=>{}},read:()=>({}),write:()=>{},
  });
  assert.equal(service.status().supportsAutoStart,true);
  await service.save({autoStart:true}); assert.equal(service.status().autoStart,true); assert.equal(saved.enabled,true);
  current.launchItems[0].enabled=false; assert.equal(service.status().autoStart,false);
  await service.save({autoStart:true}); assert.equal(service.status().autoStart,true);
  await service.save({autoStart:false}); assert.equal(service.status().autoStart,false);
  assert.deepEqual(loginItemOptions({packaged:true,executable,root}),{path:executable,name:'com.zelos.desktop',args:[]});
});

test('login bootstrap starts the full launcher without a console and forwards spawn failure', async()=>{
  const root=resolve('source with spaces'), node=join(root,'Node Runtime','node.exe');
  let released=false;
  await launch({node,root,env:{PATH:'test-path',ELECTRON_RUN_AS_NODE:'1',ZELOS_DEV_NODE:'stale-node',ZELOS_SERVER_URL:'stale-url'},spawn(exe,args,options){
    assert.equal(exe,node);assert.deepEqual(args,[join(root,'scripts','launch.mjs'),'--desktop']);
    assert.equal(options.cwd,root);assert.equal(options.windowsHide,true);assert.equal(options.detached,true);assert.equal(options.stdio,'ignore');
    assert.deepEqual(options.env,{PATH:'test-path'});
    const child=new EventEmitter();child.unref=()=>released=true;queueMicrotask(()=>child.emit('spawn'));return child;
  }});
  assert.equal(released,true);
  await assert.rejects(launch({node,root,env:{},spawn(){const child=new EventEmitter();queueMicrotask(()=>child.emit('error',Error('missing runtime')));return child;}}),/missing runtime/);
});
