import test from 'node:test';
import assert from 'node:assert/strict';
import { usageRows, compactTokens } from '../src/lib/context-usage.ts';
const context=(categories,contextWindow=1000)=>({tokens:Object.values(categories).reduce((a,b)=>a+b,0),contextWindow,percent:null,breakdown:{version:1,estimated:true,categories}});
test('category percentages add to the rounded overall context use, including tiny and over-capacity usage',()=>{
  for(const capacity of [1000000,1000,37]){
    const value=context({system:1,tools:1,conversation:117,mcp:1,skills:1},capacity),rows=usageRows(value);
    assert.equal(rows.length,5);
    assert.equal(rows.reduce((sum,row)=>sum+Math.round(Number(row.percent)*10),0),Math.round(value.tokens/capacity*1000));
    assert.ok(Math.abs(rows.reduce((sum,row)=>sum+row.width,0)-100)<0.0001);
  }
});
test('unavailable, malformed and stale category totals stay unavailable',()=>{
  assert.deepEqual(usageRows(),[]);
  const value=context({system:2,tools:2,conversation:2,mcp:2,skills:2});
  assert.deepEqual(usageRows({...value,tokens:300}),[]);
  assert.deepEqual(usageRows({...value,contextWindow:0}),[]);
  value.breakdown.categories.skills=NaN;
  assert.deepEqual(usageRows(value),[]);
});
test('zero context is valid and token labels stay compact',()=>{
  const rows=usageRows(context({system:0,tools:0,conversation:0,mcp:0,skills:0}));
  assert.ok(rows.every(row=>row.percent==='0.0'&&row.width===0));
  assert.equal(compactTokens(12340),'12.3K');assert.equal(compactTokens(1000000),'1M');assert.equal(compactTokens(null),'—');
});
