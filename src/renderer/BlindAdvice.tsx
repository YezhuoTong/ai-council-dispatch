import React, { useRef, useState } from 'react';
import { api, type EventRow } from './model';

const choices = {a:'选 A',b:'选 B',both:'都选',neither:'暂不选'} as const;
export type Choice = keyof typeof choices;

export function BlindBallot({inbox,onSaved}: {inbox:EventRow; onSaved:(record:EventRow)=>void}) {
  const [choice,setChoice] = useState<Choice | null>(null);
  const [reason,setReason] = useState(''), [error,setError] = useState(''), [busy,setBusy] = useState(false);
  const sending = useRef(false);
  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!choice || sending.current) return;
    sending.current=true; setBusy(true); setError('');
    try {
      const record = await api('advice.choose',{conversationId:inbox.conversationId,inboxId:inbox.id,choice,reason});
      onSaved(record);
    } catch (e) {
      setError((e instanceof Error ? e.message : String(e)).replace(/^Error invoking remote method '[^']+': (Error: )?/,''));
    } finally {sending.current=false;setBusy(false);}
  }
  return <form className="blindBallot" onSubmit={submit}>
    <fieldset disabled={busy}><legend>你的取舍</legend>
      <div className="blindChoices">{(Object.keys(choices) as Choice[]).map(id=><label key={id}>
        <input type="radio" name={'blind-choice-'+inbox.id} checked={choice===id} onChange={()=>setChoice(id)}/>
        {choices[id]}
      </label>)}</div>
    </fieldset>
    <label className="blindReason">理由（选填）<input value={reason} onChange={e=>setReason(e.target.value)}
      maxLength={1000} disabled={busy} placeholder="记录影响你判断的细节"/></label>
    <button className="light blindSubmit" disabled={!choice || busy} type="submit">{busy?'正在保存…':'保存并揭示职位'}</button>
    {error && <p role="alert">{error}</p>}
  </form>;
}

export function BlindRecord({record}: {record: EventRow}) {
  const label=choices[record.payload.choice as Choice];
  if (!label) return null;
  return <section className="blindRecord" aria-label="已保存的盲读记录">
    <b>你的盲读取舍 · {label}</b>
    {typeof record.payload.reason === 'string' && record.payload.reason && <p>{record.payload.reason}</p>}
    <time dateTime={record.createdAt}>{new Date(record.createdAt).toLocaleString('zh-CN')}</time>
  </section>;
}
