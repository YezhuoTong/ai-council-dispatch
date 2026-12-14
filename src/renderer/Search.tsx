import React, { useMemo, useState } from 'react';
import { Icon } from './elements';
import { EventRow, Snapshot, basename, messageRows } from './model';
import { conversationTimeline } from './handoff-timeline';
import { adviceIndex, managerDisplay, proposalTitle, replyBallot } from './advice-summary';

type Kind = '任务' | '消息' | '派工';
type Hit = { conversation: string; target: string; title: string; kind: Kind; detail: string; text: string };

function receiptFields(payload: Record<string, unknown>) {
  const actual = payload.candidate && typeof payload.candidate === 'object'
    ? payload.candidate as Record<string, unknown> : payload;
  return [actual.summary, actual.checks, actual.unresolved].flat()
    .filter((value): value is string => typeof value === 'string');
}

function searchRows(s: Snapshot, query: string): Hit[] {
  if (!query) return [];
  const contains = (text: string) => text.toLowerCase().includes(query);
  const eventsByChat = new Map<string, EventRow[]>();
  const receipts = new Map<string, Record<string, unknown>>();
  const tasksById = new Map(s.tasks.map(t => [t.id, t]));
  const handoffs = new Map<string, Hit[]>();
  const roles = new Map(s.roles.map(r => [r.id, r.name]));
  for (const e of s.events) {
    let rows = eventsByChat.get(e.conversationId);
    if (!rows) eventsByChat.set(e.conversationId, rows = []);
    rows.push(e);
    if (e.type === 'result' || e.type === 'receipt') receipts.set(e.taskId, e.payload);
  }
  for (const t of s.tasks) {
    if (!t.parentId) continue;
    const parent = tasksById.get(t.parentId);
    const from = parent?.role?.name || roles.get(parent?.roleId || '') || '主职位';
    const to = t.role?.name || roles.get(t.roleId) || t.roleId;
    const detail = from + ' → ' + to;
    const fields = [t.spec?.task || t.title, ...(t.spec?.input_refs || []),
      t.spec?.expected_deliverable, t.spec?.done_when, ...receiptFields(receipts.get(t.id) || {}), detail];
    const matched = fields.find(f => typeof f === 'string' && contains(f));
    if (!matched) continue;
    let hits = handoffs.get(t.conversationId);
    if (!hits) handoffs.set(t.conversationId, hits = []);
    hits.push({ conversation: t.conversationId, target: 'task-' + t.id, title: '', kind: '派工', detail, text: matched });
  }
  return s.conversations.flatMap(c => {
    const hits: Hit[] = [];
    if (contains(c.title)) hits.push({ conversation: c.id, target: '', title: c.title, kind: '任务', detail: '', text: basename(c.project) });
    const events=eventsByChat.get(c.id) || [];
    const timeline=events.some(e=>e.type==='inbox') ?
      conversationTimeline(s.tasks.filter(t=>t.conversationId===c.id),events) : null;
    const advice=timeline && adviceIndex(timeline);
    for (const m of messageRows(events)) {
      const ballot=m.type==='answer' && timeline && advice && replyBallot(timeline.byId.get(m.id),advice);
      const text=ballot ? managerDisplay(m.text,ballot).text ||
        ballot.pair.map((source,i)=>'方案 '+(i?'B':'A')+'｜'+proposalTitle(source)).join('\n') : m.text;
      if (!contains(text)) continue;
      const task = tasksById.get(m.taskId);
      hits.push({ conversation: c.id, target: m.id, title: c.title, kind: '消息',
        detail: m.type === 'user' ? '你' : task?.role?.name || roles.get(task?.roleId || '') || '', text });
    }
    return [...hits, ...(handoffs.get(c.id) || []).map(hit => ({ ...hit, title: c.title }))];
  });
}

function Excerpt({ text, query }: { text: string; query: string }) {
  const at = text.toLowerCase().indexOf(query);
  if (at < 0) return <>{text.slice(0, 130)}</>;
  const end = at + query.length;
  return <>{at > 35 && '…'}{text.slice(Math.max(0, at - 35), at)}<mark>{text.slice(at, end)}</mark>
    {text.slice(end, end + 90)}{text.length > end + 90 && '…'}</>;
}

export function Search({ s, open }: { s: Snapshot; open: (id: string, eventId?: string) => void }) {
  const [q, setQ] = useState('');
  const [kind, setKind] = useState<Kind | '全部'>('全部');
  const query = q.trim().toLowerCase();
  const hits = useMemo(() => searchRows(s, query), [s, query]);
  const visible = hits.filter(hit => kind === '全部' || hit.kind === kind);
  return (
    <div className="page searchPage">
      <div className="searchbox">
        <Icon name="search" />
        <input autoFocus aria-label="搜索已保存任务" placeholder="搜索任务、消息、派工文件或回执"
          value={q} onChange={e => setQ(e.target.value)} />
      </div>
      {query && <div className="searchFilters" role="group" aria-label="搜索范围">
        {(['全部', '任务', '消息', '派工'] as const).map(item =>
          <button key={item} aria-pressed={kind === item} onClick={() => setKind(item)}>{item}</button>)}
        <small role="status">{visible.length} 条结果</small>
      </div>}
      {visible.map(hit => (
        <button className="result" key={hit.conversation + hit.kind + hit.target} onClick={() => open(hit.conversation, hit.target)}>
          <small>{hit.kind}{hit.detail && ' · ' + hit.detail}</small>
          <b><Excerpt text={hit.title} query={query} /></b>
          <span><Excerpt text={hit.text} query={query} /></span>
        </button>
      ))}
      {query && !visible.length && <p className="quiet">没有匹配的结果。</p>}
    </div>
  );
}
