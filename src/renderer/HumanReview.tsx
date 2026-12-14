import React, { useRef, useState } from 'react';
import { api } from './model';
import type { Act, EventRow } from './model';
import { isReviewFor, reviewAnchor } from './review-state';
import './human-review.css';

type Section = 'checks' | 'unresolved';
type Verdict = 'verified' | 'revision_requested';

function stamp(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleString('zh-CN', { dateStyle: 'short', timeStyle: 'short' });
}

function HumanReviewItem({ source, section, index, item, history, act, archived }: {
  source: EventRow; section: Section; index: number; item: string; history: EventRow[]; act: Act; archived?: boolean;
}) {
  const last = history.at(-1), verdict = last?.payload.status;
  const [form, setForm] = useState(false), [note, setNote] = useState(''), [busy, setBusy] = useState(false);
  const sending = useRef(false);
  async function save(status: Verdict) {
    if (sending.current) return;
    sending.current = true;
    setBusy(true);
    try {
      const saved = await act(() => api('review.record', {
        conversationId: source.conversationId, eventId: source.id, section, index, status,
        note: status === 'verified' ? '' : note.trim(), previousId: last?.id || null,
      }));
      if (saved) { setForm(false); setNote(''); }
    } finally { sending.current = false; setBusy(false); }
  }
  return <li className="humanItem" tabIndex={-1} id={reviewAnchor(source.id, section, index)} data-review-item={section+':'+index}>
    <span className="humanItemText">{item}</span>
    <div className="humanActions">
      <span className={'humanState ' + (verdict || '')}>
        {verdict === 'verified' ? '人工已验证' : verdict === 'revision_requested' ? '已交回修改' : archived ? '归档时未验收' : '待人工验收'}
      </span>
      {!archived && verdict !== 'verified' && <button type="button" disabled={busy} onClick={() => void save('verified')}>我已验证</button>}
      {!archived && verdict !== 'revision_requested' && !form && <button type="button" disabled={busy} onClick={() => setForm(true)}>交回修改</button>}
    </div>
    {!archived && form && <form className="humanRevision" onSubmit={(e) => { e.preventDefault(); void save('revision_requested'); }}>
      <label>修改原因<textarea value={note} maxLength={2000} required autoFocus rows={2}
        onChange={(e) => setNote(e.target.value)} /></label>
      <div className="humanActions">
        <button type="submit" disabled={busy || !note.trim()}>发送返修</button>
        <button type="button" disabled={busy} onClick={() => setForm(false)}>取消</button>
      </div>
    </form>}
    {!!last && <details className="humanHistory">
      <summary>人工记录 · {history.length}</summary>
      <ol>{history.map(row => <li key={row.id}><time dateTime={row.createdAt}>{stamp(row.createdAt)}</time>
        {' · '}{row.payload.status === 'verified' ? '我已验证' : '已交回修改'}
        {typeof row.payload.note === 'string' && row.payload.note && <span>{row.payload.note}</span>}
        {typeof row.payload.revisionTaskId === 'string' && <button type="button" className="inlineLink"
          onClick={() => document.querySelector<HTMLElement>('[data-user-task="'+CSS.escape(String(row.payload.revisionTaskId))+'"]')
            ?.focus({preventScroll:false})}>查看返修任务</button>}
      </li>)}</ol>
    </details>}
  </li>;
}

export function ReviewItems({ source, section, items, events, act, archived }: {
  source?: EventRow; section: Section; items: string[]; events: EventRow[]; act: Act; archived?: boolean;
}) {
  if (!source || !['completed','needs_review'].includes(String(source.payload.state)))
    return <ul>{items.map((item,index) => <li key={index}>{item}</li>)}</ul>;
  const records = events.filter(e => isReviewFor(e, source) && e.payload.section === section);
  return <ul className="humanReviewItems">{items.map((item, index) => <HumanReviewItem key={source.id+':'+index}
    source={source} section={section} item={item} index={index} act={act} archived={archived}
    history={records.filter(e => e.payload.index === index)} />)}</ul>;
}
