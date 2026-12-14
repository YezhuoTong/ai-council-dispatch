import React from 'react';
import { Markdown } from './elements';
import { adviceLabel, managerDisplay, proposalTitle, type Ballot } from './advice-summary';
import type { Act } from './model';
import './advice-digest.css';

export function AdviceDigest({ballot}: {ballot: Ballot}) {
  return <section className="adviceDigest" aria-label="按盲选编号汇总">
    {ballot.pair.map((source, i) => {
      const {slot,selected} = adviceLabel(ballot,i);
      return <details key={source.receipt.id} data-advice-slot={slot} className={selected ? 'chosenSlot' : ''}>
        <summary title="展开查看原始建议">
          <b>{slot}</b><span>{proposalTitle(source)}</span>
          {selected && <small>已选</small>}
        </summary>
        <div>{source.summary}</div>
      </details>;
    })}
  </section>;
}

export function ManagerAnswer({text,act,ballot}: {text:string;act:Act;ballot?:Ballot}) {
  const view = managerDisplay(text,ballot);
  if (view.mode==='original') return <details className="adviceUncertain">
    <summary>汇总编号未能核对，请以上方盲选原文为准</summary>
    <p>以下是项目经理当时的答复。引用方案请使用「对照独立建议」或「查看盲读记录」。</p>
    <Markdown text={text} act={act}/>
  </details>;
  return <>
    {view.mode==='corrected' && <p className="adviceCorrection">已按盲选编号校正汇总，原始答复保留在运行过程里。</p>}
    <Markdown text={view.text} act={act}/>
  </>;
}
