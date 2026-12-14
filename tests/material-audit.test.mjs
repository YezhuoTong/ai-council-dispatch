import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { Engine } from '../src/main/application/engine.mjs'
import { materialAudit } from '../src/main/application/material-audit.mjs'
import { feedbackInstructions } from '../src/main/application/feedback-materials.mjs'
import { citeCheckRun } from '../src/main/application/check-material.mjs'
import { Journal } from '../src/main/storage/journal.mjs'

const digest=value=>createHash('sha256').update(value).digest('hex')
const summary='定位反馈 🧭\r\n按原样保留 $& 和 [A-Z]。'
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==','base64')

test('同文、嵌套引用和复验记录各按完整输入独立计数，截图同时匹配 ID 和摘要',()=>{
  const quote={kind:'quote',eventId:'one',text:summary,roleName:'点子王'}
  const check={kind:'check',runId:'test',summary:'复验结果 12 元'}
  const capture={kind:'capture',captureId:'screen',sha256:digest(png),url:'http://localhost:3000/',width:1,height:1}
  const excerpt=summary.split('\r\n')[1]
  const task={runtime:'codex',spec:{materials:[
    quote,capture,check,{...quote,eventId:'two'},{...quote,eventId:'three',text:excerpt}
  ]}}
  const block=feedbackInstructions(task)
  const images=[capture,{...capture,sha256:digest('其他截图')},{...capture,captureId:'other'},capture]
  const prompt=block+'\n'+block+'\n'+summary+'\n'+check.summary
  assert.deepEqual(materialAudit(task,prompt,images),{v:1,blockCount:2,imageCount:4,items:[
    {kind:'quote',id:'one',sha256:digest(summary),occurrences:5},
    {kind:'capture',id:'screen',sha256:digest(png),occurrences:2},
    {kind:'check',id:'test',sha256:digest(check.summary),occurrences:3},
    {kind:'quote',id:'two',sha256:digest(summary),occurrences:5},
    {kind:'quote',id:'three',sha256:digest(excerpt),occurrences:7},
  ]})
  const missing=materialAudit(task,summary.replace('\r\n','\n'),[])
  assert.equal(missing.blockCount,0)
  assert.deepEqual(missing.items.map(x=>x.occurrences),[0,0,0,0,1])
  const acp={...task,runtime:'antigravity'}
  const textOnly=materialAudit(acp,feedbackInstructions(acp),[])
  assert.equal(textOnly.blockCount,1)
  assert.equal(textOnly.imageCount,0)
  assert.equal(textOnly.items[1].occurrences,0)
})

for(const fail of [false,true])test('首投核对仅随成功返回写入原轮次，续接不重复记录，设计师'+(fail?'调用失败':'正常交付'),async t=>{
  const dir=mkdtempSync(join(tmpdir(),'dispatch-material-audit-'))
  const project=join(dir,'DemoNotebook'),dbPath=join(dir,'dispatch.sqlite')
  mkdirSync(project)
  const roles=['manager','frontend'].map(id=>({
    id,name:id,description:id,runtime:'codex',access:'read-only',canDelegate:id==='manager'
  }))
  const inputs=[]
  const engine=new Engine({dbPath,getRoles:()=>roles,openRuntime:async opts=>({
    id:opts.sessionId??randomUUID(),capabilities:{resume:true},async close(){},
    async prompt(input,{images}) {
      const taskId=input.match(/task_id=([0-9a-f-]+)/)[1]
      const {task,attemptId}=engine.active.get(taskId)
      const purpose=engine.store.one('SELECT purpose FROM attempts WHERE id=?',attemptId).purpose
      const tool=(name,args)=>engine.tool({taskId,attemptId},name,args)
      const report=text=>tool('report_result',{task_id:taskId,summary:text,checks:[],artifact_refs:[],unresolved:[]})
      const before=engine.store.one("SELECT count(*) n FROM events WHERE type='turn_completed' AND attemptId=?",attemptId)
      inputs.push({input,images,attemptId,purpose,before:before.n})
      if(task.parentId) {
        if(fail)throw Error('模拟前端运行时中断')
        report('已核对')
      } else if(!task.spec.materials)report(summary)
      else if(purpose==='user')tool('delegate_task',{to_role_id:'frontend',idempotency_key:'one',
        task:'只核对，不修改页面。\n'+summary,expected_deliverable:'回执',done_when:'逐项检查'})
      return {text:'本轮结束'}
    }
  })})
  await engine.init()
  t.after(()=>engine.close())
  async function send(request) {
    const cid=engine.send({project,roleId:'manager',...request})
    for(let i=0;i<300;i++) {
      const status=engine.store.one('SELECT status FROM conversations WHERE id=?',cid).status
      if(['completed','needs_review'].includes(status))return cid
      assert.notEqual(status,'failed',engine.snapshot().events.find(e=>e.type==='error')?.payload.text)
      await sleep(10)
    }
    assert.fail('派工未完成')
  }
  const conversationId=await send({text:'给出建议'})
  const eventId=engine.snapshot().events.find(e=>e.type==='result').id
  const captureId=randomUUID(),url='http://127.0.0.1:3100/'
  const folder=join(dir,'preview-captures',conversationId)
  mkdirSync(folder,{recursive:true})
  writeFileSync(join(folder,captureId+'.png'),png)
  writeFileSync(join(folder,captureId+'.json'),JSON.stringify({id:captureId,conversationId,url,sha256:digest(png)}))
  const check=await citeCheckRun({getRun:()=>({
    bookmark:{name:'价格升序',tableLabel:'明细',url,controls:[],expected:[['PINE']]},
    run:{status:'passed',at:'2026-12-12',message:'一致',actual:[['PINE']]},
  })},engine.store,{conversationId,bookmarkId:'book',runId:'run'})
  const materials=[{kind:'capture',captureId,note:'核对这里'},{kind:'quote',eventId,text:summary},check]
  await send({conversationId,text:'给设计师核对，保留这份用户原话。\n'+summary,mentions:['frontend'],materials})
  await engine.close()
  const journal=new Journal(dbPath)
  try {
    const {events}=journal.snapshot()
    const completed=events.filter(e=>e.type==='turn_completed')
    assert.deepEqual(inputs.map(i=>i.purpose),['user','user','delegation','inbox'])
    assert.ok(inputs.every(i=>i.before===0))
    assert.equal(completed.length,fail?3:4)
    for(const [index,{input,attemptId,images}] of inputs.entries()) {
      const row=completed.find(e=>e.attemptId===attemptId)
      if(index===0 || index===3) {
        assert.deepEqual(row.payload,{text:'运行时报告本轮结束',streamed:false})
        continue
      }
      if(fail && index===2) {
        assert.equal(row,undefined)
        assert.ok(events.some(e=>e.type==='error' && e.attemptId===attemptId && e.payload.text==='模拟前端运行时中断'))
        continue
      }
      assert.deepEqual(images.map(m=>m.captureId),[captureId])
      assert.equal(input.split(summary).length-1,index===1?2:1)
      assert.deepEqual(row.payload.materialAudit,{v:1,blockCount:1,imageCount:1,items:[
        {kind:'capture',id:captureId,sha256:digest(png),occurrences:1},
        {kind:'quote',id:eventId,sha256:digest(summary),occurrences:index===1?2:1},
        {kind:'check',id:'run',sha256:digest(check.summary),occurrences:1},
      ]})
    }
    assert.doesNotMatch(JSON.stringify(completed),/定位反馈|价格升序|base64|核对这里/)
  } finally {journal.close()}
})
