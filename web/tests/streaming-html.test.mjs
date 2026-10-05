import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import MarkdownIt from 'markdown-it';
import {patchSanitizedHtml} from '../src/lib/stable-html.ts';
const {parseHTML}=createRequire(new URL('../../server/package.json',import.meta.url))('linkedom');
const host=()=>parseHTML('<html><body><section></section></body></html>').document.querySelector('section');
test('streamed reasoning updates text in place through hundreds of deltas',()=>{
  const root=host(),markdown=new MarkdownIt({html:false});
  const render=text=>patchSanitizedHtml(root,markdown.render(text));
  render('A completed paragraph.\n\nConsidering **constraints** and ');
  const completed=root.firstElementChild,paragraph=root.lastElementChild,strong=paragraph.querySelector('strong'),text=paragraph.lastChild;
  for(let n=1;n<=180;n++) {
    render('A completed paragraph.\n\nConsidering **constraints** and '+'next '.repeat(n));
    assert.equal(root.firstElementChild,completed);assert.equal(root.lastElementChild,paragraph);
    assert.equal(paragraph.querySelector('strong'),strong);assert.equal(paragraph.lastChild,text);
  }
  assert.match(text.data,/next next/);
});
test('growing nested lists retain expanded reasoning, code scrolling and copy state',()=>{
  const root=host();
  const html=text=>`<details open><summary>Reasoning</summary><ul><li>Completed</li><li><p>${text}</p><div class="code-block"><button type="button" data-nested-code aria-label="复制代码">复制代码</button><pre><code>const value = ${text.length};</code></pre></div></li></ul></details>`;
  patchSanitizedHtml(root,html('First'));
  const details=root.firstElementChild,item=root.querySelector('li'),pre=root.querySelector('pre'),button=root.querySelector('button');
  pre.scrollTop=120;pre.scrollLeft=60;button.textContent='已复制';button.setAttribute('aria-label','已复制');
  patchSanitizedHtml(root,html('First and next'));
  assert.equal(root.firstElementChild,details);assert.equal(details.hasAttribute('open'),true);
  assert.equal(root.querySelector('li'),item);assert.equal(root.querySelector('pre'),pre);
  assert.equal(pre.scrollTop,120);assert.equal(pre.scrollLeft,60);
  assert.equal(root.querySelector('button'),button);assert.equal(button.textContent,'已复制');
  assert.equal(button.getAttribute('aria-label'),'已复制');assert.equal(pre.textContent,'const value = 14;');
});
test('final corrections remove stale content and attributes, and escaped HTML stays inert',()=>{
  const root=host(),markdown=new MarkdownIt({html:false});
  patchSanitizedHtml(root,'<p class="old"><a href="https://example.com">Old</a></p><p>Stale</p>');
  const paragraph=root.firstElementChild;
  patchSanitizedHtml(root,'<p>Corrected</p>');
  assert.equal(root.firstElementChild,paragraph);assert.equal(root.innerHTML,'<p>Corrected</p>');
  patchSanitizedHtml(root,markdown.render('<img src=x onerror=alert(1)>\n<script>alert(1)</script>'));
  assert.equal(root.querySelector('img,script'),null);assert.match(root.textContent,/<script>/);
  patchSanitizedHtml(root,'');assert.equal(root.childNodes.length,0);
});
