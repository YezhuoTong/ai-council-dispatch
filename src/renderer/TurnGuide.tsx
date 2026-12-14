import React, { useState } from 'react';
import { Avatar, Icon, Modal } from './elements';
import { type Decision, type Role, type Task, activeStates, states } from './model';
import { reviewAnchor, type HistoryItem, type ReviewTarget } from './review-state';
import './turn-guide.css';

export type Jump = { id: string; reviewTaskId?: string };
const keyOf = (item: ReviewTarget) => reviewAnchor(item.eventId, item.section, item.index);

// Show one next action in the conversation. Browsing a receipt never records a verdict.
export function TurnGuide({ chat, tasks, pending, roleFor, jump }: {
  chat: HistoryItem; tasks: Task[]; pending: Decision[];
  roleFor: (taskId: string) => Role | undefined; jump: (target: Jump) => void;
}) {
  const [list, setList] = useState(false);
  const [last, setLast] = useState('');
  const name = (id: string) => roleFor(id)?.name || '协作职位';
  const description = ({text, taskId}: ReviewTarget) => {
    const child = text.match(/^子任务 ([\w-]+) 待核查：(.+)$/s);
    if (!child || !tasks.some(t => t.id === child[1] && t.parentId === taskId)) return text;
    return '复核' + name(child[1]) + '的反馈 · ' + child[2];
  };
  if (pending.length) return <div className="turnGuide needsAction">
    <strong role="status">{name(pending[0].taskId)}在等你确认</strong>
    <button onClick={() => jump({id: 'task-permission-' + pending[0].id})}>
      查看操作{pending.length > 1 ? ' · ' + pending.length : ''}
    </button>
  </div>;
  if (activeStates.includes(chat.status)) {
    const working = tasks.filter(t => activeStates.includes(t.status) && t.status !== 'waiting_children');
    const children = tasks.filter(t => t.parentId);
    const finished = children.filter(t => !activeStates.includes(t.status)).length;
    const label = working.map(t => name(t.id) + ' · ' + (states[t.status] || t.status)).join('，') ||
      (states[chat.status] || '执行中');
    return <div className="turnGuide liveProgress" role="status">
      <strong title={label}>{label}</strong>
      {!!children.length && <span>子任务已结束 {finished}/{children.length}</span>}
    </div>;
  }
  const { remaining, verified, total } = chat;
  if (!remaining.length || chat.resolution || chat.accepted) return null;
  const next = remaining[(remaining.findIndex(item => keyOf(item) === last) + 1) % remaining.length];
  const go = (item: ReviewTarget) => {
    const id = keyOf(item);
    setList(false);
    setLast(id);
    jump({ id, reviewTaskId: item.taskId });
  };
  return <section className="turnGuide" aria-label="本轮验收">
    <button className="reviewSummary" aria-haspopup="dialog" onClick={() => setList(true)}
      aria-label="查看本轮验收清单" title="查看本轮验收清单">
      <Icon name="shield" size={15} />
      <strong role="status">{chat.status === 'completed' ? '可核对 ' : '待验收 '}{remaining.length} 项</strong>
      <span>已验证 {verified}/{total}</span><Icon name="up" size={13}/>
    </button>
    <button className="nextReview" onClick={() => go(next)}
      title={name(next.taskId) + ' · ' + description(next)}>下一项<Icon name="arrow" size={14}/></button>
    {list && <Modal title="本轮验收清单" close={() => setList(false)}>
      <div className="modalBody reviewQueue">
        <p>还有 {remaining.length} 项可核对。选择一项查看对应的原始回执。</p>
        {remaining.map(item => <button key={keyOf(item)} onClick={() => go(item)}>
          <span><Avatar role={roleFor(item.taskId)} size={18}/>{name(item.taskId)}
            <small>{item.section === 'unresolved' ? '未解决项' : '检查项'}</small></span>
          <span>{description(item)}</span>
        </button>)}
      </div>
    </Modal>}
  </section>;
}
