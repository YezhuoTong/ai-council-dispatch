import React, { useContext, useEffect, useState } from 'react';
import { type EventRow, type Task, displayRuntime } from './model';
import { AdviceLabels, AdviceOrigins, type Material } from './materials';
import { inspectInput,evidenceFor } from './input-proof';

function Counts({materials,runtime,audit}: {materials:Material[];runtime:string;audit:unknown}) {
  const origins=useContext(AdviceOrigins),labels=useContext(AdviceLabels);
  const [detail,setDetail] = useState<Awaited<ReturnType<typeof inspectInput>>>();
  useEffect(()=>{
    let current=true;
    inspectInput(materials,runtime,audit).then(view=>{if(current)setDetail(view);})
      .catch(()=>{if(current)setDetail(null);});
    return ()=>{current=false;};
  },[materials,runtime,audit]);
  if (!detail) return <p>{detail===null?'无法核对原始材料和输入记录，请查看运行过程。':'正在核对材料…'}</p>;
  return <section data-matched={detail.matched}>
    <b>{displayRuntime(runtime)} · 完整材料出现 {detail.blockCount} 次{detail.imageCount?' · 原图 '+detail.imageCount+' 张':''}</b>
    <ol>{detail.rows.map(({count,expected,description},i)=>{
      const m=materials[i],origin=m.kind==='quote'?origins.get(m.eventId):null;
      const name=m.kind==='quote' ? (origin ? '第 '+origin.groupNumber+' 组 · 方案 '+labels.get(m.eventId)?.slot+' · ' : '') +
        m.roleName : m.kind==='capture'?'页面框选':m.name;
      return <li key={i} data-match={count===expected}>{name} · {description}</li>;
    })}</ol>
    {!detail.matched && <p>次数与材料清单不一致。相同片段也可能出现在任务要求或其他材料里，请核对原文。</p>}
  </section>;
}

export function InputProof({materials,events,task}: {materials:Material[];events:EventRow[];task:Task}) {
  const [open,setOpen]=useState(false);
  if (!materials.length) return null;
  const deliveries=evidenceFor(task,events);
  if (!deliveries.length) return null;
  return <details className="inputProof" onToggle={e=>setOpen(e.currentTarget.open)}>
    <summary>查看实际输入 · {materials.length} 项材料{deliveries.length>1?' · '+deliveries.length+' 次投递':''}</summary>
    {open && <>
      {deliveries.map((e,i)=><div key={e.id}>
        {deliveries.length>1 && <small>第 {i+1} 次投递</small>}
        <Counts materials={materials} runtime={task.runtime} audit={e.payload.materialAudit}/>
      </div>)}
      <p>按发送给运行时的完整输入逐字计数。是否采纳请看职位回执。</p>
    </>}
  </details>;
}
