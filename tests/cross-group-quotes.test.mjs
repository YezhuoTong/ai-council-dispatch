import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdirSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { Engine } from '../src/main/application/engine.mjs'
import { recordAdviceChoice, adviceGroupNumbers } from '../src/main/application/advice-choice.mjs'
import { resolveFeedback, feedbackInstructions } from '../src/main/application/feedback-materials.mjs'
import { Journal } from '../src/main/storage/journal.mjs'

// Only the provider is simulated. The coordinator, receipts, votes, outgoing
// agreements and project boundaries all run through the normal engine.
async function fixture(t,sameText=false) {
  const dir=mkdtempSync(join(tmpdir(),'dispatch-combine-'))
  const project=join(dir,'DemoNotebook'),dbPath=join(dir,'dispatch.sqlite')
  mkdirSync(project)
  const roles=['manager','idea','audit','frontend'].map(id=>({
    id,name:id,description:id,runtime:id==='idea'?'antigravity':'codex',access:'read-only',canDelegate:id==='manager'
  }))
  const received={}
  const engine=new Engine({dbPath,getRoles:()=>roles,openRuntime:async ()=>({
    id:randomUUID(),capabilities:{resume:false},async close(){},
    async prompt(input) {
      const taskId=input.match(/task_id=([0-9a-f-]+)/)[1]
      const {task,attemptId}=engine.active.get(taskId)
      const tool=(name,args)=>engine.tool({taskId,attemptId},name,args)
      if(task.parentId) {
        const source=sameText?'共同答复':task.spec.task+' · '+task.roleId
        const summary=task.roleId==='frontend'?'已核对':('相同的短标题\n具体的设计意见 '+source+'。')
        if(task.roleId==='frontend')received.frontend=input
        tool('report_result',{task_id:taskId,summary,checks:[],artifact_refs:[],unresolved:[]})
        return {text:summary}
      }
      const {purpose}=engine.store.one('SELECT purpose FROM attempts WHERE id=?',attemptId)
      if(purpose==='user') {
        if(task.spec.independent) {
          for(const to of task.allowed)tool('delegate_task',{to_role_id:to,idempotency_key:to,
            task:'比较建议',expected_deliverable:'原生回执',done_when:'列出依据'})
        } else {
          received.manager=input
          const pasted=feedbackInstructions(task)
          const copied=task.spec.materials.map(m=>'第 '+m.advice.groupNumber+' 组 · 方案 A\n'+m.text).join('\n')
          const args={to_role_id:'frontend',idempotency_key:'one',task:'只读核对。\n'+pasted,
            expected_deliverable:'保留顺序。\n'+copied.replaceAll('\n','\r\n'),
            done_when:'检查标点。\n本批盲选固定编号：方案 A（用户已选）\n相同的短标题'}
          const delivery=tool('delegate_task',args)
          assert.equal(tool('delegate_task',args).task_id,delivery.task_id)
        }
      }
      return {text:'已处理'}
    }
  })})
  await engine.init()
  t.after(()=>engine.close())
  async function send(request) {
    const cid=engine.send({project,roleId:'manager',...request})
    for(let i=0;i<300;i++) {
      const status=engine.store.one('SELECT status FROM conversations WHERE id=?',cid).status
      if(status==='completed')return cid
      assert.notEqual(status,'failed',engine.snapshot().events.find(e=>e.type==='error')?.payload.text)
      await sleep(10)
    }
    assert.fail('派工未完成')
  }
  const db=engine.store
  async function compare(text,conversationId) {
    const cid=await send({conversationId,text,independent:true,mentions:['idea','audit']})
    const inbox=db.one("SELECT * FROM events WHERE type='inbox' AND conversationId=? ORDER BY seq DESC",cid)
    const vote=recordAdviceChoice(db,{conversationId:cid,inboxId:inbox.id,choice:'a'})
    const [a,b]=inbox.payload.receiptIds.map(id=>db.one('SELECT * FROM events WHERE id=?',id))
    const result=db.one("SELECT id FROM events WHERE type='result' AND attemptId=?",a.attemptId)
    return {cid,inbox,vote,a,b,result}
  }
  return {engine,db,dbPath,send,compare,received}
}

function quote(e,eventId=e.id) {
  return {kind:'quote',eventId,text:e.payload.summary,roleName:'错误作者',
    advice:{inboxId:'伪造',receiptId:'伪造',selected:false,slot:'B',groupNumber:999}}
}

for(const sameText of [false,true])test('两组同选 A，倒序组合、经理转写和重启后按真实来源区分'+(sameText?'相同原文':'同名方案'),async t=>{
  const {engine,db,dbPath,send,compare,received}=await fixture(t,sameText)
  const one=await compare('筛选建议'),two=await compare('定位建议',one.cid)
  const requests=[quote(two.a,two.result.id),quote(one.a),quote(two.a),quote(one.a,one.result.id)]
  const materials=resolveFeedback(db,'',one.cid,requests)
  assert.deepEqual(materials.map(m=>m.eventId),[two.result.id,one.a.id])
  assert.deepEqual(materials.map(m=>m.advice),[two,one].map(({inbox,a},i)=>({
    inboxId:inbox.id,receiptId:a.id,selected:true,slot:'A',groupNumber:2-i
  })))
  assert.ok(materials.every(m=>m.roleName!=='错误作者'))
  const single=resolveFeedback(db,'',one.cid,[quote(two.a),quote(two.b)])
  assert.ok(single.every(m=>!Object.hasOwn(m.advice,'groupNumber')))
  assert.match(feedbackInstructions({spec:{materials:single}}),/本批盲选固定编号：方案 B（未选中/)
  await send({conversationId:one.cid,text:'请交给设计师核对',mentions:['frontend'],materials:requests})
  for(const prompt of [received.manager,received.frontend]) {
    assert.ok(prompt.indexOf('第 2 组 · 方案 A')<prompt.indexOf('第 1 组 · 方案 A'))
    for(const m of materials) {
      const label='第 '+m.advice.groupNumber+' 组 · 方案 A（用户已选）'
      assert.equal(prompt.split(label).length-1,1)
      assert.equal(prompt.split(m.eventId+'（以下为逐字原文）：\n'+m.text).length-1,1)
      assert.equal(prompt.split(m.text.split('\n')[1]).length-1,sameText?2:1)
    }
  }
  for(const group of [one,two]) {
    assert.ok(!received.frontend.includes(group.b.id))
    if(!sameText)assert.ok(!received.frontend.includes(group.b.payload.summary.split('\n')[1]))
  }
  await engine.close()
  const read=new Journal(dbPath)
  try {
    const {events,tasks}=read.snapshot()
    assert.deepEqual(events.filter(e=>e.type==='advice_choice'),[one.vote,two.vote])
    assert.deepEqual(resolveFeedback(read,'',one.cid,requests),materials)
    const [designer,...others]=tasks.filter(task=>task.roleId==='frontend')
    assert.equal(others.length,0)
    assert.deepEqual(designer.spec.materials,materials)
    assert.deepEqual(read.task(designer.parentId).spec.materials,materials)
    const delegated=events.find(e=>e.type==='delegated'&&e.payload.taskId===designer.id)
    assert.deepEqual(delegated.payload.materials,materials)
    assert.ok(designer.spec.task.startsWith('只读核对。'))
    assert.ok(designer.spec.expected_deliverable.startsWith('保留顺序。'))
    assert.ok(designer.spec.done_when.startsWith('检查标点。'))
    assert.ok(designer.spec.done_when.endsWith('【见派工材料】'))
    for(const key of ['task','expected_deliverable','done_when'])
      assert.doesNotMatch(designer.spec[key],/相同的短标题|具体的设计意见|本批盲选|方案 A/)
  } finally { read.close() }
})

test('按本会话接回顺序保留不完整组的编号，跨会话和重复接回不能冒用来源',async t=>{
  const {db,compare}=await fixture(t)
  const first=await compare('筛选建议'),other=await compare('另一会话')
  const parent=db.task(first.inbox.taskId)
  db.event(parent,null,'inbox',{children:['单独一人']})
  db.event(parent,null,'inbox',{children:['成功','失败']})
  const last=await compare('定位建议',first.cid)
  const resolve=(...sources)=>resolveFeedback(db,'',first.cid,sources.map(s=>quote(s)))
  assert.equal(adviceGroupNumbers(db,other.cid).get(other.inbox.id),1)
  assert.deepEqual(resolve(last.b,first.a).map(m=>[m.advice.groupNumber,m.advice.selected]),[[3,false],[1,true]])
  assert.throws(()=>resolve(first.a,other.a),/本次会话/)
  db.event(parent,first.inbox.attemptId,'inbox',first.inbox.payload)
  assert.throws(()=>resolve(first.a,last.a),/多条接回/)
})

test('更换原生会话时只从历史答复去除完整重复引用，保留用户手写要求、片段和原记录',async t=>{
  const {db,compare,send,received}=await fixture(t)
  const first=await compare('定位建议'),next=await compare('筛选建议',first.cid)
  const original=first.a.payload.summary
  const records=[
    ['user','手写要求\n'+original],
    ['answer','重抄整份建议\n'+original],
    ['answer','第 1 组 · 方案 A 另一个问题也谈到 '+original.split('\n')[0]],
    ['error','错误原文 '+original],
  ]
  const parent=db.task(next.inbox.taskId)
  for(const [type,text] of records)db.event(parent,null,type,{text})
  const userText='按手写要求核对 '+original
  await send({conversationId:first.cid,text:userText,mentions:['frontend'],materials:[quote(first.a),quote(next.a)]})
  const [history,request]=received.manager.split('已保存的历史交接材料：')[1].split('\n用户原话：\n')
  const excerpt=JSON.parse(history).slice(-records.length)
  assert.deepEqual(excerpt.map(e=>e.text),[records[0][1],'重抄整份建议\n【见派工材料第1项】',records[2][1],records[3][1]])
  assert.ok(request.startsWith(userText))
  const saved=db.rows("SELECT payloadJson FROM events WHERE taskId=? AND attemptId IS NULL ORDER BY seq DESC LIMIT 4",parent.id)
  assert.deepEqual(saved.reverse().map(e=>e.payload.text),records.map(([,text])=>text))
})
