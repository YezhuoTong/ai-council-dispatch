import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { inspectInput,evidenceFor } from '../src/renderer/input-proof.ts';
const text='摘要\r\n名称高亮';
const quote={kind:'quote',eventId:'source',text};
const digest=x=>createHash('sha256').update(x).digest('hex');
const row={kind:'quote',id:'source',occurrences:1,sha256:digest(text)};
const audit={v:1,items:[row],blockCount:1,imageCount:0};
test('实发记录核对顺序、字节与次数，不能把同文或历史上的其他尝试当成重复',async()=>{
  const check=async(items,v)=>inspectInput(items,'codex',v);
  assert.equal((await check([quote],audit)).matched,true);
  assert.equal((await check([quote],{...audit,blockCount:0})).matched,false);
  assert.equal((await check([quote],{...audit,items:[{...row,occurrences:2}]})).matched,false);
  assert.equal(await check([{...quote,text:text.replace('\r','')}],audit),null);
  const two={...audit,items:['source','second'].map(id=>({...row,id,occurrences:2}))};
  const items=[quote,{...quote,eventId:'second'}];
  assert.equal((await check(items,two)).matched,true);
  assert.equal(await check(items.slice().reverse(),two),null);
  const event={taskId:'1',conversationId:'c',runtime:'codex',attemptId:'a',payload:{materialAudit:audit},type:'turn_completed'};
  assert.deepEqual(evidenceFor({id:'1',conversationId:'c',runtime:'codex'},[event,{...event,type:'tool'},
    {...event,attemptId:null},{...event,taskId:'2'},{...event,runtime:'antigravity'},
    {...event,payload:{}},{...event,conversationId:'other'}]),[event]);
});
test('图像与复验材料分别核对，非原生图片输入不能声称收到原图',async()=>{
  const materials=[{kind:'capture',captureId:'foo',sha256:digest('img')},{kind:'check',runId:'bar',summary:text}];
  const proof={...audit,items:[{kind:'capture',id:'foo',sha256:digest('img'),occurrences:0},{...row,id:'bar',kind:'check'}]};
  const view=await inspectInput(materials,'antigravity',proof);
  assert.equal(view.matched,true);assert.match(view.rows[0].description,/仅附地址/);
  assert.equal((await inspectInput(materials,'codex',proof)).matched,false);
  for (const bad of [null,{},[],{...audit,items:[null]},{...audit,items:[{...row,occurrences:-1}]}]) {
    assert.equal(await inspectInput([quote],'codex',bad),null);
  }
});
