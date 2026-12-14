import type { AdviceLabel, AdviceOrigin } from './advice-summary';
import type { Material, Quote } from './materials';

type Side = AdviceLabel & AdviceOrigin;
export type DraftConflict = {
  inboxId: string;
  groupNumber: number;
  picked: Side;
  other: Side;
  keep: Quote[];
  drop: Quote[];
};

// Count native receipts, not aliases or excerpts. In particular, "neither"
// has two unselected sides and must not discourage deliberate manual quotes.
export function draftConflicts(items: Material[], labels: ReadonlyMap<string,AdviceLabel>,
  origins: ReadonlyMap<string,AdviceOrigin>): DraftConflict[] {
  const groups = new Map<string,{quotes: Quote[]; sides: Side[]}>();
  for (const item of items) {
    if (item.kind !== 'quote') continue;
    const origin = origins.get(item.eventId);
    if (!origin) continue;
    const group = groups.get(origin.inboxId) ?? {quotes: [], sides: []};
    group.quotes.push(item);
    groups.set(origin.inboxId, group);
  }
  if (!groups.size) return [];
  for (const [id, origin] of origins) {
    if (id !== origin.receiptId) continue;
    const group = groups.get(origin.inboxId), label = labels.get(id);
    if (group && label) group.sides.push({...origin, ...label});
  }
  const conflicts: DraftConflict[] = [];
  for (const [inboxId, {quotes, sides}] of groups) {
    if (sides.length !== 2) continue;
    const picked = sides.find(s => s.selected === true), other = sides.find(s => s.selected === false);
    if (!picked || !other || picked.slot === other.slot || !picked.groupNumber ||
        picked.groupNumber !== other.groupNumber) continue;
    const keep: Quote[] = [], drop: Quote[] = [];
    for (const q of quotes) {
      const origin = origins.get(q.eventId)!, label = labels.get(q.eventId);
      const side = sides.find(s => s.receiptId === origin.receiptId);
      if (!side || side.groupNumber !== origin.groupNumber ||
          side.slot !== label?.slot || side.selected !== label.selected) break;
      (side === picked ? keep : drop).push(q);
    }
    if (drop.length && keep.length + drop.length === quotes.length)
      conflicts.push({inboxId, groupNumber:picked.groupNumber, picked, other, keep, drop});
  }
  return conflicts;
}

// Acknowledgement is local to these particular quotes. Editing an unrelated
// screenshot note needn't re-open the warning; a newly added quote should.
export function sameDraftChoice(a: DraftConflict, b: DraftConflict) {
  return a.inboxId === b.inboxId && a.picked.receiptId === b.picked.receiptId &&
    a.other.receiptId === b.other.receiptId && a.keep.length === b.keep.length &&
    a.drop.length === b.drop.length && a.keep.every(q => b.keep.includes(q)) &&
    a.drop.every(q => b.drop.includes(q));
}

// Compare the live array on both writes. A later reorder, removal, note edit
// or send creates a new array and must never be rolled back by this action.
export function keepPicked(expected: Material[], conflict: DraftConflict,
  read: () => Material[], write: (items: Material[]) => void) {
  const {keep, drop} = conflict;
  if (read() !== expected || !keep.length || !drop.length ||
      !keep.every(q => expected.includes(q) && !drop.includes(q)) ||
      !drop.every(q => q.kind === 'quote' && expected.includes(q))) return;
  const after = expected.filter(m => m.kind !== 'quote' || !drop.includes(m));
  write(after);
  return {after, undo() {
    if (read() !== after) return false;
    write([...expected]);
    return true;
  }};
}
