import React, { useEffect, useState } from 'react';
import { activeStates, states } from './model';
import type { HistoryItem } from './review-state';
import { Icon } from './elements';

const groups = [
  ['attention', '待处理'],
  ['active', '进行中'],
  ['finished', '已结束'],
] as const;
const time = new Intl.DateTimeFormat('zh-CN', {
  year:'numeric', month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit', second:'2-digit', hour12:false,
});
function updatedAt(value: string) {
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? time.format(date) : '';
}
function section(c: HistoryItem) {
  if (c.accepted || c.resolution) return 'finished';
  if (['waiting_user', 'interrupted', 'failed', 'needs_review', 'partial'].includes(c.status)) return 'attention';
  return activeStates.includes(c.status) ? 'active' : 'finished';
}

export function History({ items, selected, open }: {
  items: HistoryItem[]; selected: string; open: (id: string) => void;
}) {
  const [closed, setClosed] = useState<Record<string, boolean>>({});
  const selectedSection = items.find(c => c.id === selected);
  const currentGroup = selectedSection && section(selectedSection);
  useEffect(() => {
    if (currentGroup) setClosed(v => v[currentGroup] ? { ...v, [currentGroup]: false } : v);
  }, [selected, currentGroup]);
  if (!items.length) return <><div className="sideLabel">任务记录</div><p className="noHistory">暂无任务</p></>;
  const titles = new Set<string>(), repeated = new Set<string>();
  for (const item of items) {
    if (titles.has(item.title)) repeated.add(item.title);
    titles.add(item.title);
  }
  return groups.map(([key, name]) => {
    const conversations = items.filter(c => section(c) === key);
    if (!conversations.length) return null;
    return (
      <section key={key} className={'historyGroup ' + key} aria-label={name}>
        <button className="sideLabel" aria-expanded={!closed[key]} aria-controls={'history-' + key}
          onClick={() => setClosed(v => ({ ...v, [key]: !v[key] }))}>
          <Icon name="down" size={11} /> {name}<small>{conversations.length}</small>
        </button>
        <div id={'history-' + key} hidden={closed[key]}>
          {conversations.map(c => (
            <button key={c.id} className={'history' + (c.id === selected ? ' current' : '')}
              title={[c.title, c.resolution ? '已由后续任务解决' : c.accepted ? '已验收' : states[c.status] || c.status, updatedAt(c.updatedAt)].filter(Boolean).join(' · ')}
              aria-current={c.id === selected ? 'page' : undefined}
              onClick={() => open(c.id)}>
              <span className="historyLine">
                {key !== 'finished' && <span className="dot" />}
                <span className="historyTitle">{c.title}</span>
                {key === 'attention' && <small>{states[c.status] || c.status}</small>}
                {c.accepted && !c.resolution && <small className="accepted">已验收</small>}
              </span>
              {c.resolution ? <span className="resolutionMeta">
                <time dateTime={c.updatedAt}>{updatedAt(c.updatedAt)}</time>
                <small>已由后续任务解决</small>
              </span> : repeated.has(c.title) && <time dateTime={c.updatedAt}>{updatedAt(c.updatedAt)}</time>}
            </button>
          ))}
        </div>
      </section>
    );
  });
}
