import React, { useState } from 'react';
import { Avatar, Icon, Modal } from './elements';
import { eventText, states, type EventRow, type Snapshot, type Task } from './model';
import { reviewProgress, type HistoryItem } from './review-state';
import type { ResolutionRecord } from './resolution-history';
import './turn-directory.css';

const date = new Intl.DateTimeFormat('zh-CN', {
  month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit', second:'2-digit', hourCycle:'h23',
});
function started(t: Task) {
  return Number.isFinite(Date.parse(t.createdAt)) ? date.format(new Date(t.createdAt)) : '';
}

type Props = {
  chat: HistoryItem; snapshot: Snapshot; records: ResolutionRecord[]; go: (anchor: string) => void;
};

// Index only actual user turns and dispatched children. Mentions in a draft
// and plain @ text in a sent message aren't evidence that anyone was assigned.
function Directory({chat, snapshot, records, roots, go, close}: Props & {roots: Task[]; close: () => void}) {
  const [query, setQuery] = useState('');
  const requests = new Map<string, EventRow>(), results = new Map<string, EventRow>();
  const reviews = new Map<string, EventRow[]>();
  const tasks = snapshot.tasks.filter(t => t.conversationId === chat.id);
  const owners = new Map<string,string>(), groups = new Map<string,Task[]>();
  for (const t of tasks) {
    const owner = t.rootId || (t.parentId && owners.get(t.parentId)) || t.id;
    owners.set(t.id, owner);
    if (!t.parentId) continue;
    if (!groups.has(owner)) groups.set(owner, []);
    groups.get(owner)!.push(t);
  }
  for (const e of snapshot.events) {
    if (e.conversationId !== chat.id) continue;
    if (e.type === 'user' && !requests.has(e.taskId)) requests.set(e.taskId, e);
    if (e.type === 'result') results.set(e.taskId, e);
    if (e.type === 'human_review') {
      if (!reviews.has(e.taskId)) reviews.set(e.taskId, []);
      reviews.get(e.taskId)!.push(e);
    }
  }
  const who = (t: Task) => t.role || snapshot.roles.find(r => r.id === t.roleId);
  const resolved = new Set(records.filter(r => r.active).map(r => r.source.id));
  const links = new Map<string,number>();
  for (const {active} of records) {
    if (active) links.set(active.target.id, (links.get(active.target.id) || 0) + 1);
  }
  const selected = (id: string) => { close(); go(id); };
  const rows = [...roots].reverse().flatMap((t, i) => {
    const request = requests.get(t.id);
    if (!request) return [];
    const children = groups.get(t.id) || [];
    const title = eventText(request) || t.title;
    const matches = [title, started(t), who(t)?.name, ...children.map(child => who(child)?.name)];
    if (!matches.join(' ').toLowerCase().includes(query.trim().toLowerCase())) return [];
    const accepted = new Set(children.filter(child =>
      reviewProgress(results.get(child.id), reviews.get(child.id) || []).complete).map(child => child.id));
    const issues = children.filter(child => !accepted.has(child.id) &&
      ['needs_review','failed','interrupted','cancelled'].includes(child.status));
    const label = resolved.has(t.id) ? '已由后续任务解决' : !i && chat.accepted ? '已验收'
      : links.has(t.id) ? '解决了 ' + links.get(t.id) + ' 条旧任务'
      : t.status === 'completed' && issues.length ? '主任务完成 · ' + issues.length + ' 项派工需核对'
      : states[t.status] || t.status;
    return <li key={t.id}>
      <button className="roundJump" onClick={() => selected(request.id)}>
        <span><strong>{i ? '第 ' + (roots.length - i) + ' 轮' : '最新一轮'}</strong>
          <time dateTime={t.createdAt}>{started(t)}</time><small>{label}</small></span>
        <span title={title.slice(0, 320)}>{title}</span>
      </button>
      {children.length > 0 && <div className="roundPeople">
        {children.map(child => {
          const role = who(child);
          const state = accepted.has(child.id) ? '已验收' : states[child.status] || child.status;
          return <button key={child.id} title={child.title} onClick={() => selected('task-' + child.id)}>
            <Avatar role={role} size={18}/>{role?.name || child.roleId}
            <small>{resolved.has(t.id) ? '原记录' : state}</small>
          </button>;
        })}
      </div>}
    </li>;
  });
  return <Modal title="对话目录" close={close}>
    <div className="modalBody roundDirectory">
      <div>
        {roots.length > 5 && <input type="search" value={query} aria-label="搜索本次对话" placeholder="搜索需求、职位或日期"
          onChange={e => setQuery(e.target.value)} />}
        <button className="light" onClick={() => selected('task-latest')}>回到最新<Icon name="down" size={14}/></button>
      </div>
      {rows.length ? <ol>{rows}</ol> : <p>没有匹配的轮次</p>}
    </div>
  </Modal>;
}

export function TurnDirectory(props: Props) {
  const [open, setOpen] = useState(false);
  const roots = props.snapshot.tasks.filter(t => t.conversationId === props.chat.id && !t.parentId);
  if (roots.length < 2) return null;
  return <>
    <button className="roundCount" aria-label="对话目录" aria-haspopup="dialog" title="按需求和职位跳转"
      onClick={() => setOpen(true)}>{roots.length} 轮<Icon name="down" size={12}/></button>
    {open && <Directory {...props} roots={roots} close={() => setOpen(false)}/>}
  </>;
}
