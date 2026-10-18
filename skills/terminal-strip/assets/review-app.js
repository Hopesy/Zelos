(function(){
  'use strict';
  const C=TerminalReview,F=TerminalReviewFiles,bundle=JSON.parse(document.getElementById('review-data').textContent);
  const $=id=>document.getElementById(id),el=(tag,text,className)=>{const n=document.createElement(tag);if(text!=null)n.textContent=text;if(className)n.className=className;return n;};
  let state=C.initial(bundle),docIndex=0,stripIndex=0,rowId='',field='terminal_no',rotation=0,overlays=true,scale=1,pan={x:0,y:0},pageImage,loadedPage='',loadEpoch=0,dirty=false,drawMode='',pointer=null,boxStart=null,boxEnd=null,noticeTimer;
  const storageKey='terminal-review:'+bundle.id,canvas=$('drawing'),ctx=canvas.getContext('2d');
  const currentDoc=()=>bundle.documents[docIndex],currentStrip=()=>currentDoc().result.terminal_strips[stripIndex];
  const currentRows=(deleted=false)=>currentStrip()?C.rows(state,currentDoc(),currentStrip(),deleted):[];
  const currentRow=()=>currentRows(true).find(item=>item.row.row_id===rowId);
  function notice(message){$('notice').textContent=message;clearTimeout(noticeTimer);noticeTimer=setTimeout(()=>$('notice').textContent='',6000);}
  function persist(){dirty=true;try{localStorage.setItem(storageKey,JSON.stringify(state));$('save-status').textContent='已暂存于本浏览器 · 建议保存进度备份';}catch{$('save-status').textContent='当前预览不能自动暂存 · 请点击保存进度';}}
  try{const saved=localStorage.getItem(storageKey);if(saved){state=C.validateState(bundle,JSON.parse(saved));$('save-status').textContent='已恢复本浏览器核对进度';}}catch{$('save-status').textContent='请使用保存进度保留修改';}
  function modal(title,message,action){$('dialog-title').textContent=title;$('dialog-text').textContent=message;$('dialog-ok').onclick=()=>{$('confirm-dialog').close();action();};$('confirm-dialog').showModal();}
  $('dialog-cancel').onclick=()=>$('confirm-dialog').close();
  $('title').textContent=bundle.title;document.title=bundle.title;
  bundle.documents.forEach((d,i)=>{const o=el('option',d.title);o.value=i;$('document-select').append(o);});
  function machineIssues(item){
    const strip=currentStrip(),index=strip.rows.findIndex(r=>r.row_id===item.row.row_id);
    const prefix=`/terminal_strips/${stripIndex}/rows/${index}`;
    return currentDoc().result.review_queue.filter(q=>index>=0&&(q.target_path===prefix||q.target_path.startsWith(prefix+'/')));
  }
  function visibleRows(){const q=$('search').value.trim().toLowerCase(),filter=$('filter').value;return currentRows(filter==='deleted').filter(item=>{
    if(filter==='deleted'&&!item.change?.deleted)return false;
    if(filter==='pending'&&item.status!=='pending')return false;
    if(filter==='question'&&item.status!=='question')return false;
    if(filter==='machine'&&!machineIssues(item).length&&!item.original.needs_review)return false;
    if(filter==='changed'&&!item.change?.added&&!Object.keys(item.change?.fields||{}).length)return false;
    return !q||C.fields.some(f=>C.text(item.row[f]).toLowerCase().includes(q))||(item.change?.note||'').toLowerCase().includes(q);
  });}
  const names={pending:'未核对',confirmed:'已确认',question:'存疑'};
  function updateProgress(){
    const p=C.progress(state,bundle),structural=bundle.documents.reduce((n,d)=>n+d.result.review_queue.filter(q=>!/^\/terminal_strips\/\d+\/rows\//.test(q.target_path)).length,0);$('progress').textContent=`${bundle.documents.length} 份图纸 · 已确认 ${p.confirmed} / ${p.total} 行 · 存疑 ${p.question} · 整排覆盖 ${p.covered} / ${p.strips}${structural?' · 另有 '+structural+' 项结构/拓扑提示':''}`;
    $('structural').hidden=!structural;
  }
  function refresh(editor=true){
    updateProgress();
    $('strips').replaceChildren();
    currentDoc().result.terminal_strips.forEach((strip,i)=>{
      const items=C.rows(state,currentDoc(),strip),done=items.filter(r=>r.status==='confirmed').length,b=el('button',C.text(strip.strip_name)||`未命名端子排 ${i+1}`,'strip-button'+(i===stripIndex?' active':''));
      b.append(el('small',`第 ${strip.page} 页 · ${done} / ${items.length} 行${state.coverage[C.key(currentDoc().id,strip.strip_id)]?' · 覆盖已查':''}`));b.onclick=()=>switchStrip(docIndex,i);$('strips').append(b);
    });
    const strip=currentStrip();
    if(!strip){$('context').textContent='当前图纸没有端子排记录';$('editor').replaceChildren();$('rows').replaceChildren();$('empty').hidden=false;$('coverage').disabled=true;$('coverage').checked=false;return;}
    $('page-label').textContent=`第 ${strip.page} 页`;
    $('context').textContent=`${currentDoc().title} / ${C.text(strip.strip_name)||strip.strip_id}`;
    $('coverage').checked=!!state.coverage[C.key(currentDoc().id,strip.strip_id)];
    $('coverage').disabled=currentRows().some(r=>r.status!=='confirmed')||!pageImage;
    $('coverage').parentElement.title='逐行核对后，再检查整排有没有漏项、重复或顺序错误';
    $('rows').replaceChildren();const list=visibleRows();$('empty').hidden=!!list.length;
    for(const item of list){
      const tr=el('tr',null,item.row.row_id===rowId?'current':'');tr.dataset.rowId=item.row.row_id;
      const status=el('td',item.change?.deleted?'已删除':names[item.status],item.status);if(machineIssues(item).length)status.append(el('div',`${machineIssues(item).length} 项提示`,'tag'));tr.append(status);
      for(const f of ['terminal_no','left_line','right_line','jumper']){
        const td=el('td'),b=el('button',C.text(item.row[f])||'—',Object.hasOwn(item.change?.fields||{},f)?'changed':'');
        b.title=C.labels[f]+'：'+(C.text(item.row[f])||'空');b.onclick=()=>select(item.row.row_id,f);td.append(b);tr.append(td);
      }
      $('rows').append(tr);
    }
    if(editor)renderEditor();paint();
  }
  function commitFields(refreshView=true){
    const item=currentRow();if(!item||item.change?.deleted)return;
    const next={...(item.change?.fields||{})};let changed=false;
    for(const input of $('editor').querySelectorAll('[data-field]')){
      const f=input.dataset.field,val=input.value.trim()||null;
      if(val!==(item.row[f]?.value??null)){next[f]=val;changed=true;}
    }
    const note=$('row-note')?.value??item.change?.note??'';
    if(changed||note!==(item.change?.note||'')){
      C.mutate(state,currentDoc().id,currentStrip().strip_id,rowId,{fields:next,note,status:changed?'pending':item.status},changed?'edit':'note');persist();if(refreshView)refresh(false);
    }
  }
  function commitInput(){
    // Keep pointer targets alive between input blur and the following click.
    commitFields(false);const item=currentRow();if(!item)return;
    $('editor').querySelector('.editor-head strong').textContent=`端子 ${C.text(item.row.terminal_no)||'未填写'}`;
    for(const input of $('editor').querySelectorAll('[data-field]')){
      const original=input.parentElement.querySelector('small');original.hidden=!Object.hasOwn(item.change?.fields||{},input.dataset.field);
    }
    const tr=[...$('rows').children].find(n=>n.dataset.rowId===rowId);
    if(tr){tr.firstChild.firstChild.textContent=names[item.status];tr.firstChild.className=item.status;['terminal_no','left_line','right_line','jumper'].forEach((f,i)=>{const b=tr.children[i+1].firstChild;b.textContent=C.text(item.row[f])||'—';b.classList.toggle('changed',Object.hasOwn(item.change?.fields||{},f));});}
    $('coverage').checked=!!state.coverage[C.key(currentDoc().id,currentStrip().strip_id)];$('coverage').disabled=currentRows().some(r=>r.status!=='confirmed')||!pageImage;
    $('pending-row').disabled=item.status==='pending';updateProgress();
  }
  function renderEditor(){
    const host=$('editor');host.replaceChildren();const item=currentRow();if(!item){host.append(el('div','选择一条端子记录开始核对','empty'));return;}
    const head=el('div',null,'editor-head');head.append(el('strong',`端子 ${C.text(item.row.terminal_no)||'未填写'}`),el('small',item.change?.added?'人工补充行':`第 ${item.sequence} 行`));host.append(head);
    const grid=el('div',null,'field-grid');
    for(const f of C.fields){
      const label=el('label',C.labels[f]),input=el('input');input.value=C.text(item.row[f]);input.dataset.field=f;input.maxLength=10000;input.disabled=!!item.change?.deleted;input.setAttribute('aria-label',C.labels[f]);
      input.onfocus=()=>{field=f;paint();};input.onchange=commitInput;label.append(input);
      const original=el('small','原值：'+(C.text(item.original[f])||'空'));original.hidden=!Object.hasOwn(item.change?.fields||{},f);label.append(original);
      grid.append(label);
    }host.append(grid);
    const issues=machineIssues(item),texts=issues.map(q=>`${C.labels[q.target_path.split('/').at(-1)]||'结构'}：${q.message}${q.candidates?.length?'；候选 '+q.candidates.join(' / '):''}`);
    if(texts.length)host.append(el('div',[...new Set(texts)].join('\n'),'issue'));
    const related=new Set(issues.flatMap(q=>q.evidence_ids));
    const neighbors=currentRows().filter(r=>r.row.row_id!==rowId&&machineIssues(r).some(q=>q.evidence_ids.some(id=>related.has(id))));
    if(neighbors.length){const info=el('div','同一证据涉及端子：','issue');for(const n of neighbors){const b=el('button',C.text(n.row.terminal_no)||n.row.row_id);b.onclick=()=>select(n.row.row_id,'jumper');info.append(b);}host.append(info);}
    const note=el('textarea');note.id='row-note';note.placeholder='核对备注（空白、看不清或修改依据）';note.value=item.change?.note||'';note.maxLength=10000;note.rows=1;note.onchange=commitInput;note.disabled=!!item.change?.deleted;host.append(note);
    const actions=el('div',null,'row-actions');
    const button=(id,title,fn,primary=false)=>{const b=el('button',title,primary?'primary':'');b.id=id;b.onclick=fn;actions.append(b);return b;};
    if(item.change?.deleted)button('restore-row','恢复此行',()=>{C.mutate(state,currentDoc().id,currentStrip().strip_id,rowId,{deleted:false,status:'pending'},'restore');persist();refresh();});
    else {
      button('confirm-row','确认并下一行',()=>mark('confirmed',true),true).disabled=!pageImage;
      button('question-row','存疑',()=>mark('question',true));
      button('pending-row','取消确认',()=>mark('pending',false)).disabled=item.status==='pending';
      button('locate-row','重框位置',()=>beginBox('locate'));
      const remove=button('delete-row','删除',()=>{commitFields();modal('删除此记录','将保留原始识别行和删除记录，可以撤销。',()=>{C.mutate(state,currentDoc().id,currentStrip().strip_id,rowId,{deleted:true,status:'pending'},'delete');persist();selectNext();});});
      remove.disabled=C.linkedToNetwork(currentDoc(),currentStrip().strip_id,rowId);if(remove.disabled)remove.title='该行已被连接网络引用，需在 Skill 中同步修正拓扑后再删除';
    }
    host.append(actions);
  }
  function mark(status,next){commitFields();const item=currentRow();if(!item||item.change?.deleted)return;if(status==='confirmed'&&!pageImage){notice('请等待原图加载后再确认');return;}if(status==='confirmed'&&!C.text(item.row.terminal_no)){notice('端子号未填写，请补充或保留存疑');return;}C.mutate(state,currentDoc().id,currentStrip().strip_id,rowId,{status},status);persist();if(next)selectNext();else refresh();}
  function selectNext(){const all=visibleRows(),i=all.findIndex(r=>r.row.row_id===rowId),next=all[i+1]||all.find(r=>r.row.row_id!==rowId&&r.status==='pending');if(next)select(next.row.row_id);else{refresh();notice('当前范围已到末尾，可检查整排覆盖或切换下一排');}}
  function select(id,f='terminal_no'){commitFields();rowId=id;field=f;refresh();if(pageImage)focusRow();const row=[...$('rows').children].find(n=>n.dataset.rowId===id);row?.scrollIntoView({block:'nearest'});}
  function switchStrip(di,si){commitFields();docIndex=di;stripIndex=si;rowId=currentRows()[0]?.row.row_id||'';field='terminal_no';$('document-select').value=di;$('search').value='';drawMode='';canvas.classList.remove('drawing-box');refresh();loadPage();}
  function nextStrip(){let di=docIndex,si=stripIndex+1;if(si>=currentDoc().result.terminal_strips.length){di=(di+1)%bundle.documents.length;si=0;}switchStrip(di,si);}
  $('document-select').onchange=()=>switchStrip(Number($('document-select').value),0);
  $('search').oninput=()=>refresh(false);$('filter').onchange=()=>{commitFields();refresh();};$('next-strip').onclick=nextStrip;
  $('next-issue').onclick=()=>{
    commitFields();const choices=[];
    bundle.documents.forEach((d,di)=>d.result.terminal_strips.forEach((s,si)=>C.rows(state,d,s).forEach(r=>{if(r.status==='question'||(r.status!=='confirmed'&&r.original.needs_review))choices.push({di,si,id:r.row.row_id});})));
    const i=choices.findIndex(r=>r.di===docIndex&&r.si===stripIndex&&r.id===rowId),next=choices[(i+1)%choices.length];
    if(next){$('filter').value='all';switchStrip(next.di,next.si);select(next.id);}else notice('没有剩余的行级疑问；仍需检查未核对行和整排覆盖');
  };
  $('coverage').onchange=()=>{commitFields();if(currentRows().some(r=>r.status!=='confirmed')){$('coverage').checked=false;notice('请先确认本排所有端子行');return;}C.cover(state,currentDoc().id,currentStrip().strip_id,$('coverage').checked);persist();refresh(false);};
  $('undo').onclick=()=>{commitFields();if(C.undo(state)){persist();if(!currentRow())rowId=currentRows()[0]?.row.row_id||'';refresh();}else notice('没有可以撤销的本次操作');};
  $('toggle-nav').onclick=()=>$('nav').classList.toggle('hidden');
  const narrow=matchMedia('(max-width:720px)');if(narrow.matches)$('nav').classList.add('hidden');narrow.addEventListener('change',event=>{if(event.matches)$('nav').classList.add('hidden');});
  $('fullscreen').onclick=async()=>{try{if(document.fullscreenElement)await document.exitFullscreen();else await document.documentElement.requestFullscreen();}catch{notice('当前预览限制全屏，可使用 Zelos 外层全屏或下载 HTML 后打开');}};
  $('history').onclick=()=>{commitFields();$('history-title').textContent='人工修改记录';$('history-body').textContent=state.history.slice(-100).reverse().map(e=>`${e.time}\n${e.action}${e.undone?'（已撤销或历史载入）':''}\n${JSON.stringify(e.record||e.after||{},null,2)}`).join('\n\n')||'尚无人工操作';$('history-dialog').showModal();};$('history-close').onclick=()=>$('history-dialog').close();
  $('structural').onclick=()=>{commitFields();$('history-title').textContent='结构与连接提示';$('history-body').textContent='以下问题需单独核对；确认端子行不会自动消除这些提示。\n\n'+bundle.documents.flatMap(d=>d.result.review_queue.filter(q=>!/^\/terminal_strips\/\d+\/rows\//.test(q.target_path)).map(q=>`${d.title}\n${q.message}\n${q.target_path}`)).join('\n\n');$('history-dialog').showModal();};
  function download(name,data,type){const url=URL.createObjectURL(new Blob([data],{type})),a=el('a');a.href=url;a.download=name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),10000);}
  $('save').onclick=()=>{commitFields();download('terminal-review-progress.json',JSON.stringify(state,null,2),'application/json');dirty=false;notice('已发起进度文件下载；下次可载入此文件继续核对');};
  $('load').onclick=()=>{commitFields();$('progress-file').click();};
  $('progress-file').onchange=async event=>{const file=event.target.files[0];event.target.value='';if(!file)return;try{if(file.size>25*1024*1024)throw Error('进度文件过大');const raw=JSON.parse(await file.text()),next=C.validateState(bundle,raw.state||raw);modal('载入核对进度','载入会替换当前人工核对进度，尚未保存的当前修改不会保留。',()=>{state=next;persist();rowId=currentRows()[0]?.row.row_id||'';refresh();});}catch(error){notice(error.message);}};
  $('export').onclick=()=>{commitFields();const review=C.exportReview(bundle,state);review.reviewed_data=bundle.documents.map(d=>({result_sha256:d.id,terminal_strips:d.result.terminal_strips.map(s=>({strip_id:s.strip_id,strip_name:s.strip_name,rows:C.rows(state,d,s).map(r=>({row_id:r.row.row_id,sequence_index:r.sequence,row_bbox_norm:r.row.row_bbox_norm,values:Object.fromEntries(C.fields.map(f=>[f,r.row[f]?.value??null])),human_status:r.status,note:r.change?.note||''}))}))}));
    const data=F.zip({'terminal-review.json':JSON.stringify(review,null,2),'terminal-review.xlsx':F.reviewWorkbook(bundle,state),'说明.txt':'此包包含人工核对结果、原值与修改记录。原始识别成果未被覆盖。\nterminal-review.json 可载入同版本核对页继续处理。\n需要标准 terminal-result.json / xlsx 时，将此 JSON 交给端子排 Skill 的 finalize_review 命令；该命令在新目录校验并导出，不覆盖原结果。\n'});download('端子排人工核对.zip',data,'application/zip');dirty=false;notice('已发起核对包下载，包含人工核对 JSON、Excel 和修改记录');};
  window.addEventListener('beforeunload',event=>{if(dirty){event.preventDefault();event.returnValue='';}});
  document.addEventListener('keydown',event=>{if($('confirm-dialog').open||$('history-dialog').open)return;if((event.ctrlKey||event.metaKey)&&event.key==='Enter'){event.preventDefault();mark('confirmed',true);}if(event.key==='Escape'&&drawMode){drawMode='';canvas.classList.remove('drawing-box');boxStart=boxEnd=null;paint();notice('已取消框选');}});
  function world(point){const w=pageImage?.naturalWidth||1,h=pageImage?.naturalHeight||1,x=(point[0]-.5)*w,y=(point[1]-.5)*h,a=Math.cos(rotation*Math.PI/180),b=Math.sin(rotation*Math.PI/180);return {x:a*x-b*y,y:b*x+a*y};}
  function screen(point){const p=world(point);return {x:canvas.clientWidth/2+pan.x+p.x*scale,y:canvas.clientHeight/2+pan.y+p.y*scale};}
  function inverse(x,y){const u=(x-canvas.clientWidth/2-pan.x)/scale,v=(y-canvas.clientHeight/2-pan.y)/scale,a=Math.cos(rotation*Math.PI/180),b=Math.sin(rotation*Math.PI/180);return [(a*u+b*v)/(pageImage?.naturalWidth||1)+.5,(-b*u+a*v)/(pageImage?.naturalHeight||1)+.5];}
  function fit(box){if(!pageImage)return;const a=world([box[0],box[1]]),b=world([box[2],box[3]]),cx=(a.x+b.x)/2,cy=(a.y+b.y)/2;scale=Math.max(.005,Math.min((canvas.clientWidth-40)/Math.max(1,Math.abs(b.x-a.x)),(canvas.clientHeight-40)/Math.max(1,Math.abs(b.y-a.y)),5));pan={x:-cx*scale,y:-cy*scale};paint();}
  function focusRow(){const all=currentRows(),i=all.findIndex(r=>r.row.row_id===rowId),boxes=all.slice(Math.max(0,i-1),i+2).map(r=>r.row.row_bbox_norm);if(!boxes.length)return;fit([Math.max(0,Math.min(...boxes.map(b=>b[0]))-.012),Math.max(0,Math.min(...boxes.map(b=>b[1]))-.012),Math.min(1,Math.max(...boxes.map(b=>b[2]))+.012),Math.min(1,Math.max(...boxes.map(b=>b[3]))+.012)]);}
  function rect(box,color,line=1,fill=''){const points=[[box[0],box[1]],[box[2],box[1]],[box[2],box[3]],[box[0],box[3]]].map(screen);ctx.beginPath();points.forEach((p,i)=>i?ctx.lineTo(p.x,p.y):ctx.moveTo(p.x,p.y));ctx.closePath();if(fill){ctx.fillStyle=fill;ctx.fill();}ctx.strokeStyle=color;ctx.lineWidth=line;ctx.stroke();}
  function paint(){const w=canvas.clientWidth,h=canvas.clientHeight,dpr=Math.min(devicePixelRatio||1,2);if(canvas.width!==Math.round(w*dpr)||canvas.height!==Math.round(h*dpr)){canvas.width=Math.round(w*dpr);canvas.height=Math.round(h*dpr);}ctx.setTransform(dpr,0,0,dpr,0,0);ctx.clearRect(0,0,w,h);if(!pageImage)return;ctx.save();ctx.translate(w/2+pan.x,h/2+pan.y);ctx.scale(scale,scale);ctx.rotate(rotation*Math.PI/180);ctx.drawImage(pageImage,-pageImage.naturalWidth/2,-pageImage.naturalHeight/2);ctx.restore();if(overlays){
    for(const strip of currentDoc().result.terminal_strips.filter(s=>s.page===currentStrip().page))for(const item of C.rows(state,currentDoc(),strip))rect(item.row.row_bbox_norm,item.status==='confirmed'?'#2b9562':item.status==='question'?'#dc922d':'#768bb8',item.row.row_id===rowId&&strip===currentStrip()?2:1,item.row.row_id===rowId&&strip===currentStrip()?'#2e6aec1a':'');
    const item=currentRow();if(item){const ids=new Set(item.row[field]?.evidence_ids||[]);for(const evidence of currentDoc().result.evidence)if(ids.has(evidence.evidence_id)&&evidence.page===currentStrip().page)rect(evidence.bbox_norm,'#e28323',2);}
  }if(boxStart&&boxEnd){const box=[Math.min(boxStart[0],boxEnd[0]),Math.min(boxStart[1],boxEnd[1]),Math.max(boxStart[0],boxEnd[0]),Math.max(boxStart[1],boxEnd[1])];rect(box,'#2e6aec',2,'#2e6aec22');}}
  function loadPage(){if(!currentStrip()){++loadEpoch;pageImage=null;loadedPage='';$('page-label').textContent='';$('image-status').textContent='当前图纸没有端子排记录';paint();return;}const page=currentDoc().pages.find(p=>p.page===currentStrip()?.page),id=currentDoc().id+':'+page?.page;if(id===loadedPage&&pageImage){fit(currentStrip().bbox_norm);return;}const epoch=++loadEpoch;pageImage=null;loadedPage='';$('image-status').textContent='正在打开高清原图…';refresh(false);if(!page){$('image-status').textContent='缺少原图，不能确认此页';return;}const image=new Image();image.onload=()=>{if(epoch!==loadEpoch)return;pageImage=image;loadedPage=id;$('image-status').textContent='';fit(currentStrip().bbox_norm);refresh();};image.onerror=()=>{if(epoch===loadEpoch){$('image-status').textContent='原图加载失败，不能确认此页';notice('请重新生成包含原图的核对页');}};image.src=page.image;}
  function zoom(factor,x=canvas.clientWidth/2,y=canvas.clientHeight/2){const before=inverse(x,y);scale=Math.max(.005,Math.min(10,scale*factor));const p=world(before);pan={x:x-canvas.clientWidth/2-p.x*scale,y:y-canvas.clientHeight/2-p.y*scale};paint();}
  $('fit-strip').onclick=()=>{if(currentStrip())fit(currentStrip().bbox_norm);};$('fit-page').onclick=()=>fit([0,0,1,1]);$('zoom-in').onclick=()=>zoom(1.3);$('zoom-out').onclick=()=>zoom(1/1.3);$('rotate').onclick=()=>{rotation=(rotation+90)%360;if(currentStrip())fit(currentStrip().bbox_norm);};$('overlays').onclick=()=>{overlays=!overlays;$('overlays').setAttribute('aria-pressed',String(overlays));paint();};
  canvas.addEventListener('wheel',event=>{event.preventDefault();const r=canvas.getBoundingClientRect();zoom(event.deltaY<0?1.15:1/1.15,event.clientX-r.left,event.clientY-r.top);},{passive:false});
  const position=event=>{const r=canvas.getBoundingClientRect();return {x:event.clientX-r.left,y:event.clientY-r.top};};
  function beginBox(mode){commitFields();if(!pageImage||!currentStrip())return;drawMode=mode;canvas.classList.add('drawing-box');notice(mode==='add'?'在原图框选漏掉的完整端子行，包含两侧连接文字；Esc 取消':'在原图重新框选当前端子行；Esc 取消');}
  $('add').onclick=()=>beginBox('add');
  canvas.onpointerdown=event=>{if(!pageImage||event.button!==0)return;canvas.setPointerCapture(event.pointerId);const p=position(event);pointer={...p,pan:{...pan},moved:false};if(drawMode)boxStart=boxEnd=inverse(p.x,p.y);};
  canvas.onpointermove=event=>{if(!pointer)return;const p=position(event);pointer.moved ||= Math.hypot(p.x-pointer.x,p.y-pointer.y)>4;if(drawMode)boxEnd=inverse(p.x,p.y);else pan={x:pointer.pan.x+p.x-pointer.x,y:pointer.pan.y+p.y-pointer.y};paint();};
  canvas.onpointerup=event=>{if(!pointer)return;const p=position(event),was=pointer;pointer=null;if(drawMode&&boxStart&&boxEnd){const box=[Math.max(0,Math.min(boxStart[0],boxEnd[0])),Math.max(0,Math.min(boxStart[1],boxEnd[1])),Math.min(1,Math.max(boxStart[0],boxEnd[0])),Math.min(1,Math.max(boxStart[1],boxEnd[1]))],mode=drawMode;boxStart=boxEnd=null;drawMode='';canvas.classList.remove('drawing-box');if(!was.moved||!C.validBox(box)){notice('框选区域无效，请重新框选');paint();return;}const s=currentStrip().bbox_norm;if(box[0]<s[0]-.02||box[1]<s[1]-.02||box[2]>s[2]+.02||box[3]>s[3]+.02){notice('框选超出当前端子排范围，请先确认选中了正确的端子排');paint();return;}if(mode==='add'){const id='manual-'+(crypto.randomUUID?.()||Date.now().toString(36)+'-'+Math.random().toString(36).slice(2));C.mutate(state,currentDoc().id,currentStrip().strip_id,id,{added:C.blankRow(id,box),after_id:rowId},'add');rowId=id;}else C.mutate(state,currentDoc().id,currentStrip().strip_id,rowId,{bbox:box,status:'pending'},'locate');persist();refresh();return;}
    if(!was.moved){const point=inverse(p.x,p.y);for(const [si,strip]of currentDoc().result.terminal_strips.entries()){if(strip.page!==currentStrip().page)continue;const hit=C.rows(state,currentDoc(),strip).find(({row})=>{const b=row.row_bbox_norm;return point[0]>=b[0]&&point[0]<=b[2]&&point[1]>=b[1]&&point[1]<=b[3];});if(hit){if(si!==stripIndex)switchStrip(docIndex,si);$('filter').value='all';$('search').value='';select(hit.row.row_id);break;}}}
  };
  canvas.onpointercancel=()=>{pointer=null;boxStart=boxEnd=null;paint();};
  new ResizeObserver(paint).observe($('canvas-wrap'));
  const split=$('splitter');split.onpointerdown=event=>{split.setPointerCapture(event.pointerId);};split.onpointermove=event=>{if(!split.hasPointerCapture(event.pointerId))return;const r=document.querySelector('.main').getBoundingClientRect(),percent=Math.max(25,Math.min(75,(event.clientX-r.left)/r.width*100));document.querySelector('.drawing').style.flex=`0 0 ${percent}%`;};split.onkeydown=event=>{if(!['ArrowLeft','ArrowRight'].includes(event.key))return;event.preventDefault();const main=document.querySelector('.main'),drawing=document.querySelector('.drawing');drawing.style.flex=`0 0 ${Math.max(25,Math.min(75,drawing.clientWidth/main.clientWidth*100+(event.key==='ArrowRight'?3:-3)))}%`;};
  if(!currentStrip()){notice('该成果没有可核对的端子排');refresh();return;}rowId=currentRows()[0]?.row.row_id||'';refresh();loadPage();
})();
