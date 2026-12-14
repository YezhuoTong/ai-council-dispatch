import React, { useContext, useEffect, useRef, useState } from 'react';
import { Icon, Modal } from './elements';
import { displayRuntime } from './model';
import { AdviceOrigins, useMaterialDraft } from './materials';
import { orderedAdvice, type Advice } from './advice-pair';
import type { EventRow, Task } from './model';
import { BlindBallot, BlindRecord } from './BlindAdvice';
import './advice-comparison.css';

function makeQuote({task, receipt, summary}: Advice, text = summary) {
  return {kind:'quote' as const, eventId:receipt.id, taskId:task.id, roleName:task.role?.name || task.roleId, text};
}

function AdviceColumn({ advice, blind = false, slot, picked = false }: {advice: Advice;blind?:boolean;slot:string;picked?:boolean}) {
  const { task, receipt, summary, checks, unresolved } = advice;
  const { items, add } = useMaterialDraft();
  const origins = useContext(AdviceOrigins);
  const panel = useRef<HTMLElement>(null);
  const [selection, setSelection] = useState('');
  const name = blind ? '意见 '+slot : task.role?.name || task.roleId;
  useEffect(() => {
    const readSelection = () => {
      const sel = window.getSelection();
      const range = sel?.rangeCount && !sel.isCollapsed ? sel.getRangeAt(0) : null;
      const node = range?.startContainer;
      const element = node instanceof Element ? node : node?.parentElement;
      const source = element?.closest('[data-quote-fragment]');
      setSelection(source && panel.current?.contains(source) && range && source.contains(range.endContainer)
        ? range.toString().trim() : '');
    };
    if (blind) return;
    document.addEventListener('selectionchange', readSelection);
    return () => document.removeEventListener('selectionchange', readSelection);
  }, [blind]);
  function chosen(text: string) {
    return items.some(item => item.kind === 'quote' &&
      (origins.get(item.eventId)?.receiptId ?? item.eventId) === receipt.id && item.text === text);
  }
  function quote(text: string) {
    add(makeQuote(advice, text));
  }
  return <section ref={panel} data-adviser-role={blind ? undefined : task.roleId} data-blind-slot={slot}
    aria-label={blind ? name : '方案 '+slot+' · '+name+'的独立意见'} className="adviceColumn">
    <header>
      <span className="blindSlot" aria-hidden="true">{slot}</span>
      <div><h3>{name}</h3>{!blind && <span>{displayRuntime(task.runtime)}</span>}</div>
      {picked && <b className="blindPicked">已选</b>}
    </header>
    <div className="comparisonReport" role="region" aria-label={name+'的回执正文'} tabIndex={0}>
      <div className="comparisonSummary" data-quote-fragment>{summary}</div>
      {!!checks.length && <details className="comparisonChecks"><summary>自检依据 · {checks.length}</summary>
        <ul>{checks.map((value,i) => <li data-quote-fragment key={i}>{value}</li>)}</ul>
      </details>}
      {!!unresolved.length && <div className="comparisonIssues"><h4>未解决项</h4>
        <ul>{unresolved.map((value,i) => <li data-quote-fragment key={i}>{value}</li>)}</ul>
      </div>}
    </div>
    {!blind && <div className="comparisonQuoteActions">
      <button className="light" onClick={() => quote(summary)} disabled={chosen(summary) || summary.length > 16000}
        title={summary.length > 16000 ? '请选取最多 16000 字的原文' : undefined}>
        <Icon name="quote" size={14}/>{chosen(summary) ? '完整建议已引用' : '引用完整建议'}
      </button>
      {selection && <button className="light" onMouseDown={e => e.preventDefault()}
        onClick={() => quote(selection)} disabled={chosen(selection) || selection.length > 16000}
        title={selection.length > 16000 ? '请将选区缩短至 16000 字' : selection}>
        {chosen(selection) ? '选中原文已引用' : '引用选中原文'}
      </button>}
    </div>}
  </section>;
}

function QuotePicked({pair, record, done}: {pair: Advice[]; record: EventRow; done: () => void}) {
  const {items,add} = useMaterialDraft();
  const origins = useContext(AdviceOrigins);
  const receiptId = (id:string) => origins.get(id)?.receiptId ?? id;
  const ids = record.payload.selectedReceiptIds;
  if (!Array.isArray(ids) || !ids.length) return null;
  const picked = pair.filter(a => ids.includes(a.receipt.id));
  const missing = picked.filter(a => !items.some(m => m.kind === 'quote' && receiptId(m.eventId) === a.receipt.id && m.text === a.summary));
  // Don't silently mix in the losing opinion or delete the user's existing draft.
  const other = pair.find(a => !ids.includes(a.receipt.id) && items.some(m => m.kind === 'quote' && receiptId(m.eventId) === a.receipt.id));
  const letters = picked.map(a => pair[0] === a ? 'A' : 'B').join('、');
  if (other) return <span className="quotePickedHint">草稿还有未选方案的引用。请先核对草稿，再引用 {letters}。</span>;
  if (missing.some(a => a.summary.length > 16000))
    return <span className="quotePickedHint">原文过长，请在对应栏中选取需要的段落。</span>;
  if (!missing.length) return <span>已引用 {letters} 原文</span>;
  return <button className="light quotePickedAdvice" onClick={() => {
    for (const advice of missing) add(makeQuote(advice));
    done();
  }}><Icon name="quote" size={14}/>引用 {letters} 原文到草稿</button>;
}

export function AdviceComparison({ parent, inbox, children, byTask, request, eligible }: {
  parent?: Task; inbox: EventRow; children: Task[]; byTask: Map<string, EventRow[]>;
  eligible: boolean;
  request?: {inboxId:string};
}) {
  const [mode,setMode] = useState<'closed'|'named'|'blind'|'revealed'>('closed');
  const [saved,setSaved] = useState<EventRow | null>(null);
  const batch = eligible && orderedAdvice(parent, inbox, children, byTask, saved);
  useEffect(() => {
    if (request && batch) setMode(batch.record ? 'revealed' : 'blind');
  }, [request]);
  if (!batch) return parent?.spec?.independent && children.length === 2 &&
    children.every(task => ['completed','needs_review'].includes(task.status))
    ? <span role="alert">无法核对方案编号，请查看原始回执。</span> : null;
  const { pair, record } = batch;
  const blind=mode==='blind' && !record;
  const picked = record?.payload.selectedReceiptIds;
  const blindEntry=record?'查看盲读记录':'隐藏职位盲读';
  const startBlind=()=>setMode(record?'revealed':'blind');
  function toDraft() {
    setMode('closed');
    requestAnimationFrame(() => document.querySelector<HTMLElement>('[data-testid=composer]')?.focus());
  }
  return <>
    <button className="compareAdvice" onClick={startBlind}>{blindEntry}</button>
    <button className="compareAdvice" onClick={() => setMode('named')} title="显示作者和职位"><Icon name="layers" size={13}/>对照独立建议</button>
    {mode!=='closed' && <Modal title={blind?'隐藏职位盲读':mode==='named'?'独立意见对照':'盲读取舍'} wide close={() => setMode('closed')}>
      <div className={'comparisonBody'+(blind?' blindReading':'')}>
        {blind ? <p className="blindHint">A、B 隐藏了职位标签。下方保留回执原文，作者可能在正文中提到身份。保存取舍后揭示职位。</p>
        : <div className="comparisonOptions">
          <details className="comparisonQuestion"><summary>共同收到的问题</summary><p>{parent?.spec?.task || parent?.title}</p></details>
          {!record && <button className="compareAdvice" onClick={startBlind}>{blindEntry}</button>}
        </div>}
        {record && <BlindRecord record={record}/>}
        <div className="comparisonColumns">{pair.map((advice,i)=><AdviceColumn key={advice.receipt.id} advice={advice}
          blind={blind} slot={i?'B':'A'} picked={Array.isArray(picked) && picked.includes(advice.receipt.id)}/>)}</div>
        {blind ? <BlindBallot inbox={inbox} onSaved={row=>{setSaved(row);setMode('revealed');}}/>
        : <footer>
          {record && Array.isArray(picked) && picked.length > 0
            ? <QuotePicked pair={pair} record={record} done={toDraft}/>
            : <span>可选中任意一侧的一段原文，引用到同一份派工草稿。</span>}
          <button className="light" onClick={toDraft}>回到派工草稿</button>
        </footer>}
      </div>
    </Modal>}
  </>;
}
