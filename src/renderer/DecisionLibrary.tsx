import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Icon, Modal, Avatar } from './elements';
import { api, displayRuntime, type Task } from './model';
import { proposalTitle, type adviceIndex } from './advice-summary';
import type { conversationTimeline } from './handoff-timeline';
import { decisionLedger, type DecisionDelivery } from './decision-ledger';
import { asQuote, assertVerifiedPicks, author, decisionReason, filterGroups, filters, groupName,
  planMix, type Candidate, type Filter, type VerifiedMaterial } from './decision-mix';
import { useMaterialDraft, serializeMaterials } from './materials';
import './decision-library.css';

type Props = {
  timeline: ReturnType<typeof conversationTimeline>;
  index: ReturnType<typeof adviceIndex>;
  resolved: ReadonlySet<string>;
  close: () => void;
  ballot: (id:string) => void;
  delivery: (task:Task) => void;
};
const labels = new Map([['a','选 A'],['b','选 B'],['both','都选'],['neither','暂不选']]);
const date = new Intl.DateTimeFormat('zh-CN',{ month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hourCycle:'h23' });
const shortDate = (at:string) => Number.isFinite(Date.parse(at)) ? date.format(new Date(at)) : '';
const status = {active:'进行中',review:'待验收',accepted:'已验收',delivered:'已交付',attention:'需跟进'};

function Delivery({item,go}: {item:DecisionDelivery;go:Props['delivery']}) {
  const { task, stage, total, verified, kind } = item;
  return <button className="decisionDelivery" data-action="delivery" data-task={task.id} data-stage={stage}
    title={task.title + (kind === 'excerpt' ? '\n引用节选\n' + item.text : '')} onClick={() => go(task)}>
    <Icon name={task.parentId ? 'branch' : 'chat'} size={13}/>
    <span>第 {item.turn} 轮 · {author(task)}</span>
    <small>{kind === 'full' ? '全文' : '节选'} · {shortDate(task.createdAt)}</small>
    <b>{item.resolved?'后续已解决':status[stage]}{!item.resolved && total > 0 && ' ' + verified + '/' + total}</b>
    <Icon name="arrow" size={13}/>
  </button>;
}

function Proposal({candidate,existing,checked,toggle,go,busy}: {
  candidate: Candidate; existing?: 'full'|'part'; checked:boolean; toggle:() => void;
  go:Props['delivery']; busy:boolean;
}) {
  const [expanded,setExpanded] = useState(false);
  const {entry} = candidate, {slot,selected,source,deliveries} = entry;
  const {task,summary} = source;
  const note = existing === 'full' ? '已在草稿' : existing ? '草稿有节选' :
    !selected ? '未选' : summary.length > 16000 ? '原文过长' : '已选';
  const available = !!selected && !existing && summary.length <= 16000;
  return <section className={'decisionEntry' + (checked ? ' staged' : '')} data-slot={slot}>
    <div className="decisionRow">
      <label title={available ? '勾选后可加入派工草稿' : note}>
        <input type="checkbox" checked={checked || existing === 'full'} disabled={!available || busy}
          onChange={toggle} aria-label={'加入' + groupName(candidate)}/>
        <strong>方案 {slot}</strong>
      </label>
      <small className={selected ? 'picked' : ''}>{note}</small>
      <span className="decisionBy"><Avatar role={task.role} size={17}/>{author(task)}<small>{displayRuntime(task.runtime)}</small></span>
      <button data-action="source" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
        {expanded ? '收起' : '原文'}<Icon name={expanded ? 'up' : 'down'} size={12}/>
      </button>
    </div>
    {expanded ? <pre tabIndex={0}>{summary}</pre> :
      <p className="decisionTitle" title={summary}>{proposalTitle(source)}</p>}
    {!!deliveries.length && <div className="decisionDeliveries">
      {deliveries.map((d,i)=><Delivery key={d.task.id + ':' + i} item={d} go={go}/>)}
    </div>}
    {!deliveries.length && selected && <small className="decisionIdle">尚无派工记录</small>}
  </section>;
}

export function DecisionLibrary({timeline,index,resolved,close,ballot,delivery}: Props) {
  const draft = useMaterialDraft();
  const groups = useMemo(() => decisionLedger(timeline,index,resolved), [timeline,index,resolved]);
  const [query,setQuery] = useState(''), [filter,setFilter] = useState<Filter>('all');
  const [ids,setIds] = useState<string[]>([]), [busy,setBusy] = useState(false), [error,setError] = useState('');
  const pending = useRef(false), alive = useRef(false), list = useRef<HTMLDivElement>(null);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const visible = useMemo(() => filterGroups(groups,filter,query).reverse(),[groups,filter,query]);
  const plan = useMemo(() => planMix(groups,index.origins,draft.items,ids), [groups,index,draft.items,ids]);
  const {picks,existing,available,characters} = plan;
  const idle = [...available.values()].filter(({entry}) => entry.selected && !entry.deliveries.length &&
    !existing.has(entry.source.receipt.id) && entry.source.summary.length <= 16000);
  const missing = idle.filter(c => !ids.includes(c.entry.source.receipt.id));
  const hasHidden = picks.some(({entry}) => !visible.some(g => g.entries.includes(entry)));
  function edit(next: string[]) { setError(''); setIds(next); }
  function toggle(id: string) { edit(ids.includes(id) ? ids.filter(x => x !== id) : [...ids,id]); }
  function move(id: string, delta: number) {
    const next = ids.slice(), at = next.indexOf(id);
    if (at < 0 || !next[at + delta]) return;
    [next[at],next[at+delta]] = [next[at+delta],next[at]];
    edit(next);
  }
  async function compose() {
    if (!picks.length || plan.error || pending.current) return;
    pending.current = true; setBusy(true); setError('');
    try {
      const extra = picks.map(asQuote);
      const verified: VerifiedMaterial[] = await api('materials.inspect', {
        conversationId:draft.conversationId, materials:serializeMaterials([...draft.items,...extra])
      });
      if (!alive.current) return;
      assertVerifiedPicks(picks,verified,draft.items,index.origins);
      if (!draft.appendQuotes(draft.items,extra)) throw Error('草稿发生变化，请重新核对。');
      close();
      requestAnimationFrame(() => document.querySelector<HTMLElement>('[data-testid=composer]')?.focus());
    } catch (e) {
      if (alive.current) setError(String(e instanceof Error ? e.message : e).replace(/^Error invoking remote method '[^']+': (Error: )?/,''));
    } finally { pending.current = false; if (alive.current) setBusy(false); }
  }
  function reset() { setQuery(''); setFilter('all'); }
  return <Modal title="方案库" wide close={close}>
    <div className="decisionLibrary">
      <div className="decisionTools">
        <label><Icon name="search" size={15}/>
          <input type="search" aria-label="搜索方案" placeholder="搜索需求、原文、理由或职位"
            value={query} onChange={e => { setQuery(e.target.value); list.current?.scrollTo(0,0); }}/>
        </label>
        <select aria-label="筛选方案" value={filter}
          onChange={e => { setFilter(e.target.value as Filter); list.current?.scrollTo(0,0); }}>
          {Object.entries(filters).map(([v,name]) => <option key={v} value={v}>{name}</option>)}
        </select>
        <small aria-live="polite">{query || filter !== 'all' ? '匹配 ' + visible.length + ' / ' : '共 '}{groups.length} 组</small>
      </div>
      <div className="decisionList" ref={list}>
        {index.numbers.size > groups.length && <p className="decisionPending" role="status">
          有 {index.numbers.size - groups.length} 组未能核对两份原文，已保留组号。详情见会话中的原始回执。
        </p>}
        {!groups.length ? <p className="decisionEmpty">还没有可核对的双人建议。两份原生回执接回后，可在这里盲选和组合派工。</p>
          : !visible.length && <p className="decisionEmpty">没有匹配的方案。<button onClick={reset}>查看全部</button></p>}
        {visible.map(group => <section key={group.inbox.id} className="decisionGroup" data-group={group.number}>
          <div className="decisionGroupTop">
            <b>第 {group.number} 组</b><span>{group.record ? labels.get(String(group.record.payload.choice)) : '待盲选'}</span>
            <small>{shortDate(group.inbox.createdAt)}</small>
            <button data-action="ballot" onClick={()=>ballot(group.inbox.id)}>
              {group.record ? '盲读记录' : '去盲选'}<Icon name="arrow" size={13}/>
            </button>
          </div>
          <div className="decisionQuestion" title={group.question}>{group.question}</div>
          {!!decisionReason(group) && <p className="decisionReason">{decisionReason(group)}</p>}
          {!group.record && <p className="decisionPending">保存取舍后，在这里查看作者和原文。</p>}
          {group.entries.map(entry => {
            const id = entry.source.receipt.id;
            return <Proposal key={id} candidate={{group,entry}} existing={existing.get(id)}
              checked={ids.includes(id)} busy={busy} toggle={()=>toggle(id)} go={delivery}/>;
          })}
        </section>)}
      </div>
      <aside className="decisionTray">
        <div className="decisionTrayTop">
          <b>组合派工</b>
          {ids.length > 0 && <button onClick={() => edit([])} disabled={busy}>清空勾选</button>}
        </div>
        <div className="decisionQueue">
          {!!draft.items.length && <p>保留草稿中已有的 {draft.items.length} 项材料，以下原文将追加在后。</p>}
          {!picks.length && <p>勾选各组已选的方案，按勾选顺序加入草稿。可调整顺序，发送前还能移除。</p>}
          {!!missing.length && !query && filter === 'all' &&
            <button className="decisionBulk" disabled={busy} onClick={() => edit([...ids,...missing.map(c => c.entry.source.receipt.id)])}>
              <Icon name="plus" size={13}/>勾选已选未派的 {missing.length} 份
            </button>}
          <ol>{picks.map((candidate,i) => {
            const {entry:{source}} = candidate;
            const id = source.receipt.id, name = groupName(candidate);
            return <li key={id}>
              <div><b>{name}</b>
                {([-1,1,0] as const).map(delta=><button key={delta} aria-label={['上移','移除','下移'][delta+1] + name}
                  data-action={['up','remove','down'][delta+1]}
                  disabled={busy || (delta === -1 && !i) || (delta === 1 && i === picks.length-1)}
                  onClick={()=>delta ? move(id,delta) : toggle(id)}>
                  <Icon name={['up','close','down'][delta+1]} size={13}/>
                </button>)}
              </div>
              <span title={source.summary}>{proposalTitle(source)}</span>
              <small>{author(source.task)} · {source.summary.length} 字</small>
            </li>;
          })}</ol>
          {hasHidden && <button onClick={reset}>有已勾选的方案被筛选隐藏，查看全部</button>}
        </div>
        <div className="decisionCommit">
          {(plan.error || error) && <p role="alert">{plan.error || error}</p>}
          <small>{draft.items.length + picks.length} / 16 项材料 · {characters.toLocaleString('zh-CN')} / 32,000 字</small>
          <button className="primary" data-action="compose" onClick={compose} disabled={busy || !picks.length || !!plan.error}>
            <Icon name="quote" size={15}/>{busy ? '正在核对原文…' : picks.length ? '加入草稿 · ' + picks.length + ' 份' : '加入草稿'}
          </button>
          <small>原有取舍不变，需手动发送。</small>
        </div>
      </aside>
    </div>
  </Modal>;
}
