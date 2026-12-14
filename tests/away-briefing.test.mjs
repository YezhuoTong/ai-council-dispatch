import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { mkdtemp } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { Journal } from '../src/main/storage/journal.mjs';
import { createAwayBriefings } from '../src/main/application/away-briefing.mjs';
import { recordReview } from '../src/main/application/human-review.mjs';

function seed(db,project,role) {
  const taskId=randomUUID(),cid=randomUUID(),now=new Date().toISOString();
  db.run('INSERT INTO projects VALUES (?,?)',project,now);
  db.run('INSERT INTO conversations VALUES (?,?,?,?,?,?,?)',cid,project,'会话 '+role,role,'running',now,now);
  db.run('INSERT INTO tasks VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',taskId,cid,taskId,null,role,'codex',project,'复核项目页面',
    0,'running','native-session','read-only',JSON.stringify({name:role}),'[]','{}',now);
  return db.task(taskId);
}
test('离席期间只显示当前项目，重启恢复游标，已读只推进用户实际看到的位置',async()=>{
  const root=await mkdtemp(path.join(os.tmpdir(),'Dispatch away ')),file=path.join(root,'dispatch.sqlite');
  let db=new Journal(file);
  try {
    let away=createAwayBriefings(db);
    const project=path.join(root,'A'),task=seed(db,project,'审查官'),other=seed(db,path.join(root,'B'),'其他项目');
    db.event(task,null,'result',{state:'completed'});
    assert.equal(away.get({project}).active,false);
    const start=away.start({project});
    assert.equal(start.groups[0].changes.length,0);
    assert.equal(start.groups[0].current[0].label,'执行中');
    assert.equal(away.start({project}).sessionId,start.sessionId);
    const attempt=db.attempt(task,'user','example');
    db.run("UPDATE attempts SET state='completed' WHERE id=?",attempt);
    db.run('INSERT INTO receipts VALUES (?,?)',attempt,JSON.stringify({summary:'真正回执'}));
    db.event(task,attempt,'result',{state:'needs_review',unresolved:['核对 WAVE 行']});
    db.event(other,null,'result',{state:'completed',summary:'其他项目内容'});
    db.status(task,'needs_review',attempt);
    const shown=away.get({project}),source=shown.groups[0].current[0];
    assert.equal(shown.groups.length,1);assert.equal(shown.groups[0].changes[0].label,'已交付原生回执');
    assert.equal(source.detail,'核对 WAVE 行');assert.equal(source.label,'待人工核查');
    const review={eventId:source.eventId,section:'unresolved',index:0,status:'verified',text:'核对 WAVE 行',actor:'user'};
    const local={...task,runtime:null};
    db.event(task,null,'human_review',review);
    db.event(local,attempt,'human_review',review);
    db.event(local,null,'human_review',{...review,actor:'agent',status:'revision_requested'});
    assert.deepEqual(away.get({project}).groups,shown.groups);
    recordReview({store:db},{conversationId:task.conversationId,eventId:source.eventId,section:'unresolved',index:0,status:'verified'});
    const newer=away.seen({project,sessionId:start.sessionId,through:shown.through});
    assert.equal(newer.cursor,shown.through);assert.equal(newer.groups[0].changes.length,1);
    assert.equal(newer.groups[0].changes[0].label,'人工已验证');assert.equal(newer.groups[0].current.length,0);
    assert.equal(away.get({project:other.project}).active,false);
    db.close();db=new Journal(file);away=createAwayBriefings(db);
    assert.equal(away.get({project}).cursor,shown.through);
    assert.deepEqual(away.get({project}).groups,newer.groups);
    for(let i=0;i<101;i++)db.event(task,null,'approval_result',{status:'approved'});
    const page=away.get({project});
    assert.equal(page.hasMore,true);assert.equal(page.groups[0].changes.length,100);
    assert.throws(()=>away.seen({project,sessionId:start.sessionId,through:page.through+1}),/不符/);
    const last=away.seen({project,sessionId:start.sessionId,through:page.through});
    assert.equal(last.hasMore,false);assert.equal(last.groups[0].changes.length,2);
    away.end({project,sessionId:start.sessionId});assert.equal(away.get({project}).active,false);
    const again=away.start({project});assert.notEqual(again.sessionId,start.sessionId);
    assert.throws(()=>away.end({project,sessionId:start.sessionId}),/更新/);
    assert.equal(db.one('SELECT count(*) AS n FROM attempts').n,1);
  }finally{db.close();}
});
