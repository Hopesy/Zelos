import test from 'node:test';
import assert from 'node:assert/strict';
import {columnName,offsets,positionIndex,copyRange} from '../src/lib/office-workbook.ts';
test('spreadsheet navigation maps variable rows and wide columns at viewport boundaries',()=>{
  assert.equal(columnName(1),'A');assert.equal(columnName(26),'Z');assert.equal(columnName(27),'AA');assert.equal(columnName(200),'GR');
  const positions=offsets([28,40,28]);assert.deepEqual(positions,[0,28,68,96]);
  assert.deepEqual([0,27,28,67,68,96,200].map(value=>positionIndex(positions,value)),[0,0,1,1,2,2,2]);
});
test('copying a sparse rectangular selection retains empty cells and quotes tabs, newlines and quotes',()=>{
  const cells=new Map([['1:1',{text:'项目'}],['1:2',{text:'金额'}],['2:1',{text:'含\t"引号"\n换行'}],['3:2',{text:'12.5%'}]]);
  assert.equal(copyRange(cells,{top:1,bottom:3,left:1,right:2}),'项目\t金额\n"含\t""引号""\n换行"\t\n\t12.5%');
  assert.throws(()=>copyRange(cells,{top:1,bottom:10000,left:1,right:200}),/选区过大/);
});
