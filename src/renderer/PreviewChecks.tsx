import React, { useEffect, useRef, useState } from 'react';
import { api } from './model';
import { Icon } from './elements';
import { CitePreviewCheck } from './CheckMaterial';
import './preview-checks.css';

type CheckRun = {
  id: string; at: string; status: 'passed' | 'different' | 'unavailable'; message: string;
  actual: string[][] | null; actualHeaders?: string[] | null;
  changes: {row: number; expected: string[] | null; actual: string[] | null}[];
};
type Bookmark = {
  id: string; name: string; url: string; tableLabel: string; controls: string[];
  headers: string[]; expected: string[][]; createdAt: string; runs: CheckRun[];
};
type TableChoice = {key: string; label: string};
const verdicts = {passed: '通过', different: '有差异', unavailable: '无法复验'};
const formatTime = new Intl.DateTimeFormat('zh-CN', {month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit', second:'2-digit', hour12:false});
function when(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : formatTime.format(date);
}
function explain(error: unknown) {
  return (error instanceof Error ? error.message : String(error)).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
}
function Rows({headers, rows}: {headers: string[]; rows: string[][]}) {
  if (!rows.length) return <p className="checkMuted">表格暂无数据行</p>;
  return <div className="checkTable"><table>
    {!!headers.length && <thead><tr>{headers.map((value,i) => <th key={i} scope="col">{value}</th>)}</tr></thead>}
    <tbody>{rows.map((row,i) => <tr key={i}>{row.map((cell,j) => <td key={j}>{cell}</td>)}</tr>)}</tbody>
  </table></div>;
}
function RunResult({run, bookmark, conversationId}: {run: CheckRun; bookmark: Bookmark; conversationId: string}) {
  const [activeRow,setActiveRow] = useState(0);
  return <div className="checkRun" data-verdict={run.status}>
    <div className="checkRunTop"><strong>{verdicts[run.status]}</strong><time dateTime={run.at}>{when(run.at)}</time></div>
    <p>{run.message}</p>
    {run.changes.length > 0 && <ol className="checkDifferences" aria-label="逐行差异">{run.changes.map((change,i) =>
      <li key={change.row} tabIndex={activeRow===i ? 0 : -1} aria-description="上下方向键查看其他差异行"
        onFocus={()=>setActiveRow(i)} onKeyDown={(e)=>{
          if(!['ArrowDown','ArrowUp','Home','End'].includes(e.key))return;
          e.preventDefault();
          const next=e.key==='Home' ? 0 : e.key==='End' ? run.changes.length-1 :
            Math.max(0,Math.min(run.changes.length-1,i+(e.key==='ArrowDown'?1:-1)));
          (e.currentTarget.parentElement?.children[next] as HTMLElement | undefined)?.focus();
        }}><b>第 {change.row} 行</b><div><span>期望</span>{change.expected?.join(' · ') || '无此行'}</div>
        <div><span>实际</span>{change.actual?.join(' · ') || '无此行'}</div></li>)}</ol>}
    <CitePreviewCheck conversationId={conversationId} bookmarkId={bookmark.id} runId={run.id}/>
    {run.actual && <details className="checkFold"><summary>实际表格（{run.actual.length} 行）</summary>
      <Rows headers={run.actualHeaders ?? (run.status==='passed' ? bookmark.headers : [])} rows={run.actual}/></details>}
  </div>;
}

type Props = {conversationId: string; frameName?: string; open: boolean; close: () => void; openPage: (url: string) => void};
export function PreviewChecks({conversationId, frameName, open, close, openPage}: Props) {
  const [bookmarks,setBookmarks] = useState<Bookmark[]>([]);
  const [loaded,setLoaded] = useState(false);
  const [selected,setSelected] = useState('');
  const [name,setName] = useState('');
  const [choices,setChoices] = useState<TableChoice[] | null>(null);
  const [tableKey,setTableKey] = useState('');
  const [busy,setBusy] = useState('');
  const [error,setError] = useState('');
  const [confirm,setConfirm] = useState('');
  const [refresh,setRefresh] = useState(0);
  const alive = useRef(true), lock = useRef(false), nameField = useRef<HTMLInputElement>(null), heading = useRef<HTMLHeadingElement>(null);
  const version = useRef(0);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useEffect(() => { if(open)heading.current?.focus({preventScroll:true}); }, [open]);
  useEffect(() => {
    setChoices(null); setConfirm(''); setError(''); setName('');
    version.current++;
  }, [open,frameName]);
  useEffect(() => {
    if (!open || !conversationId) return;
    let active = true;
    setLoaded(false);
    api('preview.checks.list',{conversationId}).then((items: Bookmark[]) => {
      if (active) { setBookmarks(items); setLoaded(true); }
    }).catch((e) => { if (active) { setError(explain(e)); setLoaded(true); } });
    return () => { active = false; };
  }, [open,conversationId,refresh]);
  useEffect(() => { if (choices) nameField.current?.focus(); }, [choices]);
  async function act(key: string, operation: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true; setBusy(key); setError('');
    try { await operation(); }
    catch(e) { if (alive.current) setError(explain(e)); }
    finally { lock.current = false; if (alive.current) setBusy(''); }
  }
  function prepare() {
    const request = version.current;
    void act('inspect',async () => {
      const {tables} = await api('preview.checks.inspect',{conversationId,frameName}) as {tables:TableChoice[]};
      if (!alive.current || version.current !== request) return;
      if (!tables.length) throw Error('当前页面没有可保存的可见表格');
      setName(''); setChoices(tables); setTableKey(tables[0].key);
    });
  }
  function save() {
    void act('save', async () => {
      const item: Bookmark = await api('preview.checks.save',{conversationId,frameName,tableKey,name:name.trim()});
      if (!alive.current) return;
      setBookmarks(prev => [item,...prev.filter(b => b.id !== item.id)]);
      setChoices(null); setSelected(item.id);
    });
  }
  function replay(id: string) {
    void act(id, async () => {
      const updated: Bookmark = await api('preview.checks.run',{conversationId,frameName,id});
      if (!alive.current) return;
      setBookmarks(prev => prev.map(item => item.id === id ? updated : item));
      setSelected(id);
    });
  }
  function remove(id: string) {
    void act('remove', async () => {
      await api('preview.checks.remove',{conversationId,id});
      if (!alive.current) return;
      setBookmarks(prev => prev.filter(item => item.id !== id)); setConfirm('');
    });
  }
  if (!open) return null;
  return <section className="previewChecks" id="preview-checks" aria-label="复验书签">
    <header className="checkHeader"><h3 ref={heading} tabIndex={-1}><Icon name="book" size={14}/>复验书签</h3>
      {!choices && <button className="checkAdd" disabled={!frameName || !!busy || !loaded}
        title="保存当前筛选和表格行，供下次对照" onClick={prepare}>
        <Icon name="plus" size={12}/>{busy === 'inspect' ? '正在读取…' : '保存当前视图'}</button>}
      <button className="ib" onClick={close} aria-label="收起复验书签"><Icon name="close" size={13}/></button>
    </header>
    <div className="checkScroll">
      {error && <div className="checkError" role="alert">{error}
        {!bookmarks.length && <button onClick={()=>{setError('');setRefresh(n=>n+1);}}>刷新列表</button>}</div>}
      {choices && <form className="checkCreate" onSubmit={(e)=>{e.preventDefault();save();}}>
        <label>书签名称<input ref={nameField} value={name} onChange={(e)=>setName(e.target.value)}
          required maxLength={80} placeholder="例如：下跌标的按价格升序" /></label>
        {choices.length > 1 && <label>表格<select value={tableKey} onChange={(e)=>setTableKey(e.target.value)}>
          {choices.map(table=><option key={table.key} value={table.key}>{table.label}</option>)}</select></label>}
        <div className="checkFormFoot"><span>{choices.find(t=>t.key===tableKey)?.label}</span>
          <button type="button" onClick={()=>setChoices(null)} disabled={!!busy}>取消</button>
          <button type="submit" className="checkPrimary" disabled={!frameName || !name.trim() || !!busy}>保存书签</button></div>
      </form>}
      {!choices && !bookmarks.length && !error && <p className="checkMuted">{loaded
        ? frameName ? '调好页面的筛选和排序，再保存要复验的表格。' : '打开本地表格页面后可保存当前视图。' : '正在读取书签…'}</p>}
      {bookmarks.map(item=>{
        const run = item.runs[0], expanded = selected===item.id;
        return <article className="checkCard" key={item.id} data-bookmark-id={item.id}>
          <div className="checkCardHead">
            <button type="button" aria-expanded={expanded} className="checkTitle"
              onClick={()=>{setSelected(expanded ? '' : item.id);setConfirm('');}}>
              <Icon name={expanded?'up':'down'} size={12}/><b>{item.name}</b></button>
            <span className="checkBadge" data-verdict={run?.status}>{run ? verdicts[run.status] : '待复验'}</span>
            <button className="checkReplay" disabled={!frameName || !!busy} onClick={()=>replay(item.id)}
              title="恢复已保存的筛选并核对表格" aria-label={'复验 '+item.name}>
              <Icon name="repeat" size={12}/>{busy===item.id ? '复验中…' : '复验'}</button>
          </div>
          {expanded && <div className="checkDetail">
            <div className="checkLocation"><small>{item.tableLabel}</small>
              <button onClick={()=>openPage(item.url)} title={item.url} aria-label={'打开书签页面 '+item.name}>
                <Icon name="link" size={11}/>{item.url}</button></div>
            {!!item.controls.length && <p className="checkControls">{item.controls.join('　·　')}</p>}
            <details className="checkFold"><summary>保存时的期望（{item.expected.length} 行）</summary>
              <Rows headers={item.headers} rows={item.expected}/></details>
            {run && <RunResult key={run.id} run={run} bookmark={item} conversationId={conversationId}/>}
            {item.runs.length>1 && <details className="checkFold checkHistory"><summary>更早的复验（{item.runs.length-1} 次）</summary>
              <small className="checkMuted">保留最近 20 次记录</small>
              {item.runs.slice(1).map(older=><details key={older.id}><summary>{when(older.at)} · {verdicts[older.status]}</summary>
                <RunResult run={older} bookmark={item} conversationId={conversationId}/></details>)}</details>}
            <div className="checkRemove">{confirm===item.id ? <><span>移除书签和复验记录？</span>
              <button onClick={()=>setConfirm('')}>取消</button><button disabled={!!busy} onClick={()=>remove(item.id)}>确认移除</button></>
              : <button disabled={!!busy} onClick={()=>setConfirm(item.id)}>移除书签</button>}</div>
          </div>}
        </article>;
      })}
    </div>
  </section>;
}
