import assert from 'node:assert/strict'
import { mkdtempDisposableSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { createAwayBriefings } from '../src/main/application/away-briefing.mjs'
import { Engine } from '../src/main/application/engine.mjs'
import { recordReview } from '../src/main/application/human-review.mjs'
import { recordResolution, resolutionOptions } from '../src/main/application/task-resolution.mjs'
import { Journal } from '../src/main/storage/journal.mjs'

function fixture(t) {
  const tmp = mkdtempDisposableSync(join(tmpdir(), 'Dispatch resolution '))
  const project = join(tmp.path, 'DemoNotebook'), other = join(tmp.path, 'Other')
  mkdirSync(project)
  mkdirSync(other)
  const dbPath = join(tmp.path, 'dispatch.sqlite')
  const manager = {id:'manager', name:'项目经理', runtime:'codex', access:'read-only', canDelegate:true}
  const designer = {id:'frontend', name:'前端设计师', runtime:'codex', access:'read-only'}
  const engine = new Engine({dbPath, getRoles:() => [manager, designer]})
  engine.schedule = () => {}
  const db = engine.store
  t.after(() => {
    if (db.db.isOpen) db.close()
    tmp.remove()
  })

  function turn(state, {cwd=project, conversationId, parent, text='核对筛选结果'} = {}) {
    let task, attempt
    if (parent) {
      task = engine.addTask({conversationId:parent.conversationId, parent, project:parent.project,
        role:designer, title:text, allowed:[], spec:{task:text}})
      attempt = db.attempt(task, 'dispatch', text)
      // Even if a child has its own user event, it is not a valid target.
      db.event(task, attempt, 'user', {text})
    } else {
      const cid = engine.send({project:cwd, conversationId, text, roleId:manager.id})
      task = db.one('SELECT * FROM tasks WHERE conversationId=? ORDER BY rowid DESC LIMIT 1', cid)
      attempt = db.one('SELECT id FROM attempts WHERE taskId=?', task.id).id
    }
    const receipt = {state, summary:text, checks:['价格精度'], unresolved:state==='needs_review' ? [text] : []}
    db.run('UPDATE attempts SET state=? WHERE id=?', state==='needs_review' ? 'completed' : state, attempt)
    db.run('INSERT INTO receipts VALUES (?,?)', attempt, JSON.stringify(receipt))
    db.event(task, attempt, 'receipt', receipt)
    db.status(task, state, attempt)
    db.event(task, attempt, 'result', receipt)
    return db.task(task.id)
  }
  return {db, dbPath, engine, turn, other}
}

const source = task => ({conversationId:task.conversationId, taskId:task.id})
const history = db => db.rows("SELECT * FROM events WHERE type='task_resolution' ORDER BY seq")

test('仅允许同项目、后创建且整轮成功的主任务，写入时重新核实候选', t => {
  const {db, turn, other} = fixture(t)
  const earlier = turn('completed'), pending = turn('needs_review'), input = source(pending)
  const cross = turn('completed', {cwd:other}), failed = turn('failed'), partial = turn('completed')
  turn('needs_review', {parent:partial})
  const valid = turn('completed'), child = turn('completed', {parent:valid})
  const missing = turn('completed'), inconsistent = turn('completed')
  db.run("DELETE FROM events WHERE taskId=? AND type='result'", missing.id)
  db.event(inconsistent, null, 'result', {state:'failed'})
  assert.deepEqual(resolutionOptions(db, input).candidates.map(c => c.taskId), [valid.id])
  for (const id of [pending.id, earlier.id, child.id, cross.id, failed.id, partial.id, missing.id, inconsistent.id, 'missing']) {
    assert.throws(() => recordResolution(db, {...input, targetTaskId:id}), /同一项目/)
  }
  assert.throws(() => recordResolution(db, input), /请选择/)
  assert.throws(() => resolutionOptions(db, source(valid)), /待处理任务/)
  assert.throws(() => resolutionOptions(db, {...input, conversationId:failed.conversationId}), /待处理任务/)
  db.status(valid, 'failed')
  assert.throws(() => recordResolution(db, {...input, targetTaskId:valid.id}), /同一项目/)
  assert.deepEqual(history(db), [])
})

test('归档和撤销可安全重试，过期请求不能覆盖新决定', t => {
  const {db, turn} = fixture(t)
  const input = source(turn('interrupted')), first = turn('completed'), second = turn('completed')
  const archive = {...input, targetTaskId:first.id}
  assert.throws(() => recordResolution(db, {...input, targetTaskId:null}), /没有可撤销/)
  const saved = recordResolution(db, archive)
  assert.equal(recordResolution(db, archive).id, saved.id)
  assert.equal(resolutionOptions(db, input).previousId, saved.id)
  assert.throws(() => recordResolution(db, {...input, targetTaskId:second.id, previousId:saved.id}), /先撤销/)
  const undo = {...input, targetTaskId:null, previousId:saved.id}
  const undone = recordResolution(db, undo)
  assert.equal(recordResolution(db, undo).id, undone.id)
  assert.throws(() => recordResolution(db, archive), /已更新/)
  const next = recordResolution(db, {...input, targetTaskId:second.id, previousId:undone.id})
  assert.throws(() => recordResolution(db, undo), /已更新/)
  assert.equal(resolutionOptions(db, input).previousId, next.id)
  assert.deepEqual(history(db).map(e => [e.payload.previousId, e.payload.targetTaskId]),
    [[null, first.id], [saved.id, null], [undone.id, second.id]])
})

test('运行时或非用户写入的同名事件不会归档任务，也不会误报简报', t => {
  const {db, turn} = fixture(t)
  const pending = turn('needs_review'), target = turn('completed')
  const away = createAwayBriefings(db), project = {project:pending.project}
  away.start(project)
  const attempt = db.one('SELECT id FROM attempts WHERE taskId=?', pending.id).id
  const payload = {actor:'user', targetTaskId:target.id}, local = {...pending, runtime:null}
  db.event(pending, null, 'task_resolution', payload)
  db.event(local, attempt, 'task_resolution', payload)
  db.event(local, null, 'task_resolution', {...payload, actor:'agent'})
  assert.equal(resolutionOptions(db, source(pending)).previousId, null)
  const [group] = away.get(project).groups
  assert.deepEqual(group.changes, [])
  assert.deepEqual(group.current.map(row => row.taskId), [pending.id])
})

test('两条记录关联同一次重跑，重启后仍定位原消息和结果，回执及人工验收原样保留', t => {
  const {db, dbPath, engine, turn} = fixture(t)
  const pending = turn('needs_review'), failed = turn('failed')
  const result = db.one("SELECT id FROM events WHERE taskId=? AND type='result'", pending.id)
  recordReview(engine, {conversationId:pending.conversationId, eventId:result.id,
    section:'checks', index:0, status:'verified'})
  const target = turn('completed', {text:'重跑成功'})
  const [user, receipt] = db.rows("SELECT id FROM events WHERE taskId=? AND type IN ('user','result') ORDER BY seq", target.id)
  db.event(target, null, 'user', {text:'补充说明'})
  turn('failed', {conversationId:target.conversationId, text:'另一轮需求'})
  const before = db.snapshot(), receipts = db.rows('SELECT * FROM receipts ORDER BY rowid')
  for (const task of [pending, failed]) recordResolution(db, {...source(task), targetTaskId:target.id})
  db.close()
  const read = new Journal(dbPath)
  try {
    const after = read.snapshot()
    after.events = after.events.filter(e => e.type !== 'task_resolution')
    assert.deepEqual(after, before)
    assert.deepEqual(read.rows('SELECT * FROM receipts ORDER BY rowid'), receipts)
    const saved = history(read)
    assert.deepEqual(saved.map(e => e.taskId), [pending.id, failed.id])
    for (const e of saved) {
      assert.equal(e.attemptId, null)
      assert.equal(e.runtime, null)
      assert.equal(e.payload.actor, 'user')
      assert.equal(e.payload.targetTaskId, target.id)
      assert.equal(e.payload.targetConversationId, target.conversationId)
      assert.equal(e.payload.targetUserEventId, user.id)
      assert.equal(e.payload.targetResultId, receipt.id)
      assert.equal(resolutionOptions(read, e).previousId, e.id)
    }
  } finally { read.close() }
})

test('离席简报仅隐藏已归档轮次及子任务，撤销恢复提醒，同会话新一轮独立处理', t => {
  const {db, turn} = fixture(t)
  const pending = turn('needs_review'), child = turn('needs_review', {parent:pending, text:'核查子任务'})
  const target = turn('completed'), input = {...source(pending), targetTaskId:target.id}
  const away = createAwayBriefings(db), project = {project:pending.project}
  away.start(project)
  const group = () => away.get(project).groups.find(g => g.id === pending.conversationId)
  const current = () => group().current.map(row => row.taskId)
  assert.deepEqual(current(), [pending.id, child.id])
  const archived = recordResolution(db, input)
  assert.deepEqual(current(), [])
  assert.equal(group().changes.at(-1).label, '已由后续任务解决')
  const undone = recordResolution(db, {...input, targetTaskId:null, previousId:archived.id})
  assert.deepEqual(current(), [pending.id, child.id])
  assert.equal(group().changes.at(-1).label, '已撤销归档')
  const restored = recordResolution(db, {...input, previousId:undone.id})
  const next = turn('needs_review', {conversationId:pending.conversationId})
  assert.deepEqual(current(), [next.id])
  assert.equal(resolutionOptions(db, source(next)).previousId, null)
  assert.throws(() => recordResolution(db, {...input, targetTaskId:null, previousId:restored.id}), /待处理任务/)
})
