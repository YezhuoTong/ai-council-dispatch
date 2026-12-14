import { orderedAdvice } from './advice-pair.ts';
import type { Advice } from './advice-pair.ts';
import type { conversationTimeline } from './handoff-timeline';
import type { EventRow } from './model';

export type Ballot = NonNullable<ReturnType<typeof orderedAdvice>>;
export type AdviceLabel = { slot: 'A' | 'B'; selected: boolean | null };
export type AdviceOrigin = { inboxId: string; receiptId: string; groupNumber: number };

// Count two-child independent deliveries even when a ballot cannot be
// reconstructed. Missing evidence must not renumber later groups.
export function adviceNumbers(timeline: ReturnType<typeof conversationTimeline>) {
  const inboxes = timeline.byId ? [...timeline.byId.values()].filter(e => e.type === 'inbox')
    : timeline.entries.flatMap(entry => entry.kind === 'inbox' ? [entry.event] : []);
  const counters = new Map<string, number>();
  const numbers = new Map<string, number>();
  for (const inbox of inboxes.sort((a,b) => a.seq - b.seq)) {
    const parent = timeline.taskById.get(inbox.taskId);
    if (!parent?.spec?.independent || parent.conversationId !== inbox.conversationId ||
        !Array.isArray(inbox.payload.children) || inbox.payload.children.length !== 2) continue;
    const number = (counters.get(inbox.conversationId) || 0) + 1;
    counters.set(inbox.conversationId, number);
    numbers.set(inbox.id, number);
  }
  return numbers;
}

export function adviceLabel(ballot: Ballot, index: number): AdviceLabel {
  const selected = ballot.record?.payload.selectedReceiptIds;
  return { slot: index === 0 ? 'A' : 'B',
    selected: Array.isArray(selected) ? selected.includes(ballot.pair[index].receipt.id) : null };
}

// One conversation may contain several ballots and several continuations.
// Never infer a slot from the most recent vote, the title or the role name.
export function adviceIndex(timeline: ReturnType<typeof conversationTimeline>) {
  const batches = new Map<string, Ballot>();
  const replies = new Map<string, Ballot>();
  const quotes = new Map<string, AdviceLabel>();
  const origins = new Map<string, AdviceOrigin>();
  const numbers = adviceNumbers(timeline);
  const candidates: { inbox: EventRow; ballot: Ballot }[] = [];
  const seen = new Set<string>(), ambiguous = new Set<string>();
  for (const entry of timeline.entries) {
    if (entry.kind !== 'inbox') continue;
    const inbox = entry.event;
    const ballot = orderedAdvice(timeline.taskById.get(inbox.taskId),inbox,entry.children,timeline.byTask);
    if (!ballot) continue;
    candidates.push({ inbox, ballot });
    for (const { receipt } of ballot.pair) {
      if (seen.has(receipt.id)) ambiguous.add(receipt.id);
      seen.add(receipt.id);
    }
  }
  // A native receipt can belong to only one ballot. Do not let a repeated
  // delivery overwrite its earlier slot, vote, result alias or manager reply.
  for (const { inbox, ballot } of candidates) {
    if (ballot.pair.some(({ receipt }) => ambiguous.has(receipt.id))) continue;
    batches.set(inbox.id,ballot);
    if (inbox.attemptId) replies.set(inbox.attemptId,ballot);
    ballot.pair.forEach(({receipt},index) => {
      const label = adviceLabel(ballot,index);
      const origin = { inboxId:inbox.id, receiptId:receipt.id, groupNumber:numbers.get(inbox.id)! };
      quotes.set(receipt.id,label);
      origins.set(receipt.id,origin);
      for (const e of timeline.byTask.get(receipt.taskId) || []) {
        if (e.type==='result' && e.attemptId===receipt.attemptId && e.seq>receipt.seq && e.seq<inbox.seq) {
          quotes.set(e.id,label);
          origins.set(e.id,origin);
        }
      }
    });
  }
  return {batches,replies,quotes,origins,numbers};
}

export function proposalTitle({summary}: Pick<Advice,'summary'>) {
  return summary.trim().split(/\r?\n/)[0].slice(0,80)
    .replace(/^#{1,6}\s*/,'').replace(/[*_\x60]+/g,'').trim() || '查看建议原文';
}

const heading = /^(?:#{1,6}[ \t]*)?(?:\*{1,2})?方案[ \t]*([AB])[ \t]*[｜|：:—-][ \t]*(.+)$/;
const mentionsSlot = /(?:方案|建议|意见|选项|推荐|选择|选|采用|支持|优先)[ \t]*[AB](?![A-Za-z0-9])|(?:^|[\s【（(])[AB](?=[\s｜|：:、，。】）)]|$)/m;
const original = { mode:'original' as const, text:'' };

// Keep a comparison's values under their original headings when reordering
// the columns of a simple Markdown table. Leave complex tables untouched.
function orderTables(text: string) {
  const lines = text.split('\n');
  for (let i=0; i<lines.length; i++) {
    if (!lines[i].trim().startsWith('|') || !/方案\s*B.*方案\s*A/.test(lines[i])) continue;
    const header = lines[i].split('|');
    const a=header.findIndex(c=>/^方案\s*A$/.test(c.trim()));
    const b=header.findIndex(c=>/^方案\s*B$/.test(c.trim()));
    if (b<1 || a<=b || !/^\s*\|[\-: |]+\|\s*$/.test(lines[i+1]||'')) continue;
    let end=i;
    while (lines[end]?.trim().startsWith('|')) end++;
    const table=lines.slice(i,end).map(l=>l.split('|'));
    if (table.every(row=>row.length===header.length)) {
      for (const row of table) [row[a],row[b]]=[row[b],row[a]];
      lines.splice(i,table.length,...table.map(row=>row.join('|')));
    }
    i=end-1;
  }
  return lines.join('\n');
}

// For old manager replies only a *unique, exact* match of both source titles
// proves a transposition. Never change a stored event or use prose for routing.
export function managerDisplay(text: string, ballot?: Ballot) {
  if (!ballot || !mentionsSlot.test(text)) return {mode:'normal' as const,text};
  const titles = ballot.pair.map(proposalTitle);
  const lines = text.split(/\r?\n/);
  const sections = lines.flatMap((line,index) => {
    const m = line.trim().match(heading);
    return m ? [{index,slot:m[1],title:proposalTitle({summary:m[2]})}] : [];
  });
  if (titles[0]===titles[1] || sections.length!==2 || sections[0].slot===sections[1].slot) return original;
  const [first,second] = sections;
  const a = sections.find(s=>s.slot==='A')!, b = sections.find(s=>s.slot==='B')!;
  const aligned = a.title===titles[0] && b.title===titles[1];
  const reversed = a.title===titles[1] && b.title===titles[0];
  if (!aligned && !reversed) return original;
  if (aligned && first===a) return {mode:'normal' as const,text};
  // Isolate peer sections from a trailing comparison/recommendation. A plain
  // or ambiguous structure is shown as a source-based digest instead.
  const level = lines[first.index].trim().match(/^#{1,6}(?=\s)/)?.[0];
  if (!level || !lines[second.index].trim().startsWith(level+' ')) return original;
  const tailAt = lines.findIndex((line,i)=>i>second.index && new RegExp('^#{1,'+level.length+'}\\s').test(line.trim()));
  const end = tailAt===-1 ? lines.length : tailAt;
  const parts = [lines.slice(first.index,second.index),lines.slice(second.index,end)];
  const swap = first.title===titles[1];
  const blocks = (swap ? parts.reverse() : parts).map(block=>block.join('\n').trim().replace(/\n+---\s*$/,''));
  let display = [lines.slice(0,first.index).join('\n'),...blocks,lines.slice(end).join('\n')].filter(Boolean).join('\n\n');
  if (reversed) {
    // Limit relabelling to explicit "方案 A/B" references. Unqualified labels,
    // quoted code or other ambiguous markers must not be silently rewritten.
    const ref = /(方案[ \t]*)([AB])(?![A-Za-z0-9])/g;
    if (mentionsSlot.test(display.replace(ref,'')) || /(^|\n)\s*\x60\x60\x60/.test(display)) return original;
    display = display.replace(ref,(_,prefix,slot)=>prefix+(slot==='A'?'B':'A'));
  }
  return {mode:'corrected' as const,text:orderTables(display)};
}

export function replyBallot(event: EventRow | undefined, index: ReturnType<typeof adviceIndex>) {
  return event && event.attemptId ? index.replies.get(event.attemptId) : undefined;
}
