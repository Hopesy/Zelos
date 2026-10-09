import test from 'node:test';
import assert from 'node:assert/strict';
import {messageFrames} from '../src/lib/message-frames.ts';
import {extensionDisplay} from '../src/lib/extension-presentation.ts';
import {extensionWidgets} from '../src/lib/extension-events.ts';
import {pluginShortcut} from '../src/lib/plugin-shortcut.ts';

test('presentation does not corrupt source deltas and stale rendering cannot replace later content',()=>{
 const events=[{type:'message_frame',data:{id:'m',runId:'r',version:1,blocks:[{index:0,type:'text',text:'A'}]}},{type:'message_presentation',data:{id:'m',runId:'r',version:1,blocks:[{index:0,type:'text',text:'styled A'}]}}];
 assert.equal(messageFrames(events).get('m').blocks[0].text,'styled A');
 events.push({type:'message_patch',data:{id:'m',runId:'r',baseVersion:1,version:2,blocks:[{index:0,type:'text',append:'B'}]}});
 assert.equal(messageFrames(events).get('m').blocks[0].text,'AB');
 events.push({type:'message_presentation',data:{id:'m',runId:'r',version:1,blocks:[{index:0,type:'text',text:'obsolete'}]}});assert.equal(messageFrames(events).get('m').blocks[0].text,'AB');
});
test('declarative UI resets and widgets update without duplicate rows',()=>{
 const event=(type,key,value,runId='r')=>({type,data:{key,value,runId}});
 const events=[event('extension_ui','title','Wrong','old'),event('extension_ui','toolsExpanded',true),event('extension_ui','workingMessage','Hello'),event('extension_ui','workingMessage',null)];
 assert.deepEqual(extensionDisplay(events,'r'),{title:'Wrong',toolsExpanded:true});
 events.push({type:'extension_reset',data:{}});assert.deepEqual(extensionDisplay(events,'r'),{});
 events.push({type:'extension_widget',data:{key:'w',content:['first'],placement:'belowEditor',runId:'r'}},{type:'extension_widget',data:{key:'w',content:['second'],placement:'aboveEditor',runId:'r'}});
 assert.deepEqual(extensionWidgets(events,'r'),[{key:'w',content:['second'],placement:'aboveEditor'}]);
 events.push({type:'extension_widget',data:{key:'w',runId:'r'}});assert.deepEqual(extensionWidgets(events,'r'),[]);
});
test('plugin shortcuts preserve clipboard, Chinese composition and key repeat',()=>{
 const commands=[{name:'action',shortcut:'ctrl+shift+j'},{name:'copy',shortcut:'ctrl+c'}],event={key:'J',ctrlKey:true,shiftKey:true,altKey:false,metaKey:false,isComposing:false};
 assert.equal(pluginShortcut(event,commands),'action');assert.equal(pluginShortcut({...event,isComposing:true},commands),undefined);assert.equal(pluginShortcut({...event,repeat:true},commands),undefined);assert.equal(pluginShortcut({...event,key:'c',shiftKey:false},commands),undefined);
});
