import React, { useEffect, useRef, useState } from 'react';
import { Icon, Modal } from './elements';
import { api, basename } from './model';
import './away-briefing.css';

type Item={taskId:string;parentId:string|null;eventId:string|null;target:'task'|'permission'|'result';role:string;label:string;detail:string;at:string|null};
type Group={id:string;title:string;changes:Item[];current:Item[]};
type Brief={active:false;asOf:string}|{active:true;sessionId:string;startedAt:string;seenAt:string;
  cursor:number;through:number;hasMore:boolean;asOf:string;groups:Group[]};
const time=(iso:string)=>new Date(iso).toLocaleString('zh-CN',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false});

export function AwayBriefing({project,conversationId,jump}:{
  project:string;conversationId?:string;jump:(conversation:string,item:Item)=>void;
}) {
  const [shown,setShown]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState(''),
    [report,setReport]=useState<Brief|null>(null);
  const version=useRef(0),working=useRef(false);
  useEffect(()=>{
    // On startup look up an existing bookmark; simply opening a project never starts one.
    let active=true; const revision=++version.current;
    if(project) api('away.get',{project,conversationId}).then((data:Brief)=>{
      if(active && revision===version.current && data && typeof data.active==='boolean') setReport(data);
    }).catch(()=>{});
    return ()=>{active=false;version.current++;};
  },[project,conversationId]);
  async function load(operation:'get'|'start'|'seen'|'end') {
    if(working.current)return;
    const revision=++version.current;
    working.current=true;setBusy(true);setError('');
    try {
      const value=await api('away.'+operation,{project,conversationId,
        ...(report?.active?{sessionId:report.sessionId,through:report.through}:{})});
      if(revision===version.current)setReport(value);
    }catch(e){
      if(revision===version.current)setError((e instanceof Error?e.message:String(e)).replace(/^Error invoking remote method '[^']+': (Error: )?/,''));
    }finally{working.current=false;setBusy(false);}
  }
  function navigate(group:Group,item:Item) {
    setShown(false);jump(group.id,item);
  }
  const entries=(group:Group,items:Item[])=>(
    <ul className="awayItems">{items.map((item,index)=>
      <li key={(item.eventId||item.taskId)+'-'+index}>
        <button type="button" className="awayItem" onClick={()=>navigate(group,item)}
          title={item.target==='permission'?'查看需要确认的操作':item.parentId?'打开原派工卡':'打开对应任务'}>
          <strong>{item.role}</strong><span>{item.label}</span>
          {item.at && <time dateTime={item.at}>{time(item.at)}</time>}
          {item.detail && <small>{item.detail}</small>}
        </button>
      </li>)}</ul>
  );
  return <>
    <button className={'ib awayToggle'+(report?.active?' active':'')} type="button" disabled={!project}
      aria-label="离席简报" title={report?.active?'离席记录中 · 打开简报':'离席简报'} onClick={()=>{setShown(true);void load('get');}}>
      <Icon name="clock" size={16}/></button>
    {shown && <Modal title="离席简报" close={()=>setShown(false)} wide>
      <div className="modalBody awayBrief" aria-busy={busy}>
        <div className="awayHead"><strong title={project}>{basename(project)}</strong>
          {report?.active && <button className="light" onClick={()=>void load('get')} disabled={busy}>刷新简报</button>}</div>
        {error && <p role="alert" className="awayError">{error}</p>}
        {report?.active ? <>
          <p className="awayDates">从 <time dateTime={report.startedAt}>{time(report.startedAt)}</time> 开始记录 ·
            截至 <time dateTime={report.asOf}>{time(report.asOf)}</time></p>
          {report.groups.length===0 && <p className="awayEmpty">这段时间没有新的交付或待处理事项。</p>}
          {report.groups.map(group=><section className="awayGroup" key={group.id}>
            <h3>{group.title}</h3>
            {group.changes.length>0 && <><h4>上次阅读后的变化</h4>{entries(group,group.changes)}</>}
            {group.current.length>0 && <><h4>当前仍需关注</h4>{entries(group,group.current)}</>}
          </section>)}
          {report.hasMore && <p className="awayDates">本页列出最早的 100 条变化。点「看到这里」继续读下一页。</p>}
          <div className="awayActions">
            <button type="button" className="light" disabled={busy||report.through===report.cursor} onClick={()=>void load('seen')}>看到这里</button>
            <button type="button" className="light" disabled={busy} onClick={()=>void load('end')}>结束离席</button>
          </div>
        </> : report ? <>
          <p>从现在起记录这个项目的交付、待核查项和运行状态。回来时可以从简报跳到原会话。</p>
          <button type="button" className="light" disabled={busy} onClick={()=>void load('start')}>从现在起记录</button>
        </> : <p>{busy?'正在读取简报…':''}</p>}
      </div>
    </Modal>}
  </>;
}
