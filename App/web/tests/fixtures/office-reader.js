import {createApp,h,ref} from 'vue';
import {createPinia} from 'pinia';
import OfficePreview from '../../src/components/OfficePreview.vue';
import Icon from '../../src/components/Icon.vue';
import {Button} from '../../src/components/ui/button';
import '../../src/style.css';import '../../src/theme.css';import '../../src/visual-system.css';
const files=await(await fetch('/__reader-fixtures')).json();
const active=ref('docx');window.audit={files,select:value=>active.value=value};
const app=createApp({render:()=>h('main',{style:'height:100dvh;display:flex;flex-direction:column;background:var(--wb-canvas)'},[
  h('nav',{style:'display:flex;gap:16px;padding:10px 16px;border-bottom:1px solid var(--wb-line);font-size:13px'},Object.keys(files).map(kind=>h('button',{'data-file':kind,onClick:()=>active.value=kind},files[kind].name))),
  h('div',{style:'flex:1;min-height:0'},[h(OfficePreview,{base:'/files/'+files[active.value].id,name:files[active.value].name})])
])});app.use(createPinia()).component('Icon',Icon).component('Button',Button).mount('#app');
