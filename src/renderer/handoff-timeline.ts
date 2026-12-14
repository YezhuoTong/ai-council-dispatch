import { messageRows } from './model.ts';
import type { EventRow, Task } from './model';

type Message = ReturnType<typeof messageRows>[number];

type Entry =
  | { kind: 'message'; seq: number; row: Message }
  | { kind: 'handoff'; seq: number; task: Task }
  | { kind: 'inbox'; seq: number; event: EventRow; children: Task[] }
  | { kind: 'tools'; seq: number; events: EventRow[] }
  | { kind: 'checks'; seq: number; event: EventRow };

// The journal sequence orders parallel turns even when their timestamps are identical.
export function conversationTimeline(tasks: Task[], events: EventRow[]) {
  const taskById = new Map(tasks.map((t) => [t.id, t]));
  const byTask = new Map<string, EventRow[]>();
  const delegated = new Map<string, EventRow>();
  const delivered = new Set<string>();
  const byId = new Map<string, EventRow>();
  const toolTurns = new Map<string, EventRow[]>();
  const entries: Entry[] = [];
  const rootEvents: EventRow[] = [];
  for (const e of events) {
    byId.set(e.id, e);
    let group = byTask.get(e.taskId);
    if (!group) byTask.set(e.taskId, (group = []));
    group.push(e);
    if (!taskById.get(e.taskId)?.parentId) {
      rootEvents.push(e);
      if (e.type === 'result') entries.push({ kind: 'checks', seq: e.seq, event: e });
      if (e.type === 'tool') {
        const key = e.attemptId || e.taskId;
        const turn = toolTurns.get(key);
        if (turn) turn.push(e);
        else toolTurns.set(key, [e]);
      }
    }
    if (e.type === 'delegated' && typeof e.payload.taskId === 'string' &&
        taskById.get(e.payload.taskId)?.parentId === e.taskId) delegated.set(e.payload.taskId, e);
    if (e.type === 'inbox' && Array.isArray(e.payload.children)) {
      const children = [...new Set(e.payload.children)].flatMap((id) => {
        const child = typeof id === 'string' ? taskById.get(id) : undefined;
        if (!child || child.parentId !== e.taskId) return [];
        delivered.add(child.id);
        return [child];
      });
      if (children.length) entries.push({ kind: 'inbox', seq: e.seq, event: e, children });
    }
  }
  for (const row of messageRows(rootEvents)) {
    entries.push({ kind: 'message', seq: byId.get(row.id)!.seq, row });
  }
  for (const turn of toolTurns.values()) entries.push({ kind: 'tools', seq: turn[0].seq, events: turn });
  for (const task of tasks) {
    if (!task.parentId) continue;
    const sent = delegated.get(task.id);
    const seq = sent?.seq ?? byTask.get(task.id)?.[0]?.seq ?? byTask.get(task.parentId)?.at(-1)?.seq ?? Infinity;
    entries.push({ kind: 'handoff', seq, task });
  }
  entries.sort((a, b) => a.seq - b.seq);
  return { entries, byTask, byId, taskById, delivered };
}
