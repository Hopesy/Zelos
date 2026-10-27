export function previewCss(css: string, prefix: string) {
  return css.replace(/(url\(\s*["']?)\/(?!\/)/gi, '$1' + prefix)
    .replace(/(@import\s+["'])\/(?!\/)/gi, '$1' + prefix);
}
export function previewScript(script: string, prefix: string) {
  return script.replace(/((?:\bfrom\s*|\bimport\s*\(?\s*|\bnew\s+URL\(\s*)["'])\/(?!\/)/g, '$1' + prefix);
}
export function rewritePreviewHtml(html: string, prefix: string) {
  return html.replace(/<(?:script|img|link|source|a|video|audio|input|image)\b[^>]*>/gi, tag => tag
    .replace(/(\b(?:src|href|poster)\s*=\s*["'])\/(?!\/)/gi, '$1' + prefix)
    .replace(/(\bsrcset\s*=\s*)(["'])(.*?)\2/gi, (_all, attr, quote, value) => attr + quote + value.replace(/(^|,\s*)\/(?!\/)/g, '$1' + prefix) + quote)
    .replace(/(<script\b)(?![^>]*crossorigin)/gi, '$1 crossorigin="anonymous"'))
    .replace(/(<style\b[^>]*>)([\s\S]*?)(<\/style>)/gi, (_all, open, css, close) => open + previewCss(css, prefix) + close)
    .replace(/(\bstyle\s*=\s*)(["'])(.*?)\2/gi, (_all, attr, quote, css) => attr + quote + previewCss(css, prefix) + quote)
    .replace(/(<script\b[^>]*>)([\s\S]*?)(<\/script>)/gi, (_all, open, js, close) => open + previewScript(js, prefix) + close);
}
/** Messages are bound to the iframe Window by the parent, never account APIs. */
export function previewBridge() {
  return `<script>(()=>{
const controls=()=>[...document.querySelectorAll('input:not([type=password]):not([type=file]),textarea,select')];
addEventListener('message',e=>{
 if(e.source!==parent||!e.data||!e.data.nonce)return;
 if(e.data.type==='zelos-preview-capture'){
  const active=document.activeElement;const state={x:scrollX,y:scrollY,hash:location.hash,search:location.search,path:location.pathname,active:controls().indexOf(active),selection:[active?.selectionStart,active?.selectionEnd],fields:controls().map((el,index)=>({index,id:el.id,name:el.name,value:el.value,checked:el.checked})),scrolls:[...document.querySelectorAll('*')].map((el,index)=>({index,x:el.scrollLeft,y:el.scrollTop})).filter(v=>v.x||v.y)};
  parent.postMessage({type:'zelos-preview-state',nonce:e.data.nonce,state},'*');
 }
 if(e.data.type==='zelos-preview-restore'&&e.data.state){
  const state=e.data.state,fields=controls();
  for(const field of state.fields||[]){const el=field.id?fields.find(v=>v.id===field.id):fields[field.index];if(el&&el.name===field.name){el.value=field.value;if(typeof field.checked==='boolean')el.checked=field.checked;el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));}}
  requestAnimationFrame(()=>requestAnimationFrame(()=>{const all=document.querySelectorAll('*');for(const s of state.scrolls||[]){const el=all[s.index];if(el){el.scrollLeft=s.x;el.scrollTop=s.y;}}const active=fields[state.active];if(active){active.focus({preventScroll:true});try{active.setSelectionRange(...state.selection);}catch{}}scrollTo(state.x||0,state.y||0);}));
 }
});
addEventListener('error',()=>parent.postMessage({type:'zelos-preview-warning'},'*'),true);
addEventListener('load',()=>parent.postMessage({type:'zelos-preview-ready'},'*'));
})();</script>`;
}
