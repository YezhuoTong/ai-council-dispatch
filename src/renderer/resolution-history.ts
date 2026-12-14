import type { EventRow, Snapshot, Task } from './model';

export type ResolutionLink = { id: string; target: Task; targetUserEventId: string };
type ResolutionItem = ResolutionLink & { createdAt: string; action: '关联' | '撤销' | '重新关联' };
export type ResolutionRecord = {
  source: Task;
  sourceUserEventId: string;
  sourceTime: string;
  items: ResolutionItem[];
  active?: ResolutionLink;
};

// Journal snapshots are in task creation order and event sequence order. Keep
// the first user message of each round even if more input arrived while running.
export function resolutionHistory({ conversations, tasks, events }:
  Pick<Snapshot, 'conversations' | 'tasks' | 'events'>): ResolutionRecord[] {
  const projects = new Map(conversations.map(c => [c.id, c.project]));
  const updated = new Map(conversations.map(c => [c.id, c.updatedAt]));
  const lastRoot = new Map<string, string>();
  const roots = new Map<string, Task>();
  const incomplete = new Set<string>();
  for (const task of tasks) {
    if (task.parentId) {
      if (task.status !== 'completed') incomplete.add(task.rootId ?? task.parentId);
      continue;
    }
    lastRoot.set(task.conversationId, task.id);
    const project = projects.get(task.conversationId);
    if (project && (task.project ?? project) === project && (task.rootId ?? task.id) === task.id)
      roots.set(task.id, task);
  }
  const users = new Map<string, EventRow>(), results = new Map<string, EventRow>();
  const records = new Map<string, ResolutionRecord>();
  for (const e of events) {
    if (e.type !== 'user' && e.type !== 'result' && e.type !== 'task_resolution') continue;
    const source = roots.get(e.taskId);
    if (!source || source.conversationId !== e.conversationId) continue;
    if (e.type === 'user') {
      if (!users.has(source.id)) users.set(source.id, e);
      continue;
    }
    if (e.type === 'result') {
      results.set(source.id, e);
      continue;
    }
    const user = users.get(source.id), record = records.get(source.id);
    if (!user || e.attemptId != null || e.runtime != null || e.payload.actor !== 'user' ||
        !['needs_review', 'failed', 'interrupted'].includes(source.status) ||
        (e.payload.previousId ?? null) !== (record?.items.at(-1)?.id ?? null)) continue;

    const { targetTaskId, targetConversationId, targetUserEventId, targetResultId } = e.payload;
    if (targetTaskId === null) {
      if (!record?.active || targetConversationId != null || targetUserEventId != null || targetResultId != null) continue;
      // The undo event stores null. Keep the removed destination visible in its history row.
      record.items.push({ ...record.active, id: e.id, createdAt: e.createdAt, action: '撤销' });
      delete record.active;
      continue;
    }
    if (record?.active || typeof targetTaskId !== 'string') continue;
    const target = roots.get(targetTaskId), anchor = users.get(targetTaskId), result = results.get(targetTaskId);
    if (!target || target.conversationId !== targetConversationId || target.conversationId === source.conversationId ||
        projects.get(target.conversationId) !== projects.get(source.conversationId) ||
        target.status !== 'completed' || incomplete.has(target.id) ||
        !anchor || anchor.id !== targetUserEventId || anchor.seq <= user.seq ||
        !result || result.id !== targetResultId || result.seq <= anchor.seq || result.payload.state !== 'completed') continue;

    // Match the sidebar for the current turn. A later follow-up must not
    // relabel an old turn with the new conversation's timestamp.
    const sourceTime = (lastRoot.get(source.conversationId) === source.id && updated.get(source.conversationId)) ||
      results.get(source.id)?.createdAt || source.createdAt;
    const next: ResolutionRecord = record ?? { source, sourceUserEventId: user.id, sourceTime, items: [] };
    next.active = { id: e.id, target, targetUserEventId: anchor.id };
    next.items.push({ ...next.active, createdAt: e.createdAt, action: record ? '重新关联' : '关联' });
    records.set(source.id, next);
  }
  return [...records.values()];
}
