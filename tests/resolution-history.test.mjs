import assert from 'node:assert/strict';
import test from 'node:test';
import { resolutionHistory } from '../src/renderer/resolution-history.ts';

function fixture() {
  const project = 'DemoNotebook', tasks = [], events = [];
  const conversations = ['old','new'].map(id => ({ id, project }));
  const snapshot = { conversations, tasks, events };
  function event(task, type, payload = {}) {
    const seq = events.length + 1;
    const e = { id:'e'+seq, taskId:task.id, conversationId:task.conversationId, type, seq, payload,
      createdAt:new Date(seq * 1000).toISOString(), attemptId:null, runtime:null };
    events.push(e);
    return e;
  }
  function round(id, conversationId, status) {
    const task = { id, rootId:id, conversationId, project, status };
    tasks.push(task);
    const user = event(task,'user'), result = event(task,'result',{ state:status });
    return { task, user, result };
  }
  const old = round('first','old','needs_review');
  const rerun = round('rerun','new','completed');
  event(rerun.task,'user');
  const later = round('later','new','completed');
  function link(to, previousId = null) {
    return event(old.task,'task_resolution',{ actor:'user', previousId, targetTaskId:to?.task.id ?? null,
      targetConversationId:to?.task.conversationId ?? null, targetUserEventId:to?.user.id ?? null,
      targetResultId:to?.result.id ?? null });
  }
  return { snapshot, old, rerun, later, link, round, history:() => resolutionHistory(snapshot) };
}

test('撤销后保留归档目标，重新关联后只指向新目标，源会话追问仍能定位旧轮', () => {
  const { snapshot, old, rerun, later, link, round, history } = fixture();
  const initial = link(rerun), undo = link(null, initial.id);
  assert.equal(history()[0].active, undefined);
  const relink = link(later, undo.id);
  round('follow-up','old','failed');
  const before = structuredClone(snapshot);
  const [record] = history();
  assert.equal(record.source.id, old.task.id);
  assert.equal(record.sourceUserEventId, old.user.id);
  assert.deepEqual(record.items.map(i => [i.action, i.createdAt, i.target.id, i.targetUserEventId]), [
    ['关联', initial.createdAt, rerun.task.id, rerun.user.id],
    ['撤销', undo.createdAt, rerun.task.id, rerun.user.id],
    ['重新关联', relink.createdAt, later.task.id, later.user.id],
  ]);
  assert.deepEqual(record.active, { id:relink.id, target:later.task, targetUserEventId:later.user.id });
  assert.deepEqual(snapshot, before);
});

test('非人工标记、错误前序与重复关联不能覆盖已有归档', () => {
  const { rerun, later, link, history } = fixture();
  const valid = link(rerun);
  link(null, valid.id).attemptId = 'attempt';
  link(null, valid.id).runtime = 'codex';
  link(null, valid.id).payload.actor = 'agent';
  link(null,'other');
  link(later, valid.id);
  const [record] = history();
  assert.deepEqual(record.items.map(i => i.id), [valid.id]);
  assert.equal(record.active.targetUserEventId, rerun.user.id);
});

test('不能把跨项目、未完成、错误轮次或失效锚点显示为已解决', () => {
  for (const change of [
    f => { f.snapshot.conversations[1].project = f.rerun.task.project = 'Other'; },
    f => { f.old.task.project = 'Other'; },
    f => { f.rerun.task.parentId = 'parent'; },
    f => { f.rerun.task.status = 'failed'; },
    f => { f.snapshot.tasks.push({ parentId:'rerun', rootId:'rerun', status:'needs_review' }); },
    f => { f.rerun.result.payload.state = 'failed'; },
    f => { f.rerun.user.conversationId = 'old'; },
    f => { f.old.user.taskId = 'missing'; },
    f => { f.mark.payload.targetUserEventId = f.later.user.id; },
    f => { f.mark.payload.targetResultId = f.later.result.id; },
    f => { f.mark.payload.targetConversationId = 'old'; },
    f => { f.mark.conversationId = 'new'; },
    f => { f.rerun.user.seq = f.old.user.seq - 1; },
  ]) {
    const f = fixture();
    f.mark = f.link(f.rerun);
    change(f);
    assert.deepEqual(f.history(), [], String(change));
  }
});
