const { randomUUID } = require('node:crypto');

// Electron owns transport and page lifetime. These operations only adapt CDP
// to the host's observation contract; Pi owns tool invocation and retry policy.
class BrowserCdp {
  constructor(contents, changed, timeout = 30000) {
    this.contents = contents; this.changed = changed; this.timeout = timeout;
    this.nodes = new Map(); this.console = []; this.observation = undefined;
    this.sessions = new Map();
    this.listener = (_event, method, params, parentSessionId) => {
      if(method==='Target.attachedToTarget'&&params.targetInfo?.type==='iframe'){
        const target={parentSessionId:parentSessionId||'',frameId:params.targetInfo.targetId};
        this.sessions.set(params.sessionId,target);this.invalidate();
        target.ready=this.enableSession(params.sessionId).catch(error=>{target.error=String(error.message);});
      }
      if(method==='Target.detachedFromTarget'){this.sessions.delete(params.sessionId);this.invalidate();}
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
    this.sessions.clear();
    this.contents.debugger.attach('1.3');
    await this.enableSession('',signal);
    await this.send('Emulation.setFocusEmulationEnabled', { enabled: true }, signal);
  }
  async enableSession(sessionId,signal){
    for(const method of ['Page.enable','DOM.enable','Runtime.enable','Accessibility.enable'])await this.send(method,{},signal,sessionId);
    await this.send('Target.setAutoAttach',{autoAttach:true,waitForDebuggerOnStart:false,flatten:true,filter:[{type:'iframe',exclude:false},{exclude:true}]},signal,sessionId);
  }
  async send(method, params = {}, signal, sessionId) {
    signal?.throwIfAborted();
    return new Promise((resolve, reject) => {
      let done = false;
      const finish = (error, value) => { if (done) return; done = true; clearTimeout(timer); signal?.removeEventListener('abort', abort); error ? reject(error) : resolve(value); };
      const abort = () => { this.invalidate(); try { this.contents.debugger.detach(); } catch {} finish(Object.assign(Error('浏览器操作已中断，请重新观察并核对结果'), { code: 'EXECUTION_UNCERTAIN' })); };
      const timer = setTimeout(abort, this.timeout);
      signal?.addEventListener('abort', abort, { once: true });
      Promise.resolve().then(() => this.contents.debugger.sendCommand(method, params, sessionId || undefined)).then(value => finish(null, value), error => {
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
    // Each document has its own mutation scope. Isolated worlds also keep the
    // observer separate from application globals; open shadow roots are watched.
    for(let depth=0;depth<8;depth++){const targets=[...this.sessions.values()];await Promise.all(targets.map(target=>target.ready));if(targets.length===this.sessions.size)break;}
    const frames=[],unavailableFrames=[],seen=new Set();
    const visit=async (tree,sessionId)=>{
      const frameId=tree.frame.id;
      if(seen.has(frameId))return;
      if(frames.length+unavailableFrames.length>=32){if(!unavailableFrames.some(item=>item.error==='frame limit'))unavailableFrames.push({frameId,error:'frame limit'});return;}
      try{
        const {executionContextId}=await this.send('Page.createIsolatedWorld',{frameId,worldName:'zelos-observation'},signal,sessionId);
        const result=await this.send('Runtime.evaluate',{contextId:executionContextId,returnByValue:true,expression:`(() => {
          const k='__zelosBrowserObservation';
          const state=globalThis[k] ||= {revision:0,roots:new WeakSet()};
          function watch(root) {
            if(!state.roots.has(root)) { state.roots.add(root);state.revision++;
              new MutationObserver(()=>state.revision++).observe(root,{subtree:true,childList:true,attributes:true,characterData:true}); }
            for(const element of root.querySelectorAll('*'))if(element.shadowRoot)watch(element.shadowRoot);
          }
          watch(document);return state.revision;
        })()`},signal,sessionId);
        if(result.exceptionDetails)throw Error(result.exceptionDetails.text);
        seen.add(frameId);
        frames.push({frameId,sessionId,context:executionContextId,revision:result.result.value});
      }catch(error){signal?.throwIfAborted();unavailableFrames.push({frameId,error:String(error.message).slice(0,160)});}
      for(const child of tree.childFrames||[])await visit(child,sessionId);
    };
    for(const sessionId of ['',...this.sessions.keys()]){
      const target=this.sessions.get(sessionId);
      if(target?.error){unavailableFrames.push({frameId:target.frameId,error:target.error.slice(0,160)});continue;}
      const {frameTree}=await this.send('Page.getFrameTree',{},signal,sessionId);
      if(target)target.frameId=frameTree.frame.id;
      await visit(frameTree,sessionId);
    }
    const unavailable=unavailableFrames.filter(frame=>!seen.has(frame.frameId));
    return {key:JSON.stringify({frames,unavailableFrames:unavailable}),frames,unavailableFrames:unavailable};
  }
  async observe(signal) {
    await this.attach(signal);
    const before = await this.revision(signal);
    const nodes=[];
    for(const frame of before.frames){const tree=await this.send('Accessibility.getFullAXTree',{frameId:frame.frameId},signal,frame.sessionId);nodes.push(...(tree.nodes||[]).map(node=>({...node,sessionId:frame.sessionId,frameId:frame.frameId})));}
    this.nodes.clear();
    const lines = [],seen=new Set(); let size = 0, truncated = before.unavailableFrames.length>0;
    for (const node of nodes) {
      if (node.ignored || !node.backendDOMNodeId) continue;
      const identity=`${node.sessionId}:${node.backendDOMNodeId}`;if(seen.has(identity))continue;seen.add(identity);
      const role = node.role?.value || 'generic', name = String(node.name?.value || '').slice(0, 1000);
      if (role === 'generic' && !name) continue;
      const uid = `e${this.nodes.size + 1}`, line = `${uid} ${role} ${JSON.stringify(name)}`;
      if (size + line.length > 24000 || lines.length >= 500) { truncated = true; break; }
      this.nodes.set(uid, {id:node.backendDOMNodeId,sessionId:node.sessionId,frameId:node.frameId}); lines.push(line); size += line.length + 1;
    }
    const after = await this.revision(signal);
    this.observation = before.key === after.key ? randomUUID() : undefined; this.domRevision = after.key;
    return { observation: this.observation ?? null, retryObservation: before.key !== after.key, tree: lines.join('\n'), truncated, characters: size, source: 'chromium-accessibility',frameCount:after.frames.length,unavailableFrames:after.unavailableFrames };
  }
  async assertObservation(value, signal) {
    if (!value || value !== this.observation || (await this.revision(signal)).key !== this.domRevision) { this.invalidate(); throw Error('页面状态已变化，请重新 observe 后操作'); }
  }
  async object(target, signal) {
    const node = this.nodes.get(target);
    if (!node) throw Error('页面元素已失效，请重新 observe');
    const { object } = await this.send('DOM.resolveNode', { backendNodeId: node.id }, signal,node.sessionId);
    return {...node,objectId:object.objectId};
  }
  async clickPoint(node,signal){
    const {quads}=await this.send('DOM.getContentQuads',{objectId:node.objectId},signal,node.sessionId);
    if(!quads?.length)throw Error('元素暂不可见，请重新观察');
    const quad=quads[0];let x=(quad[0]+quad[2]+quad[4]+quad[6])/4,y=(quad[1]+quad[3]+quad[5]+quad[7])/4;
    let sessionId=node.sessionId,expectedFrame=node.frameId,expectedOwner;
    for(;;){
      const hit=await this.send('DOM.getNodeForLocation',{x:Math.round(x),y:Math.round(y),includeUserAgentShadowDOM:true},signal,sessionId);
      if(hit.frameId!==expectedFrame&&hit.backendNodeId!==expectedOwner)throw Error('元素被上层页面遮挡，请重新观察');
      if(!sessionId)break;
      const target=this.sessions.get(sessionId);if(!target)throw Error('页面框架已变化，请重新观察');
      const owner=await this.send('DOM.getFrameOwner',{frameId:target.frameId},signal,target.parentSessionId);
      const {model}=await this.send('DOM.getBoxModel',{backendNodeId:owner.backendNodeId},signal,target.parentSessionId);
      const viewport=await this.send('Runtime.evaluate',{expression:'({width:innerWidth,height:innerHeight})',returnByValue:true},signal,sessionId);
      const {width,height}=viewport.result.value,q=model.content,ux=x/width,uy=y/height;
      x=q[0]+ux*(q[2]-q[0])+uy*(q[6]-q[0]);y=q[1]+ux*(q[3]-q[1])+uy*(q[7]-q[1]);
      sessionId=target.parentSessionId;expectedFrame=target.frameId;expectedOwner=owner.backendNodeId;
    }
    return {x,y};
  }
  async interact(args, signal) {
    await this.assertObservation(args.observation, signal);
    try {
    if (args.action === 'click' || args.action === 'fill' || args.action === 'upload') {
      const node=await this.object(args.target,signal),{objectId,sessionId}=node;
      try {
        if (args.action === 'upload') await this.send('DOM.setFileInputFiles', { objectId, files: [args.uploadPath] }, signal,sessionId);
        else if (args.action === 'fill') {
          const result = await this.send('Runtime.callFunctionOn', { objectId, functionDeclaration: `function(value) { if (this.type === 'password') throw Error('请由用户接管填写密码'); this.focus(); const p = this instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype; if (this.isContentEditable) this.textContent = value; else { const setter = Object.getOwnPropertyDescriptor(p, 'value')?.set; if (!setter) throw Error('请选择可输入元素'); setter.call(this, value); } this.dispatchEvent(new Event('input', { bubbles: true })); this.dispatchEvent(new Event('change', { bubbles: true })); }`, arguments: [{ value: args.text }], returnByValue: true }, signal,sessionId);
          if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
        } else {
          // Wrapped inline elements have separate text fragments. Their union's
          // center can be empty space; validate the first fragment used by CDP.
          const point = await this.send('Runtime.callFunctionOn', { objectId, functionDeclaration: `async function() { this.scrollIntoView({block:'center',inline:'center'}); await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))); const r=this.getClientRects()[0]; if (!r?.width || !r.height) throw Error('元素暂不可见'); const x=r.x+r.width/2,y=r.y+r.height/2; const e=this.getRootNode().elementFromPoint(x,y); if (e!==this && !this.contains(e)) throw Error('元素被其他内容遮挡，请重新观察'); return {x,y}; }`, awaitPromise: true, returnByValue: true }, signal,sessionId);
          if (point.exceptionDetails) throw Error(point.exceptionDetails.exception?.description || point.exceptionDetails.text);
          // CDP quads include enclosing-frame offsets and CSS transforms.
          const {x,y}=await this.clickPoint(node,signal);
          await this.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 }, signal);
          await this.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 }, signal);
        }
      } finally { await this.send('Runtime.releaseObject', { objectId }, signal,sessionId).catch(() => {}); }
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
    this.sessions.clear();
    this.invalidate();
  }
}
module.exports = { BrowserCdp };
