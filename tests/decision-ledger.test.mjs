import test from 'node:test';
import assert from 'node:assert/strict';
import { conversationTimeline } from '../src/renderer/handoff-timeline.ts';
import { adviceIndex } from '../src/renderer/advice-summary.ts';
import { decisionLedger } from '../src/renderer/decision-ledger.ts';
import { filterGroups } from '../src/renderer/decision-mix.ts';

function ledger({ tasks, events }) {
  const timeline = conversationTimeline(tasks, events);
  return decisionLedger(timeline, adviceIndex(timeline));
}

function fixture() {
  const tasks = [], events = [];
  function task(id, roleId, parent, spec = {}) {
    const row = { id, parentId: parent?.id ?? null, rootId: parent?.rootId ?? id, roleId, role: { name: roleId },
      runtime: roleId === '点子王' ? 'antigravity' : 'codex', project: 'DemoNotebook', conversationId: 'c',
      status: 'completed', spec, title: '同名任务' };
    tasks.push(row);
    return row;
  }
  function event(owner, type, payload, human = false) {
    const seq = events.length + 1;
    const row = { id: 'e' + seq, seq, conversationId: owner.conversationId, type, taskId: owner.id,
      attemptId: human ? null : 'attempt-' + owner.id, runtime: human ? null : owner.runtime, payload };
    events.push(row);
    return row;
  }
  function vote({ parent, inbox, receiptIds }, choice) {
    return event(parent, 'advice_choice', { actor: 'user', inboxId: inbox.id, receiptIds, choice,
      selectedReceiptIds: { a: [receiptIds[0]], b: [receiptIds[1]], both: receiptIds, neither: [] }[choice] }, true);
  }
  function batch(n, choice) {
    const parent = task('compare-' + n, '项目经理', null, { independent: true });
    event(parent, 'user', { text: '第 ' + n + ' 个原始问题' });
    event(parent, 'user', { delivery: 'steered', text: '插话不能覆盖问题' });
    const pair = ['B', 'A'].map(slot => {
      const child = task(slot + n, slot === 'A' ? '点子王' : '审查官', parent);
      const payload = { summary: '同一标题\n同一段正文', checks: ['核对原数据'], unresolved: ['检查图标'] };
      const receipt = event(child, 'receipt', payload);
      receipt.id = slot + '-receipt-' + n;
      const result = event(child, 'result', { ...payload, state: 'completed' });
      return { child, receipt, result, slot };
    }).reverse();
    const receiptIds = pair.map(p => p.receipt.id);
    const inbox = event(parent, 'inbox', { receiptIds, children: pair.map(p => p.child.id) });
    const group = { parent, pair, inbox, receiptIds, number: n };
    if (choice) group.record = vote(group, choice);
    return group;
  }
  function send(id, materials, parent, status = 'completed', checks = [], issues = []) {
    const job = task(id, parent ? '前端设计师' : '项目经理', parent?.job, { materials: structuredClone(materials) });
    job.status = status;
    const logged = structuredClone(materials);
    const sent = parent ? event(parent.job, 'delegated', { taskId: id, roleId: job.roleId, materials: logged }) :
      event(job, 'user', { text: '按引用进行核查', materials: logged });
    const result = event(job, 'result', { state: status, summary: '核查完毕', checks, unresolved: issues });
    return { job, sent, result };
  }
  function review({ job, result }, section, index, status = 'verified') {
    return event(job, 'human_review', { actor: 'user', section, index, eventId: result.id, status }, true);
  }
  return { tasks, events, event, batch, vote, send, review };
}

function quote(group, i = 0, text, alias = false) {
  const { child, receipt, result, slot } = group.pair[i];
  return { kind: 'quote', eventId: (alias ? result : receipt).id, taskId: child.id, attemptId: receipt.attemptId,
    roleName: child.role.name, roleId: child.roleId, runtime: child.runtime, text: text ?? receipt.payload.summary,
    advice: { slot, inboxId: group.inbox.id, receiptId: receipt.id, groupNumber: group.number,
      selected: group.record?.payload.selectedReceiptIds.includes(receipt.id) ?? null } };
}

const paths = group => group.entries.map(o => o.deliveries.map(d => d.task.id));

test('已由后续任务解决的整轮离开待跟进，撤销后恢复各自进度，组号和对话轮次独立',()=>{
  const f=fixture(), first=f.batch(1,'a');
  const root=f.send('重跑前',[quote(first)],undefined,'needs_review',['复查']);
  f.send('原设计师',[quote(first)],root,'needs_review',[],['待核对']);
  const second=f.batch(2,'both');
  f.send('重跑',[quote(second)],undefined,'completed');
  const timeline=conversationTimeline(f.tasks,f.events),index=adviceIndex(timeline);
  const merged=decisionLedger(timeline,index,new Set([root.job.id]));
  assert.deepEqual(merged.map(group=>group.entries[0].deliveries.map(d=>d.turn)),[[2,2],[4]]);
  assert.equal(filterGroups(merged,'follow','').length,0);
  assert.deepEqual(filterGroups(merged,'resolved','').map(g=>g.number),[1]);
  assert.deepEqual(filterGroups(ledger(f),'follow','')[0].entries[0].deliveries.map(d=>d.total),[1,1]);
});

test('同一会话跨组同名同文，按接回序号和原始来源追溯每一次派工及多级转交，重建不改写历史', () => {
  const f = fixture();
  const first = f.batch(1, 'a');
  const q = quote(first);
  f.send('只给第一组', [q]);
  const second = f.batch(2, 'b');
  const selected = [quote(second, 1, undefined, true), q, quote(first, 0, undefined, true)];
  const root = f.send('两组', selected);
  const child = f.send('子任务', selected, root);
  f.send('继续转交', selected, child);
  f.tasks.reverse();
  const frozen = JSON.stringify(f);
  const groups = ledger(f);
  assert.deepEqual(groups.map(g => [g.number, g.question, g.entries.map(o => o.selected)]), [
    [1, '第 1 个原始问题', [true, false]], [2, '第 2 个原始问题', [false, true]]]);
  assert.deepEqual(groups.map(paths), [[['只给第一组', '两组', '子任务', '继续转交'], []], [[], ['两组', '子任务', '继续转交']]]);
  assert.equal(groups[1].entries[1].deliveries.at(-1).root.id, root.job.id);
  assert.equal(JSON.stringify(f), frozen);
  assert.deepEqual(ledger(JSON.parse(frozen)), groups);
});

test('损坏批次仍占组号，未投票不泄露来源与派工，暂不选后可回溯手动引用且不伪造选择', () => {
  const f = fixture();
  f.batch(1, 'a').record.payload.actor = 'agent';
  const second = f.batch(2);
  f.send('投票前手动引用', [quote(second, 1)]);
  const [unrevealed] = ledger(f);
  assert.equal(unrevealed.number, 2);
  assert.deepEqual(unrevealed.entries, []);
  assert.equal(unrevealed.record, null);
  assert.doesNotMatch(JSON.stringify(unrevealed), /同一段正文|点子王|审查官|投票前手动引用/);
  second.record = f.vote(second, 'neither');
  f.send('投票后手动引用', [quote(second, 1)]);
  const [group] = ledger(f);
  assert.deepEqual(group.entries.map(e => e.selected), [false, false]);
  assert.deepEqual(paths(group), [[], ['投票前手动引用', '投票后手动引用']]);
});

test('同一回执重复接回时两个组都不猜测，之后独立的正确批次保留编号', () => {
  const f = fixture(), g = f.batch(1, 'a');
  f.send('原派工', [quote(g)]);
  const duplicate = f.event(g.parent, 'inbox', structuredClone(g.inbox.payload));
  f.vote({ ...g, inbox: duplicate }, 'b');
  const third = f.batch(3, 'a');
  f.send('本次派工', [quote(third)]);
  const index = adviceIndex(conversationTimeline(f.tasks, f.events));
  assert.deepEqual([...index.batches.keys()], [third.inbox.id]);
  assert.deepEqual([...index.replies.keys()], [third.inbox.attemptId]);
  for (const { receipt, result } of g.pair) for (const source of [receipt, result]) {
    assert.equal(index.origins.has(source.id), false);
    assert.equal(index.quotes.has(source.id), false);
  }
  assert.deepEqual(ledger(f).map(group => [group.number, paths(group)]), [[3, [['本次派工'], []]]]);
});

test('旧版无盲选标签的回执与结果别名可追溯，全文与核查片段分开，别名不重复计入', () => {
  const f = fixture(), g = f.batch(1, 'both');
  delete g.inbox.payload.receiptIds;
  g.inbox.payload.children.reverse();
  const items = [quote(g), quote(g, 0, undefined, true), quote(g, 1, '核对'), quote(g, 1, '图标', true)];
  for (const item of items) delete item.advice;
  f.send('回看', items);
  const [a, b] = ledger(f)[0].entries;
  assert.deepEqual(a.deliveries.map(d => d.kind), ['full']);
  assert.deepEqual(b.deliveries.map(d => [d.kind, d.text]), [['excerpt', '核对'], ['excerpt', '图标']]);
});

test('错位、伪造、错误来源和脱离原文的引用不能冒充已派工', () => {
  const f = fixture(), stale = f.send('先派工后接回', []), first = f.batch(1, 'a'), other = f.batch(2, 'a');
  const valid = quote(first);
  stale.job.spec.materials = stale.sent.payload.materials = [valid];
  const fields = { eventId: quote(other).eventId, taskId: 'x', attemptId: 'x', roleId: 'x', runtime: 'x',
    roleName: 'x', text: '同一标题：杜撰正文', advice: null };
  const labels = { inboxId: other.inbox.id, receiptId: other.receiptIds[0], slot: 'B', selected: false, groupNumber: 2 };
  for (const [k,v] of Object.entries(fields)) f.send('错误字段-' + k, [{ ...valid, [k]: v }]);
  for (const [k,v] of Object.entries(labels)) f.send('错误标签-' + k, [{ ...valid, advice: { ...valid.advice, [k]: v } }]);
  f.send('无来源', [{ kind: 'capture' }, null, '正文']);
  f.send('其他项目', [valid]).job.project = '另一个项目';
  const otherChat = f.send('其他会话', [valid]);
  otherChat.job.conversationId = otherChat.sent.conversationId = 'c2';
  f.send('实际发送', [valid]);
  assert.deepEqual(ledger(f).map(paths), [[['实际发送'], []], [[], []]]);
});

test('派工事件、规格与上级转交逐层核对，阻断跨根、伪造或缺失的派工链', () => {
  const f = fixture(), g = f.batch(1, 'both'), a = quote(g), b = quote(g, 1);
  const root = f.send('真实需求', [a]);
  f.send('真实子任务', [a], root);
  f.send('只有事件', [a], root).job.spec.materials = [];
  f.send('只有规格', [a], root).sent.payload.materials = [];
  f.send('旧轮次', [a], root).job.rootId = '旧轮次';
  f.send('错角色', [a], root).sent.payload.roleId = '后端';
  f.send('无上级', [a], root).job.parentId = '不存在';
  f.send('伪装成新任务', [a]).sent.payload.delivery = 'steered';
  const broken = f.send('绕过上级', [b], root);
  f.send('错误继续转派', [b], broken);
  assert.deepEqual(paths(ledger(f)[0]), [['真实需求', '真实子任务'], []]);
});

test('每个职位按自己的终态回执计算验收，返修和再次通过均按最新的人工作答', () => {
  const f = fixture(), q = [quote(f.batch(1, 'a'))];
  const root = f.send('经理', q, null, 'completed', ['同名']);
  const child = f.send('设计师', q, root, 'needs_review', ['同名'], ['同名']);
  f.review(root, 'checks', 0);
  f.review(child, 'checks', 0);
  f.review(child, 'unresolved', 0).payload.eventId = root.result.id;
  f.review(child, 'unresolved', 0).runtime = 'codex';
  f.send('无检查项', q);
  f.send('需复查', q, null, 'needs_review');
  f.send('中断', q, null, 'interrupted');
  f.send('运行中', q, null, 'running');
  f.send('缺少匹配结果', q).result.payload.state = 'failed';
  const states = () => ledger(f)[0].entries[0].deliveries.map(d => [d.stage, d.verified, d.total]);
  assert.deepEqual(states(), [['accepted', 1, 1], ['review', 1, 2], ['delivered', 0, 0],
    ['attention', 0, 0], ['attention', 0, 0], ['active', 0, 0], ['attention', 0, 0]]);
  f.review(child, 'unresolved', 0, 'revision_requested');
  assert.deepEqual(states()[1], ['attention', 1, 2]);
  f.review(child, 'unresolved', 0);
  assert.deepEqual(states()[1], ['accepted', 2, 2]);
});

test('长会话连续 300 组同文盲选，交替组合前一组与本组，派工和验收均能反查到各自来源', () => {
  const f = fixture();
  const count = 300;
  let previous;
  for (let n = 1; n <= count; n++) {
    const slot = n % 2, group = f.batch(n, slot ? 'b' : 'a');
    const current = quote(group, slot, undefined, !!slot);
    const materials = previous ? [current, previous] : [current];
    const root = f.send('经理-' + n, materials);
    const child = f.send('设计-' + n, materials, root, 'completed', ['同名检查']);
    if (slot) f.review(child, 'checks', 0);
    previous = current;
  }
  const groups = ledger(f);
  assert.equal(groups.length, count);
  for (const { number, entries } of groups) {
    const slot = number % 2;
    assert.equal(entries[1 - slot].deliveries.length, 0);
    const expected = number === count ? [number] : [number, number + 1];
    assert.deepEqual(entries[slot].deliveries.map(d => [d.task.id, d.stage]), expected.flatMap(n =>
      [['经理-' + n, 'delivered'], ['设计-' + n, n % 2 ? 'accepted' : 'review']]));
  }
});
