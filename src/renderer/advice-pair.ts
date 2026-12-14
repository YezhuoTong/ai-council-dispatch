import type { EventRow, Task } from './model';

export type Advice = {
  task: Task;
  receipt: EventRow;
  summary: string;
  checks: string[];
  unresolved: string[];
};

function strings(value: unknown) {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];
}

type Pair = [Advice, Advice];

function adviceSource(task: Task, inbox: EventRow, events: EventRow[]): Advice | null {
  const belongs = (e: EventRow) => e.taskId === task.id && e.conversationId === inbox.conversationId;
  // An abandoned attempt can have a receipt too. Only the attempt that supplied
  // the terminal result belongs to this delivery.
  const result = events.filter(e => e.type === 'result' && e.seq < inbox.seq).at(-1);
  if (!result?.attemptId || !belongs(result) ||
      !['completed','needs_review'].includes(String(result.payload.state))) return null;
  const receipts = events.filter(e => e.type === 'receipt' && e.attemptId === result.attemptId && e.seq < result.seq);
  const [receipt] = receipts;
  if (receipts.length !== 1 || !receipt.id || !belongs(receipt)) return null;
  const { summary, checks, unresolved } = receipt.payload;
  if (typeof summary !== 'string' || !summary.trim() || result.payload.summary !== summary) return null;
  return {task, receipt, summary, checks:strings(checks), unresolved:strings(unresolved)};
}

function matchesIds(value: unknown, ids: string[]) {
  return Array.isArray(value) && value.length === ids.length && value.every((id,i) => id === ids[i]);
}

function matchesChoice(record: EventRow, inbox: EventRow, ids: string[]) {
  if (record.type !== 'advice_choice' || record.payload.inboxId !== inbox.id ||
      record.taskId !== inbox.taskId || record.conversationId !== inbox.conversationId ||
      record.payload.actor !== 'user' || record.runtime != null || record.attemptId != null ||
      !(record.seq > inbox.seq) || !matchesIds(record.payload.receiptIds, ids)) return false;
  const { choice, selectedReceiptIds } = record.payload;
  const selected = choice === 'both' ? ids : choice === 'neither' ? [] :
    choice === 'a' ? [ids[0]] : choice === 'b' ? [ids[1]] : null;
  return selected !== null && matchesIds(selectedReceiptIds, selected);
}

/** The blind ballot, reveal, named comparison and follow-up quotes share these slots. */
export function orderedAdvice(parent: Task | undefined, inbox: EventRow, children: Task[], byTask: Map<string, EventRow[]>,
  saved?: EventRow | null): { pair: Pair; record: EventRow | null } | null {
  if (!parent?.spec?.independent || parent.id !== inbox.taskId || parent.conversationId !== inbox.conversationId ||
      inbox.type !== 'inbox' || !Array.isArray(inbox.payload.children) || inbox.payload.children.length !== 2 ||
      children.length !== 2 || children[0].id === children[1].id || children[0].roleId === children[1].roleId) return null;
  const sent = inbox.payload.children;
  if (children.some(t => t.parentId !== parent.id || t.conversationId !== parent.conversationId || !sent.includes(t.id))) return null;
  const [first, second] = children.map(t => adviceSource(t, inbox, byTask.get(t.id) || []));
  if (!first || !second || first.receipt.id === second.receipt.id) return null;

  const records = (byTask.get(parent.id) || []).filter(e => e.type === 'advice_choice' && e.payload.inboxId === inbox.id);
  if (records.length > 1 || (saved && records.length && records[0].id !== saved.id)) return null;
  const record = records[0] || saved || null;
  // UUIDs are ASCII. Binary order reproduces the original blind ballot for
  // old, unvoted batches that predate a stored receiptIds array.
  const ids = record ? record.payload.receiptIds : inbox.payload.receiptIds === undefined
    ? [first.receipt.id, second.receipt.id].sort() : inbox.payload.receiptIds;
  if (!Array.isArray(ids) || ids.length !== 2) return null;
  const pair: Pair = first.receipt.id === ids[0] ? [first, second] : [second, first];
  const expected = pair.map(a => a.receipt.id);
  if (!matchesIds(ids, expected) || expected[0] >= expected[1]) return null;
  if (inbox.payload.receiptIds !== undefined) {
    if (!matchesIds(inbox.payload.receiptIds, expected) || !matchesIds(sent, pair.map(a => a.task.id))) return null;
  }
  if ((record && !matchesChoice(record, inbox, expected)) || (saved && !matchesChoice(saved, inbox, expected))) return null;
  return { pair, record };
}

export function deliveredAdvice(parent: Task | undefined, inbox: EventRow, children: Task[], byTask: Map<string, EventRow[]>) {
  return orderedAdvice(parent, inbox, children, byTask)?.pair ?? null;
}
