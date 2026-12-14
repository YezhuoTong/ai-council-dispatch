import type { DecisionEntry, DecisionGroup } from './decision-ledger';
import type { AdviceOrigin } from './advice-summary';
import type { Material, Quote } from './materials';
import type { Task } from './model';

export type Candidate = { entry: DecisionEntry; group: DecisionGroup };
export type VerifiedMaterial = Material & { advice?: Omit<AdviceOrigin,'groupNumber'> &
  {groupNumber?:number;slot:'A'|'B';selected:boolean|null} };
export type Filter = 'all' | 'open' | 'chosen' | 'idle' | 'follow' | 'accepted' | 'resolved';
export const filters: Record<Filter,string> = {
  all:'全部', open:'待盲选', chosen:'已选', idle:'已选未派', follow:'待跟进', accepted:'有已验收派工',resolved:'后续已解决'
};
export const author = (task: Task) => task.role?.name || task.roleId;
export const groupName = ({group,entry}: Candidate) => '第 ' + group.number + ' 组 · 方案 ' + entry.slot;
export const decisionReason = (group: DecisionGroup) => {
  const value = group.record?.payload.reason;
  return typeof value === 'string' ? value : '';
};
export function filterGroups(groups: DecisionGroup[], filter: Filter, query: string) {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return groups.flatMap(group => {
    const shared = ['第 ' + group.number + ' 组', group.question, decisionReason(group)];
    const matches = (more: string[]) => !words.length ||
      words.every(word => [...shared, ...more].some(v => v.toLowerCase().includes(word)));
    // Neither hidden text nor author names should influence search before a vote.
    if (!group.record) return (filter === 'open' || filter === 'all') && matches([]) ? [group] : [];
    if (filter === 'open') return [];
    const entries = group.entries.filter(e => {
      if (filter === 'chosen' && !e.selected) return false;
      if (filter === 'idle' && (!e.selected || e.deliveries.length)) return false;
      if (filter === 'follow' && !e.deliveries.some(d => !d.resolved && ['review','attention','active'].includes(d.stage))) return false;
      if (filter === 'resolved' && !e.deliveries.some(d => d.resolved)) return false;
      if (filter === 'accepted' && !e.deliveries.some(d => d.stage === 'accepted')) return false;
      return matches(['方案 ' + e.slot, e.source.summary, author(e.source.task),
        ...e.deliveries.flatMap(d => [author(d.task), d.task.title])]);
    });
    return entries.length ? [{...group,entries}] : [];
  });
}

export function asQuote({entry}: Candidate): Quote {
  const {receipt, task, summary} = entry.source;
  return { kind:'quote', eventId:receipt.id, taskId:task.id, roleName:author(task), text:summary };
}

// A result can be an alias of a receipt. Do not silently duplicate a complete
// source or combine it with an excerpt already in the draft.
export function planMix(groups: DecisionGroup[], origins: ReadonlyMap<string,AdviceOrigin>,
  items: Material[], requested: string[]) {
  const available = new Map<string,Candidate>(), existing = new Map<string,'full'|'part'>();
  for (const group of groups) if (group.record) {
    for (const entry of group.entries) available.set(entry.source.receipt.id, {entry,group});
  }
  const excluded = new Set<string>();
  let characters = 0;
  for (const item of items) {
    if (item.kind === 'check') characters += item.summary.length;
    if (item.kind !== 'quote') continue;
    characters += item.text.length;
    const origin = origins.get(item.eventId);
    if (!origin) continue;
    const found = available.get(origin.receiptId);
    if (!found || found.entry.selected !== true) excluded.add(origin.inboxId);
    if (found && existing.get(origin.receiptId) !== 'full') {
      existing.set(origin.receiptId,item.text === found.entry.source.summary ? 'full' : 'part');
    }
  }
  const picks: Candidate[] = [];
  let error = '';
  for (const id of new Set(requested)) {
    const candidate = available.get(id);
    if (!candidate?.entry.selected || origins.get(id)?.inboxId !== candidate.group.inbox.id) {
      error = '盲选记录发生变化。请重新打开方案库。';
      continue;
    }
    if (existing.get(id) === 'full') continue;
    const text = candidate.entry.source.summary;
    if (existing.has(id)) error = '草稿已有该方案的节选。请先核对草稿，避免重复。';
    if (text.length > 16000) error = '单份原文超过 16000 字。请从对照中选取段落。';
    picks.push(candidate);
    characters += text.length;
  }
  if (items.length + picks.length > 16) error = '一次最多带 16 项材料，请分开发送。';
  if (characters > 32000) error = '引用合计超过 32000 字，请减少材料。';
  if (excluded.size) error = '草稿含未选中或尚未盲选的方案。请先核对并移除这些引用。';
  return {picks,existing,characters,error,available};
}

export function assertVerifiedPicks(picks: Candidate[], items: VerifiedMaterial[], prior: Material[],
  origins: ReadonlyMap<string,AdviceOrigin>) {
  const offset = prior.length;
  if (items.length !== offset + picks.length) throw Error('材料有重复，请先核对草稿。');
  const multi = new Set(items.flatMap(item => item.advice ? [item.advice.inboxId] : [])).size > 1;
  for (const [i,old] of prior.entries()) {
    const current = items[i];
    if (!sameMaterial(old,current)) throw Error('草稿中第 ' + (i+1) + ' 项与原始记录不符，请移除后重新添加。');
    if (old.kind !== 'quote') continue;
    const origin = origins.get(old.eventId), proof = current.advice;
    if (!origin && !proof) continue;
    if (!origin || !proof?.selected || proof.receiptId !== origin.receiptId ||
        proof.inboxId !== origin.inboxId || (multi && proof.groupNumber !== origin.groupNumber))
      throw Error('草稿中有无法核对取舍的原文，请先核对原有材料。');
  }
  for (const [i,candidate] of picks.entries()) {
    const item = items[offset+i], quote = asQuote(candidate), proof = item.advice;
    if (item.kind !== 'quote' || item.eventId !== quote.eventId || item.taskId !== quote.taskId ||
        item.text !== quote.text || item.roleName !== quote.roleName || !proof?.selected ||
        proof.receiptId !== quote.eventId || proof.inboxId !== candidate.group.inbox.id ||
        proof.slot !== candidate.entry.slot || (multi && proof.groupNumber !== candidate.group.number))
      throw Error('有一份原文与盲选记录不符，未加入草稿。请重新打开方案库。');
  }
}

export function sameMaterial(old: Material, current: Material) {
  if (old.kind === 'quote') return current.kind === 'quote' && current.eventId === old.eventId &&
    current.text === old.text && current.roleName === old.roleName && current.taskId === old.taskId;
  if (old.kind === 'capture') return current.kind === 'capture' && current.captureId === old.captureId &&
    current.note === old.note && current.url === old.url && current.width === old.width && current.height === old.height;
  return current.kind === 'check' && old.runId === current.runId && old.bookmarkId === current.bookmarkId &&
    old.summary === current.summary && old.name === current.name && old.status === current.status && old.at === current.at;
}
