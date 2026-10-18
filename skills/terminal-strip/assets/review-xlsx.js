/* Small, dependency-free OOXML writer. All drawing strings are literal text. */
(function(root){
  'use strict';
  const enc=new TextEncoder(),xml=value=>String(value??'').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g,'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]));
  const crcTable=Array.from({length:256},(_,i)=>{for(let n=0;n<8;n++)i=(i>>>1)^((i&1)?0xedb88320:0);return i>>>0;});
  const crc=bytes=>{let c=0xffffffff;for(const b of bytes)c=(c>>>8)^crcTable[(c^b)&255];return (c^0xffffffff)>>>0;};
  const pack=(size,values)=>{const data=new Uint8Array(size),view=new DataView(data.buffer);for(const [offset,value,short]of values)short?view.setUint16(offset,value,true):view.setUint32(offset,value,true);return data;};
  const concat=parts=>{const out=new Uint8Array(parts.reduce((n,p)=>n+p.length,0));let offset=0;for(const p of parts){out.set(p,offset);offset+=p.length;}return out;};
  function zip(files){
    const local=[],central=[];let offset=0;
    for(const [name,value]of Object.entries(files)){
      const filename=enc.encode(name),data=typeof value==='string'?enc.encode(value):value,checksum=crc(data);
      const header=pack(30,[[0,0x04034b50],[4,20,true],[6,0x800,true],[14,checksum],[18,data.length],[22,data.length],[26,filename.length,true]]);
      local.push(header,filename,data);
      const directory=pack(46,[[0,0x02014b50],[4,20,true],[6,20,true],[8,0x800,true],[16,checksum],[20,data.length],[24,data.length],[28,filename.length,true],[42,offset]]);
      central.push(directory,filename);offset+=header.length+filename.length+data.length;
    }
    const count=Object.keys(files).length,size=central.reduce((n,p)=>n+p.length,0);
    return concat([...local,...central,pack(22,[[0,0x06054b50],[8,count,true],[10,count,true],[12,size],[16,offset]])]);
  }
  const col=index=>{let s='';for(index++;index;index=Math.floor((index-1)/26))s=String.fromCharCode(65+(index-1)%26)+s;return s;};
  function workbook(sheets){
    const ns='http://schemas.openxmlformats.org/spreadsheetml/2006/main',rels='http://schemas.openxmlformats.org/package/2006/relationships';
    const files={
      '[Content_Types].xml':'<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>'+sheets.map((_,i)=>`<Override PartName="/xl/worksheets/sheet${i+1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')+'</Types>',
      '_rels/.rels':`<Relationships xmlns="${rels}"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
      'xl/workbook.xml':`<workbook xmlns="${ns}" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheets.map((s,i)=>`<sheet name="${xml(s.name)}" sheetId="${i+1}" r:id="rId${i+1}"/>`).join('')}</sheets></workbook>`,
      'xl/_rels/workbook.xml.rels':`<Relationships xmlns="${rels}">${sheets.map((_,i)=>`<Relationship Id="rId${i+1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i+1}.xml"/>`).join('')}<Relationship Id="styles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`,
      'xl/styles.xml':`<styleSheet xmlns="${ns}"><fonts count="2"><font><sz val="11"/><name val="Microsoft YaHei"/></font><font><b/><color rgb="FFFFFFFF"/><sz val="11"/><name val="Microsoft YaHei"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF2E6AEC"/></patternFill></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2"><xf numFmtId="49" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf><xf numFmtId="49" fontId="1" fillId="2" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`
    };
    sheets.forEach((sheet,i)=>{
      const width=Math.max(...sheet.rows.map(r=>r.length),1),last=col(width-1)+sheet.rows.length;
      files[`xl/worksheets/sheet${i+1}.xml`]=`<worksheet xmlns="${ns}"><dimension ref="A1:${last}"/><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols><col min="1" max="${width}" width="23" customWidth="1"/></cols><sheetData>`+sheet.rows.map((row,y)=>`<row r="${y+1}">${row.map((v,x)=>`<c r="${col(x)}${y+1}" s="${y===0?1:0}" t="inlineStr"><is><t xml:space="preserve">${xml(v)}</t></is></c>`).join('')}</row>`).join('')+`</sheetData><autoFilter ref="A1:${last}"/></worksheet>`;
    });
    return zip(files);
  }
  function reviewWorkbook(bundle,state){
    const C=root.TerminalReview,table=[['图纸','端子排','序号','端子号','左侧连接','右侧连接','短接','功能文字','人工状态','备注','行ID','页码','原图坐标','原端子号','原左侧连接','原右侧连接','原短接','原功能文字']],status={pending:'未核对',confirmed:'已确认',question:'存疑'};
    for(const doc of bundle.documents)for(const strip of doc.result.terminal_strips)for(const item of C.rows(state,doc,strip)){
      const r=item.row,o=item.original;table.push([doc.title,C.text(strip.strip_name),item.sequence,...C.fields.map(f=>C.text(r[f])),status[item.status],item.change?.note||'',r.row_id,strip.page,r.row_bbox_norm.join(', '),...C.fields.map(f=>C.text(o[f]))]);
    }
    const p=C.progress(state,bundle),overview=[['项目','值'],['标题',bundle.title],['人工核对状态',p.complete?'行记录与整排覆盖已确认':'部分核对'],['已确认行',p.confirmed],['总行数',p.total],['存疑行',p.question],['已检查整排覆盖',`${p.covered} / ${p.strips}`],['说明','此工作簿为人工核对表。原始识别文件保持不变；标准交付 JSON / Excel 使用 Skill 的 finalize_review 命令生成。']];
    const audit=[['时间','操作','记录'],...state.history.map(e=>[e.time,e.action,JSON.stringify(e)])];
    return workbook([{name:'人工核对概览',rows:overview},{name:'端子核对表',rows:table},{name:'修改记录',rows:audit}]);
  }
  const api={zip,workbook,reviewWorkbook};if(typeof module==='object'&&module.exports)module.exports=api;else root.TerminalReviewFiles=api;
})(globalThis);
