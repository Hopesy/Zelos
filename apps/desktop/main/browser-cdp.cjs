const { randomUUID } = require('node:crypto');

// Electron owns transport and page lifetime. These operations only adapt CDP
// to the host's observation contract; Pi owns tool invocation and retry policy.
class BrowserCdp {
  constructor(contents, changed, timeout = 30000) {
    this.contents = contents; this.changed = changed; this.timeout = timeout;
    this.nodes = new Map(); this.console = []; this.observation = undefined;
    this.listener = (_event, method, params) => {
      if (method === 'Runtime.consoleAPICalled') {
        this.console.push({ type: params.type, text: (params.args || []).map(x => String(x.value ?? x.description ?? x.type)).join(' ').slice(0, 2000) });
        this.console = this.console.slice(-100);
      }
      if (method === 'Page.frameNavigated' || method === 'DOM.documentUpdated') this.invalidate();
    };
    contents.debugger.on('message', this.listener);
  }
  invalidate() { this.observation = undefined; this.nodes.clear(); this.changed?.(); }
  async attach(signal) {
    if (this.contents.isDestroyed()) throw Error('浏览器页面已关闭');
    if (this.contents.debugger.isAttached()) return;
    this.contents.debugger.attach('1.3');
    for (const method of ['Page.enable', 'DOM.enable', 'Runtime.enable', 'Accessibility.enable']) await this.send(method, {}, signal);
    await this.send('Emulation.setFocusEmulationEnabled', { enabled: true }, signal);
  }
  async send(method, params = {}, signal) {
    signal?.throwIfAborted();
    return new Promise((resolve, reject) => {
      let done = false;
      const finish = (error, value) => { if (done) return; done = true; clearTimeout(timer); signal?.removeEventListener('abort', abort); error ? reject(error) : resolve(value); };
      const abort = () => { this.invalidate(); try { this.contents.debugger.detach(); } catch {} finish(Object.assign(Error('浏览器操作已中断，请重新观察并核对结果'), { code: 'EXECUTION_UNCERTAIN' })); };
      const timer = setTimeout(abort, this.timeout);
      signal?.addEventListener('abort', abort, { once: true });
      Promise.resolve().then(() => this.contents.debugger.sendCommand(method, params)).then(value => finish(null, value), error => {
        if(method.startsWith('Input.')||method==='DOM.setFileInputFiles')error.code='EXECUTION_UNCERTAIN';finish(error);
      });
    });
  }
  async evaluate(expression, signal) {
    await this.attach(signal);
    const result = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, signal);
    if (result.exceptionDetails) throw Error(String(result.exceptionDetails.exception?.description || result.exceptionDetails.text).slice(0, 2000));
    return result.result?.value;
  }
  async revision(signal) {
    return this.evaluate(`(() => { const k = '__zelosBrowserObservation'; if (!window[k]) { const s = { revision: 0 }; new MutationObserver(() => s.revision++).observe(document, {subtree:true,childList:true,attributes:true,characterData:true}); window[k] = s; } return window[k].revision; })()`, signal);
  }
  async observe(signal) {
    await this.attach(signal);
    const before = await this.revision(signal);
    const { nodes = [] } = await this.send('Accessibility.getFullAXTree', {}, signal);
    this.nodes.clear();
    const lines = []; let size = 0, truncated = false;
    for (const node of nodes) {
      if (node.ignored || !node.backendDOMNodeId) continue;
      const role = node.role?.value || 'generic', name = String(node.name?.value || '').slice(0, 1000);
      if (role === 'generic' && !name) continue;
      const uid = `e${this.nodes.size + 1}`, line = `${uid} ${role} ${JSON.stringify(name)}`;
      if (size + line.length > 24000 || lines.length >= 500) { truncated = true; break; }
      this.nodes.set(uid, node.backendDOMNodeId); lines.push(line); size += line.length + 1;
    }
    const after = await this.revision(signal);
    this.observation = before === after ? randomUUID() : undefined; this.domRevision = after;
    return { observation: this.observation ?? null, retryObservation: before !== after, tree: lines.join('\n'), truncated, characters: size, source: 'chromium-accessibility' };
  }
  async assertObservation(value, signal) {
    if (!value || value !== this.observation || await this.revision(signal) !== this.domRevision) { this.invalidate(); throw Error('页面状态已变化，请重新 observe 后操作'); }
  }
  async object(target, signal) {
    const id = this.nodes.get(target);
    if (!id) throw Error('页面元素已失效，请重新 observe');
    const { object } = await this.send('DOM.resolveNode', { backendNodeId: id }, signal);
    return object.objectId;
  }
  async interact(args, signal) {
    await this.assertObservation(args.observation, signal);
    try {
    if (args.action === 'click' || args.action === 'fill' || args.action === 'upload') {
      const objectId = await this.object(args.target, signal);
      try {
        if (args.action === 'upload') await this.send('DOM.setFileInputFiles', { objectId, files: [args.uploadPath] }, signal);
        else if (args.action === 'fill') {
          const result = await this.send('Runtime.callFunctionOn', { objectId, functionDeclaration: `function(value) { if (this.type === 'password') throw Error('请由用户接管填写密码'); this.focus(); const p = this instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype; if (this.isContentEditable) this.textContent = value; else { const setter = Object.getOwnPropertyDescriptor(p, 'value')?.set; if (!setter) throw Error('请选择可输入元素'); setter.call(this, value); } this.dispatchEvent(new Event('input', { bubbles: true })); this.dispatchEvent(new Event('change', { bubbles: true })); }`, arguments: [{ value: args.text }], returnByValue: true }, signal);
          if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
        } else {
          const point = await this.send('Runtime.callFunctionOn', { objectId, functionDeclaration: `async function() { this.scrollIntoView({block:'center',inline:'center'}); await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))); const r=this.getBoundingClientRect(); if (!r.width || !r.height) throw Error('元素暂不可见'); const x=r.x+r.width/2,y=r.y+r.height/2; const e=document.elementFromPoint(x,y); if (e!==this && !this.contains(e)) throw Error('元素被其他内容遮挡，请重新观察'); return {x,y}; }`, awaitPromise: true, returnByValue: true }, signal);
          if (point.exceptionDetails) throw Error(point.exceptionDetails.exception?.description || point.exceptionDetails.text);
          const { x, y } = point.result.value;
          await this.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 }, signal);
          await this.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 }, signal);
        }
      } finally { await this.send('Runtime.releaseObject', { objectId }, signal).catch(() => {}); }
    } else if (args.action === 'key') {
      const codes = { Enter: 13, Tab: 9, Escape: 27, Backspace: 8, ArrowDown: 40, ArrowUp: 38 };
      await this.send('Input.dispatchKeyEvent', { type: 'keyDown', key: args.key, windowsVirtualKeyCode: codes[args.key] }, signal);
      await this.send('Input.dispatchKeyEvent', { type: 'keyUp', key: args.key, windowsVirtualKeyCode: codes[args.key] }, signal);
    } else if (args.action === 'scroll') {
      await this.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 100, y: 100, deltaY: args.delta, deltaX: 0 }, signal);
    }
    return { acted: true };
    } finally { this.invalidate(); }
  }
  async screenshot(signal) {
    signal?.throwIfAborted();
    // capturePage owns Electron's capturer count, including a view moved back
    // to a hidden window. CDP capture alone can wait indefinitely on Windows.
    let timer,abort;
    try{
      const image=await Promise.race([this.contents.capturePage(undefined,{stayHidden:true,stayAwake:true}),new Promise((_,reject)=>{
        abort=()=>reject(Error('网页截图已取消或超时'));timer=setTimeout(abort,this.timeout);signal?.addEventListener('abort',abort,{once:true});
      })]);
      signal?.throwIfAborted();if(image.isEmpty())throw Error('网页截图为空，请重新观察页面');
      return {image:image.toJPEG(70).toString('base64'),mimeType:'image/jpeg'};
    }finally{clearTimeout(timer);signal?.removeEventListener('abort',abort);}
  }
  dispose() {
    this.contents.debugger.off('message', this.listener);
    try { if (this.contents.debugger.isAttached()) this.contents.debugger.detach(); } catch {}
    this.invalidate();
  }
}
module.exports = { BrowserCdp };
