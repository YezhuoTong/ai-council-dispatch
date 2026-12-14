import test from 'node:test';
import assert from 'node:assert/strict';
import { reviewedHistory, reviewProgress } from '../src/renderer/review-state.ts';

function fixture() {
  const c = { id: 'chat', status: 'needs_review' };
  const snapshot = { conversations: [c], tasks: [], events: [] };
  const task = (id, parentId, status = 'needs_review') => {
    const t = { id, parentId, status, conversationId: c.id };
    snapshot.tasks.push(t);
    if (!parentId) c.status = status;
    return t;
  };
  const event = (taskId, type, payload) => {
    const seq = snapshot.events.length + 1;
    const e = { id: 'e' + seq, seq, taskId, type, payload, conversationId: c.id };
    snapshot.events.push(e);
    return e;
  };
  const result = (t, checks = [], unresolved = ['核实排序']) =>
    event(t.id, 'result', { state: t.status, partial: t.status === 'needs_review', checks, unresolved });
  const verify = (r, section = 'unresolved', index = 0, status = 'verified') =>
    event(r.taskId, 'human_review', { actor: 'user', eventId: r.id, section, index, status });
  return { c, snapshot, task, result, verify, accepted: () => reviewedHistory(snapshot)[0].accepted };
}

test('只按本轮主任务和全部子任务验收，含嵌套派工，保留原始状态与回执', () => {
  const { snapshot, task, result, verify, accepted } = fixture();
  result(task('old'));
  const manager = task('manager'), child = task('designer', manager.id);
  const sub = result(task('reviewer', child.id));
  const designer = result(child, ['核实排序']);
  const parent = result(manager);
  verify(parent);
  verify(designer);
  verify(designer);
  verify(designer, 'checks', 2);
  verify(sub);
  assert.equal(accepted(), false);
  verify(designer, 'checks');
  const before = structuredClone(snapshot);
  assert.equal(accepted(), true);
  assert.equal(reviewProgress(designer, snapshot.events).label, '人工已验证 2/2');
  assert.deepEqual(snapshot, before);
  verify(designer, 'checks', 0, 'revision_requested');
  assert.equal(accepted(), false);
  verify(designer, 'checks');
  assert.equal(accepted(), true);
  task('next', null, 'queued');
  assert.equal(accepted(), false);
});

test('不能用旧回执、其他会话或其他任务的确认代替本次验收', () => {
  const { task, result, verify, accepted } = fixture();
  const t = task('main'), old = result(t);
  verify(old);
  const current = result(t);
  verify(old);
  verify(current).conversationId = 'other-chat';
  verify(current).taskId = 'other-task';
  verify(current).payload.actor = 'agent';
  assert.equal(accepted(), false);
  verify(current);
  assert.equal(accepted(), true);
});

test('运行时同名事件不能代替人工验收，也不能将已验收项改为返修', () => {
  const { snapshot, task, result, verify, accepted } = fixture();
  const receipt = result(task('main'));
  verify(receipt).attemptId = 'attempt';
  verify(receipt).runtime = 'codex';
  assert.equal(accepted(), false);
  assert.equal(reviewProgress(receipt, snapshot.events).remaining.length, 1);
  Object.assign(verify(receipt), { attemptId: null, runtime: null });
  verify(receipt, 'unresolved', 0, 'revision_requested').runtime = 'antigravity';
  assert.equal(accepted(), true);
  assert.equal(reviewProgress(receipt, snapshot.events).label, '人工已验证 1/1');
});

test('本轮清单按回执、类别和位置区分同文核对项，交回和撤销归档不串旧轮', () => {
  const { snapshot, task, result, verify } = fixture();
  const text = '核实排序';
  const old = result(task('old'), [text]);
  const root = task('main'), child = task('designer', root.id);
  const superseded = result(root, [text]);
  const main = result(root, [text, text]), design = result(child, [text]);
  verify(old);
  verify(superseded, 'checks');
  verify(main, 'checks', 1);
  verify(design);
  verify(design, 'unresolved', 0, 'revision_requested');
  const [chat] = reviewedHistory(snapshot);
  assert.deepEqual([chat.verified, chat.total, chat.accepted], [1, 5, false]);
  assert.deepEqual(chat.remaining, [
    {taskId:root.id, eventId:main.id, section:'unresolved', index:0, text},
    {taskId:root.id, eventId:main.id, section:'checks', index:0, text},
    {taskId:child.id, eventId:design.id, section:'checks', index:0, text},
  ]);
  const record = {source:root, active:{id:'archive'}};
  assert.deepEqual(reviewedHistory(snapshot, [record])[0].remaining, []);
  delete record.active;
  assert.deepEqual(reviewedHistory(snapshot, [record])[0].remaining, chat.remaining);
  for (const item of chat.remaining) verify(item.taskId === root.id ? main : design, item.section, item.index);
  const [returned] = reviewedHistory(snapshot);
  assert.deepEqual([returned.remaining, returned.verified, returned.accepted], [[], 4, false]);
  verify(design);
  assert.equal(reviewedHistory(snapshot)[0].accepted, true);
});

test('已完成的空回执无需人工确认，但不能凭空产生已验收状态', () => {
  const { task, result, verify, accepted } = fixture();
  const t = task('main', null, 'completed');
  result(t, [], []);
  assert.equal(accepted(), false);
  const child = result(task('child', t.id, 'completed'), ['核实计数'], []);
  assert.equal(accepted(), false);
  verify(child, 'checks');
  assert.equal(accepted(), true);
  const pending = task('pending', t.id);
  assert.equal(accepted(), false);
  result(pending, [], []);
  assert.equal(accepted(), false);
});

test('执行中、等待确认、失败和中断的状态优先，不能被旧的验收记录覆盖', () => {
  for (const status of ['queued','running','waiting_user','waiting_children','cancelling','failed','cancelled','interrupted']) {
    const { c, task, result, verify, accepted } = fixture();
    const root = task('parent'), child = task('child', root.id);
    verify(result(child));
    verify(result(root));
    c.status = status;
    assert.equal(accepted(), false, status);
    c.status = root.status;
    child.status = status;
    assert.equal(accepted(), false, status);
    verify(result(child));
    assert.equal(accepted(), false, status);
  }
});
