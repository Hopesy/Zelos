/* Offline review state. Canonical recognition input is immutable. */
(function (root) {
  'use strict';
  const fields = ['terminal_no', 'left_line', 'right_line', 'jumper', 'function_text'];
  const labels = {terminal_no:'端子号',left_line:'左侧连接',right_line:'右侧连接',jumper:'短接',function_text:'功能文字'};
  const clone = value => JSON.parse(JSON.stringify(value));
  const key = (strip, row) => JSON.stringify([strip, row]);
  const validBox = box => Array.isArray(box) && box.length === 4 && box.every(Number.isFinite) && box[0]>=0 && box[1]>=0 && box[2]<=1 && box[3]<=1 && box[0]<box[2] && box[1]<box[3];
  const text = field => field?.value ?? '';
  const initial = bundle => ({schema_version:'terminal-review-1.0',bundle_id:bundle.id,versions:bundle.documents.map(d=>d.id).sort(),edits:{},coverage:{},history:[]});
  function original(bundle, docId, stripId, rowId) {
    const doc=bundle.documents.find(d=>d.id===docId),strip=doc?.result.terminal_strips.find(s=>s.strip_id===stripId);
    if(!strip)throw Error('找不到对应图纸或端子排');
    return {doc,strip,row:strip.rows.find(r=>r.row_id===rowId)};
  }
  function edit(state, doc, strip, row) { return state.edits[doc]?.[key(strip,row)]; }
  function rows(state, doc, strip, includeDeleted=false) {
    const result=strip.rows.map(row=>({row,change:edit(state,doc.id,strip.strip_id,row.row_id)}));
    for(const change of Object.values(state.edits[doc.id]||{}))if(change.strip_id===strip.strip_id && change.added) {
      const position=result.findIndex(item=>item.row.row_id===change.after_id);
      result.splice(position<0?result.length:position+1,0,{row:change.added,change});
    }
    return result.filter(item=>includeDeleted||!item.change?.deleted).map(({row,change},index)=>{
      const current=clone(row);
      for(const field of fields)if(Object.hasOwn(change?.fields||{},field))current[field]={...(current[field]||{}),value:change.fields[field]};
      if(change?.bbox)current.row_bbox_norm=change.bbox;
      return {row:current,original:row,change,status:change?.status||'pending',sequence:index+1};
    });
  }
  function mutate(state, docId, stripId, rowId, patch, action) {
    const id=key(stripId,rowId),before=clone(state.edits[docId]?.[id]||null);
    state.edits[docId] ||= {};
    const after={...(before||{strip_id:stripId,row_id:rowId,fields:{},status:'pending',note:''}),...clone(patch)};
    state.edits[docId][id]=after;
    const coverageKey=key(docId,stripId),oldCoverage=state.coverage[coverageKey]||false;
    state.coverage[coverageKey]=false;
    state.history.push({time:new Date().toISOString(),action,doc_id:docId,key:id,before,after:clone(after),coverage_before:oldCoverage});
  }
  function cover(state,docId,stripId,value) {
    const id=key(docId,stripId),before=state.coverage[id]||false;
    state.coverage[id]=value;state.history.push({time:new Date().toISOString(),action:'coverage',key:id,before,after:value});
  }
  function undo(state) {
    const event=[...state.history].reverse().find(e=>!e.undone&&e.action!=='undo');if(!event)return false;
    event.undone=true;
    if(event.action==='coverage')state.coverage[event.key]=event.before;
    else {
      if(event.before)state.edits[event.doc_id][event.key]=clone(event.before);else delete state.edits[event.doc_id][event.key];
      const [stripId]=JSON.parse(event.key);state.coverage[key(event.doc_id,stripId)]=event.coverage_before;
    }
    state.history.push({time:new Date().toISOString(),action:'undo',event_time:event.time});return true;
  }
  function progress(state,bundle) {
    let total=0,confirmed=0,question=0,covered=0,strips=0;
    for(const doc of bundle.documents)for(const strip of doc.result.terminal_strips){
      strips++;if(state.coverage[key(doc.id,strip.strip_id)])covered++;
      for(const item of rows(state,doc,strip)){total++;if(item.status==='confirmed')confirmed++;if(item.status==='question')question++;}
    }
    return {total,confirmed,question,covered,strips,complete:total===confirmed&&covered===strips};
  }
  function linkedToNetwork(doc,stripId,rowId) {
    return (doc.result.connection_network?.nodes||[]).some(n=>n.terminal_ref?.strip_id===stripId&&n.terminal_ref?.row_id===rowId);
  }
  function validateState(bundle,value) {
    if(!value||value.schema_version!=='terminal-review-1.0'||value.bundle_id!==bundle.id||JSON.stringify(value.versions)!==JSON.stringify(bundle.documents.map(d=>d.id).sort()))throw Error('核对进度属于其他文件或其他识别版本，不能覆盖当前结果');
    // Accept a narrow data-only shape; never merge arbitrary objects into application state.
    const safe=initial(bundle);
    if(!Array.isArray(value.history)||value.history.length>100000)throw Error('修改记录格式无效');
    for(const [docId,changes] of Object.entries(value.edits||{})){
      if(!bundle.documents.some(d=>d.id===docId)||!changes||typeof changes!=='object')throw Error('核对图纸不存在');
      safe.edits[docId]={};
      for(const [id,raw] of Object.entries(changes)){
        if(!raw||id!==key(raw.strip_id,raw.row_id))throw Error('核对行标识无效');
        const {doc,strip,row}=original(bundle,docId,raw.strip_id,raw.row_id);
        if(!row&&!raw.added)throw Error('核对行不存在');
        if(!['pending','confirmed','question'].includes(raw.status)||typeof raw.note!=='string'||raw.note.length>10000)throw Error('核对状态或备注无效');
        if(raw.bbox&&!validBox(raw.bbox))throw Error('端子行位置无效');
        if(raw.deleted&&linkedToNetwork(doc,strip.strip_id,raw.row_id))throw Error('该行关联连接网络，不能直接删除');
        const changeset={};
        for(const [field,val] of Object.entries(raw.fields||{})){
          if(!fields.includes(field)||(val!==null&&(typeof val!=='string'||!val.trim()||val.length>10000)))throw Error('核对字段值无效');
          changeset[field]=val;
        }
        const item={strip_id:raw.strip_id,row_id:raw.row_id,fields:changeset,status:raw.status,note:raw.note,deleted:!!raw.deleted};
        if(raw.bbox)item.bbox=raw.bbox.slice();
        if(raw.added){
          if(row||!/^manual-[a-z0-9-]+$/.test(raw.row_id)||!validBox(raw.added.row_bbox_norm))throw Error('补充行或坐标无效');
          item.added=blankRow(raw.row_id,raw.added.row_bbox_norm);item.after_id=typeof raw.after_id==='string'?raw.after_id:'';
        }
        safe.edits[docId][id]=item;
      }
    }
    for(const doc of bundle.documents)for(const strip of doc.result.terminal_strips){
      const id=key(doc.id,strip.strip_id),items=rows(safe,doc,strip);
      if(items.some(r=>r.status==='confirmed'&&!text(r.row.terminal_no).trim()))throw Error('不能确认缺少端子号的行');
      if(value.coverage?.[id]===true && items.every(r=>r.status==='confirmed'))safe.coverage[id]=true;
    }
    // Imported audit is retained as data, not as executable undo instructions.
    safe.history=value.history.map(event=>{if(!event||typeof event!=='object')throw Error('修改记录格式无效');return {time:String(event.time||''),action:String(event.action||''),imported:true,undone:true,record:clone(event.record||event)};});
    return safe;
  }
  function blankRow(id,box){const field=()=>({value:null,confidence:null,evidence_ids:[],candidates:[],needs_review:true,review_reasons:['manual_review_required']});return {row_id:id,sequence_index:1,row_bbox_norm:box,is_partial:false,terminal_no:field(),left_line:field(),right_line:field(),jumper:field(),needs_review:true,review_reasons:['manual_review_required']};}
  function exportReview(bundle,state){return {schema_version:'terminal-review-export-1.0',exported_at:new Date().toISOString(),title:bundle.title,progress:progress(state,bundle),documents:bundle.documents.map(d=>({id:d.id,title:d.title,result_sha256:d.result_sha256,source_sha256:d.source_sha256})),state:clone(state)};}
  const api={fields,labels,clone,key,text,initial,edit,rows,mutate,cover,undo,progress,validateState,blankRow,validBox,linkedToNetwork,exportReview};
  if(typeof module==='object'&&module.exports)module.exports=api;else root.TerminalReview=api;
})(globalThis);
