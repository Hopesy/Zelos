// Renderer IPC exposes task-scoped UI actions only. Agent automation arrives
// through the authenticated execution worker and its durable call envelope.
function createBrowserBridge({ host, win, origin, execution }) {
  let layoutRevision=0,requestedDisplay;
  const request = async path => {
    const response=await win().webContents.session.fetch(origin()+'/api'+path,{credentials:'include',redirect:'error',signal:AbortSignal.timeout(10000)});
    if(!response.ok)throw Object.assign(Error('浏览器任务已不可用，请刷新任务'),{status:response.status});return response.json();
  };
  async function scope(taskId) {
    if(!/^[a-f0-9-]{16,80}$/i.test(taskId))throw Error('浏览器任务标识无效');
    const address=origin(),state=execution().status();
    const [user,task]=await Promise.all([request('/auth/me'),request('/tasks/'+taskId)]);
    const current=execution().status();
    if(address!==origin()||!current.online||state.ownerId!==user.id||current.ownerId!==user.id||!current.workspaceIds.includes(task.workspace_id))throw Error('请连接当前账号的本机工作空间');
    return {origin:address,ownerId:user.id,taskId,workspaceId:task.workspace_id};
  }
  return {
    invalidate(){layoutRevision++;requestedDisplay=undefined;host.detach();},
    async call(action,input={}) {
      const revision=action==='display'?++layoutRevision:layoutRevision;
      if(action==='display')requestedDisplay={token:input.token,pageId:input.pageId};
      if(action==='hide'){
        if(requestedDisplay?.token===input.token&&requestedDisplay.pageId===input.pageId){layoutRevision++;requestedDisplay=undefined;}
        if(host.selected?.id===input.pageId&&host.selected.token===input.token)host.detach();return;
      }
      const authority=await scope(input.taskId);
      if(action==='list')return host.list(authority);
      if(action==='open'){const page=await host.create(authority,input.profile||'default');return host.meta(page);}
      if(action==='display'){if(revision!==layoutRevision)return;return host.display(authority,input.pageId,input.bounds,input.token);}
      if(action==='takeover')return host.takeover(authority,input.pageId,input.version);
      if(action==='release')return host.release(authority,input.pageId,input.lease);
      if(action==='navigate')return host.human(authority,input);
      if(action==='close'){
        const page=host.get(authority,input.pageId);
        if(page.busy)throw Error('浏览器正在完成操作，请稍后关闭');
        if(page.version!==input.version)throw Error('浏览器状态已变化，请刷新后关闭');
        await host.close(page);return {closed:true};
      }
      throw Error('浏览器界面操作无效');
    },
    async sweep() {
      if(!host.pages.size)return;
      const state=execution().status();
      let user;try{user=await request('/auth/me');}catch(error){if(error.status===401||error.status===403)await host.clear();return;}
      await host.clear(value=>value.origin!==origin()||value.ownerId!==user.id||!state.workspaceIds.includes(value.workspaceId));
      for(const taskId of new Set([...host.pages.values()].map(page=>page.scope.taskId))){
        try{await request('/tasks/'+taskId);}catch(error){if([403,404].includes(error.status))await host.clear(value=>value.taskId===taskId);}
      }
    },
  };
}
module.exports={createBrowserBridge};
