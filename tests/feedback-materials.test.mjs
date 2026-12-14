import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { setTimeout as sleep } from 'node:timers/promises'
import { Engine } from '../src/main/application/engine.mjs'
import { openCodex } from '../src/main/runtimes/codex.mjs'

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==','base64')
const digest = createHash('sha256').update(png).digest('hex')

test('引用与截图绑定会话、原生回执和实际像素，委派无需模型重写，续接不重复发图',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'dispatch-feedback-'))
  const project=join(dir,'project')
  mkdirSync(project)
  const roles=[
    {id:'pm',name:'项目经理',description:'组织任务',canDelegate:true,runtime:'codex',access:'read-only'},
    {id:'designer',name:'前端设计师',description:'设计',runtime:'codex',access:'workspace-write'}
  ]
  const seen=[]
  const receipt={summary:'第一条统一数字。第二条加入筛选。',artifact_refs:[],checks:['列表可见'],unresolved:[]}
  const engine=new Engine({dbPath:join(dir,'test.sqlite'),getRoles:()=>roles,
    openRuntime:async opts=>({id:opts.sessionId || randomUUID(),capabilities:{resume:true},
      async prompt(input,{images}){
        const id=input.match(/task_id=([0-9a-f-]+)/)[1]
        const live=engine.active.get(id)
        const binding={taskId:id,attemptId:live.attemptId}
        seen.push({role:live.task.roleId,input,images})
        if (input.includes('用户原话：\n先提供两条建议')) engine.tool(binding,'report_result',{...receipt,task_id:id})
        if (input.includes('用户原话：\n转交设计师')) {
          const args={to_role_id:'designer',task:'核对材料',expected_deliverable:'原生回执',done_when:'原样读到用户选定的内容',idempotency_key:'one'}
          const a=engine.tool(binding,'delegate_task',args)
          assert.equal(engine.tool(binding,'delegate_task',args).task_id,a.task_id)
        }
        if (live.task.roleId==='designer') engine.tool(binding,'report_result',{...receipt,task_id:id})
        return {text:'已处理'}
      },async close(){}})})
  await engine.init()
  t.after(()=>engine.close())
  const done=async cid=>{
    for(let i=0;i<200;i++){
      const current=engine.snapshot().conversations.find(c=>c.id===cid)
      if (current.status==='completed') return
      assert.notEqual(current.status,'failed')
      await sleep(12)
    }
    assert.fail('未完成派工')
  }
  const conversationId=engine.send({project,text:'先提供两条建议',roleId:'pm'})
  await done(conversationId)
  const event=engine.snapshot().events.find(e=>e.type==='result')
  const quote={kind:'quote',eventId:event.id,text:'第二条加入筛选。'}
  const captureId=randomUUID()
  const captureDir=join(dir,'preview-captures',conversationId)
  mkdirSync(captureDir,{recursive:true})
  const metadata={id:captureId,conversationId,sha256:digest,url:'http://127.0.0.1:3100/',width:1,height:1}
  writeFileSync(join(captureDir,captureId+'.json'),JSON.stringify(metadata))
  const pngFile=join(captureDir,captureId+'.png')
  writeFileSync(pngFile,png)
  const capture={kind:'capture',captureId,note:'核对选区'}
  const send=(materials,cid=conversationId)=>engine.send({conversationId:cid,project,text:'转交设计师',roleId:'pm',mentions:['designer'],materials})
  const another=engine.send({project,text:'另一次会话',roleId:'pm'})
  await done(another)
  assert.throws(()=>send([quote],another),/本次会话/)
  assert.throws(()=>send([capture],another),/本次会话/)
  assert.throws(()=>send([{...quote,text:'伪造的文本'}]),/原文/)
  assert.throws(()=>send([{...capture,captureId:'../wrong'}]),/编号/)
  const count=engine.snapshot().tasks.length
  writeFileSync(pngFile,Buffer.concat([png,Buffer.from('x')]))
  assert.throws(()=>send([capture]),/不符/)
  assert.equal(engine.snapshot().tasks.length,count)
  writeFileSync(pngFile,png)
  send([quote,capture])
  await done(conversationId)
  const state=engine.snapshot()
  const child=state.tasks.find(t=>t.roleId==='designer')
  const parent=state.tasks.find(t=>t.id===child.parentId)
  assert.deepEqual(child.spec.materials,parent.spec.materials)
  assert.equal(child.spec.materials[0].taskId,event.taskId)
  assert.equal(child.spec.materials[0].roleName,'项目经理')
  assert.equal(child.spec.materials[1].sha256,digest)
  const received=seen.filter(turn=>turn.images.length)
  assert.deepEqual(received.map(t=>t.role),['pm','designer'])
  assert.ok(received.every(t=>t.input.includes(quote.text) && t.input.includes(capture.note)))
  assert.ok(received.every(t=>t.images[0].url==='data:image/png;base64,'+png.toString('base64')))
  assert.ok(!JSON.stringify(state).includes(png.toString('base64')))
})

test('Codex turn/start 接收原生 image 项并仅记录指纹与原生轮次',async()=>{
  const events=[], payloads=[]
  const cwd=process.cwd()
  const connect=(_exe,_args,listener)=>({
    async request(method,params){
      switch(method) {
        case 'account/read': return {account:{type:'chatgpt'}}
        case 'config/read': return {config:{}}
        case 'thread/start': return {thread:{id:'thread'},model:'fixture',sandbox:{type:'readOnly'},cwd}
        case 'turn/start':
          payloads.push(params)
          setImmediate(()=>listener.onEvent('turn/completed',{threadId:'thread',turn:{id:'turn',status:'completed'}}))
          return {turn:{id:'turn'}}
        default: return {}
      }
    },notify(){},async close(){}})
  const session=await openCodex({executable:'codex',cwd,access:'read-only',onEvent:(type,payload)=>events.push({type,payload})},connect)
  const url='data:image/png;base64,'+png.toString('base64')
  const captureId=randomUUID()
  await session.prompt('看这张框选图',{images:[{captureId,sha256:digest,url}]})
  assert.deepEqual(payloads[0].input,[{type:'text',text:'看这张框选图'},{type:'image',url}])
  assert.deepEqual(events.find(e=>e.type==='image_input')?.payload,{method:'turn/start',status:'accepted',turnId:'turn',sessionId:'thread',images:[{captureId,sha256:digest}]})
  assert.ok(!JSON.stringify(events).includes(url))
  await session.close()
})
