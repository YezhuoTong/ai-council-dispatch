import type { Conversation, EventRow, Snapshot, Task } from './model';
import { resolutionHistory, type ResolutionLink } from './resolution-history.ts';

export type ReviewTarget = {
  taskId: string; eventId: string; section: 'checks' | 'unresolved'; index: number; text: string;
};
export const reviewAnchor = (eventId: string, section: string, index: number) => 'review-' + eventId + '-' + section + '-' + index;
export type HistoryItem = Conversation & {
  accepted: boolean; resolution?: ResolutionLink; remaining: ReviewTarget[]; verified: number; total: number;
};
const reviewable = (state: unknown) => state === 'completed' || state === 'needs_review';

// Only the local review action has no runtime or attempt. An agent's event
// with the same name must never count as a person's decision.
export function isReviewFor(e: EventRow, source: EventRow) {
  return e.type === 'human_review' && e.attemptId == null && e.runtime == null &&
    e.payload.actor === 'user' && (e.payload.status === 'verified' || e.payload.status === 'revision_requested') &&
    e.taskId === source.taskId && e.conversationId === source.conversationId &&
    e.payload.eventId === source.id && e.seq > source.seq;
}

// Journal events are ordered by sequence. A later decision replaces only the
// verdict for that item of that exact result, even if several items read alike.
export function reviewProgress(source: EventRow | undefined, events: EventRow[]) {
  const latest = new Map<string, unknown>();
  const checks = Array.isArray(source?.payload.checks) ? source.payload.checks : [];
  const issues = Array.isArray(source?.payload.unresolved) ? source.payload.unresolved : [];
  const total = checks.length + issues.length;
  if (source && reviewable(source.payload.state)) {
    for (const e of events) {
      if (!isReviewFor(e, source)) continue;
      const { section, index, status } = e.payload;
      const items = section === 'checks' ? checks : section === 'unresolved' ? issues : undefined;
      if (!items || typeof index !== 'number' || !Number.isInteger(index) || index < 0 || index >= items.length) continue;
      latest.set(section + ':' + index, status);
    }
  }
  const verified = [...latest.values()].filter(status => status === 'verified').length;
  const returned = latest.size - verified;
  const label = latest.size ? '人工已验证 ' + verified + '/' + total + (returned ? ' · ' + returned + ' 项已交回' : '') : '';
  const remaining: ReviewTarget[] = [];
  if (source && reviewable(source.payload.state)) {
    for (const section of ['unresolved', 'checks'] as const) {
      (section === 'checks' ? checks : issues).forEach((text, index) => {
        if (typeof text === 'string' && !latest.has(section + ':' + index))
          remaining.push({ eventId: source.id, taskId: source.taskId, section, index, text });
      });
    }
  }
  return { total, verified, remaining, complete: total > 0 && verified === total, label };
}

// Display only. The engine still needs the original task and conversation
// statuses to resume work, and the original receipts must remain auditable.
export function reviewedHistory(snapshot: Pick<Snapshot, 'conversations' | 'tasks' | 'events'>,
  records = resolutionHistory(snapshot)): HistoryItem[] {
  const { conversations, tasks, events } = snapshot;
  const turns = new Map<string, Map<string, Task>>();
  // Tasks arrive in creation order, with a new root for every follow-up.
  for (const t of tasks) {
    if (!t.parentId) turns.set(t.conversationId, new Map([[t.id, t]]));
    else {
      const turn = turns.get(t.conversationId);
      if (turn?.has(t.parentId)) turn.set(t.id, t);
    }
  }
  const results = new Map<string, EventRow>();
  const reviews = new Map<string, EventRow[]>();
  const links = new Map(records.map(r => [r.source.id, r.active]));
  for (const e of events) {
    if (e.type !== 'result' && e.type !== 'human_review') continue;
    if (!turns.get(e.conversationId)?.has(e.taskId)) continue;
    if (e.type === 'result') results.set(e.taskId, e);
    else {
      let rows = reviews.get(e.taskId);
      if (!rows) reviews.set(e.taskId, rows = []);
      rows.push(e);
    }
  }
  return conversations.map(c => {
    const turn = turns.get(c.id);
    const root = turn?.values().next().value;
    const resolution = root && links.get(root.id);
    const remaining: ReviewTarget[] = [];
    if (!turn || !reviewable(c.status) || resolution)
      return { ...c, resolution, accepted: false, remaining, verified: 0, total: 0 };
    let total = 0, verified = 0, allReady = true;
    for (const t of turn.values()) {
      const result = results.get(t.id);
      if (!result || !reviewable(t.status) || result.payload.state !== t.status) {
        allReady = false;
        continue;
      }
      const progress = reviewProgress(result, reviews.get(t.id) || []);
      total += progress.total;
      verified += progress.verified;
      remaining.push(...progress.remaining);
      if (!progress.total && t.status !== 'completed') allReady = false;
    }
    remaining.sort((a,b) => Number(a.section === 'checks') - Number(b.section === 'checks'));
    return { ...c, resolution, accepted: allReady && total > 0 && verified === total, remaining, verified, total };
  });
}
