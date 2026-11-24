<script setup lang="ts">
import {ref,computed,watch,onMounted,onBeforeUnmount,nextTick} from 'vue';
import {copyText} from '@/lib/clipboard';
import {columnName,offsets,positionIndex,copyRange,type OfficeWorkbook,type WorkbookCell,type Merge} from '@/lib/office-workbook';
const props=defineProps<{workbook:OfficeWorkbook}>();
const sheetIndex=ref(Math.max(0,props.workbook.sheets.findIndex(sheet=>!sheet.hidden))),query=ref(''),matchIndex=ref(-1),copyStatus=ref('');
const viewport=ref<HTMLElement>(),scroll=ref({top:0,left:0,width:600,height:400}),anchor=ref({row:1,col:1}),focus=ref({row:1,col:1});
const sheet=computed(()=>props.workbook.sheets[sheetIndex.value]!);
const cells=computed(()=>new Map(sheet.value.cells.map(cell=>[`${cell.row}:${cell.col}`,cell])));
const xs=computed(()=>offsets(sheet.value.columns));
const ys=computed(()=>{const sizes=Array(sheet.value.rows).fill(28);for(const item of sheet.value.heights)sizes[item.row-1]=item.height;return offsets(sizes);});
const range=computed(()=>({top:Math.min(anchor.value.row,focus.value.row),bottom:Math.max(anchor.value.row,focus.value.row),left:Math.min(anchor.value.col,focus.value.col),right:Math.max(anchor.value.col,focus.value.col)}));
const selected=computed(()=>cells.value.get(`${focus.value.row}:${focus.value.col}`));
const address=computed(()=>columnName(focus.value.col)+focus.value.row);
const found=computed(()=>{const q=query.value.trim().toLocaleLowerCase();return q?sheet.value.cells.filter(cell=>(cell.text+' '+(cell.formula||'')).toLocaleLowerCase().includes(q)):[];});
const visibleRows=computed(()=>{const start=Math.max(0,positionIndex(ys.value,scroll.value.top)-2),end=Math.min(sheet.value.rows,positionIndex(ys.value,scroll.value.top+scroll.value.height)+3);return Array.from({length:end-start},(_,i)=>start+i+1);});
const visibleCols=computed(()=>{const start=Math.max(0,positionIndex(xs.value,scroll.value.left)-1),end=Math.min(sheet.value.columns.length,positionIndex(xs.value,scroll.value.left+scroll.value.width)+2);return Array.from({length:end-start},(_,i)=>start+i+1);});
const visibleMerges=computed(()=>sheet.value.merges.filter(m=>m.bottom>=visibleRows.value[0]!&&m.top<=visibleRows.value.at(-1)!&&m.right>=visibleCols.value[0]!&&m.left<=visibleCols.value.at(-1)!));
const visibleCells=computed(()=>{
  const result:{row:number;col:number;merge?:Merge;cell?:WorkbookCell}[]=[];
  for(const row of visibleRows.value)for(const col of visibleCols.value){if(visibleMerges.value.some(m=>row>=m.top&&row<=m.bottom&&col>=m.left&&col<=m.right))continue;result.push({row,col,cell:cells.value.get(`${row}:${col}`)});}
  for(const merge of visibleMerges.value)result.push({row:merge.top,col:merge.left,merge,cell:cells.value.get(`${merge.top}:${merge.left}`)});
  return result;
});
function bounds(row:number,col:number,merge?:Merge){return {left:44+xs.value[col-1]!+'px',top:28+ys.value[row-1]!+'px',width:xs.value[merge?.right??col]!-xs.value[col-1]!+'px',height:ys.value[merge?.bottom??row]!-ys.value[row-1]!+'px'};}
function inRange(row:number,col:number){return row>=range.value.top&&row<=range.value.bottom&&col>=range.value.left&&col<=range.value.right;}
function select(row:number,col:number,extend=false,scrollIntoView=false){
  row=Math.max(1,Math.min(sheet.value.rows,row));col=Math.max(1,Math.min(sheet.value.columns.length,col));
  const merge=sheet.value.merges.find(m=>row>=m.top&&row<=m.bottom&&col>=m.left&&col<=m.right);if(merge){row=merge.top;col=merge.left;}
  focus.value={row,col};if(!extend)anchor.value={row,col};copyStatus.value='';
  if(viewport.value){viewport.value.focus({preventScroll:true});if(scrollIntoView){const v=viewport.value,left=xs.value[col-1]!,top=ys.value[row-1]!;if(left<v.scrollLeft)v.scrollLeft=left;else if(xs.value[col]!>v.scrollLeft+v.clientWidth-44)v.scrollLeft=xs.value[col]!-v.clientWidth+44;if(top<v.scrollTop)v.scrollTop=top;else if(ys.value[row]!>v.scrollTop+v.clientHeight-28)v.scrollTop=ys.value[row]!-v.clientHeight+28;}}
}
function find(direction=1){if(!found.value.length)return;matchIndex.value=matchIndex.value<0?(direction<0?found.value.length-1:0):(matchIndex.value+direction+found.value.length)%found.value.length;const cell=found.value[matchIndex.value]!;select(cell.row,cell.col,false,true);}
watch(query,()=>{matchIndex.value=-1;});
async function copy(){try{await copyText(copyRange(cells.value,range.value));copyStatus.value='已复制';}catch(error){copyStatus.value=(error as Error).message;}}
function keyboard(event:KeyboardEvent){
  if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='c'){event.preventDefault();void copy();return;}
  const deltas:Record<string,number[]>={ArrowUp:[-1,0],ArrowDown:[1,0],ArrowLeft:[0,-1],ArrowRight:[0,1]};const delta=deltas[event.key];if(!delta)return;event.preventDefault();
  const merge=sheet.value.merges.find(m=>m.top===focus.value.row&&m.left===focus.value.col);
  select((delta[0]!>0?merge?.bottom??focus.value.row:focus.value.row)+delta[0]!, (delta[1]!>0?merge?.right??focus.value.col:focus.value.col)+delta[1]!,event.shiftKey,true);
}
function measure(){if(viewport.value)scroll.value={top:viewport.value.scrollTop,left:viewport.value.scrollLeft,width:viewport.value.clientWidth,height:viewport.value.clientHeight};}
let observer:ResizeObserver|undefined;
watch(sheetIndex,async()=>{anchor.value={row:1,col:1};focus.value={row:1,col:1};matchIndex.value=-1;copyStatus.value='';await nextTick();viewport.value?.scrollTo(0,0);measure();});
onMounted(()=>{observer=new ResizeObserver(measure);if(viewport.value)observer.observe(viewport.value);measure();});
onBeforeUnmount(()=>observer?.disconnect());
</script>
<template>
  <section class="spreadsheet-preview" aria-label="只读表格预览">
    <div class="sheet-tools"><div class="sheet-search"><Icon name="Search" :size="14"/><input v-model="query" placeholder="查找当前工作表" aria-label="查找当前工作表" @keydown.enter.prevent="find($event.shiftKey?-1:1)"/><span v-if="query">{{matchIndex+1}}/{{found.length}}</span><button v-if="query" aria-label="上一个匹配" @click="find(-1)"><Icon name="ChevronLeft" :size="14"/></button><button v-if="query" aria-label="下一个匹配" @click="find()"><Icon name="ChevronRight" :size="14"/></button></div><span class="copy-result" role="status">{{copyStatus}}</span><button class="sheet-copy" title="复制选区（Shift + 点击可扩展选区）" @click="copy"><Icon name="Copy" :size="14"/>复制</button></div>
    <div class="sheet-formula"><span>{{address}}</span><span class="formula-value" :title="selected?.formula?'='+selected.formula:selected?.text">{{selected?.formula?'='+selected.formula:selected?.text||''}}</span><small v-if="selected?.missingResult">未保存计算结果</small></div>
    <div ref="viewport" class="sheet-scroll" role="grid" aria-readonly="true" :aria-rowcount="sheet.rows" :aria-colcount="sheet.columns.length" :aria-label="sheet.name" tabindex="0" @scroll="measure" @keydown="keyboard">
      <div class="sheet-surface" :style="{width:44+xs.at(-1)!+'px',height:28+ys.at(-1)!+'px'}">
        <div class="sheet-column-headings" :style="{width:44+xs.at(-1)!+'px'}"><span v-for="col in visibleCols" :key="col" role="columnheader" :style="{left:44+xs[col-1]!+'px',width:sheet.columns[col-1]+'px'}">{{columnName(col)}}</span><span class="sheet-corner" :style="{left:scroll.left+'px'}"/></div>
        <div v-for="row in visibleRows" :key="'row-'+row" role="rowheader" class="sheet-row-heading" :style="{left:scroll.left+'px',top:28+ys[row-1]!+'px',height:ys[row]!-ys[row-1]!+'px'}">{{row}}</div>
        <div v-for="item in visibleCells" :key="item.row+':'+item.col" role="gridcell" :aria-rowindex="item.row" :aria-colindex="item.col" :aria-selected="inRange(item.row,item.col)" class="sheet-cell" :class="{selected:inRange(item.row,item.col),current:focus.row===item.row&&focus.col===item.col,match:!!query.trim()&&item.cell?.text.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())}" :style="{...bounds(item.row,item.col,item.merge),fontWeight:item.cell?.bold?600:400,color:item.cell?.color||'var(--wb-text)',backgroundColor:item.cell?.background||'var(--wb-canvas)',textAlign:item.cell?.align||'left'}" :title="item.cell?.text" @click="select(item.row,item.col,$event.shiftKey)">{{item.cell?.text}}</div>
      </div>
    </div>
    <div class="sheet-tabs" role="tablist" aria-label="工作表"><button v-for="(item,index) in workbook.sheets" :key="index" role="tab" :aria-selected="sheetIndex===index" @click="sheetIndex=index">{{item.name}}<small v-if="item.hidden">隐藏表</small></button></div>
    <div class="sheet-notes"><span>{{sheet.rows.toLocaleString()}} 行 · {{sheet.columns.length}} 列</span><span>只读 · 公式使用已保存的结果</span><span v-for="note in workbook.notes" :key="note">{{note}}</span></div>
  </section>
</template>
<style scoped>
.spreadsheet-preview{display:flex;flex:1;flex-direction:column;min-height:0;overflow:hidden;font-size:12px;color:var(--wb-text);background:var(--wb-canvas)}.sheet-tools{display:flex;align-items:center;gap:8px;padding:7px 12px;border-bottom:1px solid var(--wb-line);background:var(--wb-sidebar)}.sheet-search{display:flex;align-items:center;gap:6px;flex:1;min-width:0;max-width:260px;height:28px;padding:0 9px;border:1px solid var(--wb-line);border-radius:7px;background:var(--wb-surface);color:var(--wb-tertiary)}.sheet-search:focus-within{border-color:var(--z-focus-line);box-shadow:0 0 0 2px var(--z-focus-ring)}.sheet-search input{width:150px;min-width:50px;flex:1;background:transparent;color:var(--wb-text);font-size:12px;outline:none}.sheet-search>span{color:var(--wb-tertiary);font-size:11px;font-variant-numeric:tabular-nums;white-space:nowrap}.sheet-tools button{display:flex;align-items:center;justify-content:center;gap:5px;min-height:26px;border-radius:6px;padding:0 8px;flex:none;color:var(--wb-secondary);transition:background-color 120ms ease,color 120ms ease}.sheet-tools button:hover{background:var(--wb-hover);color:var(--wb-text)}.sheet-copy{margin-left:auto;border:1px solid var(--wb-line);background:var(--wb-surface);color:var(--wb-text);font-weight:500}.copy-result{font-size:11px;color:var(--wb-secondary)}.sheet-formula{display:flex;align-items:center;gap:10px;min-height:32px;max-height:50px;padding:4px 12px;border-bottom:1px solid var(--wb-line);background:var(--wb-canvas)}.sheet-formula>span:first-child{flex:none;min-width:44px;text-align:center;padding:1px 6px;border-radius:5px;border:1px solid var(--wb-line);background:var(--wb-panel);color:var(--wb-secondary);font:500 11px/18px var(--z-mono);font-variant-numeric:tabular-nums}.formula-value{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;user-select:text;font:12px/20px var(--z-mono)}.sheet-formula small{flex:none;color:var(--wb-tertiary);font-size:10.5px}.sheet-scroll{position:relative;flex:1;min-height:150px;overflow:auto;background:var(--wb-canvas);outline:none}.sheet-scroll:focus-visible{box-shadow:inset 0 0 0 1px var(--z-focus-line)}.sheet-surface{position:relative;isolation:isolate}.sheet-column-headings{position:sticky;top:0;height:28px;z-index:4;background:var(--wb-panel)}.sheet-column-headings>span{position:absolute;top:0;display:grid;place-items:center;height:28px;border-right:1px solid var(--wb-line);border-bottom:1px solid var(--wb-line);color:var(--wb-secondary);font-size:11px;font-weight:500;font-variant-numeric:tabular-nums}.sheet-column-headings>.sheet-corner{z-index:1;width:44px;background:var(--wb-sidebar)}.sheet-row-heading{position:absolute;z-index:3;display:grid;place-items:center;width:44px;border-right:1px solid var(--wb-line);border-bottom:1px solid var(--wb-line);background:var(--wb-panel);color:var(--wb-secondary);font-size:11px;font-variant-numeric:tabular-nums}.sheet-cell{position:absolute;z-index:1;padding:4px 8px;border-right:1px solid var(--wb-line);border-bottom:1px solid var(--wb-line);overflow:hidden;white-space:pre;line-height:20px;cursor:cell;user-select:none}.sheet-cell.selected{box-shadow:inset 0 0 0 1000px var(--z-accent-soft)}.sheet-cell.current{outline:2px solid var(--wb-primary);outline-offset:-2px;z-index:2}.sheet-cell.match:not(.selected){box-shadow:inset 0 0 0 1000px var(--z-caution-soft)}.sheet-tabs{display:flex;overflow:auto;flex:none;gap:2px;border-top:1px solid var(--wb-line);background:var(--wb-sidebar);padding:0 8px}.sheet-tabs button{flex:none;padding:8px 12px;color:var(--wb-secondary);font-size:12px;border-bottom:2px solid transparent;transition:color 120ms ease}.sheet-tabs button[aria-selected=true]{color:var(--wb-text);font-weight:500;border-bottom-color:var(--wb-primary);background:var(--wb-surface)}.sheet-tabs small{margin-left:5px;color:var(--wb-tertiary);font-size:10px}.sheet-tabs button:focus-visible,.sheet-tools button:focus-visible{outline:2px solid var(--z-focus-line);outline-offset:-2px}.sheet-notes{display:flex;flex-wrap:wrap;gap:3px 12px;padding:7px 12px;border-top:1px solid var(--wb-line);background:var(--wb-canvas);font-size:10.5px;color:var(--wb-tertiary);font-variant-numeric:tabular-nums;line-height:1.5}.sheet-notes>span:nth-child(n+3){width:100%}
</style>
