import {createApp,h,ref,nextTick} from 'vue';
import CapabilityResources from '../src/components/plugins/CapabilityResources.vue';
import '../src/style.css';import '../src/theme.css';
const listeners=new Set(),state={active:false,items:[],progress:undefined};let pending;
function emit(value){state.progress=value;for(const listener of listeners)listener(value);}
function complete(){state.active=false;state.items=[{name:'digitize-drawing',sha256:'fixture',platform:'win32',arch:'x64',bytes:216038241,ready:true}];emit(undefined);pending?.resolve({ready:true});pending=undefined;}
function cancel(){state.active=false;emit(undefined);pending?.resolve({cancelled:true});pending=undefined;return Promise.resolve({cancelled:true});}
function fail(){state.active=false;emit(undefined);pending?.reject(Error('资源校验失败，请重新导入。'));pending=undefined;}
window.zelosDesktop={capabilities:{
 status:async()=>structuredClone(state),
 import:()=>{state.active=true;emit({phase:'extracting'});return new Promise((resolve,reject)=>pending={resolve,reject});},
 cancel,onChanged:listener=>{listeners.add(listener);return()=>listeners.delete(listener);},
}};
createApp({setup(){const visible=ref(true);return()=>h('main',{style:'max-width:720px;margin:48px auto;padding:24px;background:var(--wb-surface);color:var(--wb-text)'},[
 h('h1','按需运行环境界面验收'),h('p','实际 Vue 组件与隔离 IPC 夹具，验证导入期间切换页面后的状态。'),
 h('div',{style:'display:flex;gap:16px;margin:20px 0'},[
 h('button',{id:'remount',onClick:async()=>{visible.value=false;await nextTick();visible.value=true;}},'模拟切换页面'),
 h('button',{id:'complete',onClick:complete},'完成资源导入'),h('button',{id:'fail',onClick:fail},'模拟校验失败')]),
 visible.value?h(CapabilityResources):null]);}}).mount('#app');
