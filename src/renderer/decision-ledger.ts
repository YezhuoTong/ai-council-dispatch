import { activeStates, eventText, type EventRow, type Task } from './model.ts';
import { adviceLabel, type adviceIndex } from './advice-summary.ts';
import type { Advice } from './advice-pair.ts';
import type { conversationTimeline } from './handoff-timeline.ts';
import { reviewProgress } from './review-state.ts';

export type DecisionDelivery = {
  root: Task;
  task: Task;
  turn: number;
  resolved: boolean;
  kind: 'full' | 'excerpt';
  text: string;
  result?: EventRow;
  stage: 'active' | 'review' | 'accepted' | 'delivered' | 'attention';
  verified: number;
  total: number;
};
export type DecisionEntry = {
  slot: 'A' | 'B';
  selected: boolean | null;
  source: Advice;
  deliveries: DecisionDelivery[];
};
export type DecisionGroup = {
  inbox: EventRow;
  number: number;
  question: string;
  record: EventRow | null;
  entries: DecisionEntry[];
};
type Timeline = ReturnType<typeof conversationTimeline>;
type Index = ReturnType<typeof adviceIndex>;
type Origin = { group: DecisionGroup; entry: DecisionEntry };

// Each recipient has its own terminal result, even if the manager later
// repeats exactly the same checks. A later revision is a separate dispatch.
function progress(task: Task, seq: number, events: EventRow[]):
  Pick<DecisionDelivery, 'result' | 'stage' | 'verified' | 'total'> {
  const empty = { verified: 0, total: 0 };
  if (activeStates.includes(task.status)) return { ...empty, stage: 'active' };
  const result = events.filter(e => e.type === 'result').at(-1);
  if (!result || result.taskId !== task.id || result.conversationId !== task.conversationId ||
      result.seq <= seq || result.payload.state !== task.status) return { ...empty, stage: 'attention' };
  if (!['completed', 'needs_review'].includes(task.status)) return { ...empty, stage: 'attention', result };
  const { verified, total, complete, remaining } = reviewProgress(result, events);
  const returned = total > verified + remaining.length;
  const stage = complete ? 'accepted' : returned ? 'attention' : total ? 'review'
    : task.status === 'completed' ? 'delivered' : 'attention';
  return { result, stage, verified, total };
}

function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

// Older quotes have no ballot fields. Resolve even those by the result's
// exact delivered attempt, never by title, substring, role or A/B alone.
function citation(value: unknown, root: Task, sentAt: number, timeline: Timeline, index: Index,
  sources: Map<string, Origin>) {
  if (!object(value) || value.kind !== 'quote' || typeof value.eventId !== 'string' ||
      typeof value.text !== 'string' || !value.text.trim() || value.text.length > 16000) return;
  const alias = index.origins.get(value.eventId);
  const origin = alias && sources.get(alias.receiptId);
  const event = timeline.byId.get(value.eventId);
  if (!alias || !origin || !event) return;
  const { group, entry } = origin;
  const { receipt, task, summary, checks, unresolved } = entry.source;
  if (alias.inboxId !== group.inbox.id || group.inbox.seq >= sentAt ||
      root.conversationId !== group.inbox.conversationId || root.project !== task.project ||
      event.conversationId !== root.conversationId || event.taskId !== task.id ||
      event.attemptId !== receipt.attemptId || event.payload.summary !== summary ||
      value.taskId !== task.id || value.attemptId !== receipt.attemptId || value.roleId !== task.roleId ||
      value.runtime !== task.runtime || (task.role && value.roleName !== task.role.name)) return;
  const label = value.advice;
  // A named comparison may be quoted before its blind vote is saved.
  const selected = group.record && group.record.seq < sentAt ? entry.selected : null;
  if (label !== undefined && (!object(label) || label.inboxId !== group.inbox.id ||
      label.receiptId !== receipt.id || label.slot !== entry.slot || label.selected !== selected ||
      (label.groupNumber !== undefined && label.groupNumber !== group.number))) return;
  const text = value.text;
  if (![summary, ...checks, ...unresolved].some(field => field.includes(text))) return;
  return { entry, text, key: JSON.stringify([receipt.id, text]) };
}

export function decisionLedger(timeline: Timeline, index: Index, resolved: ReadonlySet<string> = new Set()): DecisionGroup[] {
  const groups: DecisionGroup[] = [];
  const sources = new Map<string, Origin>();
  for (const [id, ballot] of index.batches) {
    const inbox = timeline.byId.get(id), number = index.numbers.get(id);
    if (!inbox || !number) continue;
    const parent = timeline.taskById.get(inbox.taskId);
    const request = timeline.byTask.get(inbox.taskId)?.find(e =>
      e.type === 'user' && e.conversationId === inbox.conversationId && e.seq < inbox.seq);
    const question = (request && eventText(request)) || parent?.spec?.task || parent?.title || '独立建议';
    const group: DecisionGroup = { inbox, number, question, record: ballot.record, entries: [] };
    groups.push(group);
    if (!ballot.record) continue; // Do not leak authors or text via search or an expandable detail.
    ballot.pair.forEach((source, i) => {
      const entry: DecisionEntry = { ...adviceLabel(ballot, i), source, deliveries: [] };
      group.entries.push(entry);
      sources.set(source.receipt.id, { group, entry });
    });
  }
  if (!sources.size) return groups;

  // The journal is in sequence order. Walk actual user sends and delegations,
  // so an unlinked task, a pasted quote or an old session cannot imply delivery.
  const sent = new Map<string, { root: Task; sentAt: number; keys: Set<string> }>();
  const turns = new Map<string,number>(), counters = new Map<string,number>();
  for (const e of timeline.byId.values()) {
    const delegated = e.type === 'delegated';
    if (!delegated && (e.type !== 'user' || e.payload.delivery)) continue;
    const id = delegated ? e.payload.taskId : e.taskId;
    if (typeof id !== 'string' || sent.has(id)) continue;
    const task = timeline.taskById.get(id);
    const parent = delegated ? sent.get(e.taskId) : undefined;
    if (!task || task.conversationId !== e.conversationId ||
        (delegated ? !parent || task.parentId !== e.taskId || task.roleId !== e.payload.roleId : !!task.parentId)) continue;
    const root = parent?.root ?? task, sentAt = parent?.sentAt ?? e.seq;
    if (root.conversationId !== task.conversationId || root.project !== task.project ||
        (task.rootId ?? root.id) !== root.id) continue;
    if (!turns.has(root.id)) {
      const number=(counters.get(root.conversationId) || 0)+1;
      counters.set(root.conversationId,number);
      turns.set(root.id,number);
    }
    const materials = task.spec?.materials, logged = e.payload.materials;
    if (!Array.isArray(materials) || !Array.isArray(logged)) continue;
    const keys = new Set<string>();
    let status: ReturnType<typeof progress> | undefined;
    for (const [i, material] of materials.entries()) {
      const quote = citation(material, root, sentAt, timeline, index, sources);
      if (!quote || keys.has(quote.key) || (parent && !parent.keys.has(quote.key)) ||
          citation(logged[i], root, sentAt, timeline, index, sources)?.key !== quote.key) continue;
      const { entry, text, key } = quote;
      keys.add(key);
      status ??= progress(task, e.seq, timeline.byTask.get(task.id) || []);
      entry.deliveries.push({ root, task, turn:turns.get(root.id)!, resolved:resolved.has(root.id),
        text, kind: text === entry.source.summary ? 'full' : 'excerpt', ...status });
    }
    if (keys.size) sent.set(id, { root, sentAt, keys });
  }
  return groups;
}
