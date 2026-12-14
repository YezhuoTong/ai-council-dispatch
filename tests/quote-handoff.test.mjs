import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdirSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { Engine } from '../src/main/application/engine.mjs'
import { feedbackInstructions, resolveFeedback } from '../src/main/application/feedback-materials.mjs'
import { quoteFreeAgreement, quoteReferences } from '../src/main/application/quote-handoff.mjs'

const quote={kind:'quote',roleName:'审查官',eventId:randomUUID(),text:'给绿框加个定位标记\n点击摘要名称后显示「已从摘要定位」，失焦即隐藏。',advice:{slot:'B',selected:false}}
const spec={task:'核对此次引用，不修改任何文件。',expected_deliverable:'报告核对结果',done_when:'检查标点和换行',input_refs:['index.html']}

test('平台标注、原文、拆开的标题和正文只留在材料内，保留约束和文件',()=>{
  const header=feedbackInstructions({spec:{materials:[quote]}}).split('\n').slice(1).join('\n')
  const [title,body]=quote.text.split('\n')
  const input={...spec,task:spec.task+'\n'+header,expected_deliverable:'只读，核对 '+title,done_when:'保留文件。\n'+body}
  const out=quoteFreeAgreement(input,[quote])
  assert.equal(out.input_refs,input.input_refs)
  assert.ok(out.task.startsWith(spec.task))
  assert.ok(out.expected_deliverable.startsWith('只读，核对'))
  assert.ok(out.done_when.startsWith('保留文件。'))
  for(const s of [title,body,quote.eventId,'本批盲选固定编号'])assert.ok(!JSON.stringify(out).includes(s))
  assert.equal(input.task,spec.task+'\n'+header)
  assert.deepEqual(quoteFreeAgreement(spec,[]),spec)
  assert.deepEqual(quoteFreeAgreement(spec,[{kind:'capture',note:spec.task}]),spec)
})

test('折行、转义换行和正则特殊符号按字面处理，短词不会破坏其他要求',()=>{
  const text='原样显示 /a[0-9]+/\n保留 * 与 $& 和 $1。'
  const reference=quoteReferences([{...quote,text},{...quote,eventId:randomUUID(),text:'价格'}])
  for(const copy of [text,text.replace('\n','\r\n'),text.replace('\n',' '),text.replace('\n','\\n')]){
    assert.equal(reference('只核对 “'+copy+'”，保留价格排序。'),'只核对 “【见派工材料第1项】”，保留价格排序。')
  }
  assert.equal(reference('核对“价格”，保留价格排序。'),'核对“【见派工材料第2项】”，保留价格排序。')
  assert.equal(reference('保持价格排序，核对 index.html。'),'保持价格排序，核对 index.html。')
})

for(const mode of ['resume','fresh','missing']){
  test('补回执时不重发已收到的原文，也不把其他任务的历史带给设计师 · '+mode,async t=>{
    const dir=mkdtempSync(join(tmpdir(),'dispatch-recover-')),project=join(dir,'project')
    mkdirSync(project)
    const roles=['manager','designer'].map(id=>({id,name:id,description:id,runtime:'codex',access:'read-only',canDelegate:id==='manager'}))
    const prompts=[]
    let designerSession
    const engine=new Engine({dbPath:join(dir,'test.sqlite'),getRoles:()=>roles,openRuntime:async opts=>{
      if(mode==='missing'&&designerSession&&opts.sessionId===designerSession)throw Error('session not found')
      const sessionId=opts.sessionId??randomUUID()
      return {id:sessionId,capabilities:{resume:mode!=='fresh'},async close(){},
        async prompt(input){
          const id=input.match(/task_id=([0-9a-f-]+)/)[1]
          const {task,attemptId}=engine.active.get(id)
          const binding={taskId:id,attemptId}
          const report=summary=>engine.tool(binding,'report_result',{task_id:id,summary,checks:[],artifact_refs:[],unresolved:[]})
          if(task.parentId){
            prompts.push(input)
            if(prompts.length===1){designerSession=sessionId;return {text:quote.text}}
            report('核对完成')
          }else if(input.includes('用户原话：\n给出建议'))report(quote.text)
          else if(input.includes('用户原话：\n转交核对')){
            engine.tool(binding,'delegate_task',{...spec,input_refs:[],task:spec.task+'\n'+quote.text,to_role_id:'designer',idempotency_key:'one'})
          }
          return {text:'仅限上级的历史记录'}
        }}
    }})
    await engine.init()
    t.after(()=>engine.close())
    async function waitForEnd(){
      for(let i=0;i<300;i++){
        const s=engine.snapshot()
        if(s.conversations[0].status==='completed')return s
        assert.notEqual(s.conversations[0].status,'failed',s.events.find(e=>e.type==='error')?.payload.text)
        await sleep(12)
      }
      assert.fail('任务未完成')
    }
    const conversationId=engine.send({roleId:'manager',project,text:'给出建议'})
    const {events}=await waitForEnd()
    const requests=events.filter(e=>['result','receipt'].includes(e.type)).map(e=>({kind:'quote',eventId:e.id,text:quote.text}))
    assert.equal(requests.length,2)
    assert.equal(resolveFeedback(engine.store,dir,conversationId,requests).length,1)
    engine.send({roleId:'manager',project,conversationId,text:'转交核对',mentions:['designer'],materials:requests})
    const state=await waitForEnd()
    assert.equal(prompts.length,2)
    assert.equal(state.tasks.find(t=>t.parentId).spec.materials.length,1)
    assert.ok(prompts[1].includes('只补充 report_result'))
    for(const line of quote.text.split('\n')){
      assert.equal(prompts[0].split(line).length-1,1)
      assert.equal(prompts[1].split(line).length-1,mode==='resume'?0:1)
    }
    assert.ok(!prompts[1].includes('仅限上级的历史记录'))
  })
}
