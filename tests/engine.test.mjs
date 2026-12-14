import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, realpathSync, symlinkSync, linkSync, renameSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawn, execFileSync } from 'node:child_process'
import { createInterface } from 'node:readline'
import { setTimeout as sleep } from 'node:timers/promises'
import { once } from 'node:events'
import { Engine } from '../src/main/application/engine.mjs'
import { ProjectInputs, listProjectInputs, selectProjectInputs } from '../src/main/application/project-inputs.mjs'

// Protocol fixtures run the actual engine, MCP executable, loopback and SQLite.
// Only the provider process is supplied by the test.
function fixture(t,openRuntime) {
  const root=mkdtempSync(join(tmpdir(),'Dispatch 状态验收 '))
  const project=join(root,'中文 项目')
  mkdirSync(project)
  const dbPath=join(root,'data','test.sqlite')
  const roles=[
    {id:'manager',name:'项目经理',description:'组织任务',canDelegate:true,runtime:'codex',access:'workspace-write',model:'fixture'},
    {id:'builder',name:'工程师',description:'实施',canDelegate:false,runtime:'antigravity',access:'workspace-write',model:'fixture'},
  ]
  const config={dbPath,getRoles:()=>roles,getSettings:()=>({}),openRuntime}
  const engine=new Engine(config)
  t.after(()=>engine.close())
  return {engine,project:realpathSync.native(project),dbPath,config}
}
test('主职位不能给自己或在不具备委派能力时发起派工，失败时不产生任务', t => {
  const {engine,project}=fixture(t,()=>assert.fail('不能启动运行时'))
  assert.throws(()=>engine.send({project,text:'工作',roleId:'manager',mentions:['manager']}),/自己/)
  assert.throws(()=>engine.send({project,text:'工作',roleId:'builder',mentions:['manager']}),/不能派工/)
  assert.equal(engine.snapshot().tasks.length,0)
})
async function until(read,predicate=Boolean) {
  for(let n=0;n<500;n++) {const result=read();if(predicate(result))return result;await sleep(20)}
  throw Error('等待 fixture 超时')
}
function client(bridge) {
  const child=spawn(bridge.command,bridge.args,{env:{...process.env,...bridge.env},windowsHide:true,stdio:'pipe'})
  const pending=new Map()
  let seq=0
  createInterface({input:child.stdout}).on('line',line=>{
    const r=JSON.parse(line);pending.get(r.id)?.(r);pending.delete(r.id)
  })
  const call=(method,params)=>new Promise(resolve=>{
    const id=++seq;pending.set(id,resolve);child.stdin.write(JSON.stringify({jsonrpc:'2.0',id,method,params})+'\n')
  })
  return {call,close:()=>child.stdin.end(),async tool(name,args) {
    const {result,error}=await call('tools/call',{name,arguments:args})
    if(error || result?.isError) throw Error(error?.message??result.content[0].text)
    return JSON.parse(result.content[0].text)
  }}
}
const delegate={to_role_id:'builder',task:'生成一个中文验证文件',input_refs:[],expected_deliverable:'结果.txt',done_when:'读取后检查正文',idempotency_key:'build-1'}
const report=(task_id,refs=[])=>({task_id,summary:'已交付',artifact_refs:refs,checks:['读取正文'],unresolved:[]})
const taskId=prompt=>prompt.match(/task_id=([0-9a-f-]+)/)[1]

test('no attachment: effective project references reach Antigravity; omitted and empty refs replay one dispatch',async t=>{
  let turns=0,childPrompt='',childRefs
  const {engine,project}=fixture(t,async opts=>({id:opts.sessionId??crypto.randomUUID(),async prompt(input){
    if(opts.runtime==='codex' && !turns++) {
      const listing=await call(opts,'list_project_files',{query:'样例数据'})
      assert.ok(listing.files.some(f=>f.path==='sample.json'))
      assert.ok(!JSON.stringify(listing).includes('DO_NOT_SEND_FILE_BODY'))
      opts.onEvent('tool',{status:'completed',readPaths:['sample.json']})
      const spec={...delegate,task:'结合当前页面、固定样例数据提出两个结构建议',expected_deliverable:'两条建议'}
      delete spec.input_refs
      const first=await call(opts,'delegate_task',spec)
      writeFileSync(join(project,'other.csv'),'added after dispatch')
      assert.equal((await call(opts,'delegate_task',{...spec,input_refs:[]})).task_id,first.task_id)
      await assert.rejects(call(opts,'delegate_task',{...spec,input_refs:['other.csv']}),/不同任务/)
    } else if(opts.runtime==='antigravity'){
      childPrompt=input;childRefs=opts.inputRefs
      await assert.rejects(call(opts,'list_project_files',{}),/无权/)
      await call(opts,'report_result',report(taskId(input)))
    }
    return {text:'已处理'}
  },async close(){}}))
  writeFileSync(join(project,'index.html'),'DO_NOT_SEND_FILE_BODY')
  writeFileSync(join(project,'sample.json'),'{"value":42}')
  writeFileSync(join(project,'unrelated.md'),'无关')
  await engine.init()
  engine.send({project,text:'给当前页面与固定样例数据提出两个改进建议',roleId:'manager',mentions:['builder']})
  const s=await until(()=>engine.snapshot(),s=>s.conversations[0].status==='completed')
  assert.equal(s.tasks.length,2)
  assert.deepEqual(new Set(childRefs),new Set(['index.html','sample.json']))
  assert.ok(childPrompt.includes('index.html') && childPrompt.includes('sample.json') && !childPrompt.includes('DO_NOT_SEND_FILE_BODY'))
  assert.match(childPrompt,/call_mcp_tool.*dispatch.*report_result/)
  const definition=JSON.parse(childPrompt.split('参数定义：')[1].split('\n')[0])
  assert.deepEqual(definition.required,['task_id','summary','artifact_refs','checks','unresolved'])
  assert.equal(definition.additionalProperties,false)
  assert.ok(!childPrompt.includes('.gemini') && !childPrompt.includes('DISPATCH_TOKEN'))
  const delegated=s.events.find(e=>e.type==='delegated').payload
  assert.deepEqual(delegated.input_refs,childRefs)
  assert.ok(delegated.input_ref_sources.some(r=>r.path==='sample.json' && r.source==='observed_read'))
  assert.deepEqual(s.events.find(e=>e.type==='user').payload.refs,[])
})

test('explicit attachments, filename selection and distinct requested material types are preserved without padding',()=>{
  const cwd=realpathSync.native(mkdtempSync(join(tmpdir(),'Dispatch 范围 ')))
  for(const name of ['sample.json','index.html','image.png','secrets.json','template.css','irrelevant.md'])writeFileSync(join(cwd,name),name)
  const selected=selectProjectInputs({cwd,task:'以只读方式根据当前页面与样例数据提出结构建议',selected:['sample.json'],attachments:['image.png']})
  assert.deepEqual(selected.map(item=>item.path),['image.png','sample.json','index.html'])
  const only=selectProjectInputs({cwd,task:'只使用 sample.json 给出两个建议',background:'项目页面、样例数据和说明文档',selected:['sample.json']})
  assert.deepEqual(only.map(item=>item.path),['sample.json'])
  assert.deepEqual(selectProjectInputs({cwd,task:'说一个简短的笑话',observed:['sample.json']}),[])
  assert.throws(()=>selectProjectInputs({cwd,task:'查看项目',selected:['secrets.json']}),/排除/)
  const manual=selectProjectInputs({cwd,task:'只用这个附件',attachments:['secrets.json'],selected:['secrets.json']})
  assert.deepEqual(manual.map(item=>item.path),['secrets.json'])
})

test('only the requested project path may be auto-selected, even when missing or excluded',()=>{
  const cwd=realpathSync.native(mkdtempSync(join(tmpdir(),'Dispatch 单文件 ')))
  mkdirSync(join(cwd,'src'))
  mkdirSync(join(cwd,'demo','src'),{recursive:true})
  for(const name of ['src/app.html','demo/src/app.html','index.html','sample.json','secrets.json'])writeFileSync(join(cwd,name),name)
  const selected=task=>selectProjectInputs({cwd,task,background:'核对项目页面与样例数据',inherited:['index.html','sample.json']}).map(f=>f.path)
  assert.deepEqual(selected('只使用 demo/src/app.html 检查页面'),['demo/src/app.html'])
  assert.deepEqual(selected('只使用 ./src/app.html 检查页面'),['src/app.html'])
  assert.deepEqual(selected('只使用 missing.json 核对数据'),[])
  assert.deepEqual(selected('只使用 secrets.json 核对数据'),[])
  assert.deepEqual(selected('只看附件中的样例数据'),[])
})

test('bounded file catalog respects actual Git parent exclusions, sensitive names, ignored directories and links',()=>{
  const repo=realpathSync.native(mkdtempSync(join(tmpdir(),'Dispatch Git 子目录 ')))
  execFileSync('git',['init','-q'],{cwd:repo,windowsHide:true})
  const cwd=join(repo,'项目')
  mkdirSync(cwd)
  writeFileSync(join(repo,'.gitignore'),'项目/ignored-*.json\n')
  writeFileSync(join(repo,'.git','info','exclude'),'项目/personal.csv\n')
  writeFileSync(join(cwd,'.gitignore'),'output/\n')
  mkdirSync(join(cwd,'output'));writeFileSync(join(cwd,'output','inner.json'),'ignore')
  for(const name of ['index.html','sample.json','ignored-data.json','personal.csv','service_account.json','.env','secrets.txt'])writeFileSync(join(cwd,name),'not transmitted')
  const external=join(repo,'other');mkdirSync(external);writeFileSync(join(external,'source.json'),'outside')
  linkSync(join(external,'source.json'),join(cwd,'hard.json'))
  symlinkSync(external,join(cwd,'linked'),process.platform==='win32'?'junction':'dir')
  assert.deepEqual(listProjectInputs(cwd).files.map(f=>f.path),['index.html','sample.json'])
  const catalog=new ProjectInputs(cwd)
  assert.deepEqual(catalog.explicit(['index.html','sample.json']),['index.html','sample.json'])
  for(const input of ['output/inner.json','hard.json','linked/source.json','personal.csv','ignored-data.json','service_account.json','.env','../other/source.json']) {
    assert.throws(()=>catalog.explicit([input]),input)
  }
})

test('attempt stores the complete resource snapshot; only confirmed native Codex skills leave the plain prompt',async t=>{
  const items=[
    {kind:'skill',id:'native',name:'原生技能',source:'原生技能/SKILL.md',body:'NATIVE-BODY'},
    {kind:'skill',id:'fallback',name:'文本技能',source:'文本技能/SKILL.md',body:'FALLBACK-BODY'},
    {kind:'rule',id:'local-rule',name:'项目规则',source:'rules.md',body:'RULE-BODY'},
  ]
  const sent=[]
  const {engine,project,config}=fixture(t,async opts=>({id:crypto.randomUUID(),nativeSkillIds:['native','local-rule'],
    async prompt(input){sent.push(input);assert.ok(!opts.nativeSkillCandidates.some(candidate=>candidate.body==='CHANGED-BODY'));return {text:'ok'}},async close(){}}))
  const snapshot={kind:'resource-snapshot',items}
  config.getContext=()=>snapshot
  config.getNativeSkillCandidates=()=>[items[0],{...items[1],body:'CHANGED-BODY'}]
  await engine.init()
  for(const roleId of ['manager','builder']) {
    const cid=engine.send({project,roleId,text:'验收上下文'})
    await until(()=>engine.snapshot().conversations.find(c=>c.id===cid).status,s=>s==='completed')
  }
  assert.ok(!sent[0].includes('NATIVE-BODY'))
  assert.ok(sent[1].includes('NATIVE-BODY'))
  assert.ok(sent.every(input=>input.includes('FALLBACK-BODY') && input.includes('RULE-BODY')))
  assert.ok(sent[0].includes('【skill · 普通文本上下文 · 文本技能】\n来源 文本技能/SKILL.md'))
  for(const attempt of engine.snapshot().attempts)assert.deepEqual(attempt.context,snapshot)
  config.getContext=()=>'旧格式正文 NATIVE-BODY'
  config.getNativeSkillCandidates=()=>[]
  const cid=engine.send({project,roleId:'manager',text:'验收旧格式'})
  await until(()=>engine.snapshot().conversations.find(c=>c.id===cid).status,s=>s==='completed')
  assert.ok(sent[2].includes('旧格式正文 NATIVE-BODY'))
})

test('real stdio MCP: deduplication, token scope, result gate, frozen artifact and one parent continuation',async t=>{
  let stage=0,childId,opens=0,peak=0,parentSession
  const calls=[]
  const {engine,project}=fixture(t,async opts=>{
    stage++;opens++;peak=Math.max(peak,opens)
    const number=stage
    const mcp=client(opts.bridge)
    await mcp.call('initialize',{protocolVersion:'2025-11-25'})
    const listed=await mcp.call('tools/list',{})
    assert.equal(listed.result.tools.length,4)
    assert.ok(!listed.result.tools.find(t=>t.name==='delegate_task').inputSchema.required.includes('input_refs'))
    let lateReport
    return {id:opts.sessionId??'native-'+number,capabilities:{resume:true},
      async prompt(input) {
        calls.push({input,rt:opts.runtime,sessionId:opts.sessionId})
        assert.ok(!input.includes(opts.bridge.env.DISPATCH_TOKEN))
        assert.equal(opts.cwd,project)
        const id=taskId(input)
        if(number===1) {
          parentSession='native-1'
          opts.onEvent('text',{text:'文档提到 @工程师，只是引用。'})
          const item=await mcp.tool('delegate_task',delegate)
          childId=item.task_id
          assert.equal((await mcp.tool('delegate_task',delegate)).task_id,childId)
          await assert.rejects(mcp.tool('delegate_task',{...delegate,task:'改成另一份'}),/不同任务/)
          return {text:'等待子任务'}
        }
        if(number===2) {
          assert.equal(id,childId)
          await assert.rejects(mcp.tool('report_result',report(engine.snapshot().tasks[0].id)),/当前授权任务/)
          writeFileSync(join(project,'结果.txt'),'冻结时正文')
          lateReport=report(id,['结果.txt'])
          // Inverse arrival order: deliver receipt after the native completion
          // signal but before the binding closes.
          return {text:'已写好'}
        }
        assert.equal(opts.sessionId,parentSession)
        assert.ok(input.includes('结果.txt'))
        writeFileSync(join(project,'结果.txt'),'父任务稍后编辑')
        return {text:'结果已核验'}
      },
      async close() {
        if(lateReport) {
          assert.equal(engine.snapshot().attempts.at(-1).state,'finishing')
          await mcp.tool('report_result',lateReport)
          await mcp.tool('report_result',lateReport)
          lateReport=null
        }
        opens--;mcp.close()
      },
    }
  })
  await engine.init()
  engine.send({project,text:'任务第一行\n第二行 @工程师',roleId:'manager',mentions:['builder']})
  const snap=await until(()=>engine.snapshot(),s=>s.conversations[0].status==='completed' || s.conversations[0].status==='failed')
  assert.equal(snap.conversations[0].status,'completed',JSON.stringify(snap.events.filter(e=>e.type==='error')))
  assert.equal(snap.tasks.length,2)
  assert.equal(peak,1)
  assert.equal(calls.length,3)
  assert.equal(calls[1].rt,'antigravity')
  assert.equal(snap.events.filter(e=>e.type==='receipt').length,1)
  assert.equal(snap.events.filter(e=>e.type==='inbox').length,1)
  assert.equal(readFileSync(snap.artifacts[0].frozenPath,'utf8'),'冻结时正文')
  engine.snapshot();engine.snapshot()
  assert.equal(stage,3)
})

test('native failure after receipt retains partial artifact, follow-up uses saved thread and failed action is never replayed',async t=>{
  let calls=0
  const {engine,project,config}=fixture(t,async opts=>{
    calls++
    return {id:'same-thread',async prompt(input) {
      if(calls===1) {
        writeFileSync(join(project,'partial.md'),'partial')
        const mcp=client(opts.bridge)
        try {
          await mcp.call('initialize',{})
          await mcp.tool('report_result',report(taskId(input),['partial.md']))
          assert.equal(engine.snapshot().artifacts.length,0)
        } finally {mcp.close()}
        throw Error('连接中断，发送结果未知')
      }
      assert.equal(opts.sessionId,'same-thread')
      return {text:'按用户新指示继续'}
    },close:async()=>{}}
  })
  await engine.init()
  const cid=engine.send({project,roleId:'manager',text:'写一个文档，引用 @工程师',mentions:[]})
  await until(()=>engine.snapshot().conversations[0].status,s=>s==='failed')
  assert.equal(engine.snapshot().artifacts[0].partial,1)
  await engine.close()
  const next=await new Engine(config).init()
  try {
    assert.equal(next.snapshot().tasks.length,1);assert.equal(calls,1)
    next.send({conversationId:cid,project,roleId:'manager',text:'检查现有文件即可'})
    await until(()=>next.snapshot().conversations[0].status,s=>s==='completed')
    assert.equal(next.snapshot().attempts.length,2)
  } finally {await next.close()}
})

test('root cancellation settles pending approval, revokes bearer and prevents queued child from starting',async t=>{
  let calls=0,cancels=0,resolvePrompt,bearer,escaped
  const {engine,project}=fixture(t,async opts=>{
    calls++;bearer=opts.bridge.env
    return {id:'root-native',async prompt() {
      const mcp=client(opts.bridge)
      try {await mcp.call('initialize',{});await mcp.tool('delegate_task',delegate)}
      finally {mcp.close()}
      escaped=await opts.onApproval({text:'测试批准卡'})
      await new Promise(resolve=>{resolvePrompt=resolve;setImmediate(resolve)})
      return {text:'已停止'}
    },async cancel(){cancels++;resolvePrompt?.()},async close(){}}
  })
  await engine.init()
  const cid=engine.send({project,text:'生成',roleId:'manager',mentions:['builder']})
  await until(()=>engine.snapshot().decisions.length)
  await engine.stop(cid)
  const final=engine.snapshot()
  assert.equal(calls,1);assert.equal(cancels,1)
  assert.equal(escaped,false)
  assert.equal(final.decisions[0].status,'denied')
  assert.ok(final.tasks.every(t=>t.status==='cancelled'))
  const response=await fetch(bearer.DISPATCH_ENDPOINT,{method:'POST',headers:{Authorization:'Bearer '+bearer.DISPATCH_TOKEN,'Content-Type':'application/json'},body:'{}'})
  assert.equal(response.status,401)
})

async function call(opts,name,args) {
  const response=await fetch(opts.bridge.env.DISPATCH_ENDPOINT,{method:'POST',
    headers:{Authorization:'Bearer '+opts.bridge.env.DISPATCH_TOKEN,'Content-Type':'application/json'},
    body:JSON.stringify({name,arguments:args})})
  const {value,error}=await response.json()
  if(error)throw Error(error)
  return value
}
for(const scenario of ['clean','conflict','dirty','non-git']) {
  test('two writers with '+scenario+' baseline preserve source and report integration outcome',async t=>{
    let active=0,peak=0,roots=0
    const cwds=[]
    const {engine,project}=fixture(t,async opts=>{
      return {id:opts.sessionId??crypto.randomUUID(),async prompt(input) {
        if(opts.runtime==='codex') {
          if(!roots++) {
            for(const file of ['first.txt','second.txt']) await call(opts,'delegate_task',{...delegate,task:file,idempotency_key:file})
          }
          return {text:'主轮结束'}
        }
        active++;peak=Math.max(active,peak)
        const seq=cwds.push(opts.cwd)
        if(['clean','conflict'].includes(scenario)) await until(()=>cwds.length===2)
        const file=scenario==='conflict'?'shared.txt':seq===1?'first.txt':'second.txt'
        writeFileSync(join(opts.cwd,file),'子任务 '+seq)
        await call(opts,'report_result',report(taskId(input),[file]))
        active--
        return {text:'已写好'}
      },close:async()=>{}}
    })
    if(scenario!=='non-git') {
      const git=(...args)=>execFileSync('git',['-c','user.name=Dispatch fixture','-c','user.email=fixture@localhost','-c','core.hooksPath=NUL',...args],{cwd:project,windowsHide:true,stdio:'pipe'})
      git('init','-q')
      writeFileSync(join(project,'readme.txt'),'初始内容')
      git('add','.');git('commit','-qm','baseline')
      if(scenario==='dirty')writeFileSync(join(project,'readme.txt'),'保留我的改动')
    }
    await engine.init()
    engine.send({project,text:'分工',roleId:'manager',mentions:['builder']})
    const snap=await until(()=>engine.snapshot(),s=>s.conversations[0].status===(scenario==='conflict'?'needs_review':'completed'))
    assert.equal(roots,2)
    if(['clean','conflict'].includes(scenario)) {
      assert.equal(peak,2);assert.equal(new Set(cwds).size,2);assert.ok(!cwds.includes(project))
      assert.equal(snap.workspaces.length,2)
      if(scenario==='clean')assert.ok(snap.workspaces.every(w=>w.state==='integrated'))
      else {
        const blocked=snap.workspaces.find(w=>w.state==='needs_review')
        assert.ok(blocked)
        assert.notEqual(readFileSync(join(project,'shared.txt'),'utf8'),readFileSync(join(blocked.cwd,'shared.txt'),'utf8'))
        assert.equal(snap.tasks.find(task=>task.id===blocked.taskId).status,'failed')
        assert.equal(snap.artifacts.find(a=>a.taskId===blocked.taskId).partial,1)
      }
    } else {
      assert.equal(peak,1);assert.deepEqual(cwds,[project,project])
      assert.equal(snap.workspaces.length,0)
      if(scenario==='dirty')assert.equal(readFileSync(join(project,'readme.txt'),'utf8'),'保留我的改动')
    }
    if(scenario!=='conflict') {
      assert.equal(readFileSync(join(project,'first.txt'),'utf8'),'子任务 1')
      assert.equal(readFileSync(join(project,'second.txt'),'utf8'),'子任务 2')
    }
  })
}
test('independent advisers receive the same input; the parent receives both results in a single continuation',async t=>{
  const inputs=[]
  let roots=0
  const {engine,project,config}=fixture(t,async opts=>({id:opts.sessionId??crypto.randomUUID(),async prompt(input) {
    if(opts.model==='fixture') {
      if(!roots++){
        for(const target of ['voiceA','voiceB']) {
          await call(opts,'delegate_task',{...delegate,to_role_id:target,idempotency_key:target,
            input_refs:target==='voiceA'?['brief.txt']:[],task:'仅想给 '+target+' 的不一致内容'})
          if(target==='voiceA')writeFileSync(join(project,'added.css'),'created between dispatches')
        }
      } else {
        assert.ok(input.includes('voiceA答复'));assert.ok(input.includes('voiceB答复'))
      }
      return {text:'汇总'}
    }
    inputs.push(input.split('上级职位指派的任务与验收约定：')[1])
    assert.deepEqual(new Set(opts.inputRefs),new Set(['brief.txt','index.html','sample.json']))
    await call(opts,'report_result',{...report(taskId(input)),summary:opts.model+'答复'})
    return {text:'完成'}
  },async close(){}}))
  for(const id of ['voiceA','voiceB'])config.getRoles().push({id,name:id,description:id,model:id,runtime:'codex',enabled:true,canDelegate:false,access:'read-only'})
  for(const name of ['brief.txt','index.html','sample.json'])writeFileSync(join(project,name),'test fixture')
  await engine.init()
  assert.throws(()=>engine.send({project,text:'结构',roleId:'manager',independent:true,mentions:['builder','voiceA']}),/只读/)
  engine.send({project,text:'结合项目样例数据与页面提出两个结构建议',roleId:'manager',independent:true,mentions:['voiceA','voiceB']})
  const s=await until(()=>engine.snapshot(),s=>s.conversations[0].status==='completed')
  assert.equal(roots,2);assert.equal(inputs.length,2);assert.equal(inputs[0],inputs[1]);assert.ok(!inputs[0].includes('不一致内容'))
  assert.equal(s.events.filter(e=>e.type==='inbox').length,1)
})
test('stopping remains visible until teardown; unconfirmed termination is recorded',async t=>{
  let unblock,start
  const started=new Promise(resolve=>{start=resolve})
  const {engine,project}=fixture(t,async ()=>({id:'stop',async prompt(){start();await new Promise(r=>{unblock=r});throw Error('连接断开')},
    async cancel(){await sleep(40);unblock()},async close(){throw Error('进程终止未获确认')}}))
  await engine.init()
  const cid=engine.send({project,text:'执行',roleId:'manager'})
  await started
  const stop=engine.stop(cid)
  assert.equal(engine.snapshot().conversations[0].status,'cancelling')
  await assert.rejects(engine.interrupt(cid,'停止中不能再接收插话'),/停止/)
  assert.equal(engine.store.one('SELECT count(*) AS n FROM notes').n,0)
  await stop
  const s=engine.snapshot()
  assert.equal(s.conversations[0].status,'interrupted')
  assert.equal(s.attempts[0].state,'termination_unconfirmed')
})

test('late native events and approval requests cannot reopen a finished task or write after shutdown',async t=>{
  let runtime
  const {engine,project}=fixture(t,async opts=>{
    runtime=opts
    return {id:'finished',async prompt(){return {text:'结束'}},async close(){}}
  })
  await engine.init()
  engine.send({project,text:'测试迟到的审批',roleId:'builder'})
  await until(()=>engine.snapshot().conversations[0].status,s=>s==='completed')
  const count=engine.snapshot().events.length
  runtime.onEvent('tool',{text:'迟到的原生工具事件'})
  const approval=runtime.onApproval({title:'迟到的编辑审批'})
  const snapshot=engine.snapshot()
  assert.equal(snapshot.conversations[0].status,'completed')
  assert.equal(snapshot.decisions.length,0)
  assert.equal(snapshot.events.length,count)
  assert.equal(await approval,false)
  await engine.close()
  assert.doesNotThrow(()=>runtime.onEvent('text',{text:'关闭后的输出'}))
  assert.equal(await runtime.onApproval({title:'关闭后的审批'}),false)
})

test('approval is released only after the decision transaction commits',async t=>{
  let allowed
  const {engine,project}=fixture(t,async opts=>({id:'approval',async prompt(){
    allowed=await opts.onApproval({title:'确认编辑'})
    return {text:'审批已完成'}
  },async close(){}}))
  await engine.init()
  engine.send({project,text:'确认编辑',roleId:'builder'})
  const decision=await until(()=>engine.snapshot().decisions[0])
  engine.store.db.exec(`CREATE TRIGGER reject_decision BEFORE INSERT ON events
    WHEN NEW.type='approval_result' BEGIN SELECT RAISE(ABORT,'decision write failure'); END;`)
  assert.throws(()=>engine.approve(decision.id,true),/decision write failure/)
  assert.equal(allowed,undefined)
  assert.equal(engine.snapshot().decisions[0].status,'pending')
  engine.store.db.exec('DROP TRIGGER reject_decision')
  engine.approve(decision.id,false)
  const s=await until(()=>engine.snapshot(),s=>s.conversations[0].status==='completed')
  assert.equal(allowed,false)
  assert.equal(s.decisions[0].status,'denied')
  assert.equal(s.events.filter(e=>e.type==='approval_result').length,1)
})

test('only a missing session may be replaced; an authorization failure never starts a fresh thread',async t=>{
  let opens=0
  const {engine,project}=fixture(t,async opts=>{
    opens++
    if(opts.sessionId) throw Error('Not authorized to resume this session')
    return {id:'private',async prompt(){return {text:'首轮完成'}},async close(){}}
  })
  await engine.init()
  const conversationId=engine.send({project,text:'第一轮',roleId:'manager'})
  await until(()=>engine.snapshot().conversations[0].status,s=>s==='completed')
  engine.send({project,conversationId,text:'第二轮',roleId:'manager'})
  const s=await until(()=>engine.snapshot(),s=>['failed','completed'].includes(s.conversations[0].status))
  assert.equal(s.conversations[0].status,'failed')
  assert.equal(opens,2)
  assert.match(s.events.find(e=>e.type==='error').payload.text,/Not authorized/)
})

test('native resume replacement rejects callbacks from the superseded binding',async t=>{
  let replaced,prompts=0
  const {engine,project}=fixture(t,async opts=>{
    if(opts.sessionId) {
      replaced=opts
      throw Error('thread not found')
    }
    return {id:crypto.randomUUID(),async prompt(){
      prompts++
      if(replaced) {
        replaced.onEvent('binding',{model:'stale'})
        void replaced.onApproval({title:'原会话已过期'})
        opts.onEvent('binding',{model:'fresh'})
      }
      return {text:'已处理'}
    },async close(){}}
  })
  await engine.init()
  const conversationId=engine.send({project,text:'首轮',roleId:'manager'})
  await until(()=>engine.snapshot().conversations[0].status,s=>s==='completed')
  engine.send({project,conversationId,text:'接续',roleId:'manager'})
  const s=await until(()=>engine.snapshot(),s=>s.conversations[0].status==='completed')
  assert.equal(prompts,2)
  assert.equal(s.decisions.length,0)
  assert.ok(!s.events.some(e=>e.payload.model==='stale'))
  assert.equal(s.attempts.at(-1).observedModel,'fresh')
})

test('queued tasks honor tighter edit confirmations and recheck access after loading resources',async t=>{
  const opened=[]
  const {engine,project,config}=fixture(t,async opts=>{
    opened.push(opts.confirmEdits)
    return {id:crypto.randomUUID(),async prompt(){return {text:'完成'}},async close(){}}
  })
  const role=config.getRoles().find(r=>r.id==='builder')
  await engine.init()
  const conversationId=engine.send({project,text:'首轮',roleId:'builder'})
  role.confirmEdits=true
  await until(()=>engine.snapshot().conversations[0].status,s=>s==='completed')
  config.getContext=async()=>{role.access='read-only';return ''}
  engine.send({project,conversationId,text:'权限变化',roleId:'builder'})
  const s=await until(()=>engine.snapshot(),s=>['failed','completed'].includes(s.conversations[0].status))
  assert.deepEqual(opened,[true])
  assert.equal(s.conversations[0].status,'failed')
})

test('project directory replaced by a link while queued cannot become the native working directory',async t=>{
  let opened=0
  const {engine,project}=fixture(t,async ()=>{
    opened++
    return {id:'redirected',async prompt(){return {text:'已处理'}},async close(){}}
  })
  await engine.init()
  engine.send({project,text:'仅使用选定的项目',roleId:'manager'})
  renameSync(project,project+'-original')
  mkdirSync(project+'-other')
  symlinkSync(project+'-other',project,process.platform==='win32'?'junction':'dir')
  const s=await until(()=>engine.snapshot(),s=>['failed','completed'].includes(s.conversations[0].status))
  assert.equal(opened,0)
  assert.equal(s.conversations[0].status,'failed')
  assert.match(s.events.find(e=>e.type==='error').payload.text,/项目目录/)
})

for(const persistent of [false,true])test('result commit failure preserves evidence and never replays native work ('+(persistent?'persistent':'transient')+')',async t=>{
  let release,opens=0
  const faults=[]
  const {engine,project,config}=fixture(t,async opts=>{
    opens++
    return {id:'commit-test',async prompt(input){
      await call(opts,'delegate_task',delegate)
      writeFileSync(join(project,'marker.txt'),'sent')
      await call(opts,'report_result',report(taskId(input),['marker.txt']))
      await new Promise(resolve=>{release=resolve})
      return {text:'写入已完成'}
    },async close(){}}
  })
  config.onFault=error=>faults.push(error.message)
  await engine.init()
  const db=engine.store
  db.db.exec(`CREATE TRIGGER reject_finish BEFORE INSERT ON events
    WHEN NEW.type='answer' ${persistent?"OR NEW.type='error'":""}
    BEGIN SELECT RAISE(ABORT,'journal write failure'); END;`)
  const cid=engine.send({project,text:'仅执行一次',roleId:'manager',mentions:['builder']})
  await until(()=>release)
  const live=engine.active.values().next().value
  release()
  await live.done
  if(persistent) {
    assert.throws(()=>engine.snapshot(),/暂停派工/)
    assert.throws(()=>engine.send({project,text:'不得重发',roleId:'manager'}),/暂停派工/)
    assert.equal(faults.length,1)
    assert.match(faults[0],/journal write failure/)
  } else {
    const s=engine.snapshot()
    assert.equal(s.conversations[0].status,'interrupted')
    assert.equal(s.tasks[1].status,'cancelled')
    assert.equal(s.attempts[1].state,'cancelled')
    assert.match(s.events.find(e=>e.type==='error').payload.text,/journal write failure/)
    assert.equal(faults.length,0)
  }
  db.db.exec('DROP TRIGGER reject_finish')
  await engine.close()
  const next=await new Engine(config).init()
  try {
    const s=next.snapshot()
    assert.equal(s.conversations.find(c=>c.id===cid).status,'interrupted')
    assert.equal(s.attempts[0].state,'interrupted')
    assert.equal(s.attempts[0].finalText,'写入已完成')
    assert.equal(s.events.filter(e=>e.type==='receipt').length,1)
    assert.ok(!s.events.some(e=>e.type==='result' && e.payload.state==='completed'))
    assert.equal(s.artifacts.length,0)
    assert.equal(readFileSync(join(project,'marker.txt'),'utf8'),'sent')
    assert.equal(opens,1)
  } finally {await next.close()}
})

test('completed native turn with unresolved receipt is marked for review and can be followed up',async t=>{
  let rounds=0
  const {engine,project}=fixture(t,async opts=>({id:'review-thread',async prompt(input){
    if(!rounds++)await call(opts,'report_result',{...report(taskId(input)),unresolved:['写入失败，尚未产生交付文件']})
    return {text:'目前结果已说明'}
  },async close(){}}))
  await engine.init()
  const conversationId=engine.send({project,text:'生成文件',roleId:'manager'})
  const s=await until(()=>engine.snapshot(),s=>s.conversations[0].status==='needs_review')
  assert.equal(s.attempts[0].state,'completed')
  assert.equal(s.events.find(e=>e.type==='result').payload.acceptance,'needs_review')
  engine.send({project,conversationId,roleId:'manager',text:'具体哪个步骤失败了？'})
  await until(()=>engine.snapshot().conversations[0].status,s=>s==='completed')
})

test('abrupt host exit leaves a native session and evidence; reopening never resends an unknown write',async t=>{
  let reopened=0
  const {engine,project,dbPath}=fixture(t,async opts=>{
    reopened++
    assert.equal(opts.sessionId,'interrupted-native')
    return {id:opts.sessionId,async prompt(){return {text:'已核对现有结果'}},async close(){}}
  })
  const moduleUrl=new URL('../src/main/application/engine.mjs',import.meta.url).href
  const code=[
    'import {Engine} from '+JSON.stringify(moduleUrl),
    "import {appendFileSync} from 'node:fs'",
    "import {join} from 'node:path'",
    "const [db,project]=process.argv.slice(1)",
    "const engine=new Engine({dbPath:db,getRoles:()=>[{id:'manager',name:'项目经理',description:'组织任务',canDelegate:true,runtime:'codex',access:'workspace-write',model:'fixture'}],",
    "openRuntime:async opts=>({id:'interrupted-native',async prompt(){appendFileSync(join(project,'marker.txt'),'sent');process.send('sent');await new Promise(()=>{})},async close(){}})})",
    "await engine.init()",
    "engine.send({project,text:'仅执行一次',roleId:'manager'})",
  ].join('\n')
  const child=spawn(process.execPath,['--input-type=module','-e',code,dbPath,project],{windowsHide:true,stdio:['ignore','ignore','pipe','ipc']})
  const ended=once(child,'exit')
  t.after(()=>{if(child.exitCode===null && !child.signalCode)child.kill()})
  const message=await Promise.race([once(child,'message'),ended.then(()=>{throw Error('fixture 子进程提前退出')})])
  assert.equal(message[0],'sent')
  child.kill('SIGKILL');await ended
  await engine.init()
  const s=engine.snapshot()
  assert.equal(s.conversations[0].status,'interrupted')
  assert.equal(s.attempts[0].state,'interrupted')
  assert.equal(reopened,0);assert.equal(readFileSync(join(project,'marker.txt'),'utf8'),'sent')
  engine.send({conversationId:s.conversations[0].id,project,roleId:'manager',text:'仅核对现场'})
  await until(()=>engine.snapshot().conversations[0].status,s=>s==='completed')
  assert.equal(reopened,1);assert.equal(readFileSync(join(project,'marker.txt'),'utf8'),'sent')
})
for(const runtime of ['codex','antigravity']) {
  test('interruption uses '+runtime+' delivery semantics',async t=>{
    let start,finish,steered,rounds=0
    const started=new Promise(resolve=>{start=resolve})
    const {engine,project}=fixture(t,async ()=>({
      id:'interruption-thread',async prompt(input) {
        rounds++
        if(rounds===1){start();await new Promise(resolve=>{finish=resolve})}
        else assert.ok(input.includes('追加中文\n第二行'))
        return {text:'收到'}
      },async steer(text){steered=text},async close(){}
    }))
    await engine.init()
    const cid=engine.send({project,roleId:runtime==='codex'?'manager':'builder',text:'第一轮'})
    await started
    const text='追加中文\n第二行'
    assert.equal(await engine.interrupt(cid,text),runtime==='codex'?'steered':'queued')
    finish()
    await until(()=>engine.snapshot().conversations[0].status,s=>s==='completed')
    assert.equal(rounds,runtime==='codex'?1:2)
    assert.equal(steered,runtime==='codex'?text:undefined)
  })
}
