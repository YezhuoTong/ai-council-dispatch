import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdirSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { Engine } from '../src/main/application/engine.mjs'
import { recordAdviceChoice } from '../src/main/application/advice-choice.mjs'
import { Journal } from '../src/main/storage/journal.mjs'

const proposals={
  idea:'定位后的行标记\n点击摘要名称时在对应行显示“已定位”，失焦后移除标记。',
  audit:'为价格列显示排序方向\n点击表头时显示“从低到高”或“从高到低”，并同步下拉选项。'
}

for (const choice of ['neither','both']) {
  const scenario=choice==='neither'?'暂不选后手动引用 B':'都选后引用 A 和 B'
  test(scenario+'，经理在三个字段重抄建议时，设计师只从材料收到一次原文',async t=>{
    const dir=mkdtempSync(join(tmpdir(),'dispatch-quote-'))
    const project=join(dir,'DemoNotebook'),dbPath=join(dir,'dispatch.sqlite')
    mkdirSync(project)
    const roles=['manager','idea','audit','frontend'].map(id=>({
      id,name:id,description:id,runtime:id==='idea'?'antigravity':'codex',access:'read-only',canDelegate:id==='manager'
    }))
    const inputs=[]
    // Only the provider is simulated. The engine builds both deliveries and the designer's prompt.
    const engine=new Engine({dbPath,getRoles:()=>roles,openRuntime:async opts=>({
      id:opts.sessionId??randomUUID(),capabilities:{resume:true},async close(){},
      async prompt(input){
        const taskId=input.match(/task_id=([0-9a-f-]+)/)[1]
        const {task,attemptId}=engine.active.get(taskId)
        const tool=(name,args)=>engine.tool({taskId,attemptId},name,args)
        if(task.roleId==='manager' && input.includes('用户原话：')){
          if(task.spec.independent){
            for(const to of task.allowed) tool('delegate_task',{to_role_id:to,idempotency_key:to,
              task:'给出建议',expected_deliverable:'原生回执',done_when:'列出依据'})
          } else {
            const copied=task.spec.materials.map(m=>'本批盲选固定编号：方案 '+m.advice.slot+
              (m.advice.selected?'（用户已选）。':'（未选中，仅按本次明确要求引用）。')+'\n'+m.text).join('\n\n')
            const args={to_role_id:'frontend',idempotency_key:'verify',
              task:'只读核对，不修改任何文件。\n'+copied,
              expected_deliverable:'仅交回核对结果。\r\n'+copied.replaceAll('\n','\r\n'),
              done_when:copied+'\n检查标点和换行。'}
            const sent=tool('delegate_task',args)
            assert.equal(tool('delegate_task',args).task_id,sent.task_id)
          }
        } else if(task.parentId){
          if(task.roleId==='frontend') inputs.push(input)
          tool('report_result',{task_id:taskId,summary:proposals[task.roleId]??'核对完成',artifact_refs:[],checks:[],unresolved:[]})
        }
        return {text:'已处理'}
      }
    })})
    await engine.init()
    t.after(()=>engine.close())
    async function send(request){
      const conversationId=engine.send({project,roleId:'manager',...request})
      for(let i=0;i<300;i++){
        const state=engine.snapshot()
        if(state.conversations[0].status==='completed')return conversationId
        assert.notEqual(state.conversations[0].status,'failed',state.events.find(e=>e.type==='error')?.payload.text)
        await sleep(10)
      }
      assert.fail('派工未完成')
    }
    const conversationId=await send({text:'比较两份设计建议',independent:true,mentions:['idea','audit']})
    const {events}=engine.snapshot(),inbox=events.find(e=>e.type==='inbox')
    const vote=recordAdviceChoice(engine.store,{conversationId,inboxId:inbox.id,choice})
    const pair=inbox.payload.receiptIds.map(id=>events.find(e=>e.id===id))
    const quoted=choice==='neither'?[pair[1]]:pair
    const materials=quoted.map(e=>({kind:'quote',eventId:e.id,text:e.payload.summary}))
    await send({text:'直接转交设计师核对',mentions:['frontend'],conversationId,materials})

    assert.equal(inputs.length,1)
    await engine.close()
    const read=new Journal(dbPath)
    try {
      const {tasks,attempts,events}=read.snapshot()
      assert.deepEqual(events.filter(e=>e.type==='advice_choice'),[vote])
      const child=tasks.find(t=>t.roleId==='frontend')
      const delegated=events.find(e=>e.type==='delegated'&&e.payload.taskId===child.id).payload
      const attempt=attempts.find(a=>a.taskId===child.id)
      assert.deepEqual(child.spec.materials,delegated.materials)
      assert.deepEqual(child.spec.materials.map(m=>m.eventId),quoted.map(e=>e.id))
      assert.ok(child.spec.task.includes('只读核对，不修改任何文件。'))
      assert.ok(child.spec.expected_deliverable.includes('仅交回核对结果。'))
      assert.ok(child.spec.done_when.includes('检查标点和换行。'))
      for(const [i,e] of pair.entries()){
        const slot=i?'B':'A', included=quoted.includes(e)
        for(const line of e.payload.summary.split('\n')){
          assert.equal(inputs[0].split(line).length-1,included?1:0,'设计师收到的方案 '+slot+' 行数不符：'+line)
          for(const record of [child.spec,delegated]){
            for(const key of ['task','expected_deliverable','done_when'])assert.ok(!record[key].includes(line))
          }
          assert.ok(!child.title.includes(line)&&!attempt.input.includes(line))
        }
        if(!included){assert.ok(!inputs[0].includes(e.id)); continue}
        const material=child.spec.materials.find(m=>m.eventId===e.id)
        assert.deepEqual(material.advice,{inboxId:inbox.id,receiptId:e.id,slot,selected:choice==='both'})
        assert.equal(material.text,e.payload.summary)
        const mark='本批盲选固定编号：方案 '+slot+(choice==='both'?'（用户已选）':'（未选中，仅按本次明确要求引用）')
        assert.equal(inputs[0].split(mark).length-1,1)
        assert.ok(inputs[0].includes(e.id+'（以下为逐字原文）：\n'+e.payload.summary))
      }
    } finally { read.close() }
  })
}
