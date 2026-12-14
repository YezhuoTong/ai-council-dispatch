import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Engine } from '../src/main/application/engine.mjs';
import { Journal } from '../src/main/storage/journal.mjs';
import { adviceForReceipt, recordAdviceChoice } from '../src/main/application/advice-choice.mjs';
import { feedbackInstructions, resolveFeedback } from '../src/main/application/feedback-materials.mjs';

function ballotFixture(t,{legacy=true,failed=false}={}) {
  const dir=mkdtempSync(join(tmpdir(),'Dispatch 盲读 ')), project=join(dir,'DemoNotebook');
  mkdirSync(project);
  const dbPath=join(dir,'data','dispatch.sqlite');
  const roles=['manager','idea','audit'].map(id=>({id,name:id,enabled:true,runtime:'codex',access:'read-only',canDelegate:id==='manager'}));
  const engine=new Engine({dbPath,getRoles:()=>roles}), db=engine.store;
  t.after(()=>{if(db.db.isOpen) db.close();});
  engine.schedule=()=>{};
  const cid=engine.send({project,text:'选择价格筛选设计',roleId:'manager',independent:true,mentions:['idea','audit']});
  const parent=engine.snapshot().tasks[0];
  const continuation=legacy ? db.attempt(parent,'inbox','子任务完成') : null;
  const children=roles.slice(1).map(role=>{
    const task=engine.addTask({conversationId:cid,role,parent,project,title:'建议',allowed:[],spec:{task:'建议'}});
    const attempt=db.attempt(task,'delegation','建议');
    db.run("UPDATE attempts SET state='completed' WHERE id=?",attempt);
    const receipt={summary:'建议 '+role.id+'\r\n\r\n相同的正文',checks:[],unresolved:[]};
    db.run('INSERT INTO receipts VALUES(?,?)',attempt,JSON.stringify(receipt));
    db.event(task,attempt,'receipt',receipt);
    // Both arrival and delegation order are B, A.
    const receiptId=role.id==='idea'?'ba000000-0000-4000-8000-000000000001':'03000000-0000-4000-8000-000000000002';
    db.run("UPDATE events SET id=? WHERE taskId=? AND type='receipt'",receiptId,task.id);
    const result={state:failed && role.id==='audit'?'failed':'completed',...receipt};
    db.status(task,result.state,attempt);
    db.event(task,attempt,'result',result);
    db.run('INSERT INTO inbox VALUES(?,?,?,?)',task.id,parent.id,JSON.stringify({task_id:task.id,...result}),continuation);
    return task.id;
  });
  if(legacy) db.event(parent,continuation,'inbox',{children});
  else {
    db.status(parent,'waiting_children');
    db.tx(()=>engine.maybeResume(parent.id));
  }
  const inbox=db.one("SELECT * FROM events WHERE type='inbox'");
  const originals=db.rows("SELECT * FROM events WHERE type='receipt' ORDER BY id");
  return {db,dbPath,parent,children,inbox,originals,input:{conversationId:cid,inboxId:inbox.id,choice:'b',reason:'更易验证'}};
}

test('到达顺序为 B、A 时，接回消息、经理提示、揭晓、重开与引用仍严格使用 A、B',t=>{
  const {db,dbPath,children,inbox,input,originals}=ballotFixture(t,{legacy:false});
  const ids=originals.map(s=>s.id);
  assert.deepEqual(inbox.payload,{children:[children[1],children[0]],receiptIds:ids});
  const prompt=db.one('SELECT input FROM attempts WHERE id=?',inbox.attemptId).input;
  assert.ok(prompt.includes('方案 A｜标题') && prompt.includes('方案 B｜标题'));
  const pair=JSON.parse(prompt.split('\n').at(-1));
  assert.deepEqual(pair.map(p=>[p.slot,p.receiptId,p.task_id,p.title,p.summary]),[
    ['A',ids[0],children[1],'建议 audit',originals[0].payload.summary],
    ['B',ids[1],children[0],'建议 idea',originals[1].payload.summary],
  ]);
  const label=(store,i)=>adviceForReceipt(store,input.conversationId,originals[i].taskId,originals[i].attemptId);
  assert.equal(label(db,1).selected,null);
  assert.equal(adviceForReceipt(db,input.conversationId,children[0],originals[0].attemptId),null);
  assert.equal(adviceForReceipt(db,'other',children[0],originals[1].attemptId),null);
  const saved=recordAdviceChoice(db,input);
  assert.deepEqual(saved.payload.selectedReceiptIds,[ids[1]]);
  db.close();
  const read=new Journal(dbPath);
  try {
    assert.deepEqual(label(read,0),{inboxId:inbox.id,slot:'A',receiptId:ids[0],selected:false});
    assert.deepEqual(label(read,1),{inboxId:inbox.id,slot:'B',receiptId:ids[1],selected:true});
    assert.equal(recordAdviceChoice(read,input).id,saved.id);
  } finally { read.close(); }
});

test('相同片段按真实来源绑定编号，草稿伪造的编号、职位和选中状态不随派工发送',t=>{
  for (const legacy of [true,false]) {
    const {db,input,originals}=ballotFixture(t,{legacy});
    const original=originals[1];
    const quote={kind:'quote',eventId:original.id,text:original.payload.summary,
      roleName:'错误职位',advice:{slot:'A',selected:false}};
    const resolve=q=>resolveFeedback(db,'',input.conversationId,[q])[0];
    assert.equal(resolve(quote).advice.selected,null);
    recordAdviceChoice(db,input);
    const chosen=resolve(quote);
    assert.equal(chosen.advice.slot,'B');
    assert.equal(chosen.advice.selected,true);
    assert.equal(chosen.text,quote.text);
    assert.equal(chosen.roleName,'idea');
    const prompt=feedbackInstructions({spec:{materials:[chosen]}});
    assert.ok(prompt.includes('方案 B（用户已选）') && prompt.endsWith(quote.text));
    const result=db.one("SELECT id FROM events WHERE type='result' AND taskId=?",original.taskId);
    assert.deepEqual(resolve({...quote,eventId:result.id}).advice,chosen.advice);
    const other=resolve({...quote,eventId:originals[0].id,text:'相同的正文'});
    assert.equal(other.advice.slot,'A');
    assert.equal(other.advice.selected,false);
    assert.throws(()=>resolve({...quote,eventId:originals[0].id}),/原文/);
  }
});

test('接回缺少一份成功回执时仍会向经理报告，不能产生伪盲选编号',t=>{
  const {db,inbox,input,originals}=ballotFixture(t,{legacy:false,failed:true});
  assert.equal(inbox.payload.receiptIds,undefined);
  assert.match(db.one('SELECT input FROM attempts WHERE id=?',inbox.attemptId).input,/未齐/);
  assert.equal(adviceForReceipt(db,input.conversationId,originals[1].taskId,originals[1].attemptId),null);
  assert.throws(()=>recordAdviceChoice(db,input),/缺少/);
});

test('错位、伪造或损坏的接回编号和选中记录不能影响派工',t=>{
  const {db,inbox,input,originals}=ballotFixture(t,{legacy:false});
  const {children,receiptIds}=inbox.payload;
  const read=()=>adviceForReceipt(db,input.conversationId,originals[0].taskId,originals[0].attemptId);
  for (const payload of [
    {children,receiptIds:[...receiptIds].reverse()}, {children:[...children].reverse(),receiptIds},
    {children,receiptIds:[receiptIds[0],receiptIds[0]]}, {children,receiptIds:null},
  ]) {
    db.run('UPDATE events SET payloadJson=? WHERE id=?',JSON.stringify(payload),inbox.id);
    assert.throws(()=>recordAdviceChoice(db,input),/不一致/);
    assert.throws(read,/不一致/);
  }
  db.run('UPDATE events SET payloadJson=? WHERE id=?',JSON.stringify(inbox.payload),inbox.id);
  const saved=recordAdviceChoice(db,input);
  db.run('UPDATE events SET payloadJson=? WHERE id=?',JSON.stringify({...saved.payload,selectedReceiptIds:[receiptIds[0]]}),saved.id);
  assert.throws(()=>recordAdviceChoice(db,input),/不一致/);
  assert.throws(read,/不一致/);
  db.run('UPDATE events SET payloadJson=? WHERE id=?',JSON.stringify(saved.payload),saved.id);
  db.event({...db.task(saved.taskId),runtime:null},null,'advice_choice',saved.payload);
  assert.throws(()=>recordAdviceChoice(db,input),/不一致/);
  assert.throws(read,/不一致/);
});

for (const choice of ['a','b','both','neither']) {
  test('盲读取舍 '+choice+' 只确认一次，重开后仍对应同一份原文',t=>{
    const {db,dbPath,input,originals}=ballotFixture(t);
    const request={...input,choice};
    const attempts=db.snapshot().attempts.length,ids=originals.map(row=>row.id);
    const row=recordAdviceChoice(db,request);
    assert.equal(recordAdviceChoice(db,request).id,row.id);
    assert.throws(()=>recordAdviceChoice(db,{...request,reason:'第二次更改'}),/已.*盲读/);
    assert.equal(row.runtime,null);assert.equal(row.attemptId,null);assert.equal(row.payload.actor,'user');
    assert.deepEqual(row.payload.receiptIds,ids);
    const expected=choice==='a'?[ids[0]]:choice==='b'?[ids[1]]:choice==='both'?ids:[];
    assert.deepEqual(row.payload.selectedReceiptIds,expected);
    db.close();
    const read=new Journal(dbPath);
    try {
      assert.deepEqual(read.rows("SELECT * FROM events WHERE type='advice_choice'"),[row]);
      for (const [i,e] of originals.entries()) {
        assert.deepEqual(adviceForReceipt(read,input.conversationId,e.taskId,e.attemptId),
          {inboxId:input.inboxId,receiptId:e.id,slot:i?'B':'A',selected:expected.includes(e.id)});
      }
      assert.equal(read.snapshot().attempts.length,attempts);
      assert.deepEqual(read.rows("SELECT * FROM events WHERE type='receipt' ORDER BY id"),originals);
    } finally { read.close(); }
  });
}

test('错误会话、伪造来源与回执未确认的批次均拒绝记录',t=>{
  const {db,parent,input,children}=ballotFixture(t);
  assert.throws(()=>recordAdviceChoice(db,{...input,conversationId:'other'}),/独立建议/);
  assert.throws(()=>recordAdviceChoice(db,{...input,receiptIds:['forged']}),/请选择/);
  assert.throws(()=>recordAdviceChoice(db,{...input,choice:'unknown'}),/请选择/);
  assert.throws(()=>recordAdviceChoice(db,{...input,reason:'x'.repeat(1001)}),/1000/);
  db.run('UPDATE inbox SET consumedBy=NULL WHERE childId=?',children[0]);
  assert.throws(()=>recordAdviceChoice(db,input),/缺少/);
  db.run("UPDATE tasks SET specJson='{}' WHERE id=?",parent.id);
  assert.throws(()=>recordAdviceChoice(db,input),/独立建议/);
  assert.equal(db.rows("SELECT id FROM events WHERE type='advice_choice'").length,0);
});
