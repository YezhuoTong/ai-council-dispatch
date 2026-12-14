import assert from 'node:assert/strict';
import test from 'node:test';
import { acpFileRecords } from '../src/renderer/handoff-reads.ts';

const task = { id: 'child', runtime: 'antigravity', spec: { input_refs: ['设计/明细.md', 'sample.json'] } };
const attempts = new Map([
  ['attempt', { taskId: task.id, cwd: 'C:/工程', sessionId: 'native' }],
  ['repair', { taskId: task.id, cwd: 'C:/工程', sessionId: 'native' }],
]);
function tool(payload, event = {}) {
  return { taskId: task.id, type: 'tool', attemptId: 'attempt', ...event,
    payload: { sessionId: 'native', itemId: 'file-call', kind: 'read', ...payload } };
}
const started = tool({status: 'in_progress', title: 'File 设计/明细.md'});
const completed = {status: 'completed', title: 'File /C:/工程/设计/明细.md', text: '1: 内容'};
const paths = (events) => [...acpFileRecords(task, events, attempts).keys()];

test('ACP native file records bind a completed read to the same call, attempt, session and exact dispatched file', () => {
  const second = { itemId: 'second', title: 'File sample.json' };
  assert.deepEqual(paths([started, tool(completed), tool(completed),
    tool({...second, status: 'pending'}), tool({...second, status: 'completed', text: '1: 42'})]),
    ['设计/明细.md', 'sample.json']);
  const windowsTitle = 'File c:\\工程\\设计\\明细.md';
  assert.deepEqual(paths([started, tool({...completed, title: windowsTitle})]), ['设计/明细.md']);
  const source = tool(completed);
  assert.equal(acpFileRecords(task, [started, source], attempts).get('设计/明细.md'), source);
  for (const [label, event] of [
    ['another task', tool(completed, {taskId: 'parent'})],
    ['another attempt on the same session', tool(completed, {attemptId: 'repair'})],
    ['unmatched tool item', tool({...completed, itemId: 'other'})],
    ['missing tool item', tool({...completed, itemId: ''})],
    ['another native session', tool({...completed, sessionId: 'elsewhere'})],
    ['failed', tool({...completed, status: 'failed'})],
    ['absent output', tool({...completed, text: '  '})],
    ['non-read action', tool({...completed, kind: 'execute'})],
    ['same filename outside the project', tool({...completed, title: 'File /C:/另一工程/设计/明细.md'})],
    ['only a basename matches', tool({...completed, title: 'File 明细.md'})],
    ['close filename', tool({...completed, title: 'File /C:/工程/设计/明细.md.old'})],
    ['traversal', tool({...completed, title: 'File /C:/工程/设计/../设计/明细.md'})],
    ['only the output names the file', tool({...completed, title: 'File note.md', text: '设计/明细.md'})],
    ['read action for a different file', tool({...completed, title: 'File /C:/工程/未派出.md'})],
    ['unnamed native tool', tool({...completed, title: '设计/明细.md'})],
  ]) {
    assert.deepEqual(paths([started, event]), [], label);
  }
  assert.deepEqual(paths([tool(completed), started]), [], 'completion before start');
  assert.equal(acpFileRecords(task, [started, tool(completed)], new Map()).size, 0, 'missing attempt');
  assert.equal(acpFileRecords({...task, runtime: 'codex'}, [started, tool(completed)], attempts).size, 0, 'other adapter');
});
