import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Engine } from '../src/main/application/engine.mjs'
import { recordReview } from '../src/main/application/human-review.mjs'
import { Journal } from '../src/main/storage/journal.mjs'

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'Dispatch human review '))
  const project = join(dir, 'DemoNotebook')
  mkdirSync(project)
  const manager = {id:'manager',name:'项目经理',enabled:true,runtime:'codex',access:'workspace-write',canDelegate:true}
  const designer = {id:'frontend',name:'前端设计师',enabled:true,runtime:'codex',access:'workspace-write'}
  const dbPath = join(dir, 'data', 'dispatch.sqlite')
  const engine = new Engine({dbPath,getRoles:() => [manager,designer]})
  const db = engine.store
  t.after(() => { if (db.db.isOpen) db.close() })
  engine.schedule = () => {}
  const cid = engine.send({project,text:'确认筛选',roleId:manager.id,mentions:[designer.id]})
  const root = engine.snapshot().tasks[0]
  const child = engine.addTask({conversationId:cid,role:designer,parent:root,project:root.project,
    title:'核对结果',allowed:[],spec:{task:'核对结果',input_refs:[]}})
  const attempt = db.attempt(child, 'dispatch', '核查')
  const receipt = {state:'needs_review',summary:'检查完成',checks:['WAVE 是唯一下跌项','PINE 价格最低'],unresolved:['待操作真实浏览器']}
  db.event(child, attempt, 'result', receipt)
  db.status(child, 'needs_review', attempt)
  db.status(root, 'needs_review')
  const source = engine.snapshot().events.find(e => e.type === 'result')
  const input = {conversationId:cid,eventId:source.id,section:'checks',index:0,status:'verified'}
  return {engine,db,dbPath,source,input,child,project:realpathSync.native(project)}
}

test('人工验收逐项保留原始回执，重启可读，重复确认无新增尝试', t => {
  const {engine,db,dbPath,source,input} = fixture(t)
  const before = engine.snapshot().attempts.length
  const forbid = () => { throw Error('确认时不应启动新派工') }
  const row = recordReview(engine, input, forbid)
  assert.equal(recordReview(engine, input, forbid).id, row.id)
  assert.throws(() => recordReview(engine, {...input,conversationId:'another-conversation'}, forbid), /原始回执/)
  assert.throws(() => recordReview(engine, {...input,index:2}, forbid), /找不到/)
  assert.throws(() => recordReview(engine, {...input,section:'summary'}, forbid), /无效/)
  const userEvent = engine.snapshot().events.find(e => e.type === 'user')
  assert.throws(() => recordReview(engine, {...input,eventId:userEvent.id}, forbid), /原始回执/)
  db.close()
  const read = new Journal(dbPath)
  t.after(() => read.close())
  const s = read.snapshot()
  const reviews = s.events.filter(e => e.type === 'human_review')
  assert.equal(s.attempts.length, before)
  assert.deepEqual(reviews.map(e => [e.id,e.payload.status,e.payload.index,e.payload.text]), [[row.id,'verified',0,'WAVE 是唯一下跌项']])
  assert.equal(reviews[0].payload.actor, 'user')
  assert.equal(reviews[0].runtime, null)
  assert.equal(reviews[0].attemptId, null)
  assert.deepEqual(s.events.find(e => e.id === source.id), source)
  assert.equal(s.tasks.find(task => task.id === source.taskId).status, 'needs_review')
})

test('运行时或非人工同名事件不会冒充、阻止或覆盖真正的人工验收', t => {
  const {engine,db,source,input,child} = fixture(t)
  const payload = {...input,actor:'user',text:source.payload.checks[0],previousId:null,note:''}
  const local = {...child,runtime:null}
  const forbid = () => assert.fail('确认时不应启动新派工')
  db.event(child, null, 'human_review', payload)
  db.event(local, source.attemptId, 'human_review', payload)
  db.event(local, null, 'human_review', {...payload,actor:'agent'})
  const original = engine.snapshot().events
  const row = recordReview(engine, input, forbid)
  assert.equal(row.payload.actor, 'user')
  assert.equal(row.attemptId, null)
  assert.equal(row.runtime, null)
  assert.equal(row.payload.previousId, null)
  assert.deepEqual(engine.snapshot().events, [...original, row])
  db.event(child, source.attemptId, 'human_review', {...payload,status:'revision_requested',previousId:row.id})
  const before = engine.snapshot()
  assert.equal(recordReview(engine, input, forbid).id, row.id)
  assert.deepEqual(engine.snapshot(), before)
})

test('交回修改的原因、原职位与新任务原子落库，相同请求只发送一次', t => {
  const {engine,db,source,input,child,project} = fixture(t)
  const before = engine.snapshot().attempts.length
  const authorize = value => assert.deepEqual(value, {project,roleIds:['manager','frontend']})
  const verified = recordReview(engine, input, authorize)
  const request = {...input,status:'revision_requested',note:'价格应统一为两位小数',previousId:verified.id}
  assert.throws(() => recordReview(engine, {...request,previousId:null}, authorize), /已有更新/)
  assert.throws(() => recordReview(engine, {...request,note:' '}, authorize), /修改原因/)
  db.db.exec("CREATE TRIGGER reject_review BEFORE INSERT ON events WHEN NEW.type='human_review' BEGIN SELECT RAISE(ABORT,'test rollback'); END;")
  assert.throws(() => recordReview(engine, request, authorize), /test rollback/)
  assert.equal(engine.snapshot().attempts.length, before)
  db.db.exec('DROP TRIGGER reject_review')
  const requested = recordReview(engine, request, authorize)
  assert.equal(recordReview(engine, request, authorize).id, requested.id)
  assert.throws(() => recordReview(engine, {...request,previousId:requested.id,note:'追加原因'}, authorize), /此项已交回/)
  const s = engine.snapshot(), root = s.tasks.find(t => t.id === requested.payload.revisionTaskId)
  assert.equal(s.attempts.length, before+1)
  assert.equal(root.roleId, 'manager')
  assert.deepEqual(root.allowed, [child.roleId])
  assert.equal(root.conversationId, input.conversationId)
  assert.ok(root.spec.task.includes(source.payload.checks[0]))
  assert.ok(root.spec.task.includes(request.note))
  assert.equal(s.events.filter(e => e.type === 'human_review').length, 2)
})
