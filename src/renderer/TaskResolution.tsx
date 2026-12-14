import React, { useState } from 'react';
import { api, type Act, type Task } from './model';
import { Modal } from './elements';
import type { HistoryItem } from './review-state';
import type { ResolutionRecord } from './resolution-history';
import './resolution-history.css';

type OpenChat = (conversationId: string, eventId?: string) => void;
type Options = {
  previousId: string | null;
  candidates: { taskId: string; createdAt: string; title: string; summary?: string }[];
};
const stamp = new Intl.DateTimeFormat('zh-CN', {
  year:'numeric', month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit', second:'2-digit', hourCycle:'h23',
});
const date = (value:string) => Number.isFinite(Date.parse(value)) ? stamp.format(new Date(value)) : '';

export function ResolutionLinks({ sources, open }: { sources: ResolutionRecord[]; open: OpenChat }) {
  if (!sources.length) return null;
  return <div className="resolutionLinks">
    本轮解决了以下任务
    {sources.map(({ source, sourceTime, sourceUserEventId }) => <button key={source.id} title={source.title}
      onClick={() => open(source.conversationId, sourceUserEventId)}>
      <time dateTime={sourceTime}>{date(sourceTime)}</time>
    </button>)}
  </div>;
}

type HistoryProps = { record?: ResolutionRecord; open: OpenChat };
function ResolutionHistory({ record, open }: HistoryProps) {
  if (!record?.items.length) return null;
  return <details className="resolutionHistory"
    onToggle={e => { if (e.currentTarget.open) e.currentTarget.scrollIntoView({ block: 'nearest' }); }}>
    <summary>归档历史 · {record.items.length}</summary>
    <ol>
      {record.items.map(item => (
        <li key={item.id}>
          <time dateTime={item.createdAt}>{date(item.createdAt)}</time>
          <span>{item.action}</span>
          <button title={'查看 ' + date(item.target.createdAt) + ' · ' + item.target.title}
            onClick={() => open(item.target.conversationId, item.targetUserEventId)}>
            {item.target.title}
          </button>
        </li>
      ))}
    </ol>
  </details>;
}

export function PastResolution({ record, open }: HistoryProps) {
  if (!record) return null;
  const link = record.active;
  return <div className="pastResolution">
    {link ? <button title={link.target.title} onClick={() => open(link.target.conversationId, link.targetUserEventId)}>
      已由后续任务解决 · {date(link.target.createdAt)}
    </button> : <span>已撤销归档</span>}
    <ResolutionHistory record={record} open={open} />
  </div>;
}

export function TaskResolution({ chat, task, act, open, record }: HistoryProps & {
  chat: HistoryItem; task: Task; act: Act;
}) {
  const [options, setOptions] = useState<Options>();
  const [selected, select] = useState('');
  const [busy, setBusy] = useState(false);
  const source = { conversationId: chat.id, taskId: task.id };
  const link = chat.resolution;
  async function choose() {
    setBusy(true);
    select('');
    setOptions(await act<Options>(() => api('resolution.options', source)));
    setBusy(false);
  }
  async function save(targetTaskId: string | null, previousId: string | null) {
    setBusy(true);
    await act(() => api('resolution.record', { ...source, targetTaskId, previousId }));
    setOptions(undefined);
    setBusy(false);
  }
  if (link) return <section className="resolutionCard" aria-label="归档记录">
    <div><strong>已由后续任务解决</strong><time dateTime={link.target.createdAt}>后续任务发起于 {date(link.target.createdAt)}</time></div>
    <div>{link.target.title}</div>
    <div>
      <button className="light" onClick={() => open(link.target.conversationId, link.targetUserEventId)}>查看解决任务</button>
      <button disabled={busy} onClick={() => save(null, link.id)}>撤销归档</button>
    </div>
    <ResolutionHistory record={record} open={open} />
  </section>;
  const history = <ResolutionHistory record={record} open={open} />;
  if (chat.accepted || !['needs_review', 'failed', 'interrupted'].includes(task.status)) return history;
  const close = () => { if (!busy) setOptions(undefined); };
  return <>
    <button className="resolveTask" disabled={busy} onClick={choose}>已由后续任务解决</button>
    {history}
    {options && <Modal title="已由后续任务解决" close={close}>
      <div className="modalBody resolutionPicker">
        <p>选择同一项目中后来成功完成的任务。归档后，原始回执和人工验收记录都会保留。</p>
        <div className="resolutionChoices" role="radiogroup" aria-label="选择解决任务">
          {!options.candidates.length && <p>还没有符合条件的后续任务。</p>}
          {options.candidates.map(item => (
            <label key={item.taskId}>
              <input type="radio" name="resolutionTarget" value={item.taskId} disabled={busy}
                checked={selected === item.taskId} onChange={() => select(item.taskId)} />
              <span>
                <time>{date(item.createdAt)} · {item.taskId.slice(0, 8)}</time>
                <strong>{item.title}</strong>
                {item.summary && <span>{item.summary}</span>}
              </span>
            </label>
          ))}
        </div>
        <div className="actions">
          <button className="light" disabled={busy} onClick={close}>取消</button>
          <button className="primary" disabled={!selected || busy}
            onClick={() => save(selected, options.previousId)}>确认归档</button>
        </div>
      </div>
    </Modal>}
  </>;
}
