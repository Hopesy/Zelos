import { Window } from 'happy-dom';
import { registerHooks, stripTypeScriptTypes } from 'node:module';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { parse, compileScript, registerTS } from '@vue/compiler-sfc';
import ts from 'typescript';
registerTS(()=>ts);

// Component regression tests run in Node, without controlling the user's desktop
// or invoking a model/server. Unrelated panels are deliberately stubbed.
const dom = new Window({ url: 'http://localhost/' });
for (const name of ['window','document','Document','ShadowRoot','navigator','history','location','HTMLElement','HTMLTextAreaElement','HTMLInputElement','HTMLButtonElement','Element','SVGElement','Node','Event','KeyboardEvent','CompositionEvent','MouseEvent','localStorage','sessionStorage','MutationObserver']) {
  Object.defineProperty(globalThis, name, { configurable: true, value: name === 'window' ? dom : dom[name] });
}
globalThis.requestAnimationFrame = dom.requestAnimationFrame.bind(dom);
globalThis.cancelAnimationFrame = dom.cancelAnimationFrame.bind(dom);
const src = fileURLToPath(new URL('../../src/', import.meta.url));
const real = new Set(['Composer.vue','TemplateDraftInput.vue','Textarea.vue','ConversationMessage.vue','ReplyContent.vue','ToolGroup.vue','ToolExecutionRow.vue','AgentSubtasks.vue','ArtifactPanel.vue']);
registerHooks({
  resolve(specifier, context, next) {
    if (specifier.startsWith('@/')) specifier = pathToFileURL(resolve(src, specifier.slice(2))).href;
    if ((specifier.startsWith('.') || specifier.startsWith('file:')) && context.parentURL?.startsWith('file:')) {
      const url = new URL(specifier, context.parentURL), path = fileURLToPath(url);
      if (!/\.(mjs|cjs|js|ts|vue|json)$/.test(path)) {
        for (const suffix of ['.ts','/index.ts']) if (existsSync(path + suffix)) return { shortCircuit: true, url: pathToFileURL(path + suffix).href };
      }
    }
    return next(specifier, context);
  },
  load(url, context, next) {
    if (!url.endsWith('.vue')) return next(url, context);
    const path = fileURLToPath(url), name = path.split(/[\\/]/).at(-1);
    if (!real.has(name)) return { format: 'module', shortCircuit: true, source: `import {h} from 'vue'; export default {inheritAttrs:false,props:['text','question'],setup(p,{slots,expose,emit}){expose({shortcut:()=>null,handleKey:()=>false,isExtension:()=>false});return()=>h('div',{'data-stub':${JSON.stringify(name)}},[p.text||'',p.question?h('button',{'aria-label':'测试答复',onClick:()=>emit('answered')},p.question.title):null,slots.default?.()]);}}` };
    const { descriptor } = parse(readFileSync(path, 'utf8'), { filename: path });
    const result = compileScript(descriptor, { id: path, inlineTemplate: true, fs:{fileExists:existsSync,readFile:path=>readFileSync(path,'utf8')} });
    return { format: 'module', shortCircuit: true, source: stripTypeScriptTypes(result.content, { mode: 'transform' }) };
  },
});
export { dom, real };
