import assert from 'node:assert/strict';
import test from 'node:test';
import { Journal } from '../src/main/storage/journal.mjs';
import { citeCheckRun } from '../src/main/application/check-material.mjs';
import { resolveFeedback,feedbackInstructions } from '../src/main/application/feedback-materials.mjs';

test('实测差异按会话冻结；旧书签移除和前端改写均不能改变已引用的材料',async t=>{
  const journal=new Journal(':memory:');
  t.after(()=>journal.close());
  journal.run('INSERT INTO projects VALUES(?,?)','test','2026');
  for(const id of ['chat-a','chat-b'])journal.run('INSERT INTO conversations VALUES(?,?,?,?,?,?,?)',id,'test','test','pm','completed','2026','2026');
  const book={id:'book',name:'价格升序',tableLabel:'明细',url:'http://localhost:3000/',controls:['全部','价格升序'],
    expected:[['PINE'],['LUMA']],runs:[{id:'run',at:'2026-12-10',status:'different',message:'两项顺序不同',
      actual:[['LUMA'],['PINE']],changes:[{row:1,expected:['PINE'],actual:['LUMA']}]}]};
  let available=[book];
  const checks={getRun:({conversationId,bookmarkId,runId})=>{
    const bookmark=conversationId==='chat-a'?available.find(b=>b.id===bookmarkId):null;
    return {bookmark,run:bookmark?.runs.find(r=>r.id===runId)};
  }};
  const request={conversationId:'chat-a',bookmarkId:book.id,runId:'run'};
  const material=await citeCheckRun(checks,journal,request);
  assert.match(material.summary,/第 1 行｜期望 PINE；实际 LUMA/);
  available=[];
  assert.deepEqual(await citeCheckRun(checks,journal,request),material);
  const wire={kind:'check',...request,summary:'incorrect',status:'passed'};
  assert.deepEqual(resolveFeedback(journal,'','chat-a',[wire]),[material]);
  assert.throws(()=>resolveFeedback(journal,'','chat-b',[wire]),/本会话/);
  await assert.rejects(citeCheckRun(checks,journal,{...request,conversationId:'chat-b'}),/找不到/);
  assert.ok(feedbackInstructions({spec:{materials:[material]}}).includes(material.summary));
  assert.equal(journal.one('SELECT count(*) n FROM attempts').n,0);
});
